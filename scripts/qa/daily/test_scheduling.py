"""TQ-17/18 offline controller contracts. No site, timer installation or SSH."""
import copy
from datetime import datetime
import unittest
from unittest.mock import Mock, patch

import host as h
from scheduling import ColdBudget, Dispatch, SHANGHAI, STAGES
import test_host as tx


def sha(obj):
    return h.digest(h.encoded(obj))


class Gate(unittest.TestCase):
    def setUp(self):
        base = tx.ControllerContract()
        base.setUp()
        self.addCleanup(base.doCleanups)
        self.base, self.c, self.p, self.e = base, base.c, base.p, base.e
        self.p.update(rehearsal="9"*64)
        self.p["timing"].update(prestopRemainingMs=120000, stoppedRemainingMs=75000)
        self.now = int(datetime(2026, 12, 27, 2, 0, tzinfo=SHANGHAI).timestamp()*1000)
        self.controls = Mock()
        self.c.dispatch = Dispatch(lambda: copy.deepcopy(self.grant), lambda: self.now, self.controls)
        self.permit()
        self.profile = dict(bindDeltaBytes=1024, walBytes=512, sqliteVersion="3.42.0",
                            rowClass="large", missingIndexes=8, ktxReindex=True,
                            migrationsHash="1"*64, limitsHash="2"*64)
        self.cold = dict(isolated=True, emptyCache=True, profileSha256=sha(self.profile),
                         target=self.p["target"], image=self.p["candidateImage"],
                         rehearsal=self.p["rehearsal"], rollbackMeasuredMs=65000,
                         upperMs={k:[i*1000,(i+1)*1000] for i,k in enumerate(STAGES)})
        self.accepted, self.modes = True, []
        self.ask = base.h.ask
        base.h.ask = self.facts

    def permit(self, action="apply", **fields):
        self.grant = dict(runId=self.p["runId"], epoch=self.p["epoch"], attempt=1,
                          policySha256=sha(self.p), instance=self.p["instance"], action=action,
                          incident=None, enabled=True, timerEnabled=action=="timer",
                          startMs=self.now-1000, endMs=self.now+5400000)
        self.grant.update(fields)

    def correction(self):
        self.permit("correct", incident="INC1", proofSha256="8"*64,
                    target=self.p["target"], image=self.p["candidateImage"])

    def facts(self, op, **ctx):
        if op == "observe":
            self.modes.append(ctx["mode"])
        data = self.ask(op, **ctx)
        if op == "attest":
            data.update(profile=self.profile, cold=self.cold, incident=self.grant["incident"],
                        noFreeze=self.grant["incident"] is None, accepted=self.accepted,
                        correction=dict(self.grant, fixed=True, isolated=True, approved=True,
                                        reproduced=True))
            if self.e.now["image"] != self.p["candidateImage"]:
                data["currentSha"] = "2"*40
        return data

    def unchanged(self):
        self.assertEqual(self.e.actions, [])
        self.base.fence.fence.assert_not_called()
        self.base.fence.reopen.assert_not_called()

    def test_no_permission_no_site(self):
        self.e.current = Mock(side_effect=AssertionError)
        for bad in (dict(enabled=False), dict(endMs=self.now), dict(startMs=self.now+1),
                    dict(attempt=True), dict(incident="INC1"), dict(instance="1"*64),
                    dict(timerEnabled=True), dict(action="readonly")):
            self.permit(**bad)
            with self.subTest(bad=bad), self.assertRaises(h.Blocked):
                self.c.run(self.p)
        self.permit("timer")
        self.now += 60000
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "timer")
        self.controls.assert_not_called()
        self.assertFalse(self.base.h.ops)
        self.unchanged()

    def test_failed_controls_and_busy_lock_do_not_consume(self):
        self.controls.side_effect = h.Blocked("controls")
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.controls.side_effect = None
        with self.c.lease(), self.assertRaises(BlockingIOError):
            self.c.run(self.p)
        self.assertFalse(list(self.base.path.glob("dispatch-*")))
        self.unchanged()

    def test_readonly_success_replay_no_site(self):
        self.permit("readonly")
        self.assertFalse(self.c.run(self.p, "readonly")["promotable"])
        self.e.current = Mock(side_effect=AssertionError)
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "readonly")
        self.assertEqual(self.modes, ["READONLY"])
        self.assertEqual(self.base.h.ops, ["attest", "observe"])
        self.assertFalse(self.c.state.exists())
        self.unchanged()

    def test_readonly_no_repair(self):
        self.permit("readonly")
        h.save(self.c.state, dict(phase="stop-intent"))
        before = self.c.state.read_bytes()
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "readonly")
        self.assertEqual(before, self.c.state.read_bytes())
        self.assertFalse(self.base.h.ops)
        self.unchanged()

    def test_readonly_zero(self):
        self.e.now["running"] = False
        self.permit("readonly")
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "readonly")
        self.unchanged()

    def test_readonly_failure(self):
        self.base.h.fail = "observe"
        self.permit("readonly")
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "readonly")
        self.assertFalse(self.c.state.exists())
        self.unchanged()

    def test_readonly_pending_writes(self):
        self.permit("readonly")
        self.base.h.ask = lambda op, **ctx: dict(self.facts(op, **ctx), noOutstanding=False)
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "readonly")
        self.assertFalse(self.modes)
        self.unchanged()

    def test_diagnostic_timer_no_catchup(self):
        self.permit("timer", incident="INC1", diagnostics=True)
        self.assertFalse(self.c.run(self.p, "timer")["promotable"])
        self.permit("timer")
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "timer")
        self.assertEqual(self.modes, ["DIAGNOSTIC"])
        self.unchanged()

    def test_same_manual_and_reverify_scheduled(self):
        self.p["candidateImage"] = self.p["oldImage"]
        self.permit()
        self.assertEqual(self.c.run(self.p)["result"], "SAME")
        self.p.update(epoch=43, runId="next")
        self.accepted = False
        self.permit("timer")
        self.assertEqual(self.c.run(self.p, "timer")["result"], "REVERIFY")
        self.assertEqual(self.modes, ["SAME", "REVERIFY"])
        self.unchanged()

    def test_change_no_timer(self):
        self.assertEqual(self.c.run(self.p)["result"], "CHANGE")
        self.assertEqual(self.e.actions, ["stop", "start-c"])
        self.assertEqual(self.modes, ["CHANGE"])
        self.assertFalse(list(self.base.path.glob("dispatch-timer*")))
        self.assertEqual(self.c.j["coldSha256"], sha(self.cold))
        self.controls.assert_called_once()

    def test_post_open_failure_no_rollback(self):
        self.base.h.fail = "observe"
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.assertEqual(self.e.actions, ["stop", "start-c"])
        self.assertTrue(h.guard.load(self.c.state)["opened"])
        self.assertNotIn("rollback", self.base.h.ops)

    def test_revoke_after_preparation(self):
        def ask(op, **ctx):
            f = self.facts(op, **ctx)
            if op == "maintenance":
                self.grant["enabled"] = False
            return f
        self.base.h.ask = ask
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.unchanged()

    def test_correct_once(self):
        self.correction()
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "timer")
        self.assertEqual(self.c.run(self.p, "correct")["result"], "CHANGE")
        self.assertEqual(self.base.h.ops.count("attest"), 2)
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "correct")
        self.assertEqual(self.e.actions, ["stop", "start-c"])

    def test_main_drift_and_old_proof(self):
        self.correction()
        self.p["target"] = "2"*40
        self.grant["policySha256"] = sha(self.p)
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "correct")
        self.assertFalse(self.base.h.ops)
        self.unchanged()

    def test_proof_drift(self):
        self.correction()
        def ask(op, **ctx):
            f = self.facts(op, **ctx)
            if op == "attest" and "maintenance" in self.base.h.ops:
                f["correction"]["image"] = "3"*64
            return f
        self.base.h.ask = ask
        with self.assertRaises(h.Blocked):
            self.c.run(self.p, "correct")
        self.unchanged()

    def test_recovery_requires_original_intent(self):
        self.c.snapshot.side_effect = [self.base.snapshot("prestop"), KeyboardInterrupt()]
        with self.assertRaises(KeyboardInterrupt):
            self.c.run(self.p)
        state = h.guard.load(self.c.state)
        state["anchor"]["identity"] = "bound"
        h.save(self.c.state, state)
        h.save(self.base.path / "backup-42-prestop.json", self.p)
        self.permit("recover", originalGrantSha256=state["grantSha256"])
        with patch.object(h.guard, "anchor_identity", return_value="bound"):
            self.assertEqual(self.c.run(self.p, "recover")["result"], "RECOVERED-FROZEN")
        self.assertEqual(self.e.actions, ["stop", "start-b"])
        self.controls.assert_called_once()

    def test_late_impact(self):
        self.now += 55*60000 + 1
        with self.assertRaises(h.Blocked):
            self.c.run(self.p)
        self.unchanged()

    def budget(self):
        return ColdBudget(self.p, dict(profile=self.profile, cold=self.cold))

    def test_first_indexes_serial_rejected(self):
        spans = self.cold["upperMs"]
        spans["indexes"][1] = spans["indexes"][0] + 198598
        spans["minimum"], spans["open"] = [203598,204598], [204598,205598]
        with self.assertRaisesRegex(h.Blocked, "cold-abort-line"):
            self.c.run(self.p)
        self.c.snapshot.assert_not_called()
        self.unchanged()

    def test_no_warm_substitution(self):
        for bad in (dict(emptyCache=False), dict(isolated=False),
                    dict(rollbackMeasuredMs=70001), dict(profileSha256="1"*64)):
            with self.subTest(bad=bad), self.assertRaises(h.Blocked):
                ColdBudget(self.p, dict(profile=self.profile, cold=dict(self.cold, **bad)))
        self.cold["upperMs"]["indexes"] = [5000,5000]
        with self.assertRaises(h.Blocked):
            self.budget()
        self.profile["missingIndexes"] = 0
        self.cold["profileSha256"] = sha(self.profile)
        self.budget()

    def test_parallel_not_double_counted(self):
        s = self.cold["upperMs"]
        for k in ("indexes","ktx","webui","mcp"):
            s[k] = [5000,150000]
        s["minimum"], s["open"] = [150000,160000], [160000,300000]
        self.budget()
        s["open"][1] += 1
        with self.assertRaisesRegex(h.Blocked, "cold-recovery"):
            self.budget()

    def test_abort_boundaries(self):
        for reserve, line in ((90000,180000), (140000,140000)):
            self.p["timing"].update(rollbackUpperMs=reserve, marginMs=20000)
            b = self.budget()
            self.assertEqual(b.abort, line)
            b.check("open", line-1)
            with self.assertRaises(h.Blocked):
                b.check("open", line)
            with self.assertRaises(h.Blocked):
                b.check("startup", line-1)


if __name__ == "__main__":
    unittest.main()
