// REQ-030-099. Only the hosted PR lite lane owns this pointer. Never promote a run here.
import { readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync } from "node:zlib";
import {
  baselineFileName, buildBaselineCandidate, readLatestPointer, sha256Hex, validateBaseline
} from "../../e2e/lib/mcp-inquiry-performance-evidence.mjs";
import { DEFAULT_EVIDENCE_DIR } from "../../e2e/run-mcp-inquiry-performance.mjs";

export const PR_BASELINES = path.resolve(DEFAULT_EVIDENCE_DIR, "../baselines/pr");

export function loadPrBaseline(dir = PR_BASELINES) {
  const { pointer, baseline, problems } = readLatestPointer(dir);
  if (!baseline || problems.length || baseline.status !== "PASS" || !validateBaseline(baseline).ok ||
      baseline.environmentProfile !== "github-ubuntu24-amd64-pr-lite" ||
      pointer.baselineFile !== baselineFileName(baseline) ||
      ["acceptedBy", "acceptedAt", "gitSha", "clientModelHash", "environmentProfile", "questionSetVersion"]
        .some(key => pointer[key] !== baseline[key])) {
    throw new Error("missing, invalid or unaccepted PR baseline");
  }

  // Recompute every persisted percentile and identity from the frozen public attempts.
  const seed = path.join(dir, "seed");
  const bytes = gunzipSync(readFileSync(path.join(seed, "attempts.ndjson.gz")), { maxOutputLength: 64 * 1024 * 1024 });
  const runner = JSON.parse(readFileSync(path.join(seed, "runner.json"), "utf8"));
  const sentinel = JSON.parse(readFileSync(path.join(seed, "sentinel.json"), "utf8"));
  if (runner.runId !== baseline.runId || runner.status !== "SEED_ONLY" || runner.trigger !== "pr" ||
      runner.digests.candidateFingerprint !== "git:" + baseline.gitSha ||
      runner.attemptsDigest !== baseline.evidenceBodyDigest || runner.attemptsDigest !== "sha256:" + sha256Hex(bytes) ||
      sentinel.mode !== "gate" || sentinel.verdict !== "PASS" || !(sentinel.sampleCount > 0) || sentinel.violations.length) {
    throw new Error("PR baseline seed evidence mismatch");
  }
  const attempts = bytes.toString("utf8").trimEnd().split("\n").map(row => JSON.parse(row));
  const rebuilt = buildBaselineCandidate({
    summary: { ...runner, ...runner.digests }, attempts, evidenceBodyDigest: runner.attemptsDigest
  });
  const { acceptedBy, acceptedAt } = baseline;
  if (attempts.length !== runner.attemptCount || rebuilt.problems.length ||
      attempts.some(a => a.runId !== runner.runId || a.candidateFingerprint !== runner.digests.candidateFingerprint) ||
      !isDeepStrictEqual(baseline.scenarios, rebuilt.scenarios.map(s => ({ ...s, acceptedBy, acceptedAt }))) ||
      baseline.scenarios.some(s => s.lane !== "mcp" || s.correctCount !== s.sampleCount || s.failedCount || s.timeoutCount ||
        runner.perScenario[s.scenarioId]?.absolute?.verdict !== "PASS")) {
    throw new Error("PR baseline differs from measured samples");
  }
  return { file: path.join(dir, pointer.baselineFile), pointer, baseline };
}

export function checkPrSample(sample, baselineRow) {
  const keys = ["scenarioId", "lane", "cacheState", "concurrencyGroup", "budgetClass", "clientModel", "environment",
    "questionSetDigest", "configDigest", "fixtureDigest", "budgetDigest", "environmentFingerprint",
    "clientFingerprint", "modelFingerprint"];
  const mismatch = keys.find(key => !sample[key] || sample[key] !== baselineRow?.[key]);
  if (mismatch) throw new Error("incomparable PR sample " + sample.scenarioId + ": " + mismatch);
}
