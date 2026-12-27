"""REQ-0327 TQ-19/20. No CLI, network on import, or persistent state.

Two authorized observers collect independently. evaluate() is a pure inner
gate; its caller owns authentication, the run ledger and the final verdict.
"""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import re
import subprocess
import threading
import time

BASE = {"public": "https://lucy.cauchyworks.com:8443", "direct": "http://127.0.0.1:5174"}
PROBES = ("livez", "readyz", "health")
PERIOD = 1000
TIMEOUT = 1800
JITTER = 250
MAX_BODY = 131072


def _int(value, low=0, high=2**53 - 1):
    return type(value) is int and low <= value <= high


def _token(value):
    return type(value) is str and bool(re.fullmatch(r"[A-Za-z0-9_-]{1,80}", value))


def _hex(value, width):
    return type(value) is str and bool(re.fullmatch("[0-9a-f]{%d}" % width, value))


def _check(value):
    if not value:
        raise ValueError("invalid monitor evidence")


def _validate(plan):
    _check(type(plan) is dict and _token(plan["runId"]) and _int(plan["attempt"], 1)
           and _int(plan["rounds"], 1, 5400) and _hex(plan["sha"], 40)
           and _hex(plan["image"], 64) and _int(plan["startMs"], 1))
    if "change" in plan:
        c = plan["change"]
        _check(type(c) is dict and all(_int(c[k]) for k in ("start", "stopped", "started", "opened"))
               and 30 <= c["start"] <= c["stopped"] <= c["started"] < c["opened"]
               and c["opened"] - c["start"] <= 300 and c["opened"] + 61 <= plan["rounds"]
               and _hex(c["oldSha"], 40) and _hex(c["oldImage"], 64)
               and c["oldImage"] != plan["image"] and type(c["oldDirty"]) is bool)


def request_id(plan, entry, cycle, probe):
    key = [plan["runId"], plan["attempt"], entry, cycle, probe]
    return hashlib.sha256(json.dumps(key, separators=(",", ":")).encode("ascii")).hexdigest()[:32]


def _object(pairs):
    obj = dict(pairs)
    _check(len(obj) == len(pairs))
    return obj


def _bad_constant(_value):
    raise ValueError("non-finite")


def _fetch(entry, probe, marker):
    # No shell, curlrc, proxy, redirects, retries, credentials or arbitrary URL.
    _check(entry in BASE and probe in PROBES and _hex(marker, 32))
    url = f"{BASE[entry]}/api/{probe}?qa_check={marker}"
    try:
        r = subprocess.run(
            ["/usr/bin/curl", "-q", "-s", "--proxy", "", "--max-time", "1.8",
             "--connect-timeout", "1.5", "--max-filesize", str(MAX_BODY),
             "-H", "Cache-Control: no-cache", "-w", "\n%{http_code}", url],
            timeout=TIMEOUT/1000, env={"LC_ALL": "C"}, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=False)
    except subprocess.TimeoutExpired:
        return None, b"", "timeout"
    if r.returncode:
        return None, b"", {28: "timeout", 7: "connect", 60: "tls"}.get(r.returncode, "transport")
    body, status = r.stdout.rsplit(b"\n", 1)
    return int(status), body, None


def _parse(probe, http, body, error):
    clean = dict(http=http, error=error, ok=False, sha=None, dirty=None, reason=None)
    if error is not None:
        return clean
    try:
        _check(type(body) is bytes and len(body) <= MAX_BODY)
        obj = json.loads(body.decode("utf-8"), object_pairs_hook=_object, parse_constant=_bad_constant)
        _check(type(obj) is dict)
        if probe == "livez":
            clean["ok"] = http == 200 and obj.get("ok") is True
            return clean
        data = obj["data"]
        _check(type(data) is dict and _hex(data["gitSha"], 40) and type(data["gitDirty"]) is bool)
        clean.update(sha=data["gitSha"], dirty=data["gitDirty"])
        if http == 503 and probe == "readyz" and obj.get("ok") is False:
            if obj.get("reason") in ("draining", "warming_up", "stuck"):
                clean["reason"] = obj["reason"]
        elif http == 200:
            clean["ok"] = (obj.get("ok") is True and data.get("status") == "ok"
                           and type(data.get("ktxRuntime")) is dict
                           and data["ktxRuntime"].get("ready") is True)
    except (KeyError, TypeError, ValueError, RecursionError):
        pass
    return clean


class Clock:
    @staticmethod
    def utc():
        return time.time_ns() // 1_000_000

    @staticmethod
    def mono():
        return time.monotonic_ns() // 1_000_000

    @staticmethod
    def wait(ms):
        time.sleep(ms / 1000)


def sample(plan, entry, authorize, *, on_gap=None, fetch=_fetch, clock=Clock, pool_factory=ThreadPoolExecutor):
    """Dispatch to absolute monotonic slots, never replace a miss.

    authorize(plan, entry, cycle, probe) must verify a live, scoped grant.
    The public client runs off-host, the direct monitor on the registered host.
    """
    _validate(plan)
    _check(entry in BASE and callable(authorize))
    slots = {probe: threading.BoundedSemaphore(2) for probe in PROBES}
    origin = clock.mono() + plan["startMs"] - clock.utc()
    futures = []

    def gap(cycle, probe, reason):
        if on_gap is not None:
            on_gap(dict(runId=plan["runId"], attempt=plan["attempt"], cycle=cycle, probe=probe,
                        entry=entry, requestId=request_id(plan, entry, cycle, probe), gap=reason))

    def collect(cycle, probe, due):
        try:
            if authorize(plan, entry, cycle, probe) is not True:
                return gap(cycle, probe, "denied")
            marker = request_id(plan, entry, cycle, probe)
            start, utc = clock.mono(), clock.utc()
            if not 0 <= start - due <= JITTER:
                return gap(cycle, probe, "late")
            http, body, error = fetch(entry, probe, marker)
            elapsed = clock.mono() - start
            return dict(runId=plan["runId"], attempt=plan["attempt"], entry=entry, cycle=cycle,
                        probe=probe, requestId=marker, atMs=utc, monoMs=start,
                        deadlineMs=utc+TIMEOUT, lagMs=start-due, ms=elapsed,
                        **_parse(probe, http, body, error))
        except (OSError, ValueError, TypeError, subprocess.SubprocessError):
            return gap(cycle, probe, "collector-error")
        finally:
            slots[probe].release()

    with pool_factory(max_workers=6) as pool:
        for cycle in range(plan["rounds"]):
            due = origin + cycle * PERIOD
            delay = due - clock.mono()
            if delay > 0:
                clock.wait(delay)
            for probe in PROBES:
                if clock.mono() - due > JITTER:
                    gap(cycle, probe, "late")
                elif not slots[probe].acquire(blocking=False):
                    gap(cycle, probe, "in-flight-limit")
                else:
                    futures.append(pool.submit(collect, cycle, probe, due))
    return [row for f in futures if (row := f.result()) is not None]

def _maintenance(plan, rule):
    if rule is None:
        return set()
    c = plan["change"]
    _check(type(rule) is dict and rule["reason"] == "draining"
           and _int(rule["start"]) and _int(rule["end"]) and _int(rule["limit"], 1)
           and type(rule["ids"]) is list and len(rule["ids"]) <= 2 * plan["rounds"])
    _check(c["start"] <= rule["start"] < rule["end"] <= c["stopped"])
    valid = {request_id(plan, e, i, "readyz") for i in range(rule["start"], rule["end"]) for e in BASE}
    ids = set(rule["ids"])
    _check(len(ids) == len(rule["ids"]) and ids <= valid and rule["limit"] <= len(ids))
    return ids


def _keyed(rows, key, missing):
    table = {}
    for row in rows:
        try:
            _check(type(row) is dict)
            k = key(row)
            if k in table:
                missing.add("duplicate")
            else:
                table[k] = row
        except (KeyError, TypeError, ValueError):
            missing.add("bad-key")
    return table


def _windows(good):
    spans = []
    start = None
    for i, ok in enumerate(good):
        if not ok and start is None:
            start = i
        elif ok and start is not None:
            spans.append([start, i])
            start = None
    if start is not None:
        spans.append([start, None])
    return spans


def evaluate(plan, samples, nginx, events, maintenance=None):
    """Join the trusted schedule with clients, public ingress and independent site evidence."""
    out = dict(result="BLOCKED", errors=[], runId="", attempt=0, image="", sha="", generation="", rounds=0,
               matched=0, maxMs=0, counts={}, controlled=0, recovered=False, windows=[])
    try:
        _validate(plan)
        out.update(runId=plan["runId"], attempt=plan["attempt"], image=plan["image"],
                   sha=plan["sha"], rounds=plan["rounds"], startMs=plan["startMs"],
                   endMs=plan["startMs"] + (plan["rounds"]-1)*PERIOD, change="change" in plan)
        _check(all(type(x) is list for x in (samples, nginx, events)))
        ids = _maintenance(plan, maintenance)
    except (KeyError, TypeError, ValueError):
        out["errors"] = ["invalid-plan-or-input"]
        return out
    missing, fail = set(), set()
    c = plan.get("change")
    by_sample = _keyed(samples, lambda r: r["requestId"], missing)
    by_edge = _keyed(nginx, lambda r: r["requestId"], missing)
    by_cycle = _keyed(events, lambda r: r["cycle"], missing)
    good = []
    origins = {}
    counts = Counter()
    for edge in nginx:
        if type(edge) is dict and _int(edge.get("http"), 100, 599):
            counts["nginx-" + str(edge["http"])] += 1
            marker = edge.get("requestId")
            if edge["http"] >= 500 and not (edge["http"] == 503 and _hex(marker, 32) and marker in ids):
                fail.add("ingress-5xx")
    previous = None
    for cycle in range(plan["rounds"]):
        before = bool(c and cycle < c["started"])
        zero = bool(c and c["stopped"] <= cycle < c["started"])
        sha, image, dirty = ((c["oldSha"], c["oldImage"], c["oldDirty"]) if before
                             else (plan["sha"], plan["image"], False))
        event = by_cycle.pop(cycle, None)
        apps = {}
        evidence = False
        site_ok = True
        try:
            _check(type(event) is dict and event["runId"] == plan["runId"]
                   and _int(event["attempt"]) and event["attempt"] == plan["attempt"]
                   and _int(event["cycle"]) and type(event["requests"]) is dict)
            apps = event["requests"].copy()
            if zero:
                _check(event["running"] is False and not apps)
            else:
                _check(event.get("running", True) is True and all(_token(event[k]) for k in ("container", "processRunId", "mcpRunId", "generation"))
                       and _int(event["restarts"]) and type(event["oom"]) is bool)
                if event["sha"] != sha or event["image"] != image or event["dirty"] is not dirty:
                    site_ok = False
                    fail.add("site-identity")
                if event["oom"]:
                    site_ok = False
                    fail.add("oom")
                identity = tuple(event[k] for k in ("container", "processRunId", "mcpRunId", "generation", "restarts"))
                if previous is not None:
                    if c and cycle == c["started"]:
                        if identity[0] == previous[0] or identity[1] == previous[1] or identity[4] != 0:
                            site_ok = False
                            fail.add("unverified-change")
                    elif identity != previous:
                        site_ok = False
                        fail.add("unplanned-generation")
                previous = identity
                out["generation"] = event["generation"]
            evidence = True
        except (KeyError, TypeError, ValueError):
            missing.add("site-evidence")
        healthy = evidence and site_ok and not zero
        for entry in BASE:
            for probe in PROBES:
                marker = request_id(plan, entry, cycle, probe)
                row = by_sample.pop(marker, None)
                edge = by_edge.pop(marker, None) if entry == "public" else None
                app = apps.pop(marker, None)
                try:
                    _check(type(row) is dict and row["entry"] == entry and row["probe"] == probe
                           and row["runId"] == plan["runId"] and _int(row["attempt"])
                           and row["attempt"] == plan["attempt"] and _int(row["cycle"]) and row["cycle"] == cycle)
                    code, error = row["http"], row["error"]
                    _check((_int(code, 100, 599) and error is None) or
                           (code is None and error in ("connect", "timeout", "tls", "transport")))
                    _check(_int(row["ms"]) and _int(row["lagMs"]) and _int(row["atMs"]))
                    _check(_int(row["monoMs"]) and row["deadlineMs"] == row["atMs"] + TIMEOUT)
                    slot = cycle * PERIOD + row["lagMs"]
                    origin = row["monoMs"] - slot
                    if (row["lagMs"] > JITTER or abs(row["atMs"] - plan["startMs"] - slot) > JITTER
                            or origins.setdefault(entry, origin) != origin):
                        missing.add("clock-gap")
                        healthy = False
                    out["maxMs"] = max(out["maxMs"], row["ms"])
                    counts[str(code) if code else error] += 1
                    if row["ms"] > TIMEOUT:
                        fail.add("deadline")
                        healthy = False
                    allowed = (marker in ids and code == 503 and row.get("reason") == maintenance["reason"]
                               and row["ok"] is False and row.get("sha") == sha and row.get("dirty") is dirty)
                    if allowed:
                        out["controlled"] += 1
                        if out["controlled"] > maintenance["limit"]:
                            fail.add("maintenance-limit")
                    planned_disconnect = zero and entry == "direct" and error == "connect" and evidence
                    if planned_disconnect:
                        counts["planned-disconnect"] += 1
                    if code != 200 or row.get("ok") is not True:
                        healthy = False
                        if not allowed and not planned_disconnect:
                            fail.add("http-or-body")
                    elif zero or row.get("reason") is not None or (probe != "livez" and
                            (row.get("sha") != sha or row.get("dirty") is not dirty)):
                        healthy = False
                        fail.add("client-identity")
                    if entry == "public":
                        _check(type(edge) is dict and _int(edge["http"], 100, 599))
                        if edge["http"] >= 500 and not (allowed and edge["http"] == 503):
                            fail.add("ingress-5xx")
                        _check(code is None or edge["http"] == code)
                    if app is not None or (not zero and code in (200, 503) and
                                           (probe != "livez" or code != 200)):
                        _check(_int(app, 100, 599) and app == code)
                    if evidence:
                        out["matched"] += 1
                except (KeyError, TypeError, ValueError):
                    missing.add("incomplete-join")
                    healthy = False
        if apps:
            missing.add("extra-app")
            healthy = False
        good.append(healthy)

    if by_sample or by_edge or by_cycle:
        missing.add("extra")
    out["windows"] = _windows(good)
    out["recovered"] = good[-1]
    if not good[-1] or (out["windows"] and not (len(good) >= 61 and all(good[-61:]))):
        missing.add("post-observation")
    out.update(counts=dict(counts), errors=sorted(fail | missing),
               result="FAIL" if fail else "BLOCKED" if missing else "PASS")
    return out
