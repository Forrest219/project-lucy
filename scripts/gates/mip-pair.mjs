// Triage one metric in one stratum. Never updates a baseline, verdict or exit
// code of a measured run. Inputs are sanitized extracts from the raw attempts.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const sha = /^[0-9a-f]{40}$/;
const digest = /^[0-9a-f]{64}$/;
const named = x => typeof x === "string" && x.trim().length > 0;
const limits = {
  initialize: 200, denial: 500, simple: 5000, complex: 30000,
  "agent-simple": 30000, "agent-complex": 60000
};

export function compareMetric(group) {
  const { base, head, metric, scenario, identity, temperature, runs } = group ?? {};
  const comparisons = [];
  const result = status => ({ scenario, metric, status, comparisons });
  const agent = typeof metric === "string" && metric.startsWith("agent-");
  const required = agent ? 3 : 20;
  if (!sha.test(base) || !sha.test(head) || base === head || !Object.hasOwn(limits, metric) ||
      !named(scenario) || !named(identity) || !["warm", "cold"].includes(temperature) ||
      (metric === "initialize" && temperature !== "warm") ||
      !Array.isArray(runs) || ![2, 4].includes(runs.length)) return result("UNRESOLVED");
  const limitMs = limits[metric] * (agent && temperature === "cold" ? 1.5 : 1);
  const ids = new Set();
  const samples = [];
  for (const [i, run] of runs.entries()) {
    if (!run || run.sha !== [base, head, head, base][i] || !named(run.runId) || ids.has(run.runId) ||
        !digest.test(run.fingerprint) || run.fingerprint !== runs[0].fingerprint ||
        !digest.test(run.attemptsSha256) || ids.has(run.attemptsSha256) ||
        !Array.isArray(run.ms) || run.ms.length < required || run.ms.length !== run.planned ||
        !Number.isInteger(run.errors) || run.errors < 0 || run.errors > run.planned ||
        run.unknown !== 0 || run.sentinel !== "PASS" ||
        run.ms.some(ms => !Number.isFinite(ms) || ms <= 0)) return result("UNRESOLVED");
    ids.add(run.runId);
    ids.add(run.attemptsSha256);
    const sorted = run.ms.slice().sort((a, b) => a - b);
    const percentile = p => sorted[Math.ceil(p * sorted.length) - 1];
    samples.push({ runId: run.runId, n: sorted.length, p50: percentile(.5),
      p95: sorted.length >= 20 ? percentile(.95) : null, max: sorted.at(-1) });
  }
  const pairs = samples.length === 4 ? [[0, 1], [3, 2]] : [[0, 1]];
  if (pairs.some(([i, j]) => samples[i].n !== samples[j].n)) return result("UNRESOLVED");
  if (pairs.some(([i, j]) => runs[j].errors > runs[i].errors)) return result("REGRESSION");
  if (runs.some(run => run.errors)) return result("UNRESOLVED");
  for (const [i, j] of pairs) {
    const a = samples[i], b = samples[j];
    const keys = agent ? (a.p95 === null ? ["p50"] : ["p50", "p95"]) : ["p95"];
    const deltas = keys.map(key => ({ key, ms: b[key] - a[key], ratio: (b[key] - a[key]) / a[key] }));
    const absolute = metric === "initialize" ? "p50" : "p95";
    const over = x => x[absolute] !== null && x[absolute] > limitMs;
    const deadline = { initialize: 30000, simple: 15000, complex: 60000 }[metric] ?? (agent ? 120000 : Infinity);
    const regressed = deltas.some(d => d.ratio > .2 && d.ms > (agent ? 2000 : 50));
    comparisons.push({ a, b, deltas, absolute, limitMs, regressed,
      overA: over(a), overB: over(b), deadlineA: a.max > deadline, deadlineB: b.max > deadline });
  }
  if (comparisons.some(c => c.regressed || (c.overB && !c.overA) || (c.deadlineB && !c.deadlineA))) {
    return result("REGRESSION");
  }
  if (comparisons.some(c => c.deadlineB)) return result("UNRESOLVED");
  if (!comparisons.some(c => c.overB)) return result("NO_INCREMENT");
  if (comparisons.length !== 2 || !comparisons.every(c => c.overA && c.overB)) return result("UNRESOLVED");
  // Identical overruns are only a candidate for independent review of cause,
  // contractual scope and ownership. This is not permission to skip measurement.
  return result("REVIEW_REQUIRED");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = compareMetric(JSON.parse(readFileSync(process.argv[2], "utf8")));
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== "NO_INCREMENT") process.exitCode = 1;
}
