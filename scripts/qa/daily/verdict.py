"""REQ-0327 F. Only allowlisted fields cross from short-lived receipts to reports."""
from datetime import date, datetime, timedelta
from pathlib import Path
import json
import os
import time
import math
import re
from statistics import median

from restore_guard import check, digest, encoded, load, valid_hash
from scheduling import identifier, positive

REQUIRED = ("identity", "foreground", "restricted", "mcp", "mcpDenied", "mcpReconnect",
            "adminOverlap", "snapshot", "closure", "csv", "truth", "continuity",
            "lifecycle", "resources", "cleanup", "redaction", "recovery", "evidence")
AUDITS = {f"trace:{hours}:{kind}" for hours in (13, 24, 168) for kind in ("interactive", "all")}
MANIFEST = Path(__file__).with_name("web-manifest.json")
MUTABLE = {"CHANGE", "REVERIFY", "SAME"}


def pages():
    m = json.loads(MANIFEST.read_bytes())
    ids = {"direct:" + k for k in m["pages"]}
    ids.update(prefix + k for k in m["pages"] if k not in ("/help", "/admin/audit?view=calls")
               for prefix in ("return:", "menu:"))
    ids.update("detail:" + k for k in m["details"])
    ids.update(":".join(("tab", t.get("owner") or t["detailOf"], t["tablist"], x["key"]))
               for t in m["tabs"] if t["mode"] == "measure" for x in t["tabs"])
    check(len(ids) == 124, "unexpected-manifest")
    return ids


def duration(x):
    return type(x) in (int, float) and math.isfinite(x) and 0 <= x <= 86400000


def verdict(binding, facts, *, frozen=False, ci="unknown", incident=False):
    """Binding comes from the leased host and attestation, never the web report."""
    failed, absent, warnings, safe = [], [], [], {}
    if incident:
        failed.append("transaction")
    if frozen:
        absent.append("freeze")
    if ci == "failed":
        failed.append("ci")
    elif ci == "selected":
        warnings.append("ci-scope")
    elif ci != "full":
        absent.append("ci")
    if binding["mode"] not in MUTABLE:
        absent.append("diagnostic-only")
    parts = {}
    for name, key in (("web", "verdict"), ("monitor", "result"), ("business", "result")):
        part = facts.get(name)
        if not isinstance(part, dict) or any(type(part.get(k)) != type(binding[k])
                                            or part[k] != binding[k] for k in ("runId", "attempt")):
            absent.append(name + "-scope")
            continue
        parts[name] = part
        if part.get(key) == "FAIL":
            failed.append(name)
        elif part.get(key) != "PASS":
            absent.append(name)
        if not part.get("generation") or not part.get("sha"):
            absent.append(name + "-identity")
        elif part["sha"] != binding["sha"] or part["generation"] != binding.get("generation"):
            failed.append(name + "-identity")
    if facts.get("complete") is not True:
        absent.append("completion")
    if facts.get("siteFailed") is True:
        failed.append("site")
    if binding["sha"] != binding["targetSha"] or binding["image"] != binding["candidate"]:
        absent.append("not-serving-target")
    b, m, w = (parts.get(key, {}) for key in ("business", "monitor", "web"))
    if w.get("operatorDenied") is not True:
        absent.append("operator-proof")
    if m.get("change") is not (binding["mode"] == "CHANGE"):
        absent.append("change-scope")
    if not (positive(m.get("startMs")) and positive(m.get("endMs")) and
            positive(b.get("startedMs")) and positive(b.get("finishedMs")) and
            positive(m.get("rounds")) and m["endMs"]-m["startMs"] == (m["rounds"]-1)*1000
            and m["startMs"] <= b["startedMs"] <= b["finishedMs"] <= m["endMs"]):
        absent.append("observation-span")
    if not identifier(binding.get("generation")):
        absent.append("generation")
    if b.get("severity") in ("P0", "P1") or b.get("firstFailure") is True:
        failed.append("first-failure")
    if b.get("severity") == "P2" or b.get("fluctuation") is True:
        warnings.append("trend")
    if b.get("severity") not in ("none", "P2") or b.get("firstFailure") is not False:
        absent.append("severity")
    for scope in REQUIRED:
        value = b.get(scope)
        if value == "FAIL":
            failed.append(scope)
        elif value != "PASS":
            absent.append(scope)
    for field in ("sourceSha256", "checksSha256", "workloadSha256"):
        if valid_hash(b.get(field)):
            safe[field] = b[field]
        else:
            absent.append(field)
    if b.get("mode") != binding["mode"]:
        absent.append("mode")
    if b.get("ciFailure") is True:
        failed.append("ci")
    elif b.get("ciFailure") is not False:
        absent.append("final-ci")
    if b.get("ciPending") is True:
        warnings.append("ci-pending")
    if binding["mode"] == "CHANGE":
        if not duration(b.get("businessRecoveryMs")):
            absent.append("recovery-clock")
        elif b["businessRecoveryMs"] > 300000:
            failed.append("recovery-clock")
        else:
            safe["businessRecoveryMs"] = b["businessRecoveryMs"]
    if not valid_hash(m.get("image")):
        absent.append("monitor-image")
    elif m["image"] != binding["image"]:
        failed.append("image")
    rounds, counts = m.get("rounds"), m.get("counts")
    if (not positive(rounds) or rounds != binding.get("rounds") or
            m.get("matched") != 6 * rounds or m.get("errors") != [] or
            not isinstance(counts, dict) or m.get("recovered") is not True):
        absent.append("paired-coverage")
    if isinstance(counts, dict):
        safe["counts"] = {k:v for k,v in counts.items() if re.fullmatch(
            r"planned-disconnect|(nginx-)?[1-5][0-9][0-9]|timeout|tls|connect|transport", k) and positive(v)}
        planned = safe["counts"].get("planned-disconnect", 0)
        if planned != counts.get("connect", 0) or (planned and binding["mode"] != "CHANGE"):
            failed.append("disconnect")
        if any(k not in ("planned-disconnect", "connect", "200", "503", "nginx-200", "nginx-503") for k in safe["counts"]):
            failed.append("transport")
        n = m.get("controlled")
        if type(n) is not int or n < 0 or n != counts.get("503", 0):
            absent.append("controlled")
        elif positive(rounds) and (counts.get("200", 0) + n + planned != 6 * rounds or
                counts.get("nginx-200", 0) + counts.get("nginx-503", 0) != 3 * rounds):
            absent.append("denominator")
        elif n and binding["mode"] != "CHANGE":
            failed.append("unplanned-503")
    if isinstance(m.get("windows"), list):
        safe["windows"] = [v for v in m["windows"] if type(v) is list and len(v) == 2
                           and all(x is None or type(x) is int for x in v)]
        if safe["windows"] and m.get("result") == "PASS" and not (
                binding["mode"] == "CHANGE" and (m.get("controlled") or counts.get("planned-disconnect"))):
            absent.append("unexplained-window")
    else:
        absent.append("windows")
    if w.get("manifestHash") != digest(MANIFEST.read_bytes()):
        absent.append("manifest")
    wanted = pages()
    if w.get("cleanupFailed"):
        absent.append("logout")
    seen, slow, api, nonempty, ends = set(), 0, 0, False, set()
    for row in w.get("checks", []) if isinstance(w.get("checks"), list) else ():
        if not isinstance(row, dict) or type(row.get("id")) is not str:
            absent.append("check")
            continue
        key = row["id"]
        if key.startswith("away:") or key == "login":
            continue
        if key in seen or key not in wanted | AUDITS:
            absent.append("inventory")
        seen.add(key)
        if key in AUDITS:
            _, hours, kind = key.split(":")
            try:
                begin, end = (datetime.strptime(row[k], "%Y-%m-%dT%H:%M:%S.%fZ")
                              for k in ("since", "until"))
                ends.add(end)
                if (end - begin != timedelta(hours=int(hours)) or kind != row.get("accessClass")
                        or row.get("hours") != ("24" if hours == "13" else hours)):
                    failed.append("audit-window")
            except (KeyError, ValueError, TypeError):
                absent.append("audit-window")
            if row.get("ok") is False or row.get("status", 200) != 200:
                failed.append("audit")
            if (row.get("ok") is not True or row.get("status") != 200 or row.get("traceSchema") != 1
                    or type(row.get("total")) is not int or row["total"] < 0 or row.get("rows") != min(50, row["total"])
                    or not duration(row.get("ms"))):
                absent.append("audit")
            else:
                api = max(api, row["ms"])
                nonempty |= row["total"] > 0
        else:
            if key == "direct:/admin/version":
                if not row.get("domSha"):
                    absent.append("dom")
                elif row["domSha"] != binding["sha"]:
                    failed.append("dom")
            if row.get("pending") != []:
                absent.append("pending")
            if not duration(row.get("readyMs")):
                absent.append("page-clock")
            else:
                slow = max(slow, row["readyMs"])
            if row.get("error") or slow > 20000:
                failed.append("page")
            if not all(row.get(f) is True for f in ("focus", "routeOK", "visible", "ready")):
                absent.append("page")
            for item in row.get("apis", []) if type(row.get("apis")) is list else []:
                if not isinstance(item, dict) or not duration(item.get("ms")):
                    absent.append("api-clock")
                elif item.get("ok") is False or item.get("ms") > 20000:
                    failed.append("api")
                else:
                    api = max(api, item["ms"])
    if not nonempty or len(ends) != 1:
        absent.append("audit-truth")
    safe.update(pages=len(seen & wanted), audits=len(seen & AUDITS), maxPageMs=slow, maxApiMs=api)
    if (seen != wanted | AUDITS or w.get("completedPages") != len(wanted)
            or w.get("completedAudits") != len(AUDITS)):
        absent.append("incomplete-web")
    color = "RED" if failed else "BLOCKED" if absent else "YELLOW" if warnings else "GREEN"
    return dict(color=color, failures=list(dict.fromkeys(failed)), missing=sorted(set(absent)),
                warnings=warnings, **safe)


def trend(today, history):
    """Only comparable automatic days enter a baseline. Never impute missing dates."""
    if today["trigger"] != "timer" or not today.get("workloadSha256"):
        return {}
    previous = (date.fromisoformat(today["day"]) - timedelta(days=1)).isoformat()
    rows = [r for r in history if r["trigger"] == "timer" and r["day"] < today["day"]
            and r["color"] in ("GREEN", "YELLOW")
            and r.get("workloadSha256") == today["workloadSha256"]][-7:]
    yesterday = rows[-1] if rows and rows[-1]["day"] == previous else {}
    out = {}
    for metric in ("maxPageMs", "maxApiMs", "businessRecoveryMs"):
        if metric not in today:
            continue
        samples = [r[metric] for r in rows if metric in r]
        baseline = median(samples) if len(samples) == 7 else None
        value = today[metric]
        worse = baseline is not None and value > 1.2 * baseline and value - baseline > 500
        streak = 1 + yesterday.get("trend", {}).get(metric, {}).get("streak", 0) if worse else 0
        out[metric] = dict(yesterday=yesterday.get(metric), median7=baseline,
                           n=len(samples), streak=streak, sustained=streak >= 3)
    return out


def write(path, data):
    with path.open("xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def history(root):
    rows = []
    for entry in sorted((root/"runs").glob("*/*/summary.json")):
        if not (entry.parent/"SHA256SUMS").is_file():
            continue
        raw = entry.read_bytes()
        check(digest(raw) + "  summary.json" in
              (entry.parent/"SHA256SUMS").read_text().splitlines(), "history-corrupt")
        rows.append(load(entry))
    return sorted(rows, key=lambda r: (r["day"], r["startedMs"], r["attempt"]))


class Report:
    """Serialised by the controller lease. A crash leaves a blocking, durable intent."""
    def __init__(self, controller, save):
        self.c, self.save = controller, save
        self.d, self.root = controller.dispatch, controller.root
        self.pointer = self.root/"daily.json"
        self.state = load(self.pointer) if self.pointer.exists() else {}
        self.facts, self.mode, self.before = {}, "PREFLIGHT", None
        self.actual, self.failure, self.proven = None, False, False
        self.policy = controller.p

    def begin(self):
        d, p, s = self.d, self.policy, self.state
        diagnostic = d.action == "readonly" or d.frozen and d.action != "correct"
        if not diagnostic:
            check(not s.get("incomplete"), "unfinished-report")
            if s.get("freeze"):
                check(d.cleared(s["freeze"]) or (d.action == "correct" and
                      d.grant.get("failedRunId") == s["freeze"]["runId"]), "daily-freeze")
        check(re.fullmatch("[a-f0-9]{40}", p["target"]) and valid_hash(p["candidateImage"])
              and valid_hash(p["oldImage"]) and positive(p.get("monitorRounds"))
              and 61 <= p["monitorRounds"] <= 5400, "daily-policy")
        self.directory = self.root/"runs"/d.day/p["runId"]
        self.rows = history(self.root)
        check(not any(r["runId"] == p["runId"] or
                      (r["day"] == d.day and r["attempt"] == d.attempt) for r in self.rows), "duplicate")
        self.directory.mkdir(parents=True, mode=0o700)
        self.intent = dict(contractVersion="v0.5", schemaVersion=5, trigger=d.action, day=d.day,
                           attempt=d.attempt, runId=p["runId"], startedMs=d.now(), targetSha=p["target"],
                           oldImage=p["oldImage"], candidate=p["candidateImage"], policySha256=d.policy_id,
                           grantSha256=d.signature)
        write(self.directory/"intent.jsonl", encoded(self.intent)+b"\n")
        if not diagnostic:
            s["incomplete"] = p["runId"]
            self.save(self.pointer, s)

    def collect(self, actual, mode):
        self.mode, self.actual = mode, actual
        deadline = time.monotonic() + 1500
        while True:
            self.d.check()
            check(time.monotonic() < deadline, "E-timeout")
            facts = self.c.fact("observe", actual=actual, mode=mode, attempt=self.d.attempt)
            if facts != {"pending": True}:
                self.facts = facts
                break
            time.sleep(2)
        self.d.check()
        check(time.monotonic() < deadline, "E-timeout")
        if self.c.engine.current() != actual:
            self.failure = True
            check(False, "final-drift")
        self.proven = (facts.get("complete") is True and
                       isinstance(facts.get("business"), dict) and facts["business"].get("identity") == "PASS")
        return facts

    def finish(self, error):
        s, p, d = self.state, self.policy, self.d
        j = getattr(self.c, "j", {})
        if j.get("runId") != p["runId"]:
            j = {}
        phase = j.get("phase")
        incident = self.failure or phase not in (None, "preflight", "preparation", "BLOCKED",
                                                 "CHANGE", "SAME", "REVERIFY")
        ci = (j.get("ci") or [{}])[-1]
        image = (self.actual or {}).get("image")
        sha = p["target"] if self.mode in MUTABLE else self.before
        binding = dict(runId=p["runId"], attempt=d.attempt, mode=self.mode, sha=sha,
                       targetSha=p["target"], image=image, candidate=p["candidateImage"],
                       generation=self.facts.get("generation"), rounds=p["monitorRounds"])
        facts = dict(self.facts)
        if error or not self.proven:
            facts["complete"] = False
        out = verdict(binding, facts, frozen=bool(d.frozen), ci=ci.get("scope"), incident=incident)
        paired = facts.get("monitor")
        if (not isinstance(paired, dict) or not positive(paired.get("startMs"))
                or not positive(paired.get("endMs"))
                or paired["startMs"] < self.intent["startedMs"] or paired["endMs"] > d.now()):
            if out["color"] != "RED":
                out["color"] = "BLOCKED"
            out["missing"].append("observation-binding")
        if out["color"] == "GREEN" and (not self.before or not self.proven):
            out["color"] = "BLOCKED"
            out["missing"].append("before-or-serving")
        if any("identity" in k or k in ("dom","image","site") for k in out["failures"]):
            self.proven = False
        out.update(self.intent, mode=self.mode, before=self.before, endedMs=d.now(),
                   serving=sha if self.proven else None, servingImage=image if self.proven else None,
                   ci={k:v for k,v in ci.items() if k in ("scope","runId","attempt")},
                   lastAccepted=s.get("lastAccepted"), transaction=phase,
                   entryRecoveryMs=j.get("entryRecoveryMs"), receiptSha256=digest(encoded(facts)))
        out["trend"] = trend(out, self.rows)
        if any(v["streak"] >= 2 for v in out["trend"].values()):
            out["warnings"].append("slow-trend")
            if out["color"] == "GREEN":
                out["color"] = "YELLOW"
        if any(r["day"] == d.day and r["color"] != "GREEN" for r in self.rows):
            out["warnings"].append("prior-attempt")
            if out["color"] == "GREEN":
                out["color"] = "YELLOW"
        out["promotion"] = out["color"] == "GREEN" and self.mode in MUTABLE
        if out["promotion"]:
            s["lastAccepted"] = out["lastAccepted"] = sha
        if out["color"] == "RED":
            s["freeze"] = {"runId":p["runId"]}
        elif s.get("freeze") and out["color"] in ("GREEN","YELLOW") and d.cleared(s["freeze"]):
            del s["freeze"]
        if s.get("incomplete") == p["runId"] and d.action != "readonly" and self.mode != "DIAGNOSTIC":
            del s["incomplete"]
        summary = encoded(out)
        report = (f"# {d.day} · {out['color']} · {self.mode}\n\n"
                  f"目标 {p['target']}，现服 {out['serving'] or '未证实'}，"
                  f"上次验收 {out['lastAccepted'] or '无'}，晋升 {out['promotion']}。\n\n"
                  f"异常窗口 {out.get('windows', '未采集')}，分层计数 {out.get('counts', '未采集')}。\n\n"
                  f"页面 {out['pages']}/124，审计 {out['audits']}/6，"
                  f"最慢就绪 / API {out['maxPageMs']} / {out['maxApiMs']} ms。\n\n"
                  f"失败 {out['failures']}，缺证 {out['missing']}，提醒 {out['warnings']}。\n\n"
                  "隔离专项单列，值守人负责复核。历史样本不计入当日。\n")
        write(self.directory/"checks.jsonl", encoded({k:out[k] for k in
              ("failures","missing","warnings","pages","audits","receiptSha256")})+b"\n")
        write(self.directory/"summary.json", summary+b"\n")
        write(self.directory/"report.md", report.encode())
        sums = "".join(digest((self.directory/k).read_bytes())+"  "+k+"\n"
                       for k in ("intent.jsonl","checks.jsonl","summary.json","report.md"))
        write(self.directory/"SHA256SUMS", sums.encode())
        self.save(self.pointer, s)
        return out



def calibrate():
    """Exercise the real join on synthetic data. No controller, keys or effects."""
    scope = dict(runId="control", attempt=1, sha="0"*40, generation="offline")
    binding = dict(scope, targetSha=scope["sha"], image="0"*64, candidate="0"*64,
                   mode="SAME", rounds=61)
    checks = [dict(id=k, pending=[], domSha=scope["sha"], focus=True, visible=True,
                   routeOK=True, ready=True, readyMs=10, apis=[]) for k in pages()]
    end = datetime(2026,12,27)
    for key in AUDITS:
        _, hours, access = key.split(":")
        start = end - timedelta(hours=int(hours))
        checks.append(dict(id=key, traceSchema=1, ok=True, rows=1, total=1, status=200, ms=12,
                           hours="24" if hours == "13" else hours, accessClass=access,
                           since=start.isoformat(timespec="milliseconds")+"Z",
                           until=end.isoformat(timespec="milliseconds")+"Z"))
    web = dict(scope, checks=checks, completedPages=124, completedAudits=6, verdict="PASS",
               manifestHash=digest(MANIFEST.read_bytes()), operatorDenied=True)
    business = dict(scope, result="PASS", firstFailure=False, severity="none", ciFailure=False,
                    mode="SAME", startedMs=1, finishedMs=60001, checksSha256="1"*64,
                    sourceSha256="2"*64, workloadSha256="3"*64, **dict.fromkeys(REQUIRED,"PASS"))
    monitor = dict(scope, result="PASS", image=binding["image"], matched=366, rounds=61,
                   startMs=1, endMs=60001, recovered=True, windows=[], controlled=0, errors=[],
                   change=False, counts={"200":366, "nginx-200":183})
    facts = dict(web=web, monitor=monitor, business=business, complete=True)
    check(verdict(binding, facts, ci="full")["color"] == "GREEN", "positive-control")
    monitor["matched"] -= 1
    check(verdict(binding, facts, ci="full")["color"] == "BLOCKED", "missing-control")
    monitor["counts"].update({"nginx-502":1})
    check(verdict(binding, facts, ci="full")["color"] == "RED", "failure-control")
