"""Controller-only contract tests. No sockets, Docker, or live keys."""
from pathlib import Path
import sys
import base64
import io
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import host as h


def policy():
    return dict(instance="a"*64, oldImage="b"*64, candidateImage="c"*64,
                mounts="d"*64, config="e"*64, target="f"*40, runId="test-run",
                epoch=42, timing=dict(stopGraceMs=45000, rollbackUpperMs=70000,
                                      marginMs=10000))


class FakeCompose:
    def __init__(self):
        self.actions = []
        self.now = dict(container="a"*64, image="b"*64, running=True)

    def current(self):
        return self.now.copy()

    def plan(self, image, grace):
        assert grace == 45

    def stop(self, old, grace):
        assert self.now == old and old["running"] and grace == 45
        self.actions.append("stop")
        self.now["running"] = False
        return {"drainAck": True}

    def start(self, image, grace):
        assert not self.now["running"] and grace == 45
        self.actions.append("start-" + image[0])
        self.now = dict(container="1"*64, image=image, running=True)


class FakeHooks:
    def __init__(self):
        self.ops = []
        self.fail = None
        self.ci = dict(repository="Forrest219/project-lucy", sha="f"*40,
                       main="f"*40, branch="main", event="push",
                       workflow=".github/workflows/lucy-ci.yml", status="completed",
                       scope="full", conclusion="success", historyClear=True, runId=100,
                       attempt=1, selected=sorted(h.FULL),
                       required=dict.fromkeys(h.FULL, "success"))

    def ask(self, op, **context):
        self.ops.append(op)
        if self.fail == op:
            self.fail = None
            raise h.Blocked(op)
        if op == "ci":
            return self.ci.copy()
        fields = {
            "attest": "approved exclusive knownState imageVerified cleanTarget noFreeze "
                      "noOutstanding trustedSource noManualStop currentClean accepted",
            "observe": "complete",
            "maintenance": "notice window capacity timeRemaining backupVerified "
                           "http mcp background gateway bypass observer recovery escrow",
            "recovery": "approved unique noOrphans writesClosed noManualStop knownState",
            "rollback": "writesClosed noBypass noNewWrites compatible recoveryVerified "
                        "noOrphans noUncleanStop approved",
            "effect": "unique locked noOrphans authorized writesClosed noBypass",
            "minimum": "healthy identity data permissions workbench connections mcp "
                       "reconnect gateway direct noUnexpectedErrors",
            "entry": "allOpen authorized restricted reconnect healthy"
        }
        return dict.fromkeys(fields[op].split(), True) | {"currentSha": "f"*40}


class ControllerContract(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.path = Path(scratch.name).resolve()
        self.e, self.h, self.p = FakeCompose(), FakeHooks(), policy()
        self.c = h.Controller(self.path, self.e, self.h)
        self.c.receipt_expiry = h.wall_ms() + 30000
        self.c.receipt_mono_expiry = 31000
        self.c.receipt_latest = 30000
        self.fence = Mock()
        self.fence.observe.return_value = {}
        for replace in (
            patch.dict(sys.modules, write_fence=SimpleNamespace(Fence=lambda *a, **k: self.fence)),
            patch.object(h.guard, "host_clock", return_value=("boot", 1000)),
            patch.object(h.guard, "create_anchor", return_value={"bootId": "boot",
                                                                "affectedMonoMs": 1000}),
            patch.object(self.c, "snapshot", side_effect=self.snapshot),
            patch.object(self.c, "barrier"),
            patch.object(self.c, "verify_archives"),
        ):
            replace.start()
            self.addCleanup(replace.stop)

    def snapshot(self, stage):
        if stage == "prestop":
            self.c.pre = self.p
        return self.p, {}

    def test_change_and_durable_order(self):
        self.assertEqual(self.c.run(self.p)["result"], "CHANGE")
        self.assertEqual(self.e.actions, ["stop", "start-c"])
        self.fence.reopen.assert_called_once()
        self.assertEqual(self.c.barrier.call_count, 2)
        journal = h.guard.load(self.c.state)
        phases = [e["phase"] for e in journal["events"]]
        for op in ("stop", "start", "snapshot"):
            self.assertLess(phases.index(op+"-intent"), phases.index(op+"-done"))
        self.assertEqual(len(journal["ci"]), 4)

    def test_same_no_effect_even_when_observing(self):
        self.p["candidateImage"] = self.p["oldImage"]
        self.assertEqual(self.c.run(self.p)["result"], "SAME")
        self.assertIn("observe", self.h.ops)
        self.assertFalse(self.e.actions)
        self.fence.fence.assert_not_called()

    def test_lease_contention(self):
        with self.c.lease():
            with self.assertRaises(BlockingIOError):
                h.Controller(self.path, FakeCompose(), self.h).run(self.p)
        self.assertFalse(self.c.state.exists())

    def test_wrong_identity_never_stops(self):
        self.e.now["container"] = "2"*64
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.assertFalse(self.e.actions)

    def test_ci_uncertain_or_stale(self):
        for key, bad in [("sha", "0"*40), ("main", "0"*40), ("branch", "test"),
                         ("workflow", "build.yml"), ("historyClear", False),
                         ("status", "in_progress"), ("conclusion", "failure"),
                         ("required", {"ci-required": "skipped"}), ("selected", [])]:
            with self.subTest(key=key), self.assertRaises(h.Blocked):
                h.check_ci(dict(self.h.ci, **{key: bad}), self.p["target"])

    def test_full_and_selected_job_coverage(self):
        for chosen in (h.DOCS, h.UI, h.RUNTIME, h.FULL):
            f = dict(self.h.ci, selected=sorted(chosen), required=dict.fromkeys(chosen, "success"))
            if chosen != h.FULL:
                with self.assertRaises(h.Blocked):
                    h.check_ci(f, self.p["target"])
                f["scope"] = "selected"
            h.check_ci(f, self.p["target"])
        for job in h.FULL:
            with self.subTest(missing=job), self.assertRaises(h.Blocked):
                jobs = h.FULL - {job}
                h.check_ci(dict(self.h.ci, selected=sorted(jobs),
                                required=dict.fromkeys(jobs,"success")), self.p["target"])

    def test_expired_dispatch_does_not_stop(self):
        self.c.receipt_expiry = 0
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.assertFalse(self.e.actions)

    def test_preflight_refusal(self):
        self.h.fail = "maintenance"
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.assertFalse(self.e.actions)
        self.fence.fence.assert_not_called()
        self.assertEqual(h.guard.load(self.c.state)["phase"], "BLOCKED")

    def test_budget(self):
        with patch.object(self.c, "budget", side_effect=[h.Blocked("expired"), 1000]):
            with self.assertRaises(h.Blocked):
                self.c.run(self.p)
        self.assertFalse(self.e.actions)

    def test_stopped_snapshot_failure(self):
        self.c.snapshot.side_effect = [self.snapshot("prestop"), h.Blocked("snapshot")]
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.assertEqual(self.e.actions, ["stop", "start-b"])
        self.assertEqual(h.guard.load(self.c.state)["phase"], "RED")

    def test_candidate_failure_rolls_back_once(self):
        self.h.fail = "minimum"
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.assertEqual(self.e.actions, ["stop", "start-c", "stop", "start-b"])
        self.assertTrue(h.guard.load(self.c.state)["recovered"])
        with self.assertRaises(h.Blocked):
            self.c.run(dict(self.p, epoch=43))
        self.assertEqual(self.e.actions.count("start-b"), 1)

    def test_ci_failure_prior_to_open(self):
        with patch.object(self.c, "ci", side_effect=[None, None, None, h.Blocked("ci")]):
            with self.assertRaises(h.Blocked):
                self.c.run(self.p)
        self.assertEqual(self.e.actions, ["stop", "start-c", "stop", "start-b"])

    def test_entry_failure_never_rolls_back(self):
        self.h.fail = "entry"
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.assertEqual(self.e.actions, ["stop", "start-c"])
        self.assertEqual(self.c.run(self.p, "reconcile")["result"], "ISOLATE-AND-ALERT")

    def test_lost_stop_ack_never_replays(self):
        def no_ack(old, grace):
            self.e.now["running"] = False
            raise TimeoutError()
        self.e.stop = no_ack
        with self.assertRaises(Exception):
            self.c.run(self.p)
        self.assertEqual(self.c.run(self.p, "reconcile")["result"], "ISOLATE-AND-ALERT")
        self.assertEqual(h.guard.load(self.c.state)["phase"], "stop-intent")
        self.fence.reopen.assert_not_called()
        self.assertFalse(self.e.actions)

    def test_interrupted_before_reopen_no_automatic_rollback(self):
        self.fence.reopen.side_effect = KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt):
            self.c.run(self.p)
        self.assertEqual(self.c.run(self.p, "reconcile")["result"], "ISOLATE-AND-ALERT")
        self.assertEqual(h.guard.load(self.c.state)["phase"], "open-intent")

    def test_ack_missing_never_starts(self):
        self.e.stop = Mock(return_value={"drainAck":False})
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.assertFalse(self.e.actions)
        self.assertEqual(h.guard.load(self.c.state)["phase"], "stop-intent")

    def test_durable_zero_instance_checkpoint_recovers_once(self):
        self.c.snapshot.side_effect = [self.snapshot("prestop"), KeyboardInterrupt()]
        with self.assertRaises(KeyboardInterrupt):
            self.c.run(self.p)
        self.assertEqual(self.e.actions, ["stop"])
        h.save(self.path / "backup-42-prestop.json", self.p)
        with patch.object(h.guard, "anchor_identity", return_value="bound"):
            state = h.guard.load(self.c.state)
            state["anchor"]["identity"] = "bound"
            h.save(self.c.state, state)
            self.assertEqual(self.c.run(self.p, "recover")["result"], "RECOVERED-FROZEN")
            with self.assertRaises(h.Blocked):
                self.c.run(self.p, "recover")
        self.assertEqual(self.e.actions, ["stop","start-b"])

    def test_refuses_incomplete_intent_recovery(self):
        self.e.start = Mock(side_effect=KeyboardInterrupt())
        with self.assertRaises(KeyboardInterrupt):
            self.c.run(self.p)
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "recover")
        self.e.start.assert_called_once()
        self.fence.reopen.assert_not_called()

    def test_snapshot_failure_without_safe_rollback(self):
        self.c.snapshot.side_effect = [self.snapshot("prestop"), h.Blocked("failed")]
        self.h.fail = "rollback"
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.assertEqual(self.e.actions, ["stop"])
        self.fence.reopen.assert_not_called()

    def test_policy_is_immutable(self):
        expected = h.encoded(self.p)
        self.c.run(self.p)
        self.assertEqual(expected, h.encoded(self.p))

    def test_wrong_boot_blocked(self):
        with patch.object(h.guard, "host_clock", return_value=("other", 2000)):
            with self.assertRaises(h.Blocked):
                self.c.run(self.p)
        self.assertFalse(self.e.actions)


class ObserverProof(unittest.TestCase):
    def test_signed_request_replay_rejected(self):
        fixture = Ed25519PrivateKey.generate()
        obs = h.Observer({}, fixture.public_key().public_bytes_raw())
        with patch.object(h.socket, "socket") as socket:
            connection = socket.return_value.__enter__.return_value
            def reply(_mode):
                request = h.json.loads(connection.sendall.call_args[0][0])
                now = h.wall_ms()
                body = {"request":h.digest(h.encoded(request)), "issued":now,
                        "expires":now + 5000, "ok":True, "facts":{"hello":True}}
                sig = fixture.sign(h.PREFIX + h.encoded(body))
                self.raw = h.encoded(dict(body=body,
                                 signature=base64.b64encode(sig).decode())) + b"\n"
                return io.BytesIO(self.raw)
            connection.makefile.side_effect = reply
            self.assertEqual(obs.ask("test"), {"hello":True})
            connection.makefile.side_effect = lambda mode: io.BytesIO(self.raw)
            with self.assertRaises(h.Blocked):
                obs.ask("test")


class ComposeContract(unittest.TestCase):
    def test_start_and_config_argv_are_fixed(self):
        p = policy()
        engine = h.Compose(p)
        base = {"name":"lucy","services":{"lucy":{"image":"original"}}}
        p["config"] = h.digest(h.encoded(base))
        image = "sha256:" + p["candidateImage"]
        overlay = {"services":{"lucy":{"image":image, "stop_grace_period":"45s"}}}
        info = [dict(Id=image, Os="linux", Architecture="amd64")]
        engine.command = Mock(side_effect=[h.json.dumps(info), h.json.dumps(base),
                                          h.json.dumps(dict(overlay, name="lucy")), ""])
        with patch.object(h,"trusted",side_effect=lambda x:x), patch.object(
                h.guard,"load",return_value=overlay):
            engine.start(p["candidateImage"],45)
        args = engine.command.call_args.args
        self.assertEqual(list(args[-8:]), ["up","-d","--no-deps","--no-build","--pull",
                                           "never","--force-recreate","lucy"])
        self.assertEqual(list(args[:len(engine.base)]),engine.base)
        self.assertIn("-p",args)

    def test_reject_foreign_image_before_command(self):
        engine = h.Compose(policy())
        engine.command = Mock()
        with self.assertRaises(h.Blocked):
            engine.start("f"*64,45)
        engine.command.assert_not_called()


if __name__ == "__main__":
    unittest.main()
