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

  seal   --policy P --key-fd 3 --archive A --source FROZEN
  verify --policy P --key-fd 3 --archive A --scratch PRIVATE
  guard  --policy P --key-fd 3 --archive A --scratch PRIVATE
         --issuer-fd 4 --receipt SIGNED
"""
import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import sqlite3
import stat
import tempfile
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
        databases = validate_data(root, scratch, hashes, policy)
        return {"archiveSha256": archive_id, "files": len(hashes), "databases": databases,
                "policySha256": digest(encoded(policy))}


ROUTES = ("gateway", "direct", "background")


def check_receipt(policy, verified, envelope, public_key, now_ms):
    """Only the independent host observer, not a candidate, holds the signing key.

    The controller must supply a new challenge per stage/attempt under its
    persistent lock. Proof is point-in-time evidence, never a reusable permit.
    """
    body = envelope["body"]
    Ed25519PublicKey.from_public_bytes(public_key).verify(
        base64.b64decode(envelope["signature"], validate=True), MAGIC + encoded(body))
    check(body["policySha256"] == verified["policySha256"] == digest(encoded(policy))
          and body["archiveSha256"] == verified["archiveSha256"], "wrong-recovery-point")
    start, issued, expires = (body[k] for k in ("affectedAtMs", "issuedAtMs", "expiresAtMs"))
    check(all(type(x) is int for x in (start, issued, expires))
          and start <= issued <= now_ms < expires <= issued + 30000, "stale-proof")
    rollback, remaining = body["rollbackReserveMs"], body["candidateRemainingMs"]
    check(type(rollback) is int and rollback > 0 and type(remaining) is int and remaining > 0
          and now_ms - start + remaining <= 180000
          and now_ms - start + remaining + rollback <= 300000, "budget")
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
                  type(t["atMs"]) is int and start <= t["atMs"] <= issued for t in finals),
          "unresolved-write")
    settled = max([start] + [t["atMs"] for t in finals])
    probes = body["probes"]
    check(type(probes) is list and sorted(p["route"] for p in probes) == sorted(ROUTES),
          "incomplete-barrier")
    high = body["settledWatermark"]
    check(type(high) is int and high >= 0 and body["lastWatermark"] == high
          and type(body["lastWatermark"]) is int and body["writesAfterFence"] == []
          and body["openTransactions"] == [] and body["admission"] == "closed", "active-write")
    for p in probes:
        expected = digest(encoded([policy["challenge"], policy["epoch"], p["route"]]))
        check(p["id"] == expected and type(p["atMs"]) is int and settled <= p["atMs"] <= issued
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
        times = [e["atMs"] for e in events]
        check(all(type(t) is int for t in times) and max(p["atMs"] for p in probes) <= times[0]
              and times == sorted(times) and times[-1] <= issued and
              times[2] - times[0] <= 20000 and times[3] - times[0] <= 40000 and
              type(body["stopGraceMs"]) is int and body["stopGraceMs"] >= 45000, "unclean-stop")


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
    p.add_argument("action", choices=["seal", "verify", "guard"])
    p.add_argument("--archive", type=Path, required=True)
    p.add_argument("--policy", type=Path, required=True, help="trusted inventory outside candidate")
    p.add_argument("--key-fd", required=True, type=int, help="inherited FD with 32 raw bytes")
    p.add_argument("--source", type=Path, help="stable bind snapshot for seal only")
    p.add_argument("--scratch", type=Path, help="dedicated private 0700 temp directory")
    p.add_argument("--receipt", type=Path, help="guard only: signed independent evidence")
    p.add_argument("--issuer-fd", type=int, help="guard only: trusted raw public key FD")
    args = p.parse_args()
    os.umask(0o077)
    report = {"switchAuthorized": False, "uat": "NOT RUN", "action": args.action}
    try:
        policy = load(args.policy)
        key = read_key(args.key_fd)
        if args.action == "seal":
            seal(args.source, args.archive, key, policy)
            report["result"] = "SEALED_UNVERIFIED"
        else:
            measured = verify(args.archive, args.scratch, key, policy)
            if args.action == "guard":
                check_receipt(policy, measured, load(args.receipt), read_key(args.issuer_fd),
                              time.time_ns() // 1_000_000)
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
