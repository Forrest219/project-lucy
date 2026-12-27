"""REQ-0327 read-only Linux recovery inventory. Stdlib only, safe over stdin.

Never opens customer files, lists paths in its output, changes mounts or signs
a permit. Capacity is a planning bound at the observed sizes, not a snapshot.
"""
from importlib import metadata
import json
import os
from pathlib import Path
import re
import stat
import sys

# Match backup.py and restore_guard.py, tested together in test_media.py.
CHUNK = 1024**2
MAX_BYTES = 16 * 1024**3
MAX_RECORDS = 180000
RESERVE = 256 * CHUNK
MAGIC_SIZE = len(b"LUCY-0327-blocks-v1\n")
OVERHEAD = 12 + 16
LIVE = Path("/home/ubuntu/lucy/customer-config")
STATE = Path("/var/lib/lucy-daily")
SCRATCH = STATE / "scratch"
SNAP = Path("/mnt/lucy-daily/prestop")
KEY = Path("/etc/lucy-daily/backup.key")


def size_json(value):
    return len(json.dumps(value, separators=(",", ":"), ensure_ascii=True).encode())


def inventory(source):
    """Keep only aggregate sizes, never filenames. Do not follow links."""
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | getattr(os, "O_NOATIME", 0)
    if not source.is_absolute() or source.resolve(strict=True) != source:
        raise ValueError
    total = dict(files=0, directories=0, dataBytes=0, records=1, metadataBytes=0)
    root = os.open(source, flags)

    def owner(st):
        return [st.st_uid, st.st_gid, stat.S_IMODE(st.st_mode)]

    def walk(fd, prefix):
        if hasattr(os, "listxattr") and os.listxattr(fd):
            raise ValueError
        with os.scandir(fd) as entries:
            for entry in entries:
                st = os.stat(entry.name, dir_fd=fd, follow_symlinks=False)
                name = prefix + entry.name
                folder = stat.S_ISDIR(st.st_mode)
                if (st.st_dev != top.st_dev or st.st_mode & 0o7000 or
                        (not folder and (not stat.S_ISREG(st.st_mode) or st.st_nlink != 1))
                        or len(name.encode()) > 4096 or "\\" in name or
                        any(ord(c) < 32 or ord(c) == 127 for c in name)):
                    raise ValueError
                size = 0 if folder else st.st_size
                total["records"] += 1 + (size + CHUNK - 1) // CHUNK
                total["metadataBytes"] += size_json([name, folder, owner(st), size]) + 1
                if total["records"] > MAX_RECORDS:
                    raise ValueError
                if folder:
                    total["directories"] += 1
                    child = os.open(entry.name, flags, dir_fd=fd)
                    try:
                        if not os.path.samestat(st, os.fstat(child)):
                            raise ValueError
                        walk(child, name + "/")
                    finally:
                        os.close(child)
                else:
                    if hasattr(os, "listxattr") and os.listxattr(
                            f"/proc/self/fd/{fd}/{entry.name}", follow_symlinks=False):
                        raise ValueError
                    total["files"] += 1
                    total["dataBytes"] += size

    try:
        top = os.fstat(root)
        if top.st_mode & 0o7000:
            raise ValueError
        total["metadataBytes"] = size_json(owner(top)) + 1
        walk(root, "")
        if not os.path.samestat(top, source.lstat()):
            raise ValueError
        return total
    finally:
        os.close(root)


def filesystem(path):
    """For missing target directories estimate capacity on their existing ancestor."""
    while not path.exists():
        if path == path.parent or path.is_symlink():
            raise ValueError
        path = path.parent
    if not path.is_dir() or path.resolve(strict=True) != path:
        raise ValueError
    info = os.statvfs(path)
    return dict(device=path.stat().st_dev, available=info.f_bavail * info.f_frsize,
                inodes=info.f_favail, block=max(info.f_frsize, info.f_bsize),
                readonly=bool(info.f_flag & os.ST_RDONLY))


def capacity(total, archive_fs, scratch_fs):
    """2 uncompressed archives plus simultaneous plaintext stream and restored tree."""
    logical = total["dataBytes"] + total["metadataBytes"]
    records = total["records"]
    index = 1 + records * (size_json(["0"*64, CHUNK]) + 1) + OVERHEAD
    archive = MAGIC_SIZE + 8 + index + logical + records * OVERHEAD
    entries = total["files"] + total["directories"] + 8
    scratch = 2 * logical + entries * scratch_fs["block"]
    shared = archive_fs["device"] == scratch_fs["device"]
    archives = 2 * archive + 8 * archive_fs["block"]
    combined = archives + scratch + RESERVE
    errors = []
    if (logical > MAX_BYTES or archive > MAX_BYTES or index > 16 * CHUNK or
            records > MAX_RECORDS):
        errors.append("archive-format-limit")
    if shared:
        if min(archive_fs["available"], scratch_fs["available"]) < combined:
            errors.append("shared-space")
    else:
        if archive_fs["available"] < archives + RESERVE:
            errors.append("archive-space")
        if scratch_fs["available"] < scratch + RESERVE:
            errors.append("scratch-space")
    if scratch_fs["inodes"] < entries + (8 if shared else 0) or archive_fs["inodes"] < 8:
        errors.append("inodes")
    if archive_fs["readonly"] or scratch_fs["readonly"]:
        errors.append("read-only-destination")
    return dict(logicalBytes=logical, oneArchiveUpperBytes=archive,
                archiveFsNeededBytes=archives + RESERVE, scratchFsNeededBytes=scratch + RESERVE,
                sharedFsNeededBytes=combined, sharedFs=shared,
                archiveFsFreeBytes=archive_fs["available"], scratchFsFreeBytes=scratch_fs["available"],
                sharedShortfallBytes=max(0, combined - min(archive_fs["available"],
                                                            scratch_fs["available"])) if shared else None,
                blockers=errors)


def project_after_baseline(final_sizes, archive_fs, scratch_fs, measured, changed_bytes):
    """Sensitivity estimate only. Free space must already exclude the sealed base.

    changed_bytes counts all newly stored plaintext, including metadata blocks.
    Charge the entire index and per-record overhead even for reused blocks.
    """
    plan = capacity(final_sizes, archive_fs, scratch_fs)
    logical = plan["logicalBytes"]
    if (measured["scratchClean"] is not True or measured["switchAuthorized"] is not False or
            type(measured["archiveBytes"]) is not int or measured["archiveBytes"] <= 0 or
            type(changed_bytes) is not int or not 0 <= changed_bytes <= logical):
        raise ValueError
    upper = plan["oneArchiveUpperBytes"]
    delta = upper - logical + changed_bytes
    archive_need = plan["archiveFsNeededBytes"] - 2 * upper + delta
    scratch_need = plan["scratchFsNeededBytes"]
    shared_need = archive_need + scratch_need - RESERVE
    return dict(result="ESTIMATE_ONLY", switchAuthorized=False,
                baselineBytesAlreadyAllocated=measured["archiveBytes"],
                changedPlaintextBytes=changed_bytes, projectedDeltaBytes=delta,
                additionalSharedFsBytes=shared_need, additionalArchiveFsBytes=archive_need,
                scratchFsNeededBytes=scratch_need,
                conservativeBlockers=plan["blockers"])


def mounts():
    for line in Path("/proc/self/mountinfo").read_text().splitlines():
        fields = line.split()
        dest = Path(re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), fields[4]))
        yield fields[2], dest, "ro" in fields[5].split(",")


def device_id(path):
    dev = path.stat().st_dev
    return f"{os.major(dev)}:{os.minor(dev)}"


def frozen(source, live):
    if (not source.is_dir() or source.resolve() != source or
            not filesystem(source)["readonly"] or device_id(source) == device_id(live)):
        return False
    found = False
    for dev, dest, ro in mounts():
        if source in dest.parents:
            return False
        if dev == device_id(source):
            if not ro:
                return False
            found |= dest == source or dest in source.parents
    return found


def private(path, key=False):
    if not path.exists() or path.resolve() != path:
        return False
    st = path.lstat()
    return (st.st_uid == os.geteuid() and not st.st_mode & 0o077 and
            (stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_size == 32
             if key else stat.S_ISDIR(st.st_mode)))


def inspect():
    if sys.platform != "linux":
        raise ValueError
    sizes = inventory(LIVE)
    plan = capacity(sizes, filesystem(STATE), filesystem(SCRATCH))
    rejected = plan["blockers"]
    if not private(STATE):
        rejected.append("archive-directory")
    if not private(SCRATCH) or any(SCRATCH.iterdir()):
        rejected.append("private-empty-scratch")
    if not private(KEY, key=True):
        rejected.append("backup-key-metadata")
    if not frozen(SNAP, LIVE):
        rejected.append("prestop-snapshot")
    if any(LIVE in dest.parents for _, dest, _ in mounts()):
        rejected.append("live-submount")
    try:
        version = metadata.version("cryptography")
        if int(version.split(".")[0]) < 42:
            rejected.append("cryptography-version")
    except metadata.PackageNotFoundError:
        version = None
        rejected.append("cryptography-missing")
    return dict(result="BLOCKED" if rejected else "INVENTORY_ONLY",
                switchAuthorized=False, uat="NOT RUN", inventory=sizes, capacity=plan,
                cryptography=version, liveReadOnly=filesystem(LIVE)["readonly"],
                unverified=["scratch-encryption", "key-escrow", "storage-freeze",
                            "external-consistency", "independent-restore", "runtime-budget"])


if __name__ == "__main__":
    try:
        result = inspect()
    except Exception:
        result = dict(result="BLOCKED", switchAuthorized=False, uat="NOT RUN",
                      reason="inventory-incomplete-or-unsupported")
    print(json.dumps(result, sort_keys=True))
    raise SystemExit(0 if result["result"] == "INVENTORY_ONLY" else 2)
