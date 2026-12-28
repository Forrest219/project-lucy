"""REQ-0327 synthetic recovery drill. No application or host access."""
import copy
import json
import os
from pathlib import Path
import shutil
import sqlite3
from contextlib import closing
import subprocess
import sys
import unittest
from unittest.mock import patch

from cryptography.exceptions import InvalidTag

import backup as b
import restore_guard as g
import test_restore_guard as fixture


class BackupDrill(unittest.TestCase):
    def setUp(self):
        self.fx = fixture.BindDrill()
        self.addCleanup(self.fx.doCleanups)
        self.fx.setUp()
        x = self.fx
        self.root = x.source
        self.archive = x.archive
        self.delta = x.base / "delta"
        self.policy = x.policy
        self.key = x.key
        self.scratch = x.scratch
        self.policy["snapshot"] = dict(frozen=True, encryptedScratch=True,
                                       device=x.source.stat().st_dev, inode=x.source.stat().st_ino)
        # Copy a complete live WAL fixture to a separate stable test root.
        # Only the local mount observation is replaced during these tests.
        self.snapshot = x.base / "snapshot"
        self.freeze()
        self.observer = patch.object(b, "check_frozen_mount")
        self.observer.start()
        self.addCleanup(self.observer.stop)

    def freeze(self):
        if self.snapshot.exists():
            shutil.rmtree(self.snapshot)
        shutil.copytree(self.root, self.snapshot)
        self.policy["sourcePathHash"] = g.digest(os.fsencode(self.snapshot))
        self.policy["snapshot"].update(device=self.snapshot.stat().st_dev,
                                       inode=self.snapshot.stat().st_ino)

    def seal(self):
        return b.create(self.snapshot, self.archive, self.scratch, self.key, self.policy)

    def final(self):
        before = self.seal()
        initial = copy.deepcopy(self.policy)
        self.fx.db.execute("INSERT INTO audit VALUES (2,'second')")
        self.fx.db.execute("UPDATE tasks SET state='done' WHERE id=3")
        self.fx.db.commit()
        self.fx.controls()
        self.policy.update(stage="stopped", challenge=os.urandom(32).hex(),
                           baseArchiveSha256=before["archiveSha256"])
        self.freeze()
        return dict(base_archive=self.archive, base_policy=initial)

    def test_reject_writable_source_without_mock(self):
        self.observer.stop()
        with self.assertRaisesRegex(g.Blocked, "read-only-snapshot"):
            self.seal()
        self.assertFalse(self.archive.exists())

    def test_missing_readonly_and_submount_alias(self):
        with patch.object(b.sys, "platform", "linux"), patch.object(os, "statvfs") as vfs:
            vfs.return_value.f_flag = 1
            self.observer.stop()
            dev = self.snapshot.stat().st_dev
            line = f"45 1 {os.major(dev)}:{os.minor(dev)} / {self.snapshot} ro"
            with patch.object(os, "ST_RDONLY", 1, create=True), patch.object(Path, "read_text") as mounts:
                mounts.return_value = line
                b.check_frozen_mount(self.snapshot)
                mounts.return_value = line + "\n46 1 123:456 / " + str(self.snapshot) + "/child ro"
                with self.assertRaisesRegex(g.Blocked, "nested-mount"):
                    b.check_frozen_mount(self.snapshot)
                mounts.return_value = line + "\n" + line[:-2] + "rw"
                with self.assertRaisesRegex(g.Blocked, "writable-alias"):
                    b.check_frozen_mount(self.snapshot)

    def test_prebackup_is_immutable_and_verifiable_without_source(self):
        expected = self.seal()
        self.assertFalse(expected["switchAuthorized"])
        self.assertEqual(expected["files"], 6)
        self.assertEqual(expected["databases"], 1)
        self.assertEqual(expected["reusedBytes"], 0)
        self.assertEqual(expected["archiveSha256"], g.digest(self.archive.read_bytes()))
        self.assertNotIn(b"SYNTHETIC", self.archive.read_bytes())
        self.assertNotIn(b"history.sqlite", self.archive.read_bytes())
        with self.assertRaisesRegex(g.Blocked, "archive-exists"):
            self.seal()
        shutil.rmtree(self.snapshot)
        self.assertEqual(expected, b.verify(self.archive, self.scratch, self.key, self.policy))
        self.assertFalse(list(self.scratch.iterdir()))

    def test_wal_only_final_changes_delete_and_incremental_dedup(self):
        big = self.snapshot / "keep.bin"
        data = os.urandom(3 * g.CHUNK)
        big.write_bytes(data)
        (self.root / big.name).write_bytes(data)
        (self.snapshot / "deleted").write_bytes(b"old")
        base = self.final()
        (self.snapshot / "new").write_bytes(b"new")
        state = self.snapshot / ".ktx-ui/history.sqlite"
        self.assertNotIn(b"second", state.read_bytes())
        self.assertIn(b"second", Path(str(state) + "-wal").read_bytes())
        before = g.snapshot(self.snapshot, lambda _: None)
        result = b.create(self.snapshot, self.delta, self.scratch, self.key, self.policy, **base)
        self.assertGreaterEqual(result["reusedBytes"], len(data))
        self.assertLess(result["archiveBytes"], g.CHUNK)
        self.assertEqual(result["files"], 8)
        self.assertEqual(before, g.snapshot(self.snapshot, lambda _: None))
        self.assertEqual(result, b.verify(self.delta, self.scratch, self.key, self.policy, **base))
        with self.assertRaisesRegex(g.Blocked, "base-binding"):
            b.verify(self.delta, self.scratch, self.key, self.policy)
        self.assertFalse(list(self.scratch.iterdir()))

    def test_sqlite_restored_read_and_write_only_on_disposable_directory(self):
        base = self.final()
        b.create(self.snapshot, self.delta, self.scratch, self.key, self.policy, **base)
        before = g.snapshot(self.snapshot, lambda _: None)
        with b.isolated_restore(self.delta, self.scratch, self.key, self.policy, **base) as restored:
            self.assertIn(self.scratch, restored.parents)
            with closing(sqlite3.connect(restored / ".ktx-ui/history.sqlite")) as db:
                self.assertEqual(db.execute("SELECT data FROM audit WHERE seq=2").fetchone(), ("second",))
                self.assertEqual(db.execute("SELECT state FROM tasks WHERE id=3").fetchone(), ("done",))
                db.execute("INSERT INTO audit VALUES (3,'disposable')")
                db.commit()
        self.assertFalse(restored.exists())
        self.assertEqual(before, g.snapshot(self.snapshot, lambda _: None))
        self.assertEqual(self.fx.db.execute("SELECT count(*) FROM audit").fetchone(), (2,))
        with self.assertRaisesRegex(RuntimeError, "trial-aborted"):
            with b.isolated_restore(self.delta, self.scratch, self.key, self.policy, **base):
                raise RuntimeError("trial-aborted")
        self.assertFalse(list(self.scratch.iterdir()))

    def test_unknown_database_extension_and_hardlink(self):
        alternate = self.snapshot / "history.dat"
        with closing(sqlite3.connect(alternate)) as db:
            db.execute("CREATE TABLE copy(x)")
            db.commit()
        with self.assertRaisesRegex(g.Blocked, "unverified-db"):
            self.seal()
        alternate.unlink()
        os.link(self.snapshot / "authorization.txt", alternate)
        with self.assertRaisesRegex(g.Blocked, "unsupported-entry"):
            self.seal()
        self.assertFalse(self.archive.exists())

    def test_reject_bad_key_epoch_and_tamper(self):
        self.seal()
        for policy, key in ((self.policy, os.urandom(32)), (dict(self.policy, epoch=30), self.key)):
            with self.assertRaises(InvalidTag):
                b.verify(self.archive, self.scratch, key, policy)
        raw = bytearray(self.archive.read_bytes())
        for pos in (len(b.MAGIC) + 20, -10):
            raw[pos] ^= 1
            self.archive.write_bytes(raw)
            with self.assertRaises(InvalidTag):
                b.verify(self.archive, self.scratch, self.key, self.policy)
            raw[pos] ^= 1
            self.assertFalse(list(self.scratch.iterdir()))

    def test_reject_tampered_base_and_bad_external_identity(self):
        base = self.final()
        external = self.policy["external"]
        self.policy["external"] = "f" * 64
        with self.assertRaisesRegex(g.Blocked, "base-binding"):
            b.create(self.snapshot, self.delta, self.scratch, self.key, self.policy, **base)
        self.policy["external"] = external
        raw = bytearray(self.archive.read_bytes())
        raw[len(b.MAGIC) + 18] ^= 1
        self.archive.write_bytes(raw)
        with self.assertRaisesRegex(g.Blocked, "wrong-base"):
            b.create(self.snapshot, self.delta, self.scratch, self.key, self.policy, **base)
        self.assertFalse(self.delta.exists())

    def test_controller_evidence_binding_requires_matching_archive(self):
        # Reuse only the synthetic observer from the original guard drill.
        # The controller still has to verify its independent host receipt.
        def prepare():
            self.freeze()
            return self.seal()
        with patch.object(self.fx, "backup", side_effect=prepare):
            self.fx.observe()
        self.fx.guard()
        with self.assertRaisesRegex(g.Blocked, "wrong-recovery-point"):
            self.fx.guard(archiveSha256="0" * 64)

    def test_decline_stale_chain_and_no_existing_target_for_outputs(self):
        base = self.final()
        for update in ({"challenge": base["base_policy"]["challenge"]},
                       {"instance": "e" * 64}, {"epoch": self.policy["epoch"] + 1}):
            with self.assertRaisesRegex(g.Blocked, "base-binding"):
                b.create(self.snapshot, self.delta, self.scratch, self.key,
                         dict(self.policy, **update), **base)
        (self.scratch / "retained").write_text("retained")
        with self.assertRaisesRegex(g.Blocked, "scratch-not-empty"):
            b.create(self.snapshot, self.delta, self.scratch, self.key, self.policy, **base)
        self.assertEqual((self.scratch / "retained").read_text(), "retained")

    def test_missing_wal_stale_controls_and_unverified_db_block_publication(self):
        base = self.final()
        wal = self.snapshot / ".ktx-ui/history.sqlite-wal"
        wal.unlink()
        with self.assertRaisesRegex(g.Blocked, "missing-wal"):
            b.create(self.snapshot, self.delta, self.scratch, self.key, self.policy, **base)
        self.freeze()
        self.policy["tables"]["audit"]["rows"] = 1
        with self.assertRaisesRegex(g.Blocked, "business-state"):
            b.create(self.snapshot, self.delta, self.scratch, self.key, self.policy, **base)
        self.fx.controls()
        (self.snapshot / "unlisted.db").write_bytes(b"other")
        with self.assertRaisesRegex(g.Blocked, "unverified-db"):
            b.create(self.snapshot, self.delta, self.scratch, self.key, self.policy, **base)
        self.assertFalse(self.delta.exists())
        self.assertFalse(list(self.scratch.iterdir()))

    def test_reject_wrong_identity_scratch_and_unsupported_dependency(self):
        with patch.object(b.cryptography, "__version__", "41.0.7"):
            with self.assertRaisesRegex(g.Blocked, "cryptography-version"):
                self.seal()
        self.policy["snapshot"]["encryptedScratch"] = False
        with self.assertRaisesRegex(g.Blocked, "snapshot-policy"):
            self.seal()
        self.policy["snapshot"]["encryptedScratch"] = True
        self.policy["snapshot"]["inode"] += 1
        with self.assertRaisesRegex(g.Blocked, "wrong-snapshot"):
            self.seal()
        self.assertFalse(self.archive.exists())

    def test_unstable_inventory_and_space(self):
        with patch.object(shutil, "disk_usage") as usage:
            usage.return_value.free = 1
            with self.assertRaisesRegex(g.Blocked, "backup-capacity"):
                self.seal()
        actual = g.snapshot
        calls = []
        def mutate(root, emit):
            if calls:
                (root / "added").write_bytes(b"new")
            calls.append(root)
            return actual(root, emit)
        with patch.object(g, "snapshot", side_effect=mutate):
            with self.assertRaisesRegex(g.Blocked, "source-changed"):
                self.seal()
        self.assertFalse(self.archive.exists())

    def test_cli_recovery_and_no_error_disclosure(self):
        self.seal()
        policy = self.fx.base / "policy"
        policy.write_bytes(g.encoded(self.policy))
        cmd = [sys.executable, "-B", b.__file__, "verify", "--archive", str(self.archive),
               "--policy", str(policy), "--scratch", str(self.scratch), "--key-fd", "0"]
        ok = subprocess.run(cmd, input=self.key, capture_output=True, check=True)
        self.assertEqual(json.loads(ok.stdout)["result"], "LOCAL_RESTORE_VERIFIED")
        fail = subprocess.run(cmd, input=os.urandom(32), capture_output=True)
        self.assertEqual(fail.returncode, 2)
        self.assertEqual(json.loads(fail.stdout)["result"], "BLOCKED")
        self.assertNotIn(os.fsencode(self.fx.base), fail.stdout + fail.stderr)


if __name__ == "__main__":
    unittest.main()
