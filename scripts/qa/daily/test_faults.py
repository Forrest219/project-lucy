"""Synthetic timelines only. No worker, real signal, login or HTTP."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import faults
from test_monitor import fixture


def audit(queue=False):
    monitor = fixture(12)
    common = dict(runId="r1", attempt=1, generation="1", processRunId="w")
    plan = dict(common, environment="isolated", scenario="queue" if queue else "worker",
                sha="a"*40, image="b"*64, actor="user", workerMs=8000,
                fault="f", light="l", recovery="r")
    expiry = 13100 if queue else 18300
    t = dict(common, requestId="f", queued=10100, permit=None if queue else 10200,
             worker=None if queue else 10300, expired=expiry, terminate=None if queue else expiry,
             settled=None if queue else expiry+20, helperFreed=None if queue else expiry+21,
             released=expiry+22, cleared=expiry+60, responded=expiry+30,
             waitingAfter=0, permitsAfter=0, helpersAfter=0,
             cause="queueTimeout" if queue else "workerTimeout")
    code = "AUDIT_QUERY_BUSY" if queue else "AUDIT_TRACE_READ_TIMEOUT"
    shared = dict(common, actor="user", cancelled=False, deadline=21000, retries=0)
    f = dict(shared, requestId="f", route="/api/admin/audit", traceSchema=1, start=10050,
             end=expiry+40, client=503, nginx=503, app=503, ok=False, code=code,
             appCode=code, retryable=False, retryAfter="3")
    regular = dict(shared, client=200, app=200, nginx=200, truth=True, ok=True)
    l = dict(regular, requestId="l", route="/api/admin/audit/status", start=11100, end=11130)
    r = dict(regular, requestId="r", route="/api/admin/audit", traceSchema=1,
             start=expiry+100, end=expiry+200)
    return plan, [f, l, r], t, monitor


def process():
    binding = dict(runId="r1", attempt=1, generation="1", processRunId="w")
    plan = dict(binding, change=False)
    old = dict(binding, container="c1", pid=201, started=100, restarts=0)
    new = dict(old, processRunId="w2", pid=202, started=10001, generation="2")
    ev = dict(binding, old=old, new=new, exit=10000, term=1000, kill=9999, kernelOom=False,
              code=137, reason="confirmed_stall")
    return plan, ev


class TestFaults(unittest.TestCase):
    def test_audit_paths(self):
        for queue, code in [(False, "AUDIT_TRACE_READ_TIMEOUT"), (True, "AUDIT_QUERY_BUSY")]:
            self.assertEqual(faults.audit_fault(*audit(queue)),
                             dict(result="PASS", errors=[], classification=code))

    def test_client_cancel_and_late_response(self):
        p, rows, t, m = audit()
        rows[0].update(client=None, nginx=499, cancelled=True)
        out = faults.audit_fault(p, rows, t, m)
        self.assertEqual((out["result"], out["classification"]), ("FAIL", "cancelled"))
        self.assertIn("cancelled", out["errors"])

    def test_queue_cannot_claim_permit_or_helper_rejection(self):
        p, rows, t, m = audit(True)
        for mod in [dict(permit=12000), dict(worker=12001), dict(cause="helperRejected"),
                    dict(expired=13099), dict(terminate=13100)]:
            self.assertIn("queue-stage", faults.audit_fault(p, rows, dict(t, **mod), m)["errors"])

    def test_worker_deadline_termination_release_and_recovery(self):
        p, rows, t, m = audit()
        for mod in [dict(expired=18299), dict(cause="queueTimeout"), dict(terminate=None),
                    dict(queued=5000), dict(helperFreed=18300), dict(settled=None),
                    dict(released=19500), dict(permitsAfter=1), dict(helpersAfter=1)]:
            self.assertEqual(faults.audit_fault(p, rows, dict(t, **mod), m)["result"], "FAIL")
        self.assertEqual(faults.audit_fault(dict(p, workerMs=9900), rows, t, m)["result"], "FAIL")
        del t["released"]
        self.assertEqual(faults.audit_fault(p, rows, t, m)["result"], "BLOCKED")

    def test_response_identity_parallel_control_and_retry(self):
        for idx, mod in [(0, dict(traceSchema=True)), (0, dict(retryAfter="4")),
                         (0, dict(code="AUDIT_QUERY_BUSY")), (0, dict(ok=True)),
                         (0, dict(app=499)), (0, dict(retries=1)), (0, dict(deadline=13000)),
                         (1, dict(start=10099)), (1, dict(client=502)), (1, dict(truth=False)),
                         (2, dict(actor="other")), (2, dict(start=18310)), (2, dict(ok=False))]:
            p, rows, t, m = audit()
            rows[idx].update(mod)
            self.assertEqual(faults.audit_fault(p, rows, t, m)["result"], "FAIL", mod)
        p, rows, t, m = audit()
        self.assertEqual(faults.audit_fault(p, rows+rows[:1], t, m)["result"], "FAIL")
        self.assertEqual(faults.audit_fault(p, rows[:-1], t, m)["result"], "BLOCKED")

    def test_isolation_probe_coverage_and_failure(self):
        p, rows, t, m = audit()
        self.assertEqual(faults.audit_fault(dict(p, environment="public"), rows, t, m)["result"], "BLOCKED")
        self.assertEqual(faults.audit_fault(p, rows, t, fixture(5))["result"], "BLOCKED")
        m[1][8]["http"] = 503
        self.assertEqual(faults.audit_fault(p, rows, t, m)["result"], "FAIL")

    def test_supervisor_kill_without_restart_and_oom_evidence(self):
        p, e = process()
        out = faults.replacement(p, e)
        self.assertEqual((out["result"], out["classification"]), ("FAIL", "supervisor-confirmed_stall"))
        self.assertEqual(faults.replacement(p, dict(e, term=None, kill=None))["classification"], "unknown")
        self.assertEqual(faults.replacement(p, dict(e, kill=None, kernelOom=True))["classification"], "oom")
        self.assertEqual(faults.replacement(p, dict(e, kernelOom=True))["classification"], "unknown")

    def test_planned_drain(self):
        p, e = process()
        p.update(change=True, target="c2", ticket="t1")
        e.update(drainAck=True, reason="upgrade", ticket="t1", kill=None, code=0)
        e["new"].update(container="c2", generation="1")
        self.assertEqual(faults.replacement(p, e)["result"], "PASS")
        for mod in [dict(ticket="another"), dict(kill=9999), dict(drainAck=False), dict(code=137)]:
            self.assertEqual(faults.replacement(p, dict(e, **mod))["result"], "FAIL")


if __name__ == "__main__":
    unittest.main()
