import { test } from "node:test";
import assert from "node:assert/strict";
import { checkContinuity } from "../req0310-continuity.mjs";

const plan = { runId: "r", seconds: 2, admin: 2, mcp: 2 };
const ok = { status: 200, ok: true };
const route = { livez: ok, readyz: ok, health: ok };
const now = Date.now();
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
