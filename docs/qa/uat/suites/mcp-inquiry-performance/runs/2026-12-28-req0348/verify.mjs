// Public completeness check, not a substitute for the raw transcript verifier.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const direct = read("direct.json");
const candidate = read("candidate.json");
const history = read("history.json");
const [interrupted, paired] = read("diagnosis.json");
const previous = read("../2026-12-28-req0345/summary.json");
const size = { SIMPLE_WARM: 1, FOLLOW_WARM: 3, FOLLOW_REGION_WARM: 3, FOLLOW_JOIN_WARM: 3, JOIN_WARM: 1 };
assert.equal(direct.status, "SEED_ONLY");
assert.equal(direct.attemptCount, 340);
assert.deepEqual(direct.actualOutcomes, { correct: 220, denied: 120 });
const controls = {
  NO_QUERY: "QB-BIZ-01", READONLY_OPS: "QB-OPS-01", OPS_SUPERSTORE: "QB-BIZ-01",
  FROZEN_W0: "QB-OPS-06", UNKNOWN_JOIN: "QB-BIZ-01", CROSS_CONN: "QB-DB-01"
};
const ids = Object.keys(size);
for (const [kind, question] of Object.entries(controls)) {
  const id = "DENIAL_" + kind + "_WARM";
  ids.push(id, id + "__legal_control__" + question);
}
assert.deepEqual(Object.keys(direct.perScenario).sort(), ids.sort());
assert.equal(direct.digests.environmentFingerprint, "sha256:b87231f146eee6c85f8da72a108a79aba9ebaf8a382004f8ffd999513c159892");
assert.equal(candidate.fingerprints.environmentFingerprint, direct.digests.environmentFingerprint);
assert.equal(candidate.fingerprints.runnerCheckout, "git:95c26e74575283222e2360610de1698d7349d137");
assert.equal(candidate.fingerprints.runnerCheckout, direct.digests.candidateFingerprint);
assert.equal(candidate.fingerprints.fixtureDigest, candidate.independentFixtureDigest);
for (const [id, row] of Object.entries(direct.perScenario)) {
  assert.equal(row.scenarioId, id);
  assert.equal(row.absolute.verdict, "PASS");
  assert.equal(row.relative.verdict, "SEED_ONLY");
  for (const key of ["planned", "started", "completed", "correct"]) assert.equal(row.counts[key], 20);
}
assert.equal(direct.sentinel.verdict, "PASS");
assert(direct.sentinel.continuityVerified && direct.sentinel.sampleCount === 12);
assert.equal(direct.sentinel.metrics.degradedTicks, 12);
assert.equal(history.length, 2);
for (const [i, old] of [previous.calibration, previous.combined].entries()) {
  assert.equal(history[i].sourceDigest, old.raw);
  assert.deepEqual(history[i].groups, old.groups);
  assert.deepEqual(history[i].checks, old.checks);
  assert.equal(history[i].records.filter(t => !t.index && !t.calls).length, 4);
}
assert.equal(interrupted.records.length, 1);
assert.equal(interrupted.records[0].reason, "tool_error");
assert.deepEqual(paired.records.map(t => t.key), ["A","B","B","A"]);
assert.deepEqual(paired.records.map(t => t.verdict), ["correct","correct","wrong","correct"]);
for (const t of paired.records) {
  assert(t.unique && t.ready && t.integrity && t.calls > 0 && t.count === 10);
  assert.equal(t.digest, t.key === "A" ? history[1].protocolDigest : paired.records[1].digest);
}
assert.equal(new Set([...paired.records.map(t => t.digest), candidate.protocolDigest]).size, 3);
assert.equal(candidate.protocolDigest, "sha256:bb8acb9ee7fe59858439d72488f8cb68f7a7720fe454fe7e4fb6d12af1c03a4a");
for (const key of ["contractDigest","budgetDigest","questionSetDigest","candidateFingerprint"]) {
  assert.equal(candidate.fingerprints[key], direct.digests[key]);
}
const sum = (rows, key) => rows.reduce((n,t) => n + t[key], 0);
for (const run of [...history, candidate]) {
  assert.equal(run.host,"kscc:1.3.8");
  assert.equal(run.model,"model:glm-5.3-flash");
  assert.equal(run.firstVerdict,"FAIL");
  assert.equal(run.records.length,33);
  assert.equal(new Set(run.records.map(t => t.traceDigest)).size,33);
  assert.deepEqual(run.groups.map(g => g.id),Object.keys(size));
  for (const group of run.groups) {
    let verified = 0;
    for (const ordinal of [1,2,3]) {
      const turns = run.records.filter(t => t.scenario === group.id && t.ordinal === ordinal);
      assert.deepEqual(turns.map(t => t.index), Array.from({ length: size[group.id] }, (_,i) => i));
      if (turns.every(t => t.integrity && t.clockValid && t.check === "correct")) verified++;
    }
    assert.equal(group.verified,verified);
    assert.equal(group.complete,verified === 3);
  }
  for (const t of run.records) {
    assert(t.integrity && t.sessionValid && t.discovery.verified && t.discovery.status === "connected");
    assert.equal(t.first,t.reason);
    assert(t.ms >= t.answerMs && t.answerMs >= 0 && t.ms <= 120000);
    assert.equal(t.clockValid, (t.scenario === "FOLLOW_WARM" && t.index === 2) ||
      (Number.isFinite(t.firstCorrectResultMs) && t.firstCorrectResultMs >= 0 && t.firstCorrectResultMs <= t.answerMs));
    assert.equal(t.calls,t.results);
  }
  for (const [key, actual] of [["check",run.checks],["observation",run.observations]]) {
    const counts = {};
    for (const t of run.records) counts[t[key]] = (counts[t[key]] ?? 0) + 1;
    assert.deepEqual(actual,counts);
  }
  for (const key of ["calls","results"]) assert.equal(run[key],sum(run.records,key));
  assert(sum(run.groups,"verified") < 15);
}
const audit = candidate.auditIncludingControls;
assert.equal(audit.total, candidate.calls + 2);
assert.equal(audit.verified, audit.total);
assert.equal(audit.aliases, 0);
assert.equal(candidate.controls.length,6);
for (const key of ["TABLE_A","TABLE_AB"]) {
  const samples = candidate.controls.filter(t => t.key === key);
  assert.deepEqual(samples.map(t => t.i), [0,1,2]);
  for (const t of samples) assert(t.hit && t.ok && !t.hidden && t.exit === 0 && t.reads > 0);
}
const observations = read("comparison.json");
assert.deepEqual(candidate.groups.map(g => g.verified), [2,3,0,0,2]);
assert.deepEqual(candidate.checks, {correct:17, wrong:3, unknown:13});
assert.equal(candidate.calls,75);
assert.equal(candidate.records.filter(t => !t.index && t.ordersRead).length,12);
assert.equal(candidate.records.filter(t => t.clockValid).length,22);
assert.deepEqual(candidate.records.filter(t => !t.calls).map(t => [t.scenario,t.index]),
  Array(3).fill(["FOLLOW_WARM",2]));
const misses = candidate.records.filter(t => t.check !== "correct");
assert.equal(misses.length,observations.length);
for (const t of misses) {
  const item = observations.find(r => r.traceDigest === t.traceDigest);
  for (const key of ["scenario","ordinal","index","reason"]) assert.equal(item[key],t[key]);
}
assert.equal(observations.flatMap(t => t.queries).filter(q => q.error).length,3);
assert.deepEqual(audit.outcomes,{ok:73,error:3,denied:1});
const margins = observations.filter(t => t.scenario === "FOLLOW_REGION_WARM" && t.index === 2);
assert.deepEqual(margins.map(t => t.maxMarginError <= 1e-8), [true,true,false]);
const joins = observations.filter(t => t.scenario === "FOLLOW_JOIN_WARM" && t.index > 0);
assert.equal(joins.length, 6);
assert(joins.every(t => t.answerRows < 8 && t.answerProjection[0] === 8 && t.answerProjection[2] === "mismatched"));
console.log("Public evidence reconciled. Agent verdict", candidate.firstVerdict, sum(candidate.groups,"verified"), "/ 15");
