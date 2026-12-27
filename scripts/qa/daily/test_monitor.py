"""No site, network, real clocks or subprocesses."""
from concurrent.futures import Future
import json
import pathlib
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import monitor as m


class Clock:
    t = 0

    def utc(self):
        return self.t + 10000

    def mono(self):
        return self.t

    def wait(self, delay):
        self.t += delay


class Inline:
    def __init__(self, max_workers):
        assert max_workers == 6

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def submit(self, fn, *args):
        future = Future()
        future.set_result(fn(*args))
        return future


def body(probe, sha="a"*40, dirty=False):
    if probe == "livez":
        return b'{"ok":true}'
    return json.dumps(dict(ok=True, data=dict(status="ok", gitSha=sha, gitDirty=dirty,
                                               ktxRuntime=dict(ready=True)))).encode()


def fixture(rounds=3, change=False):
    p = dict(runId="r1", attempt=1, rounds=rounds, startMs=10000, sha="a"*40, image="b"*64)
    if change:
        p["change"] = dict(start=30, stopped=32, started=32, opened=34, oldSha="c"*40,
                           oldDirty=True, oldImage="d"*64)
    clients, nginx, events = [], [], []
    for i in range(rounds):
        old = change and i < 32
        ev = dict(runId="r1", attempt=1, cycle=i, container="old" if old else "new",
                  image="d"*64 if old else p["image"], sha="c"*40 if old else p["sha"], dirty=old,
                  generation="1", processRunId="old-w" if old else "w", mcpRunId="m",
                  restarts=0, oom=False, requests={})
        for entry in m.BASE:
            for probe in m.PROBES:
                k = m.request_id(p, entry, i, probe)
                clients.append(dict(requestId=k, runId="r1", attempt=1, cycle=i, entry=entry,
                                    monoMs=i*1000, deadlineMs=11800+i*1000,
                                    atMs=10000+i*1000, lagMs=0, ms=129, probe=probe,
                                    **m._parse(probe, 200, body(probe, ev["sha"], old), None)))
                if entry == "public":
                    nginx.append(dict(requestId=k, http=200))
                if probe != "livez":
                    ev["requests"][k] = 200
        events.append(ev)
    return p, clients, nginx, events


class Tests(unittest.TestCase):
    def test_fixed_clock_and_no_dispatch_without_permission(self):
        p, clients, ng, ev = fixture()
        calls = []

        def fetch(entry, probe, marker):
            calls.append(marker)
            return 200, body(probe), None

        def sample(grant, endpoint):
            return m.sample(p, endpoint, lambda *_: grant, fetch=fetch, clock=Clock(), pool_factory=Inline)

        self.assertEqual([], sample(1, "public"))
        self.assertEqual(calls, [])
        with self.assertRaises(ValueError):
            sample(True, "https://invalid")
        data = sample(True, "public")+sample(True, "direct")
        self.assertEqual([row["atMs"] for row in data[:9:3]], [10000, 11000, 12000])
        self.assertEqual(len(set(calls)), 18)
        self.assertEqual(m.evaluate(p, data, ng, ev)["result"], "PASS")

    def test_fixed_routes_only(self):
        with patch.object(m.subprocess, "run") as run:
            run.return_value.returncode = 0
            run.return_value.stdout = b'{"ok":true}\n200'
            for entry, expected in [("direct", "http://127.0.0.1:5174"),
                                    ("public", "https://lucy.cauchyworks.com:8443")]:
                code, _, err = m._fetch(entry, "livez", "0"*32)
                self.assertEqual((code, err), (200, None))
                args = run.call_args[0][0]
                self.assertEqual(args[-1], expected+"/api/livez?qa_check="+"0"*32)
                self.assertFalse({"-k", "-L", "--retry"}.intersection(args))
                self.assertEqual(run.call_args[1]["timeout"], 1.8)
            run.return_value.returncode = 28
            self.assertEqual(m._fetch("direct", "health", "1"*32), (None, b"", "timeout"))
            for probe in ("health#x", "admin", "../livez"):
                with self.assertRaises(ValueError):
                    m._fetch("public", probe, "0"*32)

    def test_monotonic_overrun_is_missing(self):
        clock = Clock()
        p, _, ng, ev = fixture()
        calls = []

        def fetch(entry, probe, marker):
            calls.append(marker)
            if len(calls) == 1:
                clock.t += 1380
            return 200, body(probe), None

        data = m.sample(p, "public", lambda *_: True, fetch=fetch, clock=clock, pool_factory=Inline)
        self.assertEqual([r["cycle"] for r in data], [0, 2, 2, 2])
        self.assertEqual(m.evaluate(p, data, ng, ev)["result"], "BLOCKED")

    def test_no_more_than_two_inflight_per_probe(self):
        class Deferred(Inline):
            def __enter__(self):
                self.queued = []
                return self

            def submit(self, fn, *args):
                f = Future()
                self.queued.append((f, fn, args))
                return f

            def __exit__(self, *args):
                self.n = len(self.queued)
                for f, fn, vals in self.queued:
                    f.set_result(fn(*vals))

        pool = Deferred(6)
        gaps = []
        res = m.sample(fixture()[0], "public", lambda *_: True, fetch=lambda *_: self.fail(),
                       pool_factory=lambda **_: pool, clock=Clock(), on_gap=gaps.append)
        self.assertEqual([g["gap"] for g in gaps].count("in-flight-limit"), 3)
        self.assertEqual((pool.n, res), (6, []))

    def test_identity_envelope(self):
        for payload in (b'{"ok":true,"ok":false}', b'{"ok":"true"}', b'{"ok":true}',
                        body("health").replace(b'"ready": true', b'"ready": 1'),
                        body("health").replace(b'"ok"', b'"degraded"'), b'NaN',
                        body("health").replace(b'"status": "ok"', b'"status": "degraded"'),
                        body("health").replace(b'"gitDirty": false', b'"gitDirty": 0')):
            self.assertIs(m._parse("health", 200, payload, None)["ok"], False)
        self.assertFalse(m._parse("livez", 200, b'{"ok":false,"ok":true}', None)["ok"])
        self.assertTrue(m._parse("livez", 200, body("livez"), None)["ok"])

    def test_join_and_errors(self):
        p, clients, ng, ev = fixture()
        ok = m.evaluate(p, clients, ng, ev)
        self.assertEqual([ok[k] for k in ("result", "runId", "sha", "generation", "rounds", "matched", "maxMs", "attempt", "image")],
                         ["PASS", "r1", "a"*40, "1", 3, 18, 129, 1, "b"*64])
        for i, update in [(0, dict(ms=1801)), (1, dict(sha="a"*39+"b")),
                          (2, dict(dirty=True)), (1, dict(ok=False)), (4, dict(http=503))]:
            out = m.evaluate(p, [dict(r, **update) if j == i else r for j, r in enumerate(clients)], ng, ev)
            self.assertEqual(out["result"], "FAIL")
        for data in (clients[:-1], clients+[clients[0]], [dict(clients[0], atMs=99999)]+clients[1:]):
            self.assertEqual(m.evaluate(p, data, ng, ev)["result"], "BLOCKED")
        self.assertEqual(m.evaluate(p, clients, ng[:-1], ev)["result"], "BLOCKED")
        self.assertEqual(m.evaluate(p, clients, ng, ev[:-1])["result"], "BLOCKED")
        ev[0]["requests"].clear()
        self.assertEqual(m.evaluate(p, clients, ng, ev)["result"], "BLOCKED")

    def test_replacement_oom_and_client_timeout(self):
        p, clients, ng, ev = fixture()
        for change in [dict(processRunId="other"), dict(generation="2"), dict(restarts=1),
                       dict(mcpRunId="new"), dict(oom=True), dict(container="other")]:
            out = m.evaluate(p, clients, ng, [ev[0], dict(ev[1], **change), ev[2]])
            self.assertEqual(out["result"], "FAIL")
        for code in (499, 502):
            clients[0].update(http=None, error="timeout", ok=False)
            ng[0]["http"] = code
            out = m.evaluate(p, clients, ng, ev)
            self.assertEqual(out["counts"]["timeout"], 1)
            self.assertEqual(out["counts"][f"nginx-{code}"], 1)
            self.assertEqual(out["result"], "FAIL")
            self.assertEqual(out["windows"], [[0, 1]])

    def test_ingress_only_and_clock_drift(self):
        p, clients, ng, ev = fixture()
        ng[0]["http"] = 502
        out = m.evaluate(p, clients[1:], ng, ev)
        self.assertEqual(out["result"], "FAIL")
        self.assertEqual(out["counts"]["nginx-502"], 1)
        ng[0]["http"] = 200
        clients[-1]["monoMs"] += 999
        self.assertIn("clock-gap", m.evaluate(p, clients, ng, ev)["errors"])

    def test_post_observation_and_zero(self):
        p, clients, ng, ev = fixture(94, change=True)
        self.assertEqual(m.evaluate(p, clients, ng, ev)["result"], "BLOCKED")
        p, clients, ng, ev = fixture(95, change=True)
        self.assertEqual(m.evaluate(p, clients, ng, ev)["result"], "PASS")
        p["change"]["stopped"] = 31
        ev[31] = dict(cycle=31, runId="r1", attempt=1, running=False, requests={})
        for row in clients[31*6:32*6]:
            if row["entry"] == "direct":
                row.update(http=None, error="connect", ok=False)
            else:
                row.update(http=502, ok=False)
        for row in ng[31*3:32*3]:
            row.update(http=502)
        out = m.evaluate(p, clients, ng, ev)
        self.assertEqual(out["result"], "FAIL")
        self.assertEqual(out["counts"]["planned-disconnect"], 3)
        self.assertEqual(out["windows"], [[31, 32]])

    def test_maintenance(self):
        p, clients, ng, ev = fixture(96, change=True)
        client = clients[30*6+1]
        marker = client["requestId"]
        client.update(http=503, ok=False, reason="draining")
        ng[30*3+1]["http"] = ev[30]["requests"][marker] = 503
        rule = dict(reason="draining", start=30, end=32, limit=1, ids=[marker])
        out = m.evaluate(p, clients, ng, ev, rule)
        self.assertEqual((out["result"], out["controlled"], out["windows"]), ("PASS", 1, [[30, 31]]))
        self.assertEqual(m.evaluate(p, clients, ng, ev)["result"], "FAIL")
        self.assertEqual(m.evaluate(p, clients, ng, ev, dict(rule, end=90))["result"], "BLOCKED")
        client["reason"] = "stuck"
        self.assertEqual(m.evaluate(p, clients, ng, ev, rule)["result"], "FAIL")
        client["reason"] = "draining"
        second = clients[30*6+4]
        second.update(http=503, ok=False, reason="draining")
        rule["ids"].append(second["requestId"])
        ev[30]["requests"][second["requestId"]] = 503
        self.assertIn("maintenance-limit", m.evaluate(p, clients, ng, ev, rule)["errors"])


if __name__ == "__main__":
    unittest.main()
