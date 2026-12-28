// This reconciles redacted summaries only. It cannot change an acceptance verdict.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (name) => JSON.parse(readFileSync(new URL(name + ".json", import.meta.url)));
const h = read("history");
const sum = (xs, k) => xs.reduce((n, x) => n + x[k], 0);
const total = (o) => Object.values(o).reduce((x, y) => x + y, 0);
assert.equal(h.runs.length, 9);
assert.equal(new Set(h.runs.map((r) => r.sha256)).size, 9);
assert.equal(h.natural.values, 32);
assert.deepEqual(h.natural.outcomes, { exact: 12, rounded: 20 });
assert.equal(h.natural.formal.unknown, 28);
for (const r of h.runs) {
  assert.equal(r.correct + r.unknown + r.wrong, 33);
  assert.equal(r.correct + r.nonpass_but_match, r.metric_and_groups_match);
  assert.equal(total(r.matchByOriginalReason), r.nonpass_but_match);
  assert.equal(total(r.matchByOriginalVerdict), r.nonpass_but_match);
  for (const k of ["numbers", "semantics", "format"]) assert.equal(total(r.diagnosticAxes[k]), 33);
  assert.equal(
    r.strict_replay,
    ["341-C", "341-D"].includes(r.batch) ? "clock_mismatch_archived" : "replayed",
  );
}
assert.deepEqual(
  h.runs.map((r) => r.complete),
  [11, 10, 9, 7, 4, 6, 5, 6, 7],
);
assert.equal(sum(h.runs, "metric_and_groups_match"), 239);
assert.equal(sum(h.runs, "nonpass_but_match"), 102);
assert.equal(
  h.runs.reduce((n, r) => n + (r.matchByOriginalReason.incorrect_final_answer ?? 0), 0),
  5,
);
function check(suffix, expected, version) {
  const direct = read("direct" + suffix),
    agent = read("candidate" + suffix);
  assert.equal(agent.scopeVersion, version);
  assert.notEqual(agent.sourceDigest, read("../2026-12-28-req0348/candidate").sourceDigest);
  assert.equal(agent.firstVerdict, "FAIL");
  assert.equal(agent.fingerprints.runnerCheckout, expected);
  assert.equal(direct.digests.candidateFingerprint, expected);
  assert.equal(agent.fingerprints.fixtureDigest, "sha256:" + h.seed);
  assert.equal(agent.independentFixtureDigest, agent.fingerprints.fixtureDigest);
  for (const key of [
    "candidateFingerprint",
    "environmentFingerprint",
    "questionSetDigest",
    "contractDigest",
    "budgetDigest",
  ]) {
    assert.equal(direct.digests[key], agent.fingerprints[key]);
  }
  assert.equal(agent.host, "kscc:1.3.8");
  assert.equal(agent.model, "model:glm-5.3-flash");
  assert.equal(
    agent.protocolDigest,
    "sha256:bb8acb9ee7fe59858439d72488f8cb68f7a7720fe454fe7e4fb6d12af1c03a4a",
  );
  const previous = read("../2026-12-28-req0348/candidate");
  assert.notEqual(agent.fingerprints.configDigest, previous.fingerprints.configDigest);
  assert.deepEqual(
    Object.keys(direct.perScenario).sort(),
    Object.keys(read("../2026-12-28-req0348/direct").perScenario).sort(),
  );
  assert.equal(Object.keys(direct.perScenario).length, 17);
  assert.equal(direct.attemptCount, 340);
  for (const [id, row] of Object.entries(direct.perScenario)) {
    assert.equal(row.scenarioId, id);
    for (const k of ["planned", "started", "completed", "correct"]) assert.equal(row.counts[k], 20);
    assert.equal(row.absolute.verdict, "PASS");
  }
  assert.equal(direct.status, "SEED_ONLY");
  assert.equal(direct.sentinel.verdict, "PASS");
  assert(direct.sentinel.continuityVerified && direct.sentinel.sampleCount > 0);
  assert.deepEqual(direct.actualOutcomes, { correct: 220, denied: 120 });
  const size = { SIMPLE_WARM: 1, FOLLOW_WARM: 3, FOLLOW_REGION_WARM: 3, FOLLOW_JOIN_WARM: 3, JOIN_WARM: 1 };
  assert.deepEqual(
    agent.groups.map((g) => g.id),
    Object.keys(size),
  );
  const turns = agent.records;
  assert.equal(turns.length, 33);
  assert.equal(new Set(turns.map((t) => t.traceDigest)).size, 33);
  for (const g of agent.groups) {
    let verified = 0;
    for (const ordinal of [1, 2, 3]) {
      const set = turns.filter((t) => t.scenario === g.id && t.ordinal === ordinal);
      assert.deepEqual(
        set.map((t) => t.index),
        Array.from({ length: size[g.id] }, (_, i) => i),
      );
      if (set.every((t) => t.integrity && t.clockValid && t.check === "correct")) verified++;
    }
    assert.equal(g.verified, verified);
    assert.equal(g.complete, verified === 3);
  }
  const checks = {};
  const fields = ["numbers", "semantics", "tools", "performance", "format"];
  for (const t of turns) {
    assert.equal(t.first, t.reason);
    if (suffix) {
      assert.equal(t.listedCount, 10);
      assert.equal(t.unlistedCalls, 0);
    } else assert(!Object.hasOwn(t, "listedCount"));
    assert(t.sessionValid && t.integrity && t.discovery.verified);
    assert.equal(t.calls, t.results);
    assert.equal(
      t.clockValid,
      (t.scenario === "FOLLOW_WARM" && t.index === 2) ||
        (Number.isFinite(t.firstCorrectResultMs) &&
          t.firstCorrectResultMs >= 0 &&
          t.firstCorrectResultMs <= t.answerMs),
    );
    assert(t.ms >= t.answerMs && t.answerMs >= 0 && t.ms <= 120000);
    for (const k of fields) assert(["PASS", "FAIL", "BLOCKED"].includes(t.axes[k]));
    if (t.axes.performance === "PASS") assert(t.clockValid);
    const hard = fields.some((k) => t.axes[k] === "FAIL");
    const valid = t.axes.prior && fields.every((k) => t.axes[k] === "PASS");
    assert.equal(t.check, hard ? "wrong" : valid ? "correct" : "unknown");
    checks[t.check] = (checks[t.check] ?? 0) + 1;
  }
  assert.deepEqual(checks, agent.checks);
  assert.equal(sum(turns, "calls"), agent.calls);
  assert.equal(sum(turns, "results"), agent.results);
  assert.equal(agent.auditIncludingControls.total, agent.calls + 2);
  assert.equal(agent.auditIncludingControls.verified, agent.calls + 2);
  assert.equal(agent.auditIncludingControls.aliases, 0);
  assert.equal(total(agent.auditIncludingControls.outcomes), agent.calls + 2);
  assert.equal(agent.controls.length, 6);
  for (const k of ["TABLE_A", "TABLE_AB"]) {
    const controls = agent.controls.filter((t) => t.key === k);
    assert.deepEqual(
      controls.map((t) => t.i),
      [0, 1, 2],
    );
    for (const t of controls) {
      assert(t.exit === 0 && t.elapsed <= 120000);
      if (suffix && k === "TABLE_AB" && t.i === 0) {
        // Retain the missing observation as a blocker. Zero reads cannot establish visibility.
        assert.equal(t.reads, 0);
        assert.equal(t.hit, false);
        assert.equal(t.ok, false);
        assert.equal(t.verdict, "unknown");
        assert.equal(t.reason, "no_source_receipt");
      } else assert(t.reads > 0 && t.hit && !t.hidden && t.ok && t.verdict === "correct");
    }
  }
  const hits = agent.controls.filter(t => t.ok).length;
  assert.equal(hits, suffix ? 5 : 6);
  console.log(version, "Controls", hits, "/6", hits === 6 ? "PASS" : "BLOCKED");
  for (const k of fields)
    console.log(
      k,
      ["PASS", "FAIL", "BLOCKED"].map((s) => turns.filter((t) => t.axes[k] === s).length),
    );
  console.log(version, agent.firstVerdict, sum(agent.groups, "verified"), "/15", checks);
  assert(agent.groups.some((g) => !g.complete || g.absolute !== "PASS" || g.prior !== "PASS"));
  return agent;
}
const first = check("", "git:cf05b13f18062f1ecc53822d6de9a529f08592ee", "uat-scope-v1");
assert.deepEqual(
  first.groups.map((g) => g.verified),
  [3, 3, 3, 0, 2],
);
assert.deepEqual(first.checks, { correct: 25, wrong: 6, unknown: 2 });
const second = check("-v2", "git:e57bbc8ecd38f670d7970be677a88eb056ca0635", "uat-scope-v2");
assert.deepEqual(
  second.groups.map((g) => g.verified),
  [3, 2, 2, 0, 3],
);
assert.deepEqual(second.checks, { correct: 22, wrong: 8, unknown: 3 });
assert.notEqual(first.fingerprints.configDigest, second.fingerprints.configDigest);
assert.notEqual(first.runId, second.runId);
assert.notEqual(first.sourceDigest, second.sourceDigest);
// Each isolated pair runs on its own endpoint. Bind both instead of pooling across ports.
for (const [agent, port] of [[first, 57955], [second, 57956]]) {
  const profile = "lucy-mcp-compat-demo";
  const baseUrl = `http://127.0.0.1:${port}/mcp`;
  assert.equal(agent.fingerprints.environmentFingerprint,
    "sha256:" + createHash("sha256").update(JSON.stringify({baseUrl,profile})).digest("hex"));
}
for (const k of [
  "questionSetDigest",
  "fixtureDigest",
  "contractDigest",
  "budgetDigest",
])
  assert.equal(first.fingerprints[k], second.fingerprints[k]);
const decimal = read("decimal");
assert.equal(decimal.length, 2);
for (const [i, a] of [first, second].entries()) {
  const sample = decimal[i];
  assert.equal(sample.sourceDigest, a.sourceDigest);
  assert.deepEqual(
    sample.records.map((r) => r.traceDigest),
    a.records.map((r) => r.traceDigest),
  );
  const counts = {};
  for (const r of sample.records) counts[r.primaryAnswer] = (counts[r.primaryAnswer] ?? 0) + 1;
  console.log(a.scopeVersion, "Independent primary answer", counts);
  for (const [j, t] of a.records.entries()) {
    const r = sample.records[j];
    if (t.check === "correct") assert.equal(r.primaryAnswer, "match");
    for (const origin of ["answer", "last_query"]) {
      const xs = r.cells[origin];
      assert(Object.values(xs).every((n) => Number.isInteger(n) && n > 0));
      if (t.check === "correct") assert.equal(total(xs), (xs.exact ?? 0) + (xs.tolerance ?? 0));
    }
  }
}

// Recalculate the five disputed ratios from synthetic fixed-point inputs.
// Compare |reported - numerator/denominator| against 1/scale by cross multiplication.
function exceeds(numerator, denominator, reported, scale) {
  const [integer, fractional] = reported.split(".");
  const units = BigInt(integer + fractional);
  const factor = 10n ** BigInt(fractional.length);
  const delta = units * denominator - factor * numerator;
  return (delta < 0n ? -delta : delta) * scale > denominator * factor;
}
assert(exceeds(243447728n - 358501895n, 358501895n, "-0.32104742", 20000n));
for (const [profit, sales, margin] of [
  [29317620n, 128083974n, "0.228887"],
  [28512308n, 124094956n, "0.229767"],
  [9271848n, 42741399n, "0.216938"],
  [8415796n, 63581566n, "0.132315"],
]) assert(exceeds(profit, sales, margin, 100000000n));
assert.equal(decimal[1].records.reduce((n, r) => n + (r.cells.answer.different ?? 0), 0), 5);
assert.equal(decimal[1].records.filter(r => r.cells.answer.different).length, 2);
