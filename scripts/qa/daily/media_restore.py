"""Offline REQ-0327 verifier for an independently administered recovery host.

The receipt covers restored data only. Never starts Lucy, grants admission or
makes claims about application access, rollback compatibility or external DBs.
"""
import base64
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import sys
import time

HOME = Path("/opt/lucy-daily")
CONFIG = Path("/etc/lucy-daily")
WORK = Path("/var/lib/lucy-daily-recovery")
PREFIX = b"lucy-independent-restore-v1\n"
LIFETIME_MS = 300000

if __name__ == "__main__":
    if not sys.flags.isolated or Path(__file__).resolve() != HOME / "media_restore.py":
        sys.exit("BLOCKED: use installed offline verifier and isolated Python")

    sys.path.insert(0, str(HOME))

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
import backup
import restore_guard as g
import media_preflight as m


def machine():
    ident = Path("/etc/machine-id").read_bytes().strip()
    g.check(re.fullmatch(b"[0-9a-f]{32}", ident) and ident != b"0"*32, "machine")
    return g.digest(ident)


def encrypted_mount(scratch):
    """Concrete Linux profile for a directly mounted dm-crypt private volume."""
    g.private_dir(scratch.parent)
    g.private_dir(scratch)
    dev = m.device_id(scratch)
    tag = Path("/sys/dev/block", dev, "dm/uuid").read_bytes().strip()
    g.check(tag.startswith(b"CRYPT-") and not m.filesystem(scratch)["readonly"],
            "scratch-encryption")
    found = False
    for device, path, readonly in m.mounts():
        g.check(scratch not in path.parents, "scratch-submount")
        if device == dev:
            g.check(not found and path == scratch.parent and not readonly, "scratch-alias")
            found = True
    g.check(found, "scratch-mount")
    st = scratch.lstat()
    return g.digest(g.encoded([dev, st.st_ino, g.digest(tag)]))


def now_ms():
    return time.time_ns() // 1000000


def restore(policy, archive, key, signer, job, scratch, **base):
    """Use the separately held key. Snapshot paths in the policy are never opened."""
    g.validate_policy(policy)
    target = machine()
    source = job["sourceHost"]
    g.check(g.valid_hash(source) and target != source and target == job["recoveryHost"],
            "independent-host")
    g.check(job["policySha256"] == g.digest(g.encoded(policy)) and
            g.valid_hash(job["archiveSha256"]), "job-binding")
    g.check(signer.public_key().public_bytes_raw() != key and
            signer.private_bytes_raw() != key, "key-separation")
    media = encrypted_mount(scratch)
    g.check(job["scratchIdentity"] == media, "scratch-identity")
    start = time.monotonic_ns()
    result = backup.verify(archive, scratch, key, policy, **base)
    elapsed = (time.monotonic_ns() - start) // 1000000
    g.check(result["archiveSha256"] == job["archiveSha256"] and
            result["policySha256"] == job["policySha256"] and
            result["scratchClean"] is True and not any(scratch.iterdir()) and
            encrypted_mount(scratch) == media, "restore-verification")
    issued = now_ms()
    body = dict(result, result="OFFLINE_DATA_RESTORED", sourceHost=source,
                recoveryHost=target, issuedAtMs=issued, expiresAtMs=issued+LIFETIME_MS,
                verificationMs=elapsed, scratchIdentity=media)
    signature = signer.sign(PREFIX + g.encoded(body))
    return dict(body=body, signature=base64.b64encode(signature).decode("ascii"))


def verify_receipt(envelope, policy, archive_sha, verifier_public, expected_host, now_ms):
    """On the source host compare against independently pinned recovery identity."""
    g.validate_policy(policy)
    g.check(set(envelope) == {"body", "signature"}, "receipt")
    body = envelope["body"]
    Ed25519PublicKey.from_public_bytes(verifier_public).verify(
        base64.b64decode(envelope["signature"], validate=True), PREFIX + g.encoded(body))
    source = machine()
    g.check(g.valid_hash(expected_host) and source != expected_host and
            body["sourceHost"] == source and body["recoveryHost"] == expected_host,
            "verifier-host")
    g.check(type(now_ms) is int and type(body["issuedAtMs"]) is int and
            type(body["expiresAtMs"]) is int and
            body["issuedAtMs"] <= now_ms < body["expiresAtMs"] <= body["issuedAtMs"]+LIFETIME_MS,
            "receipt-expired")
    g.check(body["result"] == "OFFLINE_DATA_RESTORED" and body["scratchClean"] is True
            and body["switchAuthorized"] is False and g.valid_hash(body["scratchIdentity"])
            and body["policySha256"] == g.digest(g.encoded(policy))
            and body["baseArchiveSha256"] == policy.get("baseArchiveSha256")
            and g.valid_hash(archive_sha) and body["archiveSha256"] == archive_sha
            and type(body["verificationMs"]) is int and body["verificationMs"] >= 0
            and type(body["databases"]) is int and body["databases"] ==
            len({t["db"] for t in policy["tables"].values()}), "restore-receipt")
    return body


def config(name):
    path = CONFIG / name
    st = path.lstat()
    g.check(path.resolve(strict=True) == path and stat.S_ISREG(st.st_mode)
            and st.st_uid == os.geteuid() and st.st_nlink == 1 and not st.st_mode & 0o077,
            "private-file")
    return path


def run():
    g.check(sys.platform == "linux" and os.geteuid() == 0 and len(sys.argv) == 2,
            "recovery-host")
    os.umask(0o077)
    for folder in (HOME, CONFIG, WORK):
        g.private_dir(folder)
    scratch = WORK / "volume" / "scratch"
    if sys.argv[1] == "inspect":
        return dict(result="IDENTITY_ONLY", recoveryHost=machine(),
                    scratchIdentity=encrypted_mount(scratch), switchAuthorized=False)
    g.check(sys.argv[1] == "verify", "operation")
    # Exclusive offline verifier. The caller passes a fresh read-only FD
    # obtained from independent escrow, never from the source deployment.
    with os.fdopen(os.open(
            WORK / "lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600), "rb") as lock:
        held = os.fstat(lock.fileno())
        g.check(stat.S_ISREG(held.st_mode) and held.st_nlink == 1 and held.st_uid == os.geteuid()
                and not held.st_mode & 0o077, "lock")
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        job = g.load(config("media-restore.json"))
        policy = g.load(config("media-policy.json"))
        extra = {}
        if policy["stage"] == "stopped":
            extra.update(base_archive=WORK / "prestop", base_policy=g.load(config("media-base.json")))
        signer = Ed25519PrivateKey.from_private_bytes(config("recovery.key").read_bytes())
        g.check(signer.public_key().public_bytes_raw() == config("recovery.pub").read_bytes(),
                "issuer")
        g.check(fcntl.fcntl(3, fcntl.F_GETFL) & os.O_ACCMODE == os.O_RDONLY, "key-fd")
        return restore(policy, WORK / policy["stage"], g.read_key(3), signer, job, scratch, **extra)


if __name__ == "__main__":
    try:
        print(json.dumps(run()))
    except Exception:
        print(json.dumps(dict(result="BLOCKED", switchAuthorized=False, uat="NOT RUN")))
        raise SystemExit(2)
