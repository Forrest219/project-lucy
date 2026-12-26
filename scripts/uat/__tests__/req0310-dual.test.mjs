import test from "node:test";
import assert from "node:assert/strict";
import { admit, collectWindow, replayControls } from "../req0310-dual.mjs";

const identity = { runId: "test", commit: "e".repeat(40), imageDigest: "sha256:" + "f".repeat(64), productVersion: "0.44.2" };
const candidate = { ...identity, owner: true, gitDirty: false, policyHealthy: true, policyVersion: "abc", clockSkewMs: 10 };
test("RS-00 rejects wrong candidates, incomplete roles and clock mismatch", () => {
  assert.ok(admit(identity, candidate));
  for (const patch of [{ imageDigest: "sha256:" + "b".repeat(64) }, { commit: "d".repeat(40) },
    { productVersion: null }, { owner: false }, { gitDirty: true }, { policyHealthy: false },
    { policyVersion: "" }, { clockSkewMs: 1001 }, { clockSkewMs: null }])
    assert.equal(admit(identity, { ...candidate, ...patch }), false);
});

const plan = { runId: "test", seconds: 2, admin: 1, mcp: 1 };
const initial = { heartbeat: { processRunId: "start", pid: 4, batch: "b", generation: 1,
  startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), cleanExit: false } };
const args = { plan, initial, readState: async () => ({ ...initial, newUncleanExits: 0, oomKills: 0 }),
  probe: async () => Response.json({ ok: true, data: { status: "ok", ktxRuntime: { ready: true } } }),
  workload: async observe => {
    for (const kind of ["admin", "mcp"]) observe({ kind, id: kind, status: 200, ok: true });
  } };
test("RS-11 controls detect violations without rewriting positive evidence", async () => {
  const { result, rows } = await collectWindow(args);
  assert.equal(result.verdict, "PASS");
  const saved = structuredClone(rows);
  const controls = replayControls(plan, rows);
  assert.equal(controls.length, 13);
  for (const c of controls) {
    assert.equal(c.actual, c.expected, c.name);
    assert.equal(c.newUncleanExits, c.expectedCount);
  }
  assert.deepEqual(rows, saved);
  assert.throws(() => replayControls(plan, rows.slice(1)), /baseline/);
});
test("RS-11 fails startup generation loss and workload exceptions despite missing counts", async () => {
  const { result } = await collectWindow({ ...args, plan: { ...plan, seconds: 1 },
    initial: { heartbeat: { processRunId: "older" } }, workload: async () => { throw Error("failed"); } });
  assert.equal(result.verdict, "FAIL");
  assert.deepEqual(result.failures, ["workload_failed", "startup_generation_changed"]);
});
