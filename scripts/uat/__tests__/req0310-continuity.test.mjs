import { test } from "node:test";
import assert from "node:assert/strict";
import { checkContinuity } from "../req0310-continuity.mjs";
import { questions, verifyRows, readApi } from "../req0310-q8.mjs";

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

test("Q8 distinguishes trace refusals and HTML 503 without forwarding arbitrary strings", async () => {
  const probe = (type, code) => readApi(async () => ({
    res: new Response("private", { status: 503, headers: { "content-type": type } }),
    body: { error: { code, message: "private" } }
  }), "/private");
  const busy = await probe("application/json; charset=utf-8", "AUDIT_QUERY_BUSY");
  assert.equal(busy.code, "AUDIT_QUERY_BUSY");
  assert.equal(busy.ok, false);
  const gateway = await probe("text/html", "AUDIT_QUERY_BUSY");
  assert.equal(gateway.format, "html");
  assert.equal(gateway.code, undefined);
  const unknown = await probe("application/json", "PRIVATE_VALUE");
  assert.equal(unknown.code, undefined);
  assert.doesNotMatch(JSON.stringify([busy, gateway, unknown]), /private/i);
});
