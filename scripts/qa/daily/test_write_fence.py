"""Isolated REQ-0327 checks. Never touches a deployment or firewall."""
import copy
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import write_fence as f
import restore_guard as g


class GateTest(unittest.TestCase):
    def setUp(self):
        # Keep AF_UNIX paths short on Darwin.
        base = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(base.cleanup)
        self.root = Path(base.name).resolve()
        self.i = "1" * 64
        self.now = 500
        clock = patch.object(g, "host_clock", side_effect=lambda: ("boot", self.now))
        clock.start()
        self.addCleanup(clock.stop)
        self.p = dict(instance=self.i, epoch=1, runId="test", oldImage="2"*64,
                      candidateImage="3"*64, mounts="4"*64, config="5"*64,
                      rehearsal="6"*64, timing={}, stage="prestop",
                      lockPath="unit-test", challenge="7"*64)
        self.anchor = dict(bootId="boot", affectedMonoMs=500, identity=g.anchor_identity(self.p))
        self.gate = f.Fence(self.root, self.i, self.probe)
        self.gate.initialize()
        for route in f.ROUTES:
            server = f.Broker(self.gate, route)
            self.addCleanup(server.server_close)
            thread = threading.Thread(target=server.serve_forever, args=(0.01,))
            thread.start()
            self.addCleanup(thread.join)
            self.addCleanup(server.shutdown)

    def probe(self, route, probe_id):
        return f.request(self.root, route, dict(op="probe", id=probe_id))["result"]

    def ticket(self, route):
        return f.request(self.root, route, dict(op="begin"))["ticket"]

    def close(self):
        self.gate.fence(self.p, self.anchor)

    def test_real_four_participant_admission_commit_and_reopen(self):
        live = sqlite3.connect(self.root / "fixture.db")
        self.addCleanup(live.close)
        live.execute("CREATE TABLE evidence(route TEXT)")
        for i, route in enumerate(f.ROUTES):
            token = self.ticket(route)
            self.assertTrue(g.valid_hash(token))
            live.execute("INSERT INTO evidence VALUES(?)", (route,))
            if i == 3:
                self.close()
                for incoming in f.ROUTES:
                    self.assertIsNone(self.ticket(incoming))
                with self.assertRaisesRegex(g.Blocked, "unresolved"):
                    self.gate.observe(self.p, self.anchor, wait_ms=0)
                with self.assertRaisesRegex(g.Blocked, "unresolved"):
                    self.gate.reopen(self.p)
            live.commit()
            f.request(self.root, route, dict(op="finish", ticket=token, state="committed"))
        self.assertEqual(live.execute("SELECT count(*) FROM evidence").fetchone()[0], 4)
        result = self.gate.observe(self.p, self.anchor)
        self.assertEqual(result["settledWatermark"], 4)
        self.assertEqual(result["inflightAtFence"], [g.digest(token.encode())])
        self.assertEqual(result["terminals"][0]["state"], "committed")
        self.assertEqual(set(result["coverage"]), set(f.ROUTES))
        self.assertEqual([x["route"] for x in result["probes"]], list(g.ROUTES))
        observer = f.Fence(self.root, self.i)
        observer.verify_observation(self.p, self.anchor, result)
        self.gate.reopen(self.p)
        for route in f.ROUTES:
            self.assertTrue(self.ticket(route))

    def test_aborted_write_joins_before_probes(self):
        token = self.ticket("background")
        self.close()
        t = threading.Timer(0.03, lambda: self.gate.settle("background", token, "aborted"))
        t.start()
        self.addCleanup(t.join)
        result = self.gate.observe(self.p, self.anchor)
        self.assertEqual(result["terminals"][0]["state"], "aborted")

    def test_false_success_and_missing_probe_never_close(self):
        for callback in [None, lambda *args: "accepted"]:
            self.gate.probe = callback
            with self.assertRaises(g.Blocked):
                self.close()
        self.assertTrue(self.ticket("gateway"))

    def test_silent_missing_mcp_after_close_stays_fenced(self):
        self.close()
        self.gate.probe = lambda r, k: "fenced" if r == "direct-mcp" else self.probe(r, k)
        with self.assertRaisesRegex(g.Blocked, "missing-probe"):
            self.gate.observe(self.p, self.anchor)
        self.assertIsNone(self.ticket("direct-http"))

    def test_probe_never_issues_a_write_ticket(self):
        with self.assertRaises(g.Blocked):
            f.request(self.root, "gateway", {"op": "probe", "id": None})
        self.close()
        snapshot = self.gate.observe(self.p, self.anchor, wait_ms=0)
        self.assertEqual(snapshot["inflightAtFence"], [])

    def test_read_requires_closed_policy_allowlist(self):
        self.assertEqual(f.request(self.root, "background", {"op": "read"}), {"read": True})
        self.close()
        self.assertEqual(f.request(self.root, "background", {"op": "read"}), {"read": False})
        self.assertEqual(self.ticket("background"), None)
        with self.gate._db() as db:
            self.assertEqual(db.execute("select count(*) from writes").fetchone()[0], 0)

    def test_duplicate_broker_does_not_remove_socket(self):
        with self.assertRaises(OSError):
            f.Broker(self.gate, "gateway")
        self.assertTrue(self.ticket("gateway"))

    def test_unsettled_persists_no_other_writer_can_supply_terminal(self):
        token = self.ticket("gateway")
        self.close()
        restarted = f.Fence(self.root, self.i)
        self.assertIsNone(restarted.admit("gateway"))
        with self.assertRaises(FileExistsError):
            restarted.initialize()
        for route, status in [("background", "committed"), ("gateway", "unknown")]:
            with self.assertRaises(g.Blocked):
                restarted.settle(route, token, status)
        restarted.settle("gateway", token, "aborted")
        with self.assertRaises(g.Blocked):
            restarted.settle("gateway", token, "committed")
        with self.assertRaises(g.Blocked):
            f.Fence(self.root, "a"*64).admit("gateway")

    def test_fresh_challenge_and_rechecks(self):
        self.close()
        a = self.gate.observe(self.p, self.anchor)
        p = dict(self.p, stage="stopped", challenge="8"*64)
        b = self.gate.observe(p, self.anchor)
        self.assertNotEqual(a["coverage"], b["coverage"])
        self.gate.verify_observation(p, self.anchor, b)
        forged = copy.deepcopy(b)
        forged["coverage"].pop("direct-mcp")
        for receipt in [forged, a, dict(b, lastWatermark=1), dict(b, lastWatermark=False)]:
            with self.assertRaises(g.Blocked):
                self.gate.verify_observation(p, self.anchor, receipt)
        self.now += 30_000
        with self.assertRaisesRegex(g.Blocked, "stale"):
            self.gate.verify_observation(p, self.anchor, b)

    def test_earlier_term_only_for_stopped_and_continuously_closed_gate(self):
        self.close()
        before = self.gate.observe(self.p, self.anchor)
        p = dict(self.p, stage="stopped", challenge="9"*64)
        self.now = 600
        later = self.gate.observe(p, self.anchor)
        self.now = 90_000
        self.gate.verify_observation(p, self.anchor, later, term_mono_ms=1100)
        for bad in [False, 599, 30_600, 99_000]:
            with self.assertRaises(g.Blocked):
                self.gate.verify_observation(p, self.anchor, later, term_mono_ms=bad)
        with self.assertRaises(g.Blocked):
            self.gate.verify_observation(self.p, self.anchor, before, term_mono_ms=1100)
        self.now = 180_500
        with self.assertRaises(g.Blocked):
            self.gate.verify_observation(p, self.anchor, later, term_mono_ms=1100)
        self.gate.reopen(self.p)
        self.now = 100_000
        with self.assertRaises(g.Blocked):
            self.gate.verify_observation(p, self.anchor, later, term_mono_ms=1100)

    def test_owner_epoch_and_replay(self):
        self.close()
        current = self.gate.observe(self.p, self.anchor)
        with self.assertRaises(g.Blocked):
            self.gate.reopen(dict(self.p, runId="other"))
        self.gate.reopen(self.p)
        with self.assertRaises(g.Blocked):
            self.gate.verify_observation(self.p, self.anchor, current)
        with self.assertRaises(g.Blocked):
            self.close()


class ReadAndMigrationTest(unittest.TestCase):
    def setUp(self):
        base = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(base.cleanup)
        self.root = Path(base.name).resolve()
        self.i = "a" * 64
        self.manifest = "b" * 64
        self.now = 500
        clock = patch.object(g, "host_clock", side_effect=lambda: ("boot", self.now))
        clock.start()
        self.addCleanup(clock.stop)
        self.allow = {
            "methodPaths": [{"method": "GET", "path": "/api/connections"}],
            "mcpMethods": ["initialize", "notifications/initialized", "ping", "tools/list"],
        }
        self.p = dict(instance=self.i, epoch=1, runId="test", oldImage="2"*64,
                      candidateImage="3"*64, mounts="4"*64, config="5"*64,
                      rehearsal="6"*64, timing={}, stage="prestop",
                      lockPath="unit-test", challenge="7"*64,
                      minimumReadAllowlist=self.allow,
                      requiredMigrationManifests=[self.manifest])
        self.anchor = dict(bootId="boot", affectedMonoMs=500, identity=g.anchor_identity(self.p))
        self.gate = f.Fence(self.root, self.i, self.probe)
        self.gate.initialize()
        for route in f.ROUTES:
            server = f.Broker(self.gate, route)
            self.addCleanup(server.server_close)
            thread = threading.Thread(target=server.serve_forever, args=(0.01,))
            thread.start()
            self.addCleanup(thread.join)
            self.addCleanup(server.shutdown)

    def close(self):
        self.gate.fence(self.p, self.anchor)

    def probe(self, route, probe_id):
        return f.request(self.root, route, dict(op="probe", id=probe_id))["result"]

    def begin_migration(self, manifest=None):
        return f.request(self.root, "background",
                         {"op": "migrate", "manifest": manifest or self.manifest})["lease"]

    def finish_migration(self, lease, state="completed"):
        return f.request(self.root, "background",
                         {"op": "migrate-finish", "lease": lease, "state": state,
                          "digest": self.manifest})

    def test_closed_gate_read_and_migration_lease_reopen(self):
        self.assertEqual(f.request(self.root, "background", {"op": "read"}), {"read": True})
        self.close()
        self.assertEqual(f.request(self.root, "gateway", {"op": "read"}), {"read": True})
        self.assertIsNone(self.begin_migration("c" * 64))
        with self.assertRaises(g.Blocked):
            f.request(self.root, "gateway", {"op": "migrate", "manifest": self.manifest})
        lease = self.begin_migration()
        self.assertTrue(g.valid_hash(lease))
        self.assertIsNone(self.begin_migration())
        with self.assertRaises(g.Blocked):
            f.request(self.root, "gateway",
                      {"op": "migrate-finish", "lease": lease, "state": "completed",
                       "digest": self.manifest})
        with self.assertRaises(g.Blocked):
            self.finish_migration("c" * 64)
        with self.assertRaisesRegex(g.Blocked, "unresolved-migration"):
            self.gate.reopen(self.p)
        self.assertEqual(self.finish_migration(lease), {"settled": True})
        self.gate.reopen(self.p)
        self.assertEqual(f.request(self.root, "gateway", {"op": "check"}), {"open": True})
        self.assertEqual(f.request(self.root, "gateway", {"op": "read"}), {"read": True})

    def test_failed_migration_blocks_reopen_until_retry_completes(self):
        self.close()
        first = self.begin_migration()
        self.finish_migration(first, "failed")
        with self.assertRaisesRegex(g.Blocked, "missing-migration"):
            self.gate.reopen(self.p)
        retry = self.begin_migration()
        self.assertTrue(g.valid_hash(retry))
        self.finish_migration(retry)
        self.gate.reopen(self.p)

    def test_reopen_rejects_policy_drift_and_boot_change(self):
        self.close()
        lease = self.begin_migration()
        self.finish_migration(lease)
        with self.assertRaises(g.Blocked):
            self.gate.reopen(dict(self.p, minimumReadAllowlist={
                "methodPaths": [], "mcpMethods": []}))
        with self.assertRaises(g.Blocked):
            self.gate.reopen(dict(self.p, requiredMigrationManifests=[]))
        with patch.object(g, "host_clock", return_value=("other", 600)):
            with self.assertRaises(g.Blocked):
                self.gate.migrate("background", self.manifest)

    def test_legacy_gate_schema_upgrades_in_place(self):
        base = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(base.cleanup)
        root = Path(base.name).resolve()
        db = sqlite3.connect(root / "admission.sqlite")
        db.execute("""CREATE TABLE gate(
            rowid INTEGER PRIMARY KEY CHECK(rowid=1), instance TEXT,
            epoch INTEGER, owner TEXT, boot TEXT, affected INTEGER,
            closed INTEGER, high INTEGER)""")
        db.execute("INSERT INTO gate VALUES(1,?,0,NULL,NULL,NULL,0,0)", (self.i,))
        db.execute("""CREATE TABLE writes(
            seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, route TEXT,
            cut INTEGER, state TEXT, terminal INTEGER)""")
        db.execute("CREATE INDEX active ON writes(state, cut)")
        db.execute("CREATE TABLE probes(id TEXT PRIMARY KEY, epoch INTEGER, route TEXT, result TEXT, at INTEGER)")
        db.commit()
        db.close()
        (root / "admission.sqlite").chmod(0o600)
        gate = f.Fence(root, self.i)
        self.assertTrue(gate.is_open())
        self.assertTrue(gate.read_allowed())
        self.assertIsNone(gate.migrate("background", self.manifest))
        with gate._db() as conn:
            columns = {row[1] for row in conn.execute("PRAGMA table_info(gate)")}
            self.assertIn("read_allowed", columns)
            self.assertIn("migration_manifests", columns)
            self.assertIsNotNone(conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='migrations'").fetchone())

    def test_legacy_closed_gate_cannot_reopen_with_unrecorded_policy_manifests(self):
        base = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(base.cleanup)
        root = Path(base.name).resolve()
        owner = g.anchor_identity(self.p)
        db = sqlite3.connect(root / "admission.sqlite")
        db.execute("""CREATE TABLE gate(
            rowid INTEGER PRIMARY KEY CHECK(rowid=1), instance TEXT,
            epoch INTEGER, owner TEXT, boot TEXT, affected INTEGER,
            closed INTEGER, high INTEGER)""")
        db.execute("INSERT INTO gate VALUES(1,?,1,?,'boot',500,1,0)",
                   (self.i, owner))
        db.execute("""CREATE TABLE writes(
            seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, route TEXT,
            cut INTEGER, state TEXT, terminal INTEGER)""")
        db.execute("CREATE INDEX active ON writes(state, cut)")
        db.execute("CREATE TABLE probes(id TEXT PRIMARY KEY, epoch INTEGER, route TEXT, result TEXT, at INTEGER)")
        db.commit()
        db.close()
        (root / "admission.sqlite").chmod(0o600)
        gate = f.Fence(root, self.i)
        with self.assertRaisesRegex(g.Blocked, "migration-policy-drift"):
            gate.reopen(self.p)


class StopTest(unittest.TestCase):
    def setUp(self):
        cid = "c"*64
        self.logs = ["[lucy] drain: begin pid=123 budget=20s",
                     "[process-drain] settled pid=123 inFlight=0",
                     "[lucy] drain: ack received",
                     "[lucy] webui-exit: pid=123 generation=000000001 status=0 "
                     "action=instance_stop parentSignal=TERM",
                     "[lucy] drain: lucy settled exit"]
        self.epoch = f._ns("2026-12-27T01:00:00.000000000Z")
        self.data = dict(container_id=cid, events=[
            dict(Type="container", Actor=dict(ID=cid, Attributes=dict(signal="15")),
                 Action="kill", timeNano=self.epoch + 1),
            dict(Type="container", Actor=dict(ID=cid, Attributes=dict(exitCode="143")),
                 Action="die", timeNano=self.epoch + 7*10**9)],
            inspect=dict(Id=cid, State=dict(Running=False, Status="exited", OOMKilled=False,
                         ExitCode=143, Error="", FinishedAt="2026-12-27T01:00:06.812Z"),
                         Config=dict(Labels={"com.docker.compose.service": "lucy"})),
            running_ids=[], begin_ns=self.epoch, end_ns=self.epoch+8*10**9)

    def verify(self, **changes):
        data = dict(self.data, **changes)
        lines = ["2026-12-27T01:00:0%d.000000001Z %s" % (i+1, line)
                 for i, line in enumerate(self.logs)]
        return f.verify_stop(logs=lines, **data)

    def test_child_settles_before_ack_sample(self):
        self.assertEqual(self.verify()["pid"], 123)
        self.logs[1], self.logs[2] = self.logs[2], self.logs[1]
        self.assertTrue(self.verify()["drainAck"])

    def test_stop_zero_is_not_evidence(self):
        for changes in [dict(events=[]), dict(running_ids=["stale"]),
                        dict(container_id="f"*64), dict(begin_ns=self.epoch+2),
                        dict(end_ns=self.epoch+41*10**9)]:
            with self.assertRaises(g.Blocked):
                self.verify(**changes)
        self.data["events"][0]["Actor"]["Attributes"]["signal"] = "9"
        with self.assertRaises(g.Blocked):
            self.verify()

    def test_forced_exit_deadline_pid_swap_and_missing_ack(self):
        for i, bad in [(3, self.logs[3].replace("status=0", "status=137")),
                       (2, "[lucy] drain: lucy exited before ack"),
                       (1, self.logs[1].replace("123", "234")),
                       (1, self.logs[1].replace("inFlight=0", "inFlight=2"))]:
            with patch.object(self, "logs", self.logs[:i]+[bad]+self.logs[i+1:]):
                with self.assertRaises(g.Blocked):
                    self.verify()
        for bad in ["[process-drain] deadline pid=123 inFlight=1",
                    "[lucy] drain: deadline reached; forcing lucy exit", self.logs[2]]:
            with patch.object(self, "logs", self.logs + [bad]):
                with self.assertRaises(g.Blocked):
                    self.verify()


if __name__ == "__main__":
    unittest.main()
