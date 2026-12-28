"""Offline TQ-22 and TQ-20 receipt checks. No injector or deployment entry point."""
import re

if __package__:
    from . import monitor as probes
else:
    import monitor as probes


def _id(value):
    return isinstance(value, str) and re.fullmatch("[A-Za-z0-9_-]{1,80}", value)


def _ms(value):
    return type(value) is int and 0 <= value <= 2**53 - 1


def _require(condition, reason):
    if not condition:
        raise ValueError(reason)


def _bind(plan, row):
    return (all(row[k] == plan[k] and _id(plan[k]) for k in ("runId", "generation", "processRunId"))
            and _ms(row["attempt"]) and _ms(plan["attempt"]) and row["attempt"] == plan["attempt"] > 0)


def _ordered(times):
    return all(_ms(t) for t in times) and times == sorted(times)


def _answer(failed, missing, kind="unknown"):
    return dict(result="FAIL" if failed else "BLOCKED" if missing else "PASS",
                classification=kind, errors=sorted(failed | missing))


def audit_fault(plan, rows, timeline, monitor):
    """One pre-registered queue or execution fault, one concurrent control and one recovery."""
    failed, missing = set(), set()
    kind = "unknown"
    try:
        _require(plan["environment"] == "isolated" and plan["scenario"] in ("queue", "worker")
                 and _ms(plan["workerMs"]) and plan["workerMs"] > 0 and _id(plan["actor"]), "plan")
        lanes = ("fault", "light", "recovery")
        _require(all(_id(plan[k]) for k in lanes) and len({plan[k] for k in lanes}) == 3, "keys")
        _require(type(rows) is list and type(timeline) is dict, "input")
        if len(rows) > 3:
            failed.add("extra-request")
        by_id = {}
        for row in rows:
            key = row["requestId"]
            if key in by_id or row["retries"] != 0 or type(row["retries"]) is not int:
                failed.add("retry")
            by_id[key] = row
            if not _bind(plan, row) or row["actor"] != plan["actor"]:
                failed.add("identity")
            if not _ordered([row["start"], row["end"], row["deadline"]]):
                failed.add("deadline")
            if row["nginx"] == 499 or row["cancelled"] is not False:
                failed.add("cancelled")
                if key == plan["fault"]:
                    kind = "cancelled"
            if key != plan["fault"]:
                if any(type(row[k]) is not int or row[k] != 200 for k in ("client", "nginx", "app")) or row["ok"] is not True:
                    failed.add("control-unavailable")
                if row["truth"] is not True:
                    failed.add("control-data")

        fault, light, recovery = [by_id[plan[k]] for k in lanes]
        if (fault["route"] != "/api/admin/audit" or recovery["route"] != fault["route"]
                or light["route"] != "/api/admin/audit/status"
                or any(type(r["traceSchema"]) is not int or r["traceSchema"] != 1 for r in (fault, recovery))):
            failed.add("route")
        queue = plan["scenario"] == "queue"
        expected = "AUDIT_QUERY_BUSY" if queue else "AUDIT_TRACE_READ_TIMEOUT"
        if (any(type(fault[k]) is not int or fault[k] != 503 for k in ("client", "nginx", "app"))
                or fault["ok"] is not False or fault["retryAfter"] != "3"
                or fault["code"] != expected or fault["appCode"] != expected
                or fault["retryable"] is not False):
            failed.add("response")

        t = timeline
        if not _bind(plan, t) or t["requestId"] != plan["fault"]:
            failed.add("unrelated-lifecycle")
        if any(type(t[k]) is not int or t[k] != 0 for k in ("waitingAfter", "permitsAfter", "helpersAfter")):
            failed.add("leak")
        if not _ordered([fault["start"], t["queued"], t["expired"], t["responded"],
                         fault["end"], recovery["start"], recovery["end"]]):
            failed.add("response-order")
        if not _ordered([t["released"], t["cleared"], recovery["start"]]):
            failed.add("unreleased")
        if queue:
            begin = t["queued"]
            if (t["cause"] != "queueTimeout" or t["expired"] - begin < 3000
                    or not _ordered([t["expired"], t["released"], t["responded"]])
                    or any(t[k] is not None for k in ("permit", "worker", "terminate", "settled", "helperFreed"))):
                failed.add("queue-stage")
        else:
            begin = t["worker"]
            if (t["cause"] != "workerTimeout" or not _ordered([t["queued"], t["permit"], begin,
                    t["expired"], t["terminate"], t["settled"], t["helperFreed"], t["released"]])
                    or t["permit"] - t["queued"] >= 3000
                    or t["expired"] - begin < plan["workerMs"] or t["helperFreed"] > t["responded"]):
                failed.add("worker-stage")
        if not _ordered([begin, light["start"], light["end"], t["expired"]]):
            failed.add("no-overlap")

        # Recompute the full monitor receipt, including each request and Nginx join.
        schedule, samples, nginx, events = monitor
        check = probes.evaluate(schedule, samples, nginx, events)
        if check["result"] == "FAIL":
            failed.add("unavailable")
        if check["result"] != "PASS" or "change" in schedule or not events:
            missing.add("probe-evidence")
        elif (schedule["startMs"] > fault["start"]
              or schedule["startMs"] + (check["rounds"]-1)*1000 < recovery["end"]):
            missing.add("probe-coverage")
        elif any(not _bind(plan, e) or e["image"] != plan["image"] or e["sha"] != plan["sha"]
                 for e in events):
            failed.add("probe-identity")
        if not failed and not missing:
            kind = expected
    except (ValueError, KeyError, TypeError, IndexError):
        missing.add("incomplete-evidence")
    return _answer(failed, missing, kind)


def replacement(plan, evidence):
    """Classify one observed replacement; even a proven supervisor recovery fails steady state."""
    failed, missing = set(), set()
    kind = "unknown"
    try:
        old, new = evidence["old"], evidence["new"]
        _require(_bind(plan, old) and _bind(plan, evidence) and new["runId"] == plan["runId"]
                 and _ms(new["attempt"]) and new["attempt"] == plan["attempt"], "binding")
        _require(all(_id(r[k]) for r in (old, new) for k in ("container", "processRunId", "generation"))
                 and all(_ms(r["pid"]) and r["pid"] > 0 and _ms(r["restarts"]) for r in (old, new))
                 and _ordered([old["started"], evidence["exit"], new["started"]]), "process")
        _require(old["processRunId"] != new["processRunId"] and old["started"] < new["started"],
                 "not-a-replacement")
        changed = old["container"] != new["container"]
        if plan.get("change") is not True or not changed:
            failed.add("unplanned-replacement")
        code, term, kill = evidence["code"], evidence["term"], evidence["kill"]
        _require(_ms(code) and code <= 255, "exit-code")
        if term is not None:
            _require(_ordered([old["started"], term, evidence["exit"]]), "term")
        if kill is not None:
            _require(_ordered([old["started"], kill, evidence["exit"]])
                     and (term is None or term <= kill), "kill")
        if evidence["kernelOom"] is True and kill is None and code == 137:
            kind = "oom"
            failed.add("oom")
        elif evidence["kernelOom"] is not False:
            missing.add("oom-ambiguous")
        elif not changed and old["restarts"] == new["restarts"] and old["generation"] != new["generation"]:
            if (term is not None and evidence["reason"] in ("confirmed_stall", "startup_deadline")
                    and ((code == 137 and kill is not None) or (code in (0, 143) and kill is None))):
                kind = "supervisor-" + evidence["reason"]
        elif (changed and plan.get("change") is True and _id(plan["ticket"])
              and plan["ticket"] == evidence["ticket"] and plan["target"] == new["container"]
              and evidence["drainAck"] is True and term is not None and kill is None
              and code == 0 and new["restarts"] == 0 and evidence["reason"] == "upgrade"):
            kind = "planned-drain"
        if kind != "planned-drain":
            failed.add("unexpected-exit")
    except (ValueError, KeyError, TypeError, IndexError):
        missing.add("incomplete-evidence")
    return _answer(failed, missing, kind)
