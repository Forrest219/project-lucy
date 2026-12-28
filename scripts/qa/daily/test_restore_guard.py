"""Offline drill only. Run: python3 -B scripts/qa/daily/test_restore_guard.py -v"""
import copy
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import BytesIO, StringIO
from pathlib import Path
from unittest.mock import patch

from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import restore_guard as g


class Policy6BTest(unittest.TestCase):
    def test_committed_allowlist_and_manifest_match_protocol(self):
        here = Path(__file__).resolve().parent
        allow = json.loads((here / "read-allowlist.json").read_text())
        self.assertEqual(g.read_allowlist({"minimumReadAllowlist": allow}), allow)
        manifest = json.loads((here / "migration-manifest.json").read_text())
        self.assertEqual(g.digest("\n".join(manifest["steps"]).encode()), manifest["sha256"])

    def test_read_allowlist_and_migration_manifests_validation(self):
        policy = {
            "minimumReadAllowlist": {
                "methodPaths": [{"method": "GET", "path": "/api/connections"}],
                "mcpMethods": ["tools/list"],
            },
            "requiredMigrationManifests": ["b" * 64],
        }
        self.assertEqual(g.read_allowlist(policy)["methodPaths"],
                         [{"method": "GET", "path": "/api/connections"}])
        self.assertEqual(g.migration_manifests(policy), ["b" * 64])
        for bad in [
            {"methodPaths": [{"method": "DELETE", "path": "/x"}], "mcpMethods": []},
            {"methodPaths": [{"method": "GET", "path": "/x?a=1"}], "mcpMethods": []},
            {"methodPaths": [{"method": "GET", "path": "/x/../y"}], "mcpMethods": []},
            {"methodPaths": [{"method": "GET", "path": "/x/%2e%2e/y"}], "mcpMethods": []},
            {"methodPaths": [], "mcpMethods": ["tools/call"]},
            {"methodPaths": [], "mcpMethods": ["list"], "extra": 1},
        ]:
            with self.assertRaises(g.Blocked):
                g.read_allowlist({"minimumReadAllowlist": bad})
        for bad in (["notahash"], "b" * 64):
            with self.assertRaises(g.Blocked):
                g.migration_manifests({"requiredMigrationManifests": bad})

    def test_minimum_read_valid_requires_observations_within_allowlist(self):
        policy = {
            "minimumReadAllowlist": {
                "methodPaths": [{"method": "GET", "path": "/api/connections"}],
                "mcpMethods": ["tools/list"],
            }
        }
        good = [
            {"method": "GET", "path": "/api/connections"},
            {"method": "POST", "path": "/mcp", "mcpMethod": "tools/list"},
        ]
        self.assertTrue(g.minimum_read_valid(policy, {"minimumRead": good}))
        for facts in (
            {},
            {"minimumRead": []},
            {"minimumRead": [good[0]]},
            {"minimumRead": [{"method": "GET", "path": "/admin"}]},
            {"minimumRead": [{"method": "GET", "path": "/api/connections/../admin"}]},
            {"minimumRead": [{"method": "GET", "path": "/api/connections%2f..%2fadmin"}]},
            {"minimumRead": [{"method": "POST", "path": "/mcp", "mcpMethod": "tools/call"}]},
        ):
            self.assertFalse(g.minimum_read_valid(policy, facts))
        self.assertTrue(g.minimum_read_valid({}, {}))
        self.assertFalse(g.minimum_read_valid({}, {"minimumRead": good}))


class BindDrill(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.base = Path(work.name).resolve()
        self.source = self.base / "live"
        self.source.mkdir(mode=0o700)
        self.scratch = self.base / "scratch"
        self.scratch.mkdir(mode=0o700)
        self.archive = self.base / "sealed"
        self.key = os.urandom(32)
        self.signer = Ed25519PrivateKey.generate()
        self.public = self.signer.public_key().public_bytes_raw()
        self.bind = self.source / ".ktx-ui"
        self.bind.mkdir(mode=0o700)
        self.db = sqlite3.connect(self.bind / "history.sqlite")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA wal_autocheckpoint=0;
            CREATE TABLE audit (seq INTEGER PRIMARY KEY, data TEXT);
            CREATE TABLE tasks (id INTEGER PRIMARY KEY, state TEXT);
            INSERT INTO tasks VALUES (3, 'queued');
            INSERT INTO audit VALUES (1, 'SYNTHETIC_WAL_ONLY_VALUE');
        """)
        self.files = {}
        for kind in ("configuration", "authorization", "secretReferences"):
            data = ("SYNTHETIC_FILE_" + kind).encode()
            file = self.source / (kind + ".txt")
            file.write_bytes(data)
            file.chmod(0o600)
            self.files[kind] = {"path": file.name, "sha256": g.digest(data),
                                "ownerMode": g.meta(file.stat())}
        self.policy = {k: os.urandom(32).hex() for k in (
            "instance", "oldImage", "candidateImage", "mounts", "config",
            "external", "rehearsal", "challenge")}
        self.policy.update({"sourcePathHash": g.digest(os.fsencode(self.source)),
                            "runId": "synthetic", "epoch": 9, "stage": "prestop",
                            "files": self.files, "tables": {}})
        self.controls()
        self.lock = (self.base / "host.lock").open("xb")
        self.addCleanup(self.lock.close)
        os.fchmod(self.lock.fileno(), 0o600)
        g.fcntl.flock(self.lock, g.fcntl.LOCK_EX | g.fcntl.LOCK_NB)
        self.policy["lockPath"] = self.lock.name
        self.policy["timing"] = dict(rollbackUpperMs=90000, marginMs=10000,
                                     prestopRemainingMs=120000, stoppedRemainingMs=75000,
                                     stopGraceMs=45000)
        self.boot = "synthetic-boot"
        self.clock = patch.object(g, "host_clock", return_value=(self.boot, 10000))
        self.host = self.clock.start()
        self.addCleanup(self.clock.stop)
        g.create_anchor(self.policy, self.lock.fileno())
        self.host.return_value = self.boot, 21000

    def controls(self):
        for table, key in (("audit", "seq"), ("tasks", "id")):
            rows, checksum = g.table_summary(self.db, table, key)
            self.policy["tables"][table] = {
                "db": ".ktx-ui/history.sqlite", "name": table, "key": key,
                "rows": rows, "sha256": checksum}

    def backup(self):
        g.seal(self.source, self.archive, self.key, self.policy)
        return g.verify(self.archive, self.scratch, self.key, self.policy)

    def observe(self):
        # Exercise three independently connected writer paths. Hold a write
        # transaction at the fence, commit it, then try a real SQL write from
        # each fenced connection. No Lucy service or host barrier is involved.
        self.db.execute("INSERT INTO audit VALUES (2, 'settled')")
        pending = g.digest(b"transaction-2")
        clients = []
        for _ in g.ROUTES:
            client = sqlite3.connect(self.bind / "history.sqlite", timeout=0.01)
            clients.append(client)
            self.addCleanup(client.close)
        self.db.commit()
        # Exercise an actual SQLite write fence in this exclusive fixture.
        # This is NOT the host-side control for Lucy's HTTP or background jobs.
        self.db.execute("BEGIN IMMEDIATE")
        self.controls()
        probes = []
        watermark = self.db.execute("SELECT max(seq) FROM audit").fetchone()[0]
        for route, client in zip(g.ROUTES, clients):
            challenge = g.digest(g.encoded([self.policy["challenge"], self.policy["epoch"], route]))
            with self.assertRaisesRegex(sqlite3.OperationalError, "locked"):
                client.execute("INSERT INTO audit VALUES (3, ?)", (challenge,))
            client.rollback()
            probes.append(dict(id=challenge, route=route, result="fenced", dispatches=0, atMonoMs=10100))
        after = self.db.execute("SELECT max(seq) FROM audit").fetchone()[0]
        self.assertEqual(watermark, after)
        if self.policy["stage"] == "stopped":
            for client in clients:
                client.close()
            self.db.close()
        self.verified = self.backup()
        self.body = dict(
            policySha256=self.verified["policySha256"], archiveSha256=self.verified["archiveSha256"],
            affectedMonoMs=10000, issuedMonoMs=20000, bootId=self.boot,
            issuedAtMs=20000, expiresAtMs=40000, stopGraceMs=45000,
            stopArgv=["stop", "--timeout", "45", "lucy"],
            rollbackReserveMs=100000, candidateRemainingMs=125000,
            oldReadsCandidateState="verified", oldWritesCandidateState="verified",
            externalEffects="reversible", externalBefore=self.policy["external"],
            externalAfter=self.policy["external"], oldImageRestored=self.policy["oldImage"],
            restoreTrial=self.policy["rehearsal"], inflightAtFence=[pending],
            terminals=[dict(id=pending, state="committed", atMonoMs=10080)],
            probes=probes, settledWatermark=watermark, lastWatermark=after,
            writesAfterFence=[], openTransactions=[], admission="closed",
            instances=1, stopEvents=[], forcedStops=[], unexpectedExits=[])
        if self.policy["stage"] == "stopped":
            # Stop timing evidence deliberately simulated. This is not a
            # real container lifecycle or a valid physical-host qualification.
            events = ["term", "drain-ack", "settled-exit", "zero-instances", "snapshot-sealed"]
            self.body.update(instances=0, actualStopGraceMs=45000, unexpectedExits=[], forcedStops=[],
                             stopEvents=[dict(event=v, atMonoMs=11000 + i * 1000)
                                         for i, v in enumerate(events)])

    def signed(self, **changes):
        body = dict(self.body, **changes)
        sig = self.signer.sign(g.MAGIC + g.encoded(body))
        return dict(body=body, signature=g.base64.b64encode(sig).decode())

    def guard(self, **changes):
        g.check_receipt(self.policy, self.verified, self.signed(**changes), self.public, 21000, self.lock.fileno())

    def test_wal_only_history_ownership_and_no_changes(self):
        db = self.bind / "history.sqlite"
        self.assertNotIn(b"SYNTHETIC_WAL_ONLY_VALUE", db.read_bytes())
        self.assertIn(b"SYNTHETIC_WAL_ONLY_VALUE", Path(str(db)+"-wal").read_bytes())
        before = g.snapshot(self.source, lambda _: None)
        verified = self.backup()
        self.assertEqual(verified["databases"], 1)
        self.assertEqual(verified["files"], 6)
        self.assertEqual(before, g.snapshot(self.source, lambda _: None))
        self.assertNotIn(b"SYNTHETIC", self.archive.read_bytes())
        self.assertEqual(0o600, self.archive.stat().st_mode & 0o777)
        self.assertFalse(list(self.scratch.iterdir()))
        with self.assertRaises(FileExistsError):
            self.backup()

    def test_tamper_or_wrong_key_or_epoch_fails_before_restore(self):
        self.backup()
        with self.assertRaises(InvalidTag):
            g.verify(self.archive, self.scratch, os.urandom(32), self.policy)
        with self.assertRaises(InvalidTag):
            g.verify(self.archive, self.scratch, self.key, dict(self.policy, epoch=10))
        data = bytearray(self.archive.read_bytes())
        data[len(data)//2] ^= 1
        self.archive.write_bytes(data)
        with self.assertRaises(InvalidTag):
            g.verify(self.archive, self.scratch, self.key, self.policy)
        self.assertFalse(list(self.scratch.iterdir()))

    def test_wrong_source_or_unexpected_permission_drift(self):
        (self.source / "authorization.txt").chmod(0o644)
        with self.assertRaisesRegex(g.Blocked, "file-mismatch"):
            self.backup()
        self.policy["sourcePathHash"] = g.digest(b"unrelated")
        with self.assertRaisesRegex(g.Blocked, "source-binding"):
            self.backup()

    def test_path_escape_links_devices_and_source_overlap(self):
        for bad in ("../escape", "/escape", "a/../b", "a//b", "x\\y", ".", ""):
            payload = b"[1,1,448]\n" + g.encoded([bad, False, [1, 1, 384], 0]) + b"\n"
            with self.assertRaisesRegex(g.Blocked, "path"):
                g.unpack(BytesIO(payload), self.scratch)
        link = self.source / "external"
        link.symlink_to(self.base)
        with self.assertRaisesRegex(g.Blocked, "unsupported-entry"):
            self.backup()
        link.unlink()
        os.link(self.source/"configuration.txt", link)
        with self.assertRaisesRegex(g.Blocked, "unsupported-entry"):
            self.backup()
        link.unlink()
        os.mkfifo(link)
        with self.assertRaisesRegex(g.Blocked, "unsupported-entry"):
            self.backup()
        with self.assertRaisesRegex(g.Blocked, "source-overlap"):
            g.seal(self.source, self.source / "bad", self.key, self.policy)

    def test_changed_role_or_task_blocked_even_if_integrity_ok(self):
        self.db.execute("UPDATE tasks SET state='cancelled'")
        self.db.commit()
        with self.assertRaisesRegex(g.Blocked, "business-state"):
            self.backup()
        self.archive = self.base / "changed-role"
        (self.source / "authorization.txt").write_bytes(b"wrong")
        with self.assertRaisesRegex(g.Blocked, "file-mismatch"):
            self.backup()

    def test_missing_wal_is_not_a_valid_recovery_point(self):
        # Simulate a broken collector which dropped the WAL on BOTH scans.
        isolated = self.base / "copy"
        g.shutil.copytree(self.source, isolated)
        (isolated / ".ktx-ui/history.sqlite-wal").unlink()
        self.policy["sourcePathHash"] = g.digest(os.fsencode(isolated))
        g.seal(isolated, self.archive, self.key, self.policy)
        with self.assertRaisesRegex(g.Blocked, "missing-wal"):
            g.verify(self.archive, self.scratch, self.key, self.policy)

    def test_unstable_source_and_insufficient_scratch_never_pass(self):
        read = g.snapshot
        def mutate_between_scans(root, emit):
            measured = read(root, emit)
            (self.source / "drift").write_bytes(b"late write")
            return measured

        with patch.object(g, "snapshot", side_effect=mutate_between_scans):
            with self.assertRaisesRegex(g.Blocked, "source-changed"):
                self.backup()
        self.assertFalse(self.archive.exists())
        self.backup()
        with patch.object(g, "RESERVE", 2**63):
            with self.assertRaisesRegex(g.Blocked, "scratch-capacity"):
                g.verify(self.archive, self.scratch, self.key, self.policy)
        self.assertFalse(list(self.scratch.iterdir()))

    def test_orphan_scratch_is_quarantined_not_deleted(self):
        result = self.backup()
        self.assertTrue(result["scratchClean"])
        orphan = self.scratch / "unresolved"
        orphan.write_bytes(b"previous")
        with self.assertRaisesRegex(g.Blocked, "scratch-not-empty"):
            g.verify(self.archive, self.scratch, self.key, self.policy)
        self.assertEqual(orphan.read_bytes(), b"previous")

    def test_old_archive_cannot_overwrite_post_open_writes(self):
        self.backup()
        self.db.execute("INSERT INTO audit VALUES (2, 'new write')")
        self.db.commit()
        self.controls()
        with self.assertRaises(InvalidTag):
            g.verify(self.archive, self.scratch, self.key, self.policy)
        self.assertEqual(self.db.execute("SELECT count(*) FROM audit").fetchone(), (2,))

    def test_unresolved_write_bypass_expiry_wrong_instance(self):
        self.observe()
        self.guard()
        for change in (dict(terminals=[]), dict(openTransactions=["open"]),
                       dict(lastWatermark=3), dict(writesAfterFence=["late"]),
                       dict(admission="open"), dict(instances=2), dict(expiresAtMs=21000),
                       dict(rollbackReserveMs=200000), dict(externalAfter="unknown"),
                       dict(oldWritesCandidateState="unknown"), dict(externalEffects="unknown"),
                       dict(probes=self.body["probes"][:2]), dict(policySha256=g.digest(b"other")),
                       dict(archiveSha256=g.digest(b"substitute"))):
            with self.assertRaises(g.Blocked):
                self.guard(**change)
        invalid = copy.deepcopy(self.body["probes"])
        invalid[1]["dispatches"] = 1
        with self.assertRaisesRegex(g.Blocked, "bypass"):
            self.guard(probes=invalid)
        with self.assertRaises(InvalidSignature):
            g.check_receipt(self.policy, self.verified, self.signed(), os.urandom(32), 21000, self.lock.fileno())

    def test_controller_lock_and_independent_rehearsal_are_mandatory(self):
        with open(self.lock.name, "rb") as not_owner:
            with self.assertRaises(BlockingIOError):
                g.locked_record(self.policy, not_owner.fileno())
        for field, value in [("stopGraceMs", 44000), ("marginMs", 0), ("rollbackUpperMs", 0)]:
            modified = copy.deepcopy(self.policy)
            modified["timing"][field] = value
            with self.assertRaises(g.Blocked):
                g.validate_policy(modified)

    def test_maintenance_start_cannot_reset_even_with_new_signed_stage(self):
        self.observe()
        with self.assertRaises(FileExistsError):
            g.create_anchor(self.policy, self.lock.fileno())
        for delta in (dict(affectedMonoMs=10001), dict(bootId="other"), dict(issuedMonoMs=21001)):
            with self.assertRaisesRegex(g.Blocked, "maintenance-anchor"):
                self.guard(**delta)
        self.host.return_value = "other", 21000
        with self.assertRaisesRegex(g.Blocked, "maintenance-anchor"):
            self.guard()
        self.host.return_value = self.boot, 21000
        g.fcntl.flock(self.lock, g.fcntl.LOCK_UN)
        with self.assertRaisesRegex(g.Blocked, "lock-not-held"):
            self.guard()

    def test_expired_budget_cannot_be_extended_by_wall_clock(self):
        self.observe()
        self.host.return_value = self.boot, 70000
        self.guard(issuedMonoMs=70000, candidateRemainingMs=120000)
        self.host.return_value = self.boot, 70001
        with self.assertRaisesRegex(g.Blocked, "budget"):
            self.guard(issuedMonoMs=70001, candidateRemainingMs=120000)
        self.host.return_value = self.boot, 21000
        for delta in (dict(rollbackReserveMs=1), dict(rollbackReserveMs=99999),
                      dict(candidateRemainingMs=119999)):
            with self.assertRaisesRegex(g.Blocked, "budget"):
                self.guard(**delta)
        # The controller cannot lower the independently anchored rehearsal
        # bound even if a new archive and signature use the lowered policy.
        self.policy["timing"]["rollbackUpperMs"] = 1
        updated = g.digest(g.encoded(self.policy))
        self.verified["policySha256"] = updated
        with self.assertRaisesRegex(g.Blocked, "maintenance-anchor"):
            self.guard(policySha256=updated)

    def test_prestop_requires_explicit_grace_and_exact_plan(self):
        self.observe()
        for change in (dict(stopGraceMs=44999), dict(stopGraceMs=46000),
                       dict(stopArgv=["stop", "--timeout", "45", "other"])):
            with self.assertRaisesRegex(g.Blocked, "stop-grace"):
                self.guard(**change)
        del self.body["stopGraceMs"]
        with self.assertRaisesRegex(g.Blocked, "stop-grace"):
            self.guard()

    def test_stopped_requires_ack_zero_instances_and_clean_exit(self):
        self.policy["stage"] = "stopped"
        self.observe()
        self.guard()
        for change in (dict(stopEvents=self.body["stopEvents"][1:]), dict(instances=1),
                       dict(forcedStops=["kill"]), dict(unexpectedExits=["exit"]),
                       dict(stopGraceMs=10000), dict(actualStopGraceMs=44000),
                       dict(actualStopGraceMs=46000), dict(affectedMonoMs=11000)):
            with self.assertRaises(g.Blocked):
                self.guard(**change)

        self.host.return_value = self.boot, 37000
        events = copy.deepcopy(self.body["stopEvents"])
        for event in events[2:]:
            event["atMonoMs"] += 19000
        with self.assertRaisesRegex(g.Blocked, "unclean-stop"):
            self.guard(issuedMonoMs=37000, stopEvents=events)
        self.host.return_value = self.boot, 21000
        del self.body["actualStopGraceMs"]
        with self.assertRaisesRegex(g.Blocked, "unclean-stop"):
            self.guard()

    def test_signed_replay_and_privileged_override_cannot_authorize_switch(self):
        self.observe()
        envelope = self.signed()
        self.policy["challenge"] = os.urandom(32).hex()
        with self.assertRaisesRegex(g.Blocked, "wrong-recovery-point"):
            g.check_receipt(self.policy, self.verified, envelope, self.public, 21000, self.lock.fileno())
        envelope["body"]["issuedAtMs"] = 21000
        with self.assertRaises(InvalidSignature):
            g.check_receipt(self.policy, self.verified, envelope, self.public, 21000, self.lock.fileno())

    def test_cli_checks_signed_receipt_but_never_grants_switch(self):
        self.observe()
        policy = self.base / "policy.json"
        policy.write_bytes(g.encoded(self.policy))
        receipt = self.base / "receipt.json"
        offset = g.time.time_ns() // 1_000_000 - 20000
        for key in ("issuedAtMs", "expiresAtMs"):
            self.body[key] += offset
        receipt.write_bytes(g.encoded(self.signed()))
        with tempfile.TemporaryFile() as key, tempfile.TemporaryFile() as public:
            key.write(self.key)
            key.seek(0)
            public.write(self.public)
            public.seek(0)
            # Synthetic Linux boot clock only; run through the real CLI parser.
            argv = [g.__file__, "guard", "--policy", str(policy), "--archive", str(self.archive),
                    "--scratch", str(self.scratch), "--receipt", str(receipt),
                    "--key-fd", str(os.dup(key.fileno())), "--issuer-fd",
                    str(os.dup(public.fileno())), "--lock-fd", str(self.lock.fileno())]
            output = StringIO()
            old_umask = os.umask(0o077)
            try:
                with patch.object(sys, "argv", argv), redirect_stdout(output):
                    self.assertEqual(g.main(), 0)
            finally:
                os.umask(old_umask)
            result = json.loads(output.getvalue())
            self.assertEqual(result["result"], "EVIDENCE_CONSISTENT")
            self.assertFalse(result["switchAuthorized"])

    def test_cli_private_fd_and_no_sensitive_output(self):
        policy = self.base / "policy.json"
        policy.write_bytes(g.encoded(self.policy))
        with tempfile.TemporaryFile() as key:
            key.write(self.key)
            for action, opts, rc in (("seal", ["--source", self.source], 0),
                                     ("verify", ["--scratch", self.scratch], 0),
                                     ("guard", ["--scratch", self.scratch], 2)):
                key.seek(0)
                proc = subprocess.run([sys.executable, "-B", g.__file__, action, "--policy", policy,
                                       "--archive", self.archive, "--key-fd", str(key.fileno()), *opts],
                                      pass_fds=(key.fileno(),), capture_output=True, timeout=15)
                self.assertEqual(proc.returncode, rc)
                self.assertEqual(proc.stderr, b"")
                self.assertNotIn(b"SYNTHETIC", proc.stdout)
                self.assertNotIn(str(self.base).encode(), proc.stdout)
                result = json.loads(proc.stdout)
                self.assertFalse(result["switchAuthorized"])
                self.assertEqual(result["uat"], "NOT RUN")


if __name__ == "__main__":
    unittest.main()
