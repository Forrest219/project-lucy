import { test } from "node:test";
import assert from "node:assert/strict";
import { checkContinuity } from "../req0310-continuity.mjs";
import { questions, verifyRows } from "../req0310-q8.mjs";

import { armQuestions, assertArm, buildEvidenceManifest, checkEvidenceManifest, checkNegativeControls,
  dualSample, matchesCandidate, naturalCycle, reconcileExitWindow, scheduleDualSamples } from "../req0310-mixed.mjs";
import { DatabaseSync } from "node:sqlite";

const plan = { runId: "r", seconds: 2, admin: 2, mcp: 2 };
const ok = { status: 200, ok: true };
const route = { livez: ok, readyz: ok, health: ok };
const now = Date.now();
test("Q8 checks the full multiset, preserving duplicates, column identity and nulls", () => {
  const cases = questions();
  assert.deepEqual(cases.map(item => item.rows.length), [1, 714, 874, 959, 955, 707, 18, 201]);
  assert.deepEqual(cases[0].rows, [[4410, 30814]]);
  const item = cases[1];
  const response = rows => ({ structuredContent: { headers: item.columns, rows } });
  const ok = verifyRows(item, response(item.rows));
  assert.deepEqual(verifyRows(item, response([...item.rows].reverse())), ok);
  const copy = structuredClone(item.rows);
  copy[10][3] = "";
  assert.throws(() => verifyRows(item, response(copy)), /truth/);
  assert.throws(() => verifyRows(item, response([item.rows[1], ...item.rows.slice(1)])), /truth/);
  assert.throws(() => verifyRows(item, response(item.rows.slice(1))), /shape/);
  assert.throws(() => verifyRows(item, { structuredContent: {
    headers: [...item.columns].fill("order_id"), rows: item.rows
  } }), /columns/);
});
function sample(tick) {
  return { runId: "r", tick, tsMs: now + tick * 1000, newUncleanExits: 0, oomKills: 0,
    direct: route, gateway: route, heartbeat: { pid: 14, startedAt: new Date(now - 60000).toISOString(),
      updatedAt: new Date(now).toISOString(), processRunId: "run", generation: 1, batch: "b", cleanExit: false },
    requests: ["admin", "mcp"].map(kind => ({ kind, id: kind + tick, ...ok })) };
}
test("accepts complete dual-path observations only", () => {
  assert.equal(checkContinuity(plan, [sample(0), sample(1)]).verdict, "PASS");
  for (const gap of [{ gateway: null }, { tick: 0 }, { runId: "previous" }, { requests: [] },
    { requests: sample(0).requests }, { heartbeat: null }, { oomKills: undefined }, { tsMs: now }]) {
    assert.equal(checkContinuity(plan, [sample(0), { ...sample(1), ...gap }]).verdict, "BLOCKED");
  }
});
test("known failures win over gaps, including same-PID replacement and HTTP 200 tool errors", () => {
  for (const failure of [{ heartbeat: { ...sample(1).heartbeat, processRunId: "next" } },
    { newUncleanExits: 1 }, { oomKills: 1 }, { requests: [{ ...ok, ok: false }] },
    { requests: [{ error: "timeout" }] }, { requests: [{ error: "reset" }] },
    ...[500, 502, 503].map(status => ({ gateway: { ...route, readyz: { status, ok: false } } }))]) {
    assert.equal(checkContinuity(plan, [sample(0), { ...sample(1), ...failure }]).verdict, "FAIL");
  }
});

const protectedState = { active: true, arm: "U", proofState: "unavailable",
  proofReason: "execution_gate_armed", detailReadiness: "protected_blocked",
  connections: 12, unknown: 11, rebuilds: 0 };

test("U requires the real guard state and eight aggregate results with stable truth", () => {
  for (const patch of [{ unknown: 12 }, { proofReason: null }, { rebuilds: 1 }, { detailReadiness: "ready" }])
    assert.throws(() => assertArm("U", { ...protectedState, ...patch }));
  const cases = armQuestions("U");
  assert.ok(cases.every(q => q.args.measures?.length));
  assert.deepEqual(cases.map(q => q.rows.length), [1,714,874,959,955,707,18,201]);
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE orders(id INTEGER PRIMARY KEY, region TEXT, amount INTEGER, note TEXT)");
    const insert = db.prepare("INSERT INTO orders VALUES (?,?,?,?)");
    for (const item of questions().filter(q => q.args.filters)) for (const row of item.rows) insert.run(...row);
    for (const item of cases.filter(q => q.args.filters)) {
      const rows = db.prepare("SELECT id,region,note,sum(amount) AS total FROM orders WHERE id / 10000 = ? GROUP BY id,region,note")
        .all(item.args.filters[0].value).map(r => [r.id,r.region,r.note,r.total]);
      verifyRows(item, { structuredContent: { headers: item.columns, rows } });
    }
  } finally { db.close(); }
});

test("six probes retain gateway-only failures and missing heartbeat independently", async () => {
  const rows = await Promise.all([0,1].map(async tick => {
    const base = sample(tick);
    const row = await dualSample({ runId:"r", tick, readState:async () => base,
      probe:async (route,endpoint) => route === "gateway" && endpoint === "readyz" && tick
        ? new Response("<html>503</html>", { status:503 }) :
        Response.json({ ok:true, data:{ status:"ok", ktxRuntime:{ ready:true } } }) });
    return { ...row, tsMs:base.tsMs, requests:base.requests };
  }));
  assert.equal(rows[1].gateway.readyz.status, 503);
  assert.equal(rows[1].direct.readyz.ok, true);
  assert.equal(checkContinuity(plan, rows).verdict, "FAIL");
  const gap = await dualSample({ runId:"r", tick:1, readState:async () => { throw Error(); },
    probe:async () => Response.json({ok:true, data:{ status:"ok", ktxRuntime:{ready:true} }}) });
  assert.equal(checkContinuity(plan,[rows[0], { ...gap, tsMs:now+1000, requests:sample(1).requests }]).verdict,"BLOCKED");
});

test("natural cycle runs four lanes independently and spaces the last pair from completion", async () => {
  let time = 0;
  const pending = new Set();
  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      function cancel() { pending.delete(timer); reject(signal.reason); }
      const timer = { at: time+ms, resolve() { signal?.removeEventListener("abort",cancel); resolve(); } };
      signal?.addEventListener("abort",cancel,{once:true});
      pending.add(timer);
    });
  }
  const items = armQuestions("U");
  const events = [];
  const params = {
    now:() => time, wait, arm:"U", readArm:async () => protectedState,
    admins:[1,2,3,4].map(i => ({sessionId:String(i),read: async () => { await wait(10); return ok; }})),
    query:async ({limit, ...args}) => {
      const item = items.find(q => JSON.stringify(q.args) === JSON.stringify(args));
      assert.equal(limit,1000);
      await wait(events.length ? 5 : 61000);
      return {status:200, result:{structuredContent:{headers:item.columns, rows:item.rows}}};
    }, observe:r => events.push(r)
  };
  await assert.rejects(naturalCycle({...params, admins:Array(4).fill(params.admins[0])}),/sessions/);
  const running = naturalCycle(params);
  let done = false;
  running.finally(() => { done=true; }).catch(() => {});
  for (let i=0; i<120 && !done; i++) {
    await new Promise(resolve => setImmediate(resolve));
    const timer = [...pending].sort((a,b) => a.at-b.at)[0];
    if (timer) { time=timer.at; pending.delete(timer); timer.resolve(); }
  }
  assert.ok(done);
  const result = await running;
  assert.equal(result.calls,14);
  assert.equal(result.reads,56);
  const queries = events.filter(e => e.kind === "mcp");
  for (const i of [8,10,12]) assert.equal(queries[i].begin - queries[i-1].end,180000);
  assert.equal(result.elapsedMs-queries.at(-1).end,180000);
});

test("predeclared controls reject unexpected, duplicated, missing or mistimed denials", () => {
  const event = { runId:"r", caseId:"RS-11", target:"mcp", generation:3,
    requestId:"one", code:"protected_blocked", tsMs:1250 };
  const expected = [{ ...event, fromMs:1000, toMs:1500, count:1 }];
  assert.equal(checkNegativeControls(expected, [event]), "PASS");
  for (const events of [[], [event,event], [{...event, tsMs:2000}], [{...event, requestId:"two"}],
    [{...event,generation:4}], [{...event,code:"timeout"}]]) {
    assert.equal(checkNegativeControls(expected, events), "FAIL");
  }
  assert.equal(checkNegativeControls(expected, [{...event, tsMs:null}]), "BLOCKED");
  assert.equal(checkNegativeControls([], []), "BLOCKED");
});

test("dual probes launch on fixed seconds, retain a late failure and drain in tick order", async () => {
  let time = 0, finished = false;
  const launches = [];
  const slow = Promise.withResolvers();
  const running = scheduleDualSamples({
    runId: "r", seconds: 2, now: () => time, wallNow: () => now + time,
    wait: async ms => { time += ms; },
    readState: async () => sample(0),
    probe: async (route, endpoint) => {
      launches.push(time);
      if (route === "gateway" && endpoint === "health" && !time) return slow.promise;
      return Response.json({ ok: true, data: { status: "ok", ktxRuntime: { ready: true } } });
    }
  }).then(rows => { finished = true; return rows; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(launches, [...Array(6).fill(0), ...Array(6).fill(1000)]);
  assert.equal(finished, false);
  time = 1700;
  slow.resolve(new Response("gateway unavailable", { status: 502 }));
  const rows = await running;
  assert.deepEqual(rows.map(r => [r.tick, r.monotonicMs, r.tsMs]), [[0,0,now],[1,1000,now+1000]]);
  assert.deepEqual(rows[0].gateway.health, { status: 502, ok: false, ms: 1700 });
  rows.forEach(r => { r.requests = sample(r.tick).requests; });
  assert.equal(checkContinuity(plan, rows).verdict, "FAIL");
});

test("a missed slot is not backfilled or renumbered", async () => {
  let time = 0;
  const rows = await scheduleDualSamples({
    runId: "r", seconds: 3, now: () => time, wallNow: () => now + time,
    wait: async ms => { time += ms + 1100; }, readState: async () => sample(0),
    probe: async () => Response.json({ ok: true, data: { status: "ok", ktxRuntime: { ready: true } } })
  });
  assert.deepEqual(rows.map(r => r.tick), [0, 2]);
  rows.forEach(r => { r.requests = sample(r.tick).requests; });
  const result = checkContinuity({ ...plan, seconds: 3 }, rows);
  assert.equal(result.verdict, "BLOCKED");
  assert.deepEqual(result.missing, ["coverage"]);
});

test("cancellation does not abandon outstanding reads", async () => {
  const stop = new AbortController();
  const slow = Promise.withResolvers();
  let settled = false;
  const running = scheduleDualSamples({
    runId: "r", seconds: 2, now: () => 0, signal: stop.signal,
    wait: async () => stop.abort(new Error("cancelled")),
    readState: () => slow.promise, probe: async () => new Response("", { status: 500 })
  }).finally(() => { settled = true; });
  const cancelled = assert.rejects(running, /cancelled/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  slow.resolve(sample(0));
  await cancelled;
});

test("a frozen candidate and complete file set are checked against the original redacted bytes", () => {
  const candidate = { runId: "r", commit: "a".repeat(40), imageDigest: "sha256:" + "b".repeat(64) };
  const entries = ["direct.jsonl", "logs/gateway.jsonl"].map((path, i) =>
    ({ path, runId: "r", data: Buffer.from(i ? "脱敏\n" : "abc") }));
  const expected = { ...candidate, paths: entries.map(e => e.path) };
  assert.ok(matchesCandidate(expected, candidate));
  assert.equal(matchesCandidate(expected, { ...candidate, imageDigest: "sha256:" + "c".repeat(64) }), false);
  assert.equal(matchesCandidate({}, {}), false);
  const manifest = buildEvidenceManifest(candidate, entries);
  assert.equal(manifest.files[0].sha256, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(manifest.files[1].bytes, 7);
  const check = (patch, raw = entries) => checkEvidenceManifest(expected, { ...manifest, ...patch }, raw);
  assert.equal(check({}, [...entries].reverse()), "VERIFIED");
  for (const patch of [{ imageDigest: "sha256:" + "c".repeat(64) }, { commit: "d".repeat(40) },
    { runId: "old" }, { files: manifest.files.slice(1) }, { files: Array(2).fill(manifest.files[0]) },
    { files: manifest.files.map(f => ({ ...f, bytes: f.bytes + 1 })) }]) assert.equal(check(patch), "BLOCKED");
  assert.equal(check({ files: manifest.files.slice(1) }, entries.slice(1)), "BLOCKED");
  for (const patch of [{ runId: "old" }, { path: "../other" }, { path: entries[1].path },
    { data: Buffer.alloc(0) }, { data: Buffer.from("abd") }]) {
    assert.equal(check({}, [{ ...entries[0], ...patch }, entries[1]]), "BLOCKED");
  }
  assert.throws(() => buildEvidenceManifest({ ...candidate, imageDigest: "latest" }, entries));
});

test("late unclean exits use actual exit time, de-duplicate old reports and require a drained cursor", () => {
  const window = { instanceId: "i", fromMs: 1000, toMs: 3000, cursorComplete: true, drained: true };
  const old = { instanceId: "i", prevRunId: "old", exitMs: 999, detectedMs: 1500 };
  const late = { ...old, prevRunId: "next", exitMs: 2999, detectedMs: 5000 };
  assert.equal(reconcileExitWindow(window, [old,old]).verdict, "VERIFIED");
  assert.deepEqual(reconcileExitWindow(window, [old,late,{ ...late, detectedMs: 5010 }]),
    { verdict: "FAIL", newUncleanExits: 1, gap: false });
  for (const patch of [{ drained: false }, { cursorComplete: false }]) {
    assert.equal(reconcileExitWindow({ ...window, ...patch }, []).verdict, "BLOCKED");
    assert.equal(reconcileExitWindow({ ...window, ...patch }, [late]).verdict, "FAIL");
  }
  assert.equal(reconcileExitWindow(window, [{ ...late, exitMs: undefined }]).verdict, "BLOCKED");
});
