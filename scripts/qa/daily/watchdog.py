"""Read an independent, local daily-QA mirror. Never contact or repair the site."""
import argparse
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import time

SHANGHAI = timezone(timedelta(hours=8))
FILES = ("intent.jsonl", "summary.json", "checks.jsonl", "report.md")
MODES = {"SAME", "CHANGE", "REVERIFY"}
COLORS = {"GREEN", "RED", "BLOCKED", "YELLOW"}
HEARTBEAT_MS = 300000


def require(condition):
    if not condition:
        raise ValueError("invalid evidence")


def day_date(value):
    day = date.fromisoformat(value)
    require(day.isoformat() == value)
    return day


def unique(items):
    data = dict(items)
    require(len(data) == len(items))
    return data


def obj(blob):
    data = json.loads(blob.decode("utf-8"), object_pairs_hook=unique)
    require(type(data) is dict)
    return data


def read(path, limit=8*1024*1024):
    require(path.resolve() == path)
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
        st = os.fstat(f.fileno())
        require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_size <= limit)
        body = f.read(limit+1)
        require(len(body) == st.st_size and body.strip())
        return body


def check_run(path, day):
    # An intent without the commit marker is visible as unfinished. Manual runs
    # may coexist, but never stand in for or override the timer.
    require(path.resolve() == path and path.is_dir() and
            re.fullmatch("[a-zA-Z0-9_-]{1,80}", path.name))
    intent = read(path / "intent.jsonl")
    start = obj(intent.splitlines()[0])
    require(start["day"] == day and start["runId"] == path.name and
            type(start["attempt"]) is int and start["attempt"] > 0)
    if start["trigger"] != "timer":
        require(start["trigger"] in ("apply", "correct", "readonly", "manual"))
        return None
    manifest = read(path / "SHA256SUMS", 4096)
    data = {name: read(path / name) for name in FILES if name != "intent.jsonl"}
    data["intent.jsonl"] = intent
    expected = sorted(sha256(body).hexdigest()+"  "+name for name,body in data.items())
    require(sorted(manifest.decode("ascii").splitlines()) == expected)
    summary = obj(data["summary.json"])
    require(all(summary[k] == start[k] for k in ("day", "runId", "attempt", "trigger"))
            and type(summary["attempt"]) is int and summary["color"] in COLORS
            and summary["mode"] in MODES | {"DIAGNOSTIC", "PREFLIGHT"}
            and (summary["mode"] in MODES or summary["color"] in ("RED", "BLOCKED"))
            and summary["schemaVersion"] == 5 and type(summary["schemaVersion"]) is int
            and re.fullmatch("[a-zA-Z0-9_.-]{1,64}", summary["contractVersion"]))
    require(all(summary[k] == start[k] for k in ("contractVersion", "schemaVersion", "startedMs"))
            and type(start["startedMs"]) is int and type(summary["endedMs"]) is int
            and type(summary["startedMs"]) is int and summary["endedMs"] >= start["startedMs"])
    started = datetime.fromtimestamp(start["startedMs"]/1000, SHANGHAI)
    require(started.date().isoformat() == day and (started.hour, started.minute) == (2, 0))
    checks = obj(data["checks.jsonl"])
    require(all(checks[k] == summary[k] for k in ("failures", "missing", "warnings",
                                                  "pages", "audits", "receiptSha256")))
    require(re.fullmatch("[0-9a-f]{64}", checks["receiptSha256"]))
    if summary["color"] == "GREEN":
        require(checks["failures"] == checks["missing"] == checks["warnings"] == []
                and checks["pages"] == 124 and checks["audits"] == 6)
    return dict(runSha256=sha256(path.name.encode()).hexdigest(),
                endedMs=summary["endedMs"], mode=summary["mode"], color=summary["color"], version=summary["contractVersion"],
                bundle=sha256(manifest).hexdigest(), attempt=start["attempt"])


BAD = (ValueError, OverflowError, KeyError, TypeError, IndexError, RecursionError, OSError, RuntimeError)


def snapshot(mirror, day, now):
    today = datetime.fromtimestamp(now/1000, SHANGHAI).date().isoformat()
    try:
        pulse = obj(read(mirror / "heartbeats" / (today+".json"), 4096))
        online = (pulse["day"] == today and type(pulse["atMs"]) is int and
                  0 <= now-pulse["atMs"] <= HEARTBEAT_MS)
    except BAD:
        online = False
    issues = [] if online else ["OFFLINE"]
    folder = mirror / "runs" / day
    try:
        require(folder.resolve() == folder)
        reports = []
        if folder.exists():
            for path in folder.iterdir():
                report = check_run(path, day)
                if report:
                    reports.append(report)
        if len(reports) == 1:
            return reports[0], issues
        if reports:
            issues.append("DUPLICATE")
        elif online:
            issues.append("MISSING")
    except BAD:
        issues.append("UNFINALIZED")
    return {}, issues


def week(db, end, enabled):
    days = [(end-timedelta(days=i)).isoformat() for i in range(7)]
    due = [d for d in days if d in enabled]
    modes, seen, reports = [], 0, 0
    for d in due:
        row = db.execute("SELECT payload FROM receipts WHERE day=? ORDER BY id DESC LIMIT 1",
                         (d,)).fetchone()
        if row:
            seen += 1
            receipt = json.loads(row[0])
            reports += int("bundle" in receipt)
            if (not receipt["firstAlertId"] and receipt.get("color") == "GREEN"
                    and receipt["mode"] in MODES and receipt["version"] == enabled[d]):
                modes.append(receipt["mode"])
    return dict(calendarDays=7, enabledDays=len(due), inspectedDays=seen,
                reportDays=reports, greenDays=len(modes), changes=modes.count("CHANGE"),
                sameOrReverify=len(modes)-modes.count("CHANGE"),
                consecutiveGreen=len(modes)==7 and len({enabled[d] for d in due}) == 1)


def inspect(mirror, state, enabled, day, now):
    target = day_date(day)
    require(type(enabled) is dict)
    for d, version in enabled.items():
        day_date(d)
        require(re.fullmatch("[a-zA-Z0-9_.-]{1,64}", version))
    if day not in enabled:
        return dict(day=day, status="DISABLED")
    deadline = datetime(target.year, target.month, target.day, 3, 35, tzinfo=SHANGHAI)
    if now < int(deadline.timestamp()*1000):
        return dict(day=day, status="WAITING")

    mirror, state = Path(mirror).absolute(), Path(state).absolute()
    require(mirror.resolve() == mirror and state.resolve() == state and mirror != state
            and mirror not in state.parents and state not in mirror.parents)
    state.mkdir(mode=0o700, exist_ok=True)
    require(state.is_dir() and state.stat().st_uid == os.geteuid() and
            not state.stat().st_mode & 0o077)
    path = state/"receipts.sqlite"
    require(not path.is_symlink() and (not path.exists() or
            (path.is_file() and path.stat().st_nlink == 1)))
    db = sqlite3.connect(path)
    try:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS receipts "
                   "(id INTEGER PRIMARY KEY, day TEXT NOT NULL, runSha256 TEXT, payload TEXT NOT NULL)")
        previous = db.execute("SELECT id,payload FROM receipts WHERE day=? ORDER BY id DESC LIMIT 1",
                              (day,)).fetchone()
        last = json.loads(previous[1]) if previous else {}
        require(now >= last.get("atMs", 0))
        result, issues = snapshot(mirror, day, now)
        if not previous and datetime.fromtimestamp(now/1000, SHANGHAI).date() > target:
            issues.append("MISSED_INSPECTION")
        if result:
            if db.execute("SELECT 1 FROM receipts WHERE day<>? AND runSha256=? LIMIT 1",
                          (day, result["runSha256"])).fetchone():
                issues.append("RUN_REUSED")
            if result["endedMs"] > min(now, int(deadline.timestamp()*1000)):
                issues.append("TIME")
            if result["version"] != enabled[day]:
                issues.append("CONTRACT")
            if result["color"] != "GREEN":
                issues.append(result["color"])
            if last.get("bundle") and last["bundle"] != result["bundle"]:
                issues.append("REPLACED")
        index = db.execute("SELECT COALESCE(MAX(id),0)+1 FROM receipts").fetchone()[0]
        first = last.get("firstAlertId") or (index if issues else None)
        status = "ALERT" if issues else "LATE" if first else "RECEIVED"
        row = dict(result, day=day, atMs=now, id=index, previousId=previous and previous[0],
                   firstAlertId=first, issues=issues, status=status)
        db.execute("INSERT INTO receipts VALUES(?,?,?,?)",
                   (index, day, result.get("runSha256"), json.dumps(row)))
        window = week(db, target, enabled)
        db.commit()
        return dict(row, week=window)
    finally:
        db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("mirror", "state", "schedule", "day"):
        parser.add_argument("--"+name, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    enabled = obj(read(Path(args.schedule).absolute()))["enabled"]
    row = inspect(args.mirror, args.state, enabled, args.day, time.time_ns()//1000000)
    print(json.dumps(row, sort_keys=True))
    return 2 if row["status"] in ("ALERT", "LATE") else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (sqlite3.Error,) + BAD:
        sys.exit("BLOCKED: invalid local watchdog inputs or receipt failure")
