"""Local-only, synthetic mirror contracts for TQ-14/16/17."""
from datetime import date, datetime, time, timedelta
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

import watchdog as w


def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data) + "\n")


def stamp(day, hour, minute):
    return int(datetime.combine(day, time(hour, minute), w.SHANGHAI).timestamp()*1000)


class ExternalWatch(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        self.mirror, self.state = root/"mirror", root/"state"
        self.days = [date(2026,12,27)+timedelta(days=i) for i in range(7)]
        self.enabled = {d.isoformat(): "v0.5" for d in self.days}
        self.day = self.days[0]

    def inspect(self, offset=0):
        return w.inspect(self.mirror, self.state, self.enabled, self.day.isoformat(),
                         stamp(self.day, 3, 35)+offset)

    def heartbeat(self, age=0):
        day = self.day.isoformat()
        put(self.mirror/"heartbeats"/(day+".json"),
            dict(day=day, atMs=stamp(self.day, 3, 35)-age))

    def report(self, run=None, trigger="timer", mode="SAME", color="GREEN",
               version="v0.5", done=True, **changes):
        day = self.day.isoformat()
        run = run or "auto-"+day
        root = self.mirror/"runs"/day/run
        start = dict(day=day, trigger=trigger, attempt=1, runId=run,
                     startedMs=stamp(self.day, 2, 0), schemaVersion=5, contractVersion=version)
        put(root/"intent.jsonl", start)
        if done:
            checks = dict(failures=[], missing=[], warnings=[], pages=124,
                          audits=6, receiptSha256="a"*64)
            summary = dict(start, **checks, color=color, mode=mode, endedMs=stamp(self.day, 3, 30))
            summary.update(changes)
            put(root/"checks.jsonl", checks)
            put(root/"summary.json", summary)
            (root/"report.md").write_text("local test\n")
            (root/"SHA256SUMS").write_text("".join(
                w.sha256((root/name).read_bytes()).hexdigest()+"  "+name+"\n" for name in w.FILES))
        return root

    def test_disabled_and_early_do_nothing(self):
        self.assertEqual(self.inspect(-1)["status"], "WAITING")
        self.enabled.clear()
        self.assertEqual(self.inspect()["status"], "DISABLED")
        self.assertFalse(self.mirror.exists() or self.state.exists())

    def test_offline_is_not_a_confirmed_miss(self):
        self.assertEqual(self.inspect()["issues"], ["OFFLINE"])
        self.heartbeat(w.HEARTBEAT_MS+1)
        self.assertEqual(self.inspect()["issues"], ["OFFLINE"])
        self.heartbeat(-100)
        self.assertEqual(self.inspect()["issues"], ["OFFLINE"])
        self.heartbeat(w.HEARTBEAT_MS)
        self.assertEqual(self.inspect()["issues"], ["MISSING"])

    def test_missing_unfinished_late_history(self):
        self.heartbeat()
        first = self.inspect()
        self.assertEqual(first["issues"], ["MISSING"])
        self.report(done=False)
        second = self.inspect(1)
        self.assertEqual(second["issues"], ["UNFINALIZED"])
        self.report()
        late = self.inspect(2)
        self.assertEqual(late["status"], "LATE")
        self.assertEqual(late["previousId"], second["id"])
        self.assertEqual(late["firstAlertId"], first["id"])
        self.assertEqual(late["week"]["greenDays"], 0)
        db = sqlite3.connect(self.state/"receipts.sqlite")
        self.addCleanup(db.close)
        records = list(db.execute("SELECT payload FROM receipts ORDER BY id"))
        self.assertEqual(len(records), 3)
        self.assertEqual(json.loads(records[0][0])["issues"], ["MISSING"])

    def test_manual_does_not_replace_timer(self):
        self.heartbeat()
        self.report("manual", trigger="apply")
        self.assertEqual(self.inspect()["issues"], ["MISSING"])
        self.report(color="RED")
        self.assertEqual(self.inspect()["issues"], ["RED"])
        self.report("rerun")
        self.assertEqual(self.inspect()["issues"], ["DUPLICATE"])

    def test_stale_report_and_first_inspection_next_day(self):
        self.report()
        self.day = self.days[1]
        self.heartbeat()
        self.assertEqual(self.inspect()["issues"], ["MISSING"])
        previous = w.inspect(self.mirror, self.state, self.enabled, self.days[0].isoformat(),
                             stamp(self.day, 3, 35))
        self.assertEqual(previous["issues"], ["MISSED_INSPECTION"])

    def test_integrity_and_identity(self):
        self.heartbeat()
        root = self.report()
        (root/"checks.jsonl").write_text("sensitive-raw-data")
        self.assertEqual(self.inspect()["issues"], ["UNFINALIZED"])
        self.assertNotIn(b"sensitive-raw-data", (self.state/"receipts.sqlite").read_bytes())
        self.report(attempt=True)
        self.assertEqual(self.inspect()["issues"], ["UNFINALIZED"])
        self.report(pages=123)
        self.assertEqual(self.inspect()["issues"], ["UNFINALIZED"])
        self.report(mode="DIAGNOSTIC")
        self.assertEqual(self.inspect()["issues"], ["UNFINALIZED"])
        self.report(mode="PREFLIGHT", color="BLOCKED")
        self.assertEqual(self.inspect()["issues"], ["BLOCKED"])

    def test_mutation_after_final_prohibited(self):
        self.heartbeat()
        self.report()
        first = self.inspect()
        self.report(mode="REVERIFY")
        self.assertEqual(self.inspect()["issues"], ["REPLACED"])
        self.assertEqual(first["status"], "RECEIVED")

    def test_read_only_and_symlink(self):
        self.heartbeat()
        root = self.report()
        before = {p:p.read_bytes() for p in root.iterdir()}
        self.inspect()
        self.assertEqual(before, {p:p.read_bytes() for p in root.iterdir()})
        alias = root/"report.md"
        alias.rename(root/"archive")
        alias.symlink_to(root/"archive")
        self.assertEqual(self.inspect()["issues"], ["UNFINALIZED"])
        self.state = self.mirror/"state"
        with self.assertRaises(ValueError):
            self.inspect()
        self.assertFalse(self.state.exists())

    def test_seven_distinct_days_not_attempts(self):
        for idx, day in enumerate(self.days):
            self.day = day
            self.heartbeat()
            self.report(mode="CHANGE" if idx == 0 else "SAME")
            self.inspect()
            row = self.inspect(2)
            self.assertEqual(row["week"]["greenDays"], idx+1)
            self.assertEqual(row["week"]["consecutiveGreen"], idx == 6)
        self.assertEqual(row["week"]["changes"], 1)
        self.assertEqual(row["week"]["sameOrReverify"], 6)
        self.enabled.pop(self.days[2].isoformat())
        row = self.inspect(3)
        self.assertFalse(row["week"]["consecutiveGreen"])
        self.assertEqual(row["week"]["enabledDays"], 6)
        self.assertEqual(row["week"]["calendarDays"], 7)

    def test_version_boundary_breaks_window(self):
        for day in self.days:
            self.day = day
            self.heartbeat()
            version = "v0.4" if day == self.days[0] else "v0.5"
            self.enabled[day.isoformat()] = version
            self.report(version=version)
            row = self.inspect()
        self.assertEqual(row["week"]["greenDays"], 7)
        self.assertFalse(row["week"]["consecutiveGreen"])

    def test_reused_run_and_wrong_version(self):
        self.heartbeat()
        self.report("old")
        self.assertEqual(self.inspect()["status"], "RECEIVED")
        self.day = self.days[1]
        self.heartbeat()
        self.report("old", version="v0.4")
        self.assertEqual(self.inspect()["issues"], ["RUN_REUSED", "CONTRACT"])

    def test_no_catchup_or_install(self):
        templates = Path(__file__).resolve().parent/"templates"
        timer = (templates/"lucy-daily.timer.in").read_text()
        service = (templates/"lucy-daily.service.in").read_text()
        self.assertNotIn("[Install]", timer+service)
        self.assertIn("Persistent=false", timer)
        self.assertIn("OnCalendar=*-*-* 02:00:00 Asia/Shanghai", timer)
        self.assertIn("ExecStart=/usr/bin/python3 -I -B /opt/lucy-daily/host.py timer", service)
        for unit in (timer, service):
            self.assertIn("ConditionPathExists=/etc/lucy-daily/timer.enabled", unit)
        for key in ("TimeoutStartSec", "TimeoutStopSec"):
            self.assertIn(key+"=infinity", service)
        self.assertIn("Restart=no", service)


if __name__ == "__main__":
    unittest.main()
