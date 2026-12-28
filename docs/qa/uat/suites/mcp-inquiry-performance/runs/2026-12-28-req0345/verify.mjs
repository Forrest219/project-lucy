// Check public counts and denominator coverage. No private prompts or credentials.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyMatrix, verifyStackWindow, verifyAbort } from "../../../../../../../scripts/uat/lib/req0333-window.mjs";
const read = file => readFileSync(new URL(file, import.meta.url), "utf8").trim();
const data = file => JSON.parse(read(file));
const windowDir = "../../../req0333-audit-trace-month-window/runs/2026-12-28-req0346/";
const rows = file => read(windowDir + file + ".jsonl").split("\n").map(JSON.parse);
const { sessions, audit } = data("sc11.json");
assert.equal(sessions.length, 30);
assert.equal(new Set(sessions.map(s => s.digest)).size, 30);
const actual = new Map();
for (const profile of ["canonical", "legacy"]) {
  for (const task of ["discovery", "read", "recover", "fresh", "old"]) {
    const group = sessions.filter(s => s.profile === profile && s.type === task);
    assert.deepEqual(group.map(s => s.i).sort(), [1, 2, 3]);
    for (const s of group) {
      assert(s.ok && s.unique && s.listed && s.correct && s.recovered && s.exit === 0 && s.elapsed <= 120000);
      assert(s.calls[s.hit]?.returned && !s.calls[s.hit].error);
      if (task === "recover") {
        assert.equal(s.calls.filter(c => c.isRejectedTarget).length, 1);
        assert(s.calls.slice(0, s.hit).some(c => c.isRejectedTarget && c.error));
      }
      for (const call of s.calls) {
        assert(call.returned);
        const outcome = !call.error ? "ok" : call.isRejectedTarget ? "denied" : "error";
        const key = [profile, call.name, outcome].join("/");
        actual.set(key, (actual.get(key) ?? 0) + 1);
      }
    }
  }
}
for (const row of audit) {
  assert.equal(row.tool_identity_status, "verified");
  const key = [row.tool_profile, row.requested_tool, row.outcome].join("/");
  assert(Number.isInteger(row.n) && row.n > 0 && actual.get(key) >= row.n);
  actual.set(key, actual.get(key) - row.n);
}
assert([...actual.values()].every(n => n === 0));
verifyMatrix(rows("probe-site-scale-month"), "site");
verifyMatrix(rows("probe-daily-month"), "daily");
const pair = rows("probe-site-scale-pair");
verifyMatrix(pair, "pair");
for (const [parallel, maxMs, peak] of [[1, 4847, 4837], [2, 378, 368]]) {
  const cold = pair.filter(x => x.branch === "legacy" && x.phase === "cold" && x.parallel === parallel);
  assert.equal(Math.max(...cold.flatMap(x => x.answer.map(a => a.ms))), maxMs);
  assert.equal(Math.max(...cold.map(x => x.maxLagMs)), peak);
}
verifyAbort(rows("probe-cancel").find(x => x.phase === "cancel"));
const { results } = data(windowDir + "summary.json");
assert.deepEqual(results.map(r => r.caseId), ["R0", "01", "02", "03", "04"].map(id => "UAT-0333-" + id));
assert(results.every(r => r.status === "PASS"));
const stack = results[1].detail.stackScale720h;
verifyStackWindow(stack.cold);
verifyStackWindow(stack.warm);
const samples = rows("sentinel");
const summary = data(windowDir + "sentinel-summary.json");
assert.equal(samples.length, summary.sampleCount);
assert.equal(samples.length, 171);
assert(samples.every(t => t.readyz.dataStatus === "degraded"));
for (const [i, tick] of samples.entries()) {
  assert.equal(tick.tick, i);
  for (const key of ["livez", "readyz", "health"]) assert.equal(tick[key].status, 200);
  assert(tick.health.snapshot.eventLoop.maxMs <= 1000);
  if (i) {
    const gap = Date.parse(tick.ts) - Date.parse(samples[i - 1].ts);
    assert(gap >= 0 && gap <= 2000);
  }
}
const direct = data("direct.json");
assert.equal(Object.keys(direct.perScenario).length, 17);
for (const group of Object.values(direct.perScenario)) {
  for (const k of ["planned", "started", "completed", "correct"]) assert.equal(group.counts[k], 20);
  assert.equal(group.absolute.verdict, "PASS");
}
assert.deepEqual(direct.actualOutcomes, { correct: 220, denied: 120 });
assert.equal(direct.sentinel.verdict, "PASS");
assert.equal(direct.status, "SEED_ONLY");
const { calibration, combined } = data("summary.json");
const total = obj => Object.values(obj).reduce((a,b) => a + b, 0);
assert.equal(combined.fingerprints.candidateFingerprint, direct.digests.candidateFingerprint);
assert.equal(combined.fingerprints.runnerCheckout, direct.digests.candidateFingerprint);
const groupIds = ["SIMPLE", "FOLLOW", "FOLLOW_REGION", "FOLLOW_JOIN", "JOIN"].map(id => id + "_WARM");
for (const [run, counts] of [[calibration, [1, 2, 0, 0, 2]], [combined, [2, 1, 1, 0, 2]]]) {
  assert.deepEqual(run.groups.map(g => g.id), groupIds);
  assert.deepEqual(run.groups.map(g => g.verified), counts);
  assert.equal(run.turns, 33);
  assert.equal(run.readiness.true, 33);
  assert.equal(total(run.checks), 33);
  assert.equal(total(run.reasons), 33);
  assert.equal(run.calls, run.replies);
  assert.equal(run.auditIncludingControls.verified, run.calls + 2);
  assert.equal(run.verdict, "FAIL");
  assert.deepEqual(run.restricted.profile, {TABLE_A_pass: 3, TABLE_AB_pass: 3});
}
console.log("Public counts verified. Both product MIP verdicts remain FAIL.");
