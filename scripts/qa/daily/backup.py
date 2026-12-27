#!/usr/bin/env python3
"""REQ-0327 full pre-copy and stopped incremental backup with mandatory restore.

Trusted policy and private encrypted scratch are supplied by the host controller.
Only read an independently frozen, read-only source. Never write to the bind.
The two immutable encrypted files form one recovery point. Keep both policies
and the key separately. See backup.md for prerequisites and the exact CLI.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import tempfile
from contextlib import ExitStack, contextmanager

try:
    import cryptography
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if __package__:
        from . import restore_guard as guard
    else:
        import restore_guard as guard
except ImportError:
    if __name__ != "__main__":
        raise
    print(json.dumps({"result": "BLOCKED", "reason": "dependency",
                      "switchAuthorized": False}))
    raise SystemExit(2)

check = guard.check
MAGIC = b"LUCY-0327-blocks-v1\n"
OVERHEAD = 12 + 16  # AES-GCM nonce and authentication tag
INDEX_LIMIT = 16 * guard.CHUNK
MAX_RECORDS = 180000


def check_frozen_mount(source):
    """An RO bind alone is insufficient. The host attests a frozen snapshot."""
    check(sys.platform == "linux" and os.statvfs(source).f_flag & os.ST_RDONLY,
          "read-only-snapshot-required")
    # Reject nested bind mounts, including those on the same device which a
    # st_dev check during traversal alone cannot detect.
    device = source.stat().st_dev
    dev = f"{os.major(device)}:{os.minor(device)}"
    found = False
    for line in Path("/proc/self/mountinfo").read_text().splitlines():
        fields = line.split()
        mount = Path(re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), fields[4]))
        check(source not in mount.parents, "nested-mount")
        if fields[2] == dev:
            check("ro" in fields[5].split(","), "writable-alias")
            if mount == source or mount in source.parents:
                found = True
    check(found, "unproven-mount")


def _binding(source, policy):
    check(source.is_absolute() and source.resolve(strict=True) == source
          and guard.digest(os.fsencode(source)) == policy["sourcePathHash"], "source-binding")
    st = source.lstat()
    snap = policy["snapshot"]
    check(stat.S_ISDIR(st.st_mode) and not st.st_mode & 0o7000 and
          (st.st_dev, st.st_ino) == (snap["device"], snap["inode"]), "wrong-snapshot")
    check_frozen_mount(source)


def _requirements(policy, scratch, key, archive, base_archive, base_policy):
    check(int(cryptography.__version__.split(".")[0]) >= 42, "cryptography-version")
    check(len(key) == 32, "key-length")
    guard.private_dir(scratch)
    check(not any(scratch.iterdir()), "scratch-not-empty")
    for path in [archive] + ([] if base_archive is None else [base_archive]):
        guard.private_dir(path.parent)
        check(path != scratch and scratch not in path.parents and path.name not in ("", ".."),
              "archive-path")
    for p in [policy] + ([] if base_policy is None else [base_policy]):
        guard.validate_policy(p)
        snap = p["snapshot"]
        check(snap["frozen"] is True and snap["encryptedScratch"] is True
              and all(type(snap[k]) is int and snap[k] >= 0 for k in ("device", "inode")),
              "snapshot-policy")
    if policy["stage"] == "prestop":
        check(base_archive is None and base_policy is None and "baseArchiveSha256" not in policy,
              "unexpected-base")
    else:
        check(base_archive is not None and base_policy is not None and base_archive != archive
              and base_policy["stage"] == "prestop" and "baseArchiveSha256" not in base_policy
              and guard.anchor_identity(policy) == guard.anchor_identity(base_policy)
              and policy["external"] == base_policy["external"]
              and policy["challenge"] != base_policy["challenge"]
              and guard.valid_hash(policy.get("baseArchiveSha256")), "base-binding")
        for field in ("tables", "files"):
            check(set(policy[field]) == set(base_policy[field]), "changed-controls")
        for name, item in base_policy["files"].items():
            check(policy["files"][name]["path"] == item["path"], "changed-control-path")
        for name, item in base_policy["tables"].items():
            check(all(policy["tables"][name][k] == item[k] for k in ("db", "name", "key")),
                  "changed-table-binding")
        check(policy["tables"]["audit"]["rows"] >= base_policy["tables"]["audit"]["rows"],
              "audit-regression")


def _check_space(path, required):
    check(shutil.disk_usage(path).free >= required + guard.RESERVE, "backup-capacity")


def _aad(policy):
    return MAGIC + hashlib.sha256(guard.encoded(policy)).digest()


def _encrypt(key, data, aad):
    nonce = os.urandom(12)
    return nonce + AESGCM(key).encrypt(nonce, data, aad)


def _decrypt(key, data, aad):
    return AESGCM(key).decrypt(data[:12], data[12:], aad)


class _Archive:
    """Authenticated encrypted index, then random reads of authenticated blocks."""

    def __init__(self, stack, path, key, policy, base=None):
        self.path = path
        self.file = stack.enter_context(os.fdopen(os.open(path, guard.NOFOLLOW), "rb"))
        self.st = os.fstat(self.file.fileno())
        size = self.st.st_size
        check(stat.S_ISREG(self.st.st_mode) and self.st.st_uid == os.geteuid()
              and self.st.st_nlink == 1 and not self.st.st_mode & 0o077
              and len(MAGIC) + 8 + OVERHEAD < size <= guard.MAX_BYTES, "archive")
        self.key, self.aad = key, _aad(policy)
        check(self.file.read(len(MAGIC)) == MAGIC, "format")
        self.file.seek(-8, os.SEEK_END)
        tail = int.from_bytes(self.file.read(8), "big")
        end = size - tail - 8
        check(OVERHEAD < tail <= INDEX_LIMIT and end >= len(MAGIC), "index-size")
        self.file.seek(end)
        self.records = json.loads(_decrypt(key, self.file.read(tail), self.aad + b"index"))
        check(isinstance(self.records, list) and 0 < len(self.records) <= MAX_RECORDS, "index")
        self.blocks = {}
        self.logical = 0
        pos = len(MAGIC)
        for block, length in self.records:
            check(guard.valid_hash(block) and type(length) is int and 0 < length <= guard.CHUNK,
                  "block")
            self.logical += length
            check(self.logical <= guard.MAX_BYTES, "logical-limit")
            if base is not None and block in base.blocks:
                check(base.blocks[block][1] == length, "base-length")
            elif block not in self.blocks:
                self.blocks[block] = (pos, length)
                pos += length + OVERHEAD
            else:
                check(self.blocks[block][1] == length, "block-length")
        check(pos == end, "block-layout")
        h = hashlib.sha256()
        self.file.seek(0)
        for chunk in iter(lambda: self.file.read(guard.CHUNK), b""):
            h.update(chunk)
        self.sha = h.hexdigest()
        self.unchanged()

    def unchanged(self):
        now = self.path.lstat()
        check(os.path.samestat(self.st, now) and self.st.st_ctime_ns == now.st_ctime_ns
              and self.st.st_mtime_ns == now.st_mtime_ns and self.st.st_size == now.st_size,
              "archive-changed")

    def read(self, block):
        pos, length = self.blocks[block]
        self.file.seek(pos)
        raw = self.file.read(length + OVERHEAD)
        data = _decrypt(self.key, raw, self.aad + bytes.fromhex(block))
        check(len(data) == length and guard.digest(data) == block, "block-digest")
        return data


def _base(stack, path, key, policy, base_policy):
    if path is None:
        return None
    parent = _Archive(stack, path, key, base_policy)
    check(parent.sha == policy["baseArchiveSha256"], "wrong-base")
    return parent


def _check_databases(root, hashes, policy):
    # Database files may lack a conventional extension. Validate the SQLite
    # signature too. Only inspect the private, authenticated restore.
    databases = {t["db"] for t in policy["tables"].values()}
    for name in hashes:
        if name.endswith("-journal"):
            check(name[:-8] in databases, "unknown-journal")
        with (root / name).open("rb") as f:
            if f.read(16) == b"SQLite format 3\0":
                check(name in databases, "unverified-db")


@contextmanager
def _verified_copy(archive, scratch, key, policy, parent):
    with ExitStack() as stack:
        current = _Archive(stack, archive, key, policy, parent)
        # At most two plaintext copies in isolated scratch. The second is
        # first the restored tree, then a disposable SQLite + WAL copy.
        _check_space(scratch, 2 * current.logical)
        with tempfile.TemporaryDirectory(dir=scratch) as temp:
            root = Path(temp) / "restore"
            root.mkdir(mode=0o700)
            with tempfile.TemporaryFile(dir=scratch) as stream:
                for block, _ in current.records:
                    provider = current if block in current.blocks else parent
                    stream.write(provider.read(block))
                stream.seek(0)
                hashes = guard.unpack(stream, root)
            _check_space(scratch, current.logical)
            _check_databases(root, hashes, policy)
            dbs = guard.validate_data(root, scratch, hashes, policy)
            current.unchanged()
            if parent:
                parent.unchanged()
            yield root, dict(archiveSha256=current.sha, policySha256=guard.digest(guard.encoded(policy)),
                             baseArchiveSha256=parent.sha if parent else None,
                             files=len(hashes), databases=dbs,
                             logicalBytes=current.logical, archiveBytes=current.st.st_size,
                             reusedBytes=sum(n for h, n in current.records if h not in current.blocks),
                             switchAuthorized=False)
        current.unchanged()
        if parent:
            parent.unchanged()
        check(not any(scratch.iterdir()), "scratch-not-clean")


def _restore(archive, scratch, key, policy, parent):
    with _verified_copy(archive, scratch, key, policy, parent) as (_, measured):
        pass
    return dict(measured, scratchClean=True)


@contextmanager
def isolated_restore(archive, scratch, key, policy, *, base_archive=None, base_policy=None):
    """Expose a validated disposable copy for a separately authorized offline trial.

    Never mount this path into a live service. All clients must be fully stopped
    before leaving the context. No automatic import or application startup.
    """
    _requirements(policy, scratch, key, archive, base_archive, base_policy)
    with ExitStack() as stack:
        parent = _base(stack, base_archive, key, policy, base_policy)
        with _verified_copy(archive, scratch, key, policy, parent) as (root, _):
            yield root


def verify(archive, scratch, key, policy, *, base_archive=None, base_policy=None):
    _requirements(policy, scratch, key, archive, base_archive, base_policy)
    with ExitStack() as stack:
        parent = _base(stack, base_archive, key, policy, base_policy)
        return _restore(archive, scratch, key, policy, parent)


def create(source, archive, scratch, key, policy, *, base_archive=None, base_policy=None):
    """Only publish a new recovery point after a full successful restore."""
    _requirements(policy, scratch, key, archive, base_archive, base_policy)
    _binding(source, policy)
    for path in (archive, scratch, base_archive):
        if path is not None:
            check(source != path and source not in path.parents and path not in source.parents,
                  "source-overlap")
    check(not os.path.lexists(archive), "archive-exists")
    aad = _aad(policy)
    with ExitStack() as stack:
        parent = _base(stack, base_archive, key, policy, base_policy)
        records = []
        logical = 0
        stored = set(parent.blocks if parent else ())
        with tempfile.NamedTemporaryFile(dir=archive.parent, delete=False) as out:
            name = Path(out.name)
            stack.callback(name.unlink, missing_ok=True)
            out.write(MAGIC)

            def emit(data):
                nonlocal logical
                logical += len(data)
                check(logical <= guard.MAX_BYTES and len(records) < MAX_RECORDS
                      and 0 < len(data) <= guard.CHUNK, "record-limit")
                block = guard.digest(data)
                records.append([block, len(data)])
                if block not in stored:
                    _check_space(archive.parent, len(data) + OVERHEAD)
                    out.write(_encrypt(key, data, aad + bytes.fromhex(block)))
                    stored.add(block)

            first = guard.snapshot(source, emit)
            check(first == guard.snapshot(source, lambda _: None), "source-changed")
            index = _encrypt(key, guard.encoded(records), aad + b"index")
            check(len(index) <= INDEX_LIMIT and out.tell() + len(index) + 8 <= guard.MAX_BYTES,
                  "index-limit")
            _check_space(archive.parent, len(index) + 8)
            out.write(index)
            out.write(len(index).to_bytes(8, "big"))
            out.flush()
            os.fsync(out.fileno())
        measured = _restore(name, scratch, key, policy, parent)
        _binding(source, policy)
        os.link(name, archive, follow_symlinks=False)
        name.unlink()
        directory = os.open(archive.parent, guard.DIR)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
        return measured


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["create", "verify"])
    for flag in ("archive", "policy", "scratch", "source", "base-archive", "base-policy"):
        parser.add_argument("--" + flag, type=Path, required=flag in ("archive", "policy", "scratch"))
    parser.add_argument("--key-fd", type=int, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    try:
        base = guard.load(args.base_policy) if args.base_policy else None
        check((args.action == "create") == (args.source is not None), "wrong-source-option")
        params = [args.archive, args.scratch, guard.read_key(args.key_fd), guard.load(args.policy)]
        if args.source is not None:
            params.insert(0, args.source)
        result = (create if args.action == "create" else verify)(
            *params, base_archive=args.base_archive, base_policy=base)
        print(json.dumps(dict(result, result="LOCAL_RESTORE_VERIFIED", uat="NOT RUN")))
        return 0
    except Exception as exc:
        print(json.dumps(dict(result="BLOCKED", switchAuthorized=False, uat="NOT RUN",
                              reason=str(exc) if isinstance(exc, guard.Blocked) else "verification-failed")))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
