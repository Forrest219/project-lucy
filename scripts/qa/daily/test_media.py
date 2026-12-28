"""No live service. Real SQLite/WAL, encryption and recovery with fixture host identities."""
import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import backup
import media_preflight as media
import media_restore as recovery
import restore_guard as g
import test_backup as fixtures


class Planning(unittest.TestCase):
    def setUp(self):
        self.fs = dict(device=1, available=18307727360, inodes=50000, block=4096, readonly=False)
        self.total = dict(files=1352, directories=165, dataBytes=5176425484,
                          metadataBytes=136799, records=7781)

    def test_shared_disk_does_not_double_count_free_space(self):
        plan = media.capacity(self.total, self.fs, self.fs)
        self.assertEqual(plan["blockers"], ["shared-space"])
        self.assertEqual(plan["sharedShortfallBytes"], 2674870520)
        self.assertEqual(plan["sharedFsNeededBytes"], 20982597880)
        self.assertFalse(media.capacity(self.total, self.fs, dict(self.fs, device=2))["blockers"])

    def test_format_contract_and_projection(self):
        self.assertEqual((media.CHUNK, media.MAX_RECORDS, media.MAX_BYTES, media.RESERVE,
                          media.OVERHEAD, media.MAGIC_SIZE),
                         (g.CHUNK, backup.MAX_RECORDS, g.MAX_BYTES, g.RESERVE,
                          backup.OVERHEAD, len(backup.MAGIC)))
        measured = dict(scratchClean=True, switchAuthorized=False, archiveBytes=5100000000)
        estimate = media.project_after_baseline(self.total, self.fs, self.fs, measured, 0)
        self.assertEqual(estimate["conservativeBlockers"], ["shared-space"])
        self.assertFalse(estimate["switchAuthorized"])
        self.assertGreater(estimate["projectedDeltaBytes"], 0)
        self.assertEqual(estimate["additionalSharedFsBytes"],
                         estimate["additionalArchiveFsBytes"] + estimate["scratchFsNeededBytes"]
                         - g.RESERVE)
        with self.assertRaises(ValueError):
            media.project_after_baseline(self.total, self.fs, self.fs, measured, -1)

    def test_insufficient_inode_and_single_package_limit(self):
        fs = dict(self.fs, inodes=1, readonly=True)
        result = media.capacity(dict(self.total, dataBytes=g.MAX_BYTES), fs, fs)
        self.assertEqual(set(result["blockers"]),
                         {"archive-format-limit", "shared-space", "inodes", "read-only-destination"})

    def test_no_follow_and_exact_size(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        (root/"x").mkdir()
        (root/"x"/"sample").write_bytes(b"x"*(g.CHUNK+16))
        result = media.inventory(root)
        sizes = []
        g.snapshot(root, lambda chunk: sizes.append(len(chunk)))
        self.assertEqual(result["records"], len(sizes))
        self.assertEqual(result["metadataBytes"] + result["dataBytes"], sum(sizes))
        (root/"link").symlink_to(root/"x")
        with self.assertRaises(ValueError):
            media.inventory(root)

    def test_recovery_crypt_mount_and_alias(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        vol = Path(temp.name).resolve()
        scratch = vol / "scratch"
        scratch.mkdir(mode=0o700)
        with patch.object(media, "filesystem", return_value={"readonly": False}), \
                patch.object(media, "device_id", return_value="1:2"), \
                patch.object(Path, "read_bytes", return_value=b"CRYPT-LUKS2-demo") as tag, \
                patch.object(media, "mounts") as mounts:
            mounts.return_value = [("1:2", vol, False)]
            self.assertTrue(g.valid_hash(recovery.encrypted_mount(scratch)))
            mounts.return_value.append(("1:2", Path("/other"), True))
            with self.assertRaisesRegex(g.Blocked, "scratch-alias"):
                recovery.encrypted_mount(scratch)
            tag.return_value = b"LVM-demo"
            with self.assertRaisesRegex(g.Blocked, "scratch-encryption"):
                recovery.encrypted_mount(scratch)

    def test_reject_fake_readonly_bind_and_alias(self):
        snap, live = Path("/snapshot"), Path("/live")
        with patch.object(Path, "is_dir", return_value=True), \
                patch.object(Path, "resolve", return_value=snap), \
                patch.object(media, "filesystem", return_value={"readonly": True}), \
                patch.object(media, "device_id", return_value="1:2") as identifier, \
                patch.object(media, "mounts") as mounts:
            self.assertFalse(media.frozen(snap, live))
            identifier.side_effect = lambda p: "1:2" if p == snap else "1:3"
            mounts.return_value = [("1:2", snap, True), ("1:2", Path("/other"), False)]
            self.assertFalse(media.frozen(snap, live))
            mounts.return_value = [("1:2", snap, True)]
            self.assertTrue(media.frozen(snap, live))


class Recovery(unittest.TestCase):
    def setUp(self):
        self.fx = fixtures.BackupDrill()
        self.addCleanup(self.fx.doCleanups)
        self.fx.setUp()
        self.signer = Ed25519PrivateKey.generate()
        self.public = self.signer.public_key().public_bytes_raw()
        self.source, self.target = "a"*64, "b"*64
        self.policy = self.fx.policy

    def drill(self, archive, measured, **extra):
        job = dict(sourceHost=self.source, recoveryHost=self.target, scratchIdentity="c"*64,
                   policySha256=measured["policySha256"], archiveSha256=measured["archiveSha256"])
        with patch.object(recovery, "machine", return_value=self.target), \
                patch.object(recovery, "encrypted_mount", return_value="c"*64):
            return recovery.restore(self.policy, archive, self.fx.key, self.signer,
                                    job, self.fx.scratch, **extra)

    def check(self, receipt, digest, **changes):
        with patch.object(recovery, "machine", return_value=self.source):
            params = dict(envelope=receipt, policy=self.policy, archive_sha=digest,
                          verifier_public=self.public, expected_host=self.target,
                          now_ms=recovery.now_ms())
            params.update(changes)
            return recovery.verify_receipt(**params)

    def test_full_receipt_and_wrong_issuer_host_epoch_or_expiry(self):
        measured = self.fx.seal()
        digest = measured["archiveSha256"]
        receipt = self.drill(self.fx.archive, measured)
        self.assertTrue(self.check(receipt, digest)["scratchClean"])
        self.assertFalse(any(self.fx.scratch.iterdir()))
        for changes in (dict(expected_host=self.source), dict(archive_sha="0"*64),
                        dict(now_ms=receipt["body"]["expiresAtMs"]),
                        dict(policy=dict(self.policy, epoch=self.policy["epoch"]+1))):
            with self.assertRaises(g.Blocked):
                self.check(receipt, digest, **changes)
        bad = copy.deepcopy(receipt)
        bad["body"]["verificationMs"] += 1
        with self.assertRaises(InvalidSignature):
            self.check(bad, digest)
        with self.assertRaises(InvalidSignature):
            self.check(receipt, digest, verifier_public=self.fx.fx.public)

    def test_delta_and_tampered_base(self):
        base = self.fx.final()
        measured = backup.create(self.fx.snapshot, self.fx.delta, self.fx.scratch,
                                 self.fx.key, self.policy, **base)
        receipt = self.drill(self.fx.delta, measured, **base)
        self.assertEqual(self.check(receipt, measured["archiveSha256"])["baseArchiveSha256"],
                         self.policy["baseArchiveSha256"])
        with self.fx.archive.open("ab") as f:
            f.write(b"broken")
        with self.assertRaises(g.Blocked):
            self.drill(self.fx.delta, measured, **base)

    def test_same_machine_and_wrong_media_never_decrypt(self):
        measured = self.fx.seal()
        with patch.object(backup, "verify") as verify:
            self.target = self.source
            with self.assertRaisesRegex(g.Blocked, "independent-host"):
                self.drill(self.fx.archive, measured)
            self.target = "b"*64
            with patch.object(recovery, "machine", return_value=self.target), \
                    patch.object(recovery, "encrypted_mount", return_value="d"*64):
                job = dict(measured, sourceHost=self.source, recoveryHost=self.target,
                           scratchIdentity="c"*64)
                with self.assertRaisesRegex(g.Blocked, "scratch-identity"):
                    recovery.restore(self.policy, self.fx.archive, self.fx.key, self.signer,
                                     job, self.fx.scratch)
            verify.assert_not_called()


if __name__ == "__main__":
    unittest.main()
