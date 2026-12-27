"""Offline cross-module CR: paired telemetry + web receipts + leased scheduler."""
import csv
from datetime import datetime, timedelta
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import host
import monitor
import replay
import test_monitor
import test_scheduling
import verdict as v


def receipts(mode="SAME"):
    plan, *samples = test_monitor.fixture(61)
    paired = monitor.evaluate(plan, *samples)
    paired["change"] = mode == "CHANGE"
    scope = dict(runId="r1", attempt=1, sha=plan["sha"], generation="1")
    checks = [dict(id=k, focus=True, ready=True, visible=True, routeOK=True, pending=[],
                   domSha=plan["sha"], readyMs=365, apis=[dict(ms=22)]) for k in sorted(v.pages())]
    for key in sorted(v.AUDITS):
        _, hours, access = key.split(":")
        end = datetime(2026,12,27)
        start = end - timedelta(hours=int(hours))
        checks.append(dict(id=key, accessClass=access, traceSchema=1, ok=True, rows=50, total=59,
                           status=200, ms=77, hours="24" if hours=="13" else hours,
                           since=start.isoformat(timespec="milliseconds")+"Z",
                           until=end.isoformat(timespec="milliseconds")+"Z"))
    web = dict(scope, operatorDenied=True, verdict="PASS", completedPages=124, completedAudits=6, checks=checks,
               manifestHash=v.digest(v.MANIFEST.read_bytes()))
    b = dict(scope, result="PASS", firstFailure=False, severity="none", mode=mode,
             checksSha256="d"*64, sourceSha256="e"*64, workloadSha256="f"*64,
             startedMs=10000, finishedMs=70000, ciFailure=False, businessRecoveryMs=300000, **dict.fromkeys(v.REQUIRED, "PASS"))
    return (dict(scope, mode=mode, targetSha=scope["sha"], rounds=61, image=plan["image"],
                 candidate=plan["image"]),
            dict(complete=True, web=web, monitor=paired, business=b, generation="1"))


class Color(unittest.TestCase):
    def setUp(self):
        self.binding, self.f = receipts()

    def color(self, **kw):
        return v.verdict(self.binding, self.f, **({"ci":"full"}|kw))["color"]

    def test_four_colors(self):
        self.assertEqual(self.color(), "GREEN")
        self.assertEqual(self.color(ci="selected"), "YELLOW")
        self.assertEqual(self.color(frozen=True), "BLOCKED")
        self.assertEqual(self.color(ci="failed", frozen=True), "RED")
        self.f["business"]["firstFailure"] = True
        self.f["web"] = None
        self.assertEqual(self.color(), "RED")

    def test_no_splicing(self):
        self.f["web"]["attempt"] = True
        self.assertEqual(self.color(), "BLOCKED")
        self.f["monitor"]["generation"] = "2"
        self.assertEqual(self.color(), "RED")

    def test_maintenance(self):
        self.binding, self.f = receipts("CHANGE")
        m = self.f["monitor"]
        m.update(controlled=1, windows=[[3,4]])
        m["counts"].update({"200":365,"503":1})
        self.assertEqual(self.color(), "GREEN")
        self.f["business"]["businessRecoveryMs"] += 1
        self.assertEqual(self.color(), "RED")

    def test_missing_never_green(self):
        for key in ("mcpDenied", "mcpReconnect", "truth", "snapshot", "adminOverlap", "redaction"):
            del self.f["business"][key]
            self.assertEqual(self.color(), "BLOCKED")
            self.f["business"][key] = "PASS"
        self.f["monitor"]["matched"] -= 1
        self.assertEqual(self.color(), "BLOCKED")

    def test_web(self):
        rows = self.f["web"]["checks"]
        rows[0]["pending"] = ["opaque"]
        self.assertEqual(self.color(), "BLOCKED")
        rows[0]["readyMs"] = 20001
        self.assertEqual(self.color(), "RED")
        rows[0].update(readyMs=90, pending=[])
        rows[-1]["since"] = rows[-1]["until"]
        self.assertEqual(self.color(), "RED")

    def test_installed_controls(self):
        v.calibrate()

    def test_corrupt_history(self):
        result = replay.verify_controls()
        self.assertEqual(result["historicalVerdict"], "RED")
        self.assertEqual(result["matched"], 2760)
        root = replay.FIXTURES/"main-8443"
        with (root/"samples.csv").open() as f:
            rows = list(csv.DictReader(f))
        for bad in [rows[1:], rows[:2]+rows[1:], rows[:1]+rows[:1]+rows[2:]]:
            with self.assertRaises(ValueError):
                replay.segment(bad,920)
        with tempfile.TemporaryDirectory() as folder:
            d = Path(folder)/"main-8443"
            d.mkdir()
            (d/"SHA256SUMS").write_bytes((root/"SHA256SUMS").read_bytes()+b"\n")
            with self.assertRaises(ValueError):
                replay.verify_controls(Path(folder))

    def test_trend(self):
        rows = []
        for day in range(1,11):
            r = dict(trigger="timer", day="2026-12-%02d"%day, color="GREEN",
                     workloadSha256="a"*64, maxApiMs=1000 if day <= 7 else 1501)
            r["trend"] = v.trend(r, rows)
            rows.append(r)
        self.assertTrue(rows[-1]["trend"]["maxApiMs"]["sustained"])
        self.assertEqual(v.trend(dict(r,trigger="apply"),rows),{})


class Integration(unittest.TestCase):
    def setUp(self):
        gate = self.gate = test_scheduling.Gate()
        gate.setUp()
        self.addCleanup(gate.doCleanups)
        self.c, self.p, self.h = gate.c, gate.p, gate.base.h
        self.c.daily = True
        self.p.update(monitorRounds=61, candidateImage=self.p["oldImage"])
        gate.permit()
        self.ask = self.h.ask
        self.h.ask = self.reply
        self.pending = 0
        self.bad = False

    def reply(self, op, **ctx):
        if op != "observe":
            return self.ask(op, **ctx)
        if self.pending:
            self.pending -= 1
            return {"pending": True}
        _, facts = receipts(ctx["mode"])
        for key in ("web","monitor","business"):
            facts[key].update(runId=ctx["runId"], attempt=ctx["attempt"], sha=self.p["target"])
        for row in facts["web"]["checks"]:
            row.update(domSha=self.p["target"])
        begin = self.gate.now
        self.gate.now += 60000
        facts["monitor"].update(image=self.p["candidateImage"], startMs=begin, endMs=self.gate.now)
        facts["business"].update(startedMs=begin, finishedMs=self.gate.now)
        facts["business"]["firstFailure"] = self.bad
        facts["private"] = "do-not-persist"
        return facts

    def test_lease_promotion_and_freeze(self):
        self.pending = 1
        with patch.object(v.time, "sleep"):
            self.c.run(self.p)
        self.assertEqual(self.c.summary["color"],"GREEN")
        self.p.update(runId="r2",epoch=43)
        self.gate.permit(attempt=2)
        self.bad = True
        self.c.run(self.p)
        self.assertEqual(self.c.summary["color"],"RED")
        self.assertFalse(self.c.summary["promotion"])
        self.p.update(runId="r3",epoch=44)
        self.gate.permit(attempt=3)
        with self.assertRaisesRegex(host.Blocked,"daily-freeze"):
            self.c.run(self.p)
        self.assertEqual([r["color"] for r in v.history(self.c.root)],["GREEN","RED"])
        for f in (self.c.root/"runs").rglob("*"):
            if f.is_file():
                self.assertNotIn("do-not-persist",f.read_text())
        self.gate.unchanged()

    def test_ci_negative_receipt_is_red_and_never_admitted(self):
        self.h.ci.update(conclusion="failure")
        host.check_ci_evidence(self.h.ci, self.p["target"], True)
        with self.assertRaises(host.Blocked):
            self.c.run(self.p)
        self.assertEqual(self.c.summary["color"],"RED")
        self.gate.unchanged()

    def test_timer_round_trip(self):
        import watchdog
        self.gate.permit("timer")
        self.c.run(self.p, "timer")
        summary = self.c.summary
        validated = watchdog.check_run(self.c.report.directory, summary["day"])
        self.assertEqual(validated["color"], "GREEN")
        self.assertEqual(validated["mode"], "SAME")

    def test_no_green_without_observation(self):
        self.gate.permit()
        def truncate(op, **ctx):
            f = self.reply(op, **ctx)
            if op == "observe":
                f["monitor"]["endMs"] += 1000
            return f
        self.h.ask = truncate
        self.c.run(self.p)
        self.assertEqual(self.c.summary["color"], "BLOCKED")
        self.assertFalse(self.c.summary["promotion"])

    def test_readonly_no_promotion(self):
        self.gate.permit("readonly")
        self.c.run(self.p,"readonly")
        self.assertEqual(self.c.summary["color"],"BLOCKED")
        self.assertIsNone(self.c.summary["lastAccepted"])
        self.assertFalse(self.c.state.exists())
        self.gate.unchanged()

    def test_change_failure_never_rolls_back_open_writes(self):
        self.p.update(candidateImage="c"*64)
        self.gate.permit()
        self.bad = True
        self.c.run(self.p)
        self.assertEqual(self.c.summary["color"],"RED")
        self.assertEqual(self.gate.e.actions, ["stop","start-c"])
        phases = [e["phase"] for e in self.c.j["events"]]
        self.assertLess(phases.index("observing"), phases.index("CHANGE"))
