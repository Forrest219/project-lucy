#!/usr/bin/env python3
"""REQ-0327 offline recovery-point verifier. Never edits a deployment.

Requires Python >=3.9, cryptography >=42, private scratch, and custody of
an independent, trusted policy. Use python3 -B restore_guard.py --help.
seal reads ONE stable bind (or frozen filesystem snapshot), verify restores
into private disposable scratch, guard also checks the host observer's signed
receipt. It cannot prove that a host observer is installed, operate a write
barrier, restore over live data, or issue a switch permit. Example policy,
observer protocol and real SQLite/WAL drill: test_restore_guard.py.

Operate on trusted absolute paths. Never target a live or writable bind;
use a read-only frozen copy from an independently attested snapshot. The
double read is an additional drift check, not a filesystem freeze. Put the
archive OUTSIDE that tree. Use a fresh private encrypted scratch filesystem
for verification (at least twice the archive size + 256 MiB, plus host
headroom). This script never touches an external DB. Protect the policy
and observer channels independently of the archive. Only a local rehearsal
is possible without separate host receipts.

The trusted Linux controller must hold an exclusive flock on the private
policy lockPath, pass that open descriptor on each call and run anchor ONCE
before its first user-impacting action. Epoch records persist next to the
lock, outside scratch. All event times are CLOCK_BOOTTIME milliseconds,
except issuedAtMs / expiresAtMs (wall-clock freshness only).

  anchor --policy P --lock-fd 5
  seal   --policy P --key-fd 3 --archive A --source FROZEN
  verify --policy P --key-fd 3 --archive A --scratch PRIVATE
  guard  --policy P --key-fd 3 --archive A --scratch PRIVATE
         --issuer-fd 4 --receipt SIGNED --lock-fd 5
"""
import argparse
import base64
import fcntl
import hashlib
import json
import os
import re
import shutil
import sqlite3
import stat
import tempfile
import sys
import time
from contextlib import closing
from pathlib import Path

try:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
except ImportError:
    if __name__ != "__main__":
        raise
    print(json.dumps({"result": "BLOCKED", "reason": "missing-cryptography",
                      "switchAuthorized": False, "uat": "NOT RUN"}))
    raise SystemExit(2)

CHUNK = 1024 * 1024
MAGIC = b"LUCY-0327-v1\n"
MAX_BYTES = 16 * 1024**3
RESERVE = 256 * 1024**2
NOFOLLOW = os.O_NOFOLLOW | os.O_NONBLOCK | os.O_RDONLY
DIR = NOFOLLOW | os.O_DIRECTORY


class Blocked(Exception):
    pass


def check(ok, reason):
    if not ok:
        raise Blocked(reason)


def encoded(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def unique(items):
    result = dict(items)
    check(len(result) == len(items), "duplicate-key")
    return result


def digest(value):
    return hashlib.sha256(value).hexdigest()


def safe_path(name):
    check(isinstance(name, str) and len(name.encode()) <= 4096 and
          all(part not in ("", ".", "..") for part in name.split("/")) and
          "\\" not in name and all(32 <= ord(c) != 127 for c in name), "path")
    return name


def valid_hash(value):
    return isinstance(value, str) and re.fullmatch("[a-f0-9]{64}", value)


MCP_READ_METHODS = ("initialize", "notifications/initialized", "ping", "tools/list")


def _safe_read_path(path):
    if not isinstance(path, str) or not path.startswith("/") or "?" in path:
        return False
    if re.search(r"%(?:2e|2f|5c)", path, re.I):
        return False
    rest = path[1:]
    if rest == "":
        return True
    return all(part not in ("", ".", "..") for part in rest.split("/"))


def read_allowlist(policy):
    allow = policy.get("minimumReadAllowlist")
    if allow is None:
        return {"methodPaths": [], "mcpMethods": []}
    check(isinstance(allow, dict) and set(allow) == {"methodPaths", "mcpMethods"}, "read-policy")
    method_paths, mcp_methods = allow["methodPaths"], allow["mcpMethods"]
    check(isinstance(method_paths, list) and isinstance(mcp_methods, list)
          and len(method_paths) <= 64 and len(mcp_methods) <= len(MCP_READ_METHODS),
          "read-policy")
    for item in method_paths:
        check(isinstance(item, dict) and set(item) == {"method", "path"}
              and item["method"] in ("GET", "POST") and _safe_read_path(item["path"])
              and all(32 <= ord(c) < 127 for c in item["path"]),
              "read-policy")
    check(all(isinstance(m, str) and m in MCP_READ_METHODS for m in mcp_methods), "read-policy")
    return allow


def migration_manifests(policy):
    required = policy.get("requiredMigrationManifests", [])
    check(isinstance(required, list) and all(valid_hash(m) for m in required),
          "migration-policy")
    return sorted(set(required))


def minimum_read_valid(policy, facts):
    allow = read_allowlist(policy)
    observed = facts.get("minimumRead")
    if not (allow["methodPaths"] or allow["mcpMethods"]):
        return observed is None or observed == []
    if not isinstance(observed, list) or not observed:
        return False
    def matches(entry, item):
        pattern = entry["path"]
        return (entry["method"] == item["method"]
                and (item["path"].startswith(pattern[:-1]) if pattern.endswith("*")
                     else item["path"] == pattern))
    saw_http = saw_mcp = False
    for item in observed:
        if not isinstance(item, dict):
            return False
        keys = set(item)
        if "mcpMethod" in keys:
            if keys != {"method", "path", "mcpMethod"} or item["method"] != "POST":
                return False
            if (item["path"] not in ("/mcp", "/mcp/")
                    or item["mcpMethod"] not in allow["mcpMethods"]):
                return False
            saw_mcp = True
        else:
            if (keys != {"method", "path"} or not _safe_read_path(item["path"])
                    or not any(matches(entry, item) for entry in allow["methodPaths"])):
                return False
            saw_http = True
    return (not allow["methodPaths"] or saw_http) and (not allow["mcpMethods"] or saw_mcp)


def validate_policy(policy):
    # Host controller supplies this over a separate trusted channel, never
    # from the candidate image or backup. External data itself stays external.
    for field in ("instance", "oldImage", "candidateImage", "mounts", "config",
                  "external", "rehearsal", "challenge", "sourcePathHash"):
        check(valid_hash(policy[field]), "identity")
    check(isinstance(policy["runId"], str) and re.fullmatch("[a-zA-Z0-9_-]{1,80}", policy["runId"])
          and type(policy["epoch"]) is int and policy["epoch"] > 0, "epoch")
    check(policy["stage"] in ("prestop", "stopped")
          and policy["oldImage"] != policy["candidateImage"], "stage")
    timing = policy["timing"]
    for field in ("rollbackUpperMs", "marginMs", "prestopRemainingMs", "stoppedRemainingMs",
                  "stopGraceMs"):
        check(type(timing.get(field)) is int and timing[field] > 0, "timing-policy")
    check(timing["stopGraceMs"] >= 45000 and timing["stopGraceMs"] % 1000 == 0
          and timing["prestopRemainingMs"] >= timing["stopGraceMs"] + timing["stoppedRemainingMs"],
          "stop-plan")
    for key in ("configuration", "authorization", "secretReferences"):
        safe_path(policy["files"][key]["path"])
    check(len({item["path"] for item in policy["files"].values()}) == len(policy["files"]),
          "duplicate-control")
    for item in policy["files"].values():
        safe_path(item["path"])
        check(valid_hash(item["sha256"]) and len(item["ownerMode"]) == 3
              and all(type(n) is int for n in item["ownerMode"]), "file-digest")
    for key in ("audit", "tasks"):
        check(key in policy["tables"], "missing-table-control")
    check(len({(item["db"], item["name"]) for item in policy["tables"].values()}) ==
          len(policy["tables"]), "duplicate-table-control")
    for item in policy["tables"].values():
        safe_path(item["db"])
        check(all(re.fullmatch("[A-Za-z_][A-Za-z0-9_]*", item[k]) for k in ("name", "key"))
              and type(item["rows"]) is int and item["rows"] >= 0 and valid_hash(item["sha256"]),
              "table-control")
    read_allowlist(policy)
    migration_manifests(policy)


def private_dir(path):
    st = path.lstat()
    check(path.is_absolute() and path.resolve(strict=True) == path and stat.S_ISDIR(st.st_mode)
          and st.st_uid == os.geteuid() and not st.st_mode & 0o077, "private-directory")


def meta(st):
    return [st.st_uid, st.st_gid, stat.S_IMODE(st.st_mode)]


def check_attrs(fd):
    # This format preserves Unix ownership and mode only. Reject extended
    # permissions instead of silently dropping them on Linux restore.
    if hasattr(os, "listxattr"):
        check(not os.listxattr(fd), "extended-attributes")


def snapshot(root, emit):
    """Read through directory FDs. Reject links, devices and foreign mounts."""
    root_fd = os.open(root, DIR)
    identity = os.fstat(root_fd)
    inventory = {}

    def walk(fd, prefix):
        check_attrs(fd)
        for leaf in sorted(os.listdir(fd)):
            name = safe_path(prefix + leaf)
            before = os.stat(leaf, dir_fd=fd, follow_symlinks=False)
            folder = stat.S_ISDIR(before.st_mode)
            check(before.st_dev == identity.st_dev and
                  (folder or (stat.S_ISREG(before.st_mode) and before.st_nlink == 1))
                  and not before.st_mode & 0o7000, "unsupported-entry")
            child = os.open(leaf, DIR if folder else NOFOLLOW, dir_fd=fd)
            try:
                check(os.path.samestat(before, os.fstat(child)), "entry-replaced")
                check_attrs(child)
                size = 0 if folder else before.st_size
                record = [name, folder, meta(before), size]
                emit(encoded(record) + b"\n")
                h = hashlib.sha256()
                if folder:
                    walk(child, name + "/")
                else:
                    while size:
                        part = os.read(child, min(size, CHUNK))
                        check(part, "short-read")
                        size -= len(part)
                        h.update(part)
                        emit(part)
                after = os.fstat(child)
                check(before.st_ctime_ns == after.st_ctime_ns and
                      before.st_mtime_ns == after.st_mtime_ns, "source-changed")
                inventory[name] = [record, h.hexdigest()]
            finally:
                os.close(child)
    try:
        emit(encoded(meta(identity)) + b"\n")
        walk(root_fd, "")
        check(os.path.samestat(root.lstat(), identity), "root-replaced")
        return [meta(identity), inventory]
    finally:
        os.close(root_fd)


def seal(source, archive, key, policy):
    validate_policy(policy)
    private_dir(archive.parent)
    check(source.is_absolute() and source.resolve(strict=True) == source and
          source not in archive.parents and source != archive, "source-overlap")
    check(digest(os.fsencode(source)) == policy["sourcePathHash"], "source-binding")
    check(len(key) == 32, "key-length")
    nonce = os.urandom(12)
    cipher = Cipher(algorithms.AES(key), modes.GCM(nonce)).encryptor()
    cipher.authenticate_additional_data(MAGIC + encoded(policy))
    with tempfile.NamedTemporaryFile(dir=archive.parent) as file:
        file.write(MAGIC + nonce)
        remaining = shutil.disk_usage(archive.parent).free - RESERVE

        def emit(data):
            check(file.tell() + len(data) <= min(remaining, MAX_BYTES), "archive-limit")
            file.write(cipher.update(data))
        first = snapshot(source, emit)
        check(first == snapshot(source, lambda _: None), "source-changed")
        file.write(cipher.finalize() + cipher.tag)
        file.flush()
        os.fsync(file.fileno())
        os.link(file.name, archive)  # atomic, never replace another recovery point
        directory = os.open(archive.parent, DIR)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)


def decrypt(archive, plain, key, policy):
    check(len(key) == 32, "key-length")
    with os.fdopen(os.open(archive, NOFOLLOW), "rb") as f:
        st = os.fstat(f.fileno())
        check(stat.S_ISREG(st.st_mode) and not st.st_mode & 0o077 and
              len(MAGIC) + 28 < st.st_size <= MAX_BYTES + 16, "archive")
        header = f.read(len(MAGIC) + 12)
        check(header.startswith(MAGIC), "bad-header")
        h = hashlib.sha256(header)
        cipher = Cipher(algorithms.AES(key), modes.GCM(header[-12:])).decryptor()
        cipher.authenticate_additional_data(MAGIC + encoded(policy))
        remaining = st.st_size - len(header) - 16
        while remaining:
            data = f.read(min(CHUNK, remaining))
            check(data, "truncated")
            remaining -= len(data)
            plain.write(cipher.update(data))
            h.update(data)
        tag = f.read(16)
        h.update(tag)
        plain.write(cipher.finalize_with_tag(tag))
        plain.seek(0)  # no parsing or restoration until authentication succeeds
        return h.hexdigest()


def unpack(plain, root):
    root_mode = json.loads(plain.readline(256))
    dirs = {root: root_mode}
    hashes = {}
    while True:
        line = plain.readline(65536)
        if not line:
            break
        name, folder, mode, size = json.loads(line)
        path = root / safe_path(name)
        check(type(folder) is bool and type(size) is int and size >= 0
              and path.parent in dirs and (not folder or size == 0), "bad-entry")
        if folder:
            path.mkdir(mode=0o700)
            dirs[path] = mode
            continue
        h = hashlib.sha256()
        with path.open("xb") as output:
            while size:
                part = plain.read(min(CHUNK, size))
                check(part, "short-file")
                size -= len(part)
                h.update(part)
                output.write(part)
        hashes[name] = h.hexdigest()
        enforce_mode(path, mode)
    for path, mode in reversed(list(dirs.items())):
        enforce_mode(path, mode)
    # Compare the reconstructed bytes, including every WAL, before opening SQLite.
    actual = snapshot(root, lambda _: None)[1]
    check(hashes == {k: v[1] for k, v in actual.items() if not v[0][1]}, "restored-drift")
    return hashes


def enforce_mode(path, mode):
    # Never elevate or silently map foreign owners. A privileged, isolated
    # restore process can reproduce files owned by a container UID; the
    # enclosing per-run scratch directory always stays private (0700).
    check(len(mode) == 3 and all(type(n) is int for n in mode) and 0 <= mode[2] <= 0o777,
          "invalid-metadata")
    if meta(path.stat())[:2] != mode[:2]:
        check(os.geteuid() == 0 and min(mode[:2]) >= 0, "foreign-owner")
        os.chown(path, mode[0], mode[1], follow_symlinks=False)
    path.chmod(mode[2])
    check(meta(path.stat()) == mode, "owner-or-mode")


def table_summary(db, name, key):
    # Identifiers validated by validate_policy, bound parameters for values.
    check(db.execute("SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?",
                     (name,)).fetchone() == (1,), "missing-table")
    columns = [c[1] for c in db.execute(f'PRAGMA table_info("{name}")')]
    check(key in columns, "missing-key")
    # Keep the CPU/memory footprint bounded on large ledgers: require a
    # stable indexed ordering instead of silently sorting the full database.
    sql = f'SELECT * FROM "{name}" ORDER BY "{key}"'
    check(not any("TEMP B-TREE" in r[-1] for r in db.execute("EXPLAIN QUERY PLAN " + sql)),
          "unindexed-key")
    rows, previous = 0, None
    h = hashlib.sha256(encoded(columns))
    cursor = db.execute(sql)
    index = [column[0] for column in cursor.description].index(key)
    for row in cursor:
        check(row[index] is not None and row[index] != previous, "nonunique-key")
        previous = row[index]
        rows += 1
        values = [{"blob": base64.b64encode(v).decode()} if isinstance(v, bytes) else v for v in row]
        h.update(encoded(values) + b"\n")
    return rows, h.hexdigest()


def validate_data(root, scratch, hashes, policy):
    for item in policy["files"].values():
        check(hashes.get(item["path"]) == item["sha256"]
              and meta((root / item["path"]).stat()) == item["ownerMode"], "file-mismatch")
    databases = {item["db"] for item in policy["tables"].values()}
    for name in hashes:
        if name.endswith("-shm"):
            check(name[:-4] + "-wal" in hashes, "missing-wal")
        elif name.endswith("-wal"):
            check(name[:-4] in databases, "unknown-wal")
        elif name.endswith((".db", ".sqlite", ".sqlite3")):
            check(name in databases, "unverified-db")
    for name in databases:
        check(name in hashes, "missing-db")
        # Work on a disposable copy. SQLite reconstructs the WAL index here;
        # it must never checkpoint, update or create -shm in the source bind.
        with tempfile.TemporaryDirectory(dir=scratch) as tmp:
            dest = Path(tmp) / "restored.db"
            for suffix in ("", "-wal", "-journal"):
                if name + suffix in hashes:
                    shutil.copyfile(root / (name + suffix), Path(str(dest) + suffix))
            with closing(sqlite3.connect(dest.as_uri() + "?mode=ro", uri=True)) as db:
                db.execute("PRAGMA trusted_schema=OFF")
                db.execute("PRAGMA temp_store=MEMORY")
                db.execute("PRAGMA cache_size=-8192")
                check(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "integrity")
                check(not db.execute("PRAGMA foreign_key_check").fetchone(), "foreign-key")
                for item in policy["tables"].values():
                    if item["db"] == name:
                        check(table_summary(db, item["name"], item["key"]) ==
                              (item["rows"], item["sha256"]), "business-state")
    return len(databases)


def verify(archive, scratch, key, policy):
    validate_policy(policy)
    private_dir(scratch)
    # Do not reuse or delete remnants of an interrupted restore. Keep them
    # isolated for the controller and refuse to report a clean rehearsal.
    check(not any(scratch.iterdir()), "scratch-not-empty")
    # At peak: authenticated plaintext + unpacked copy, then unpacked copy
    # + one disposable DB. The encrypted archive already exists elsewhere.
    check(shutil.disk_usage(scratch).free >= 2 * archive.lstat().st_size + RESERVE,
          "scratch-capacity")
    with tempfile.TemporaryDirectory(dir=scratch) as tmp:
        root = Path(tmp) / "restored"
        root.mkdir(mode=0o700)
        with tempfile.TemporaryFile(dir=scratch) as plain:
            archive_id = decrypt(archive, plain, key, policy)
            hashes = unpack(plain, root)
        check(shutil.disk_usage(scratch).free >= archive.lstat().st_size + RESERVE,
              "scratch-capacity")
        databases = validate_data(root, scratch, hashes, policy)
    check(not any(scratch.iterdir()), "scratch-not-clean")
    return {"archiveSha256": archive_id, "files": len(hashes), "databases": databases,
            "scratchClean": True, "policySha256": digest(encoded(policy))}


ROUTES = ("gateway", "direct", "background")


def host_clock():
    if sys.platform != "linux" or not hasattr(time, "CLOCK_BOOTTIME"):
        raise Blocked("boot-clock-unavailable")
    boot = Path("/proc/sys/kernel/random/boot_id").read_text().strip()
    check(re.fullmatch(r"[a-f0-9-]{36}", boot), "boot-id")
    return boot, time.clock_gettime_ns(time.CLOCK_BOOTTIME) // 1_000_000


def locked_record(policy, fd):
    path = Path(policy["lockPath"])
    private_dir(path.parent)
    held = os.fstat(fd)
    check(stat.S_ISREG(held.st_mode) and held.st_uid == os.geteuid() and held.st_nlink == 1
          and not held.st_mode & 0o077 and os.path.samestat(path.lstat(), held), "lease-file")
    # First prove a lock already exists. Then check that the inherited open
    # description can assert LOCK_EX, rejecting another controller's lock.
    with path.open("rb") as independent:
        try:
            fcntl.flock(independent, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            pass
        else:
            raise Blocked("lock-not-held")
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    return path.parent / ("restore-epoch-" + str(policy["epoch"]) + ".json")


def create_anchor(policy, fd):
    validate_policy(policy)
    check(policy["stage"] == "prestop", "anchor-phase")
    path = locked_record(policy, fd)
    boot, start = host_clock()
    anchor = {"bootId": boot, "affectedMonoMs": start,
              "identity": anchor_identity(policy)}
    # Exclusive creation is intentional. A crash leaving a partial record
    # blocks further validation instead of gifting another recovery window.
    with path.open("xb") as out:
        os.fchmod(out.fileno(), 0o600)
        out.write(encoded(anchor))
        out.flush()
        os.fsync(out.fileno())
    directory = os.open(path.parent, DIR)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    return anchor


def anchor_identity(policy):
    body = {k: policy[k] for k in (
        "instance", "epoch", "runId", "oldImage", "candidateImage", "mounts",
        "config", "rehearsal", "timing", "lockPath")}
    for key in ("minimumReadAllowlist", "requiredMigrationManifests"):
        body[key] = policy.get(key)
    return digest(encoded(body))


def check_receipt(policy, verified, envelope, public_key, now_ms, lock_fd):
    """Only the independent host observer, not a candidate, holds the signing key.

    The controller must supply a new challenge per stage/attempt under its
    persistent lock. Proof is point-in-time evidence, never a reusable permit.
    """
    body = envelope["body"]
    Ed25519PublicKey.from_public_bytes(public_key).verify(
        base64.b64decode(envelope["signature"], validate=True), MAGIC + encoded(body))
    check(body["policySha256"] == verified["policySha256"] == digest(encoded(policy))
          and body["archiveSha256"] == verified["archiveSha256"], "wrong-recovery-point")
    issued_wall, expires = body["issuedAtMs"], body["expiresAtMs"]
    check(type(issued_wall) is int and type(expires) is int and
          issued_wall <= now_ms < expires <= issued_wall + 30000, "stale-proof")
    path = locked_record(policy, lock_fd)
    st = path.lstat()
    check(stat.S_ISREG(st.st_mode) and st.st_uid == os.geteuid() and not st.st_mode & 0o077
          and st.st_nlink == 1, "anchor-file")
    anchor = load(path)
    boot, now = host_clock()
    start, issued = anchor["affectedMonoMs"], body["issuedMonoMs"]
    check(anchor["identity"] == anchor_identity(policy)
          and body["bootId"] == anchor["bootId"] == boot
          and type(start) is int and type(body["affectedMonoMs"]) is int
          and body["affectedMonoMs"] == start and type(issued) is int
          and 0 <= start <= issued <= now < issued + 30000, "maintenance-anchor")
    timing = policy["timing"]
    grace = body.get("stopGraceMs")
    check(type(grace) is int and grace == timing["stopGraceMs"] and grace >= 45000
          and body.get("stopArgv") == ["stop", "--timeout", str(grace // 1000), "lucy"],
          "stop-grace")
    rollback, remaining = body["rollbackReserveMs"], body["candidateRemainingMs"]
    check(type(rollback) is int and rollback >= timing["rollbackUpperMs"] + timing["marginMs"]
          and type(remaining) is int and remaining >= timing[policy["stage"] + "RemainingMs"]
          and now - start + remaining <= 180000
          and now - start + remaining + rollback <= 300000, "budget")
    check(body["oldReadsCandidateState"] == "verified"
          and body["oldWritesCandidateState"] == "verified"
          and body["externalEffects"] == "reversible"
          and body["externalBefore"] == body["externalAfter"] == policy["external"]
          and body["oldImageRestored"] == policy["oldImage"]
          and body["restoreTrial"] == policy["rehearsal"], "compatibility")
    # Reconcile admitted writes with durable terminal receipts, not counters.
    pending = body["inflightAtFence"]
    finals = body["terminals"]
    check(type(pending) is list and type(finals) is list and
          all(valid_hash(i) for i in pending) and len(set(pending)) == len(pending)
          and sorted(pending) == sorted(t["id"] for t in finals)
          and all(t["state"] in ("committed", "aborted") and
                  type(t["atMonoMs"]) is int and start <= t["atMonoMs"] <= issued for t in finals),
          "unresolved-write")
    settled = max([start] + [t["atMonoMs"] for t in finals])
    probes = body["probes"]
    check(type(probes) is list and sorted(p["route"] for p in probes) == sorted(ROUTES),
          "incomplete-barrier")
    high = body["settledWatermark"]
    check(type(high) is int and high >= 0 and body["lastWatermark"] == high
          and type(body["lastWatermark"]) is int and body["writesAfterFence"] == []
          and body["openTransactions"] == [] and body["admission"] == "closed", "active-write")
    for p in probes:
        expected = digest(encoded([policy["challenge"], policy["epoch"], p["route"]]))
        check(p["id"] == expected and type(p["atMonoMs"]) is int and settled <= p["atMonoMs"] <= issued
              and p["result"] == "fenced" and p["dispatches"] == 0
              and type(p["dispatches"]) is int, "bypass")
    check(type(body["instances"]) is int, "instance-count")
    check(body["unexpectedExits"] == [] and body["forcedStops"] == [], "unclean-stop")
    if policy["stage"] == "prestop":
        check(body["instances"] == 1 and body["stopEvents"] == [], "old-instance")
    else:
        events = body["stopEvents"]
        check(body["instances"] == 0 and [x["event"] for x in events] ==
              ["term", "drain-ack", "settled-exit", "zero-instances", "snapshot-sealed"],
              "stop-sequence")
        times = [e["atMonoMs"] for e in events]
        check(all(type(t) is int for t in times) and max(p["atMonoMs"] for p in probes) <= times[0]
              and times == sorted(times) and times[-1] <= issued and
              times[2] - times[0] <= 20000 and times[3] - times[0] <= 40000 and
              type(body.get("actualStopGraceMs")) is int
              and body["actualStopGraceMs"] == grace, "unclean-stop")


def load(path):
    with path.open("rb") as f:
        data = f.read(CHUNK + 1)
        check(len(data) <= CHUNK, "evidence-limit")
    return json.loads(data, object_pairs_hook=unique)


def read_key(fd):
    with os.fdopen(fd, "rb") as f:
        data = f.read(33)
        check(len(data) == 32, "key-length")
        return data


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=["anchor", "seal", "verify", "guard"])
    p.add_argument("--archive", type=Path)
    p.add_argument("--policy", type=Path, required=True, help="trusted inventory outside candidate")
    p.add_argument("--lock-fd", type=int, help="controller-held exclusive lock (anchor, guard)")
    p.add_argument("--key-fd", type=int, help="inherited FD with 32 raw bytes")
    p.add_argument("--source", type=Path, help="stable bind snapshot for seal only")
    p.add_argument("--scratch", type=Path, help="dedicated private 0700 temp directory")
    p.add_argument("--receipt", type=Path, help="guard only: signed independent evidence")
    p.add_argument("--issuer-fd", type=int, help="guard only: trusted raw public key FD")
    args = p.parse_args()
    os.umask(0o077)
    report = {"switchAuthorized": False, "uat": "NOT RUN", "action": args.action}
    try:
        policy = load(args.policy)
        if args.action == "anchor":
            report.update(create_anchor(policy, args.lock_fd), result="CLOCK_ANCHORED")
            print(json.dumps(report, sort_keys=True))
            return 0
        check(args.archive is not None and args.key_fd is not None, "missing-inputs")
        key = read_key(args.key_fd)
        if args.action == "seal":
            seal(args.source, args.archive, key, policy)
            report["result"] = "SEALED_UNVERIFIED"
        else:
            measured = verify(args.archive, args.scratch, key, policy)
            if args.action == "guard":
                check_receipt(policy, measured, load(args.receipt), read_key(args.issuer_fd),
                              time.time_ns() // 1_000_000, args.lock_fd)
                report["result"] = "EVIDENCE_CONSISTENT"
            else:
                report["result"] = "LOCAL_RESTORE_VERIFIED"
            report.update(measured)
    except Exception as exc:
        report["result"] = "BLOCKED"
        report["reason"] = str(exc) if isinstance(exc, Blocked) else "invalid-or-missing-evidence"
    print(json.dumps(report, sort_keys=True))
    return 2 if report["result"] == "BLOCKED" else 0


if __name__ == "__main__":
    raise SystemExit(main())
