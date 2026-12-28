// D6/D8/D9/D12. A named LATEST.json only identifies a candidate. The comparison
// data is rebuilt from the original run at every read, including release gating.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync } from "node:zlib";

import * as runner from "../run-mcp-inquiry-performance.mjs";
import { DEFAULT_PACK_PATH, loadQuestionPack } from "./mcp-inquiry-question-pack.mjs";
import { aggregatePerformance, TURN_WALL_CLOCK_HARD_LIMIT_MS } from "./mcp-inquiry-performance.mjs";
import {
  NEGATIVE_CONTROLS_CONTRACT, baselineFileName, buildBaselineCandidate, readLatestPointer,
  recomputeFromAttempts, sha256Hex, validateAttempts, validateBaseline, validateNegativeControls
} from "./mcp-inquiry-performance-evidence.mjs";

const POINTER = path.join(path.dirname(runner.DEFAULT_EVIDENCE_DIR), "baselines", "LATEST.json");
const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const SHA = /^sha256:[a-f0-9]{64}$/;
const hash = (body) => "sha256:" + sha256Hex(body);
const FROZEN = ["contractDigest", "questionSetDigest", "configDigest", "budgetDigest"];
const COMPARABLE = [...FROZEN, "environmentFingerprint", "rosterDigest", "clientFingerprint", "modelFingerprint"];

function check(value, message) {
  if (!value) throw new Error(message);
}

function validate(result) {
  check(result.ok, result.problems?.slice(0, 3).map((p) => p.message).join("; "));
}

function matches(row, source, keys, label) {
  for (const key of keys) check(row?.[key] != null && row[key] === source?.[key], `${label} mismatch on ${key}`);
}

function budgetMatches(attempt, expected) {
  return attempt.budgetClass === expected.budgetClass && attempt.ownerBudgetClass === expected.ownerBudgetClass;
}

function agreesWithClaim(claim, recomputed) {
  return claim?.status === recomputed.status && isDeepStrictEqual(claim.perScenario, recomputed.perScenario);
}

// Isolated synthetic controls. None of these rows enter a measurement or baseline.
export function runFormalNegativeControls(runId) {
  const scenarioId = "SIMPLE_WARM";
  const baseline = {
    scenarioId, environment: "A", clientModel: "control", p50Ms: 100, p95Ms: 100,
    medianMs: 100, sampleCount: 100, evidenceBodyDigest: "isolated-control"
  };
  const attempts = Array.from({ length: 100 }, (_, i) => ({
    attemptId: String(i), scenarioId, outcome: "correct", correctness: "correct", journeyMs: 100
  }));
  const judge = (overrides = {}) => aggregatePerformance({
    tier: "formal", groups: [{ scenarioId, lane: "mcp", budgetClass: "simple", cacheState: "warm",
      environment: "A", clientModel: "control", plannedCount: 100, attempts, baseline, ...overrides }]
  });
  const positive = judge();
  check(positive.status === "PASS", "D12 positive control failed");
  const fastWrong = { ...attempts[0], journeyMs: 1, outcome: "wrong_answer" };
  const wrong = judge({ attempts: [fastWrong, ...attempts.slice(1)] });
  const frozen = runner.loadScenarioContract().scenarios;
  const cases = [
    ["delay_2x", "FAIL", judge({ attempts: attempts.map((a) => ({ ...a, journeyMs: 200 })) }).status],
    ["initialize_only", "FAIL", judge({ attempts: [{ ...attempts[0], initializeOnly: true }, ...attempts.slice(1)] }).status],
    ["fast_wrong", "FAIL", wrong.status],
    ["dropped_failure", "BLOCKED", judge({ plannedCount: 101, attempts: [fastWrong, ...attempts].filter((a) => a.outcome === "correct") }).status],
    ["insufficient_samples", "BLOCKED", judge({ attempts: attempts.slice(0, 20), plannedCount: 20 }).status],
    ["null_baseline", "BLOCKED", judge({ baseline: { ...baseline, p95Ms: null } }).status],
    ["all_simple", "BLOCKED", frozen.every((s) => budgetMatches({ ...s, budgetClass: "simple" }, s)) ? "PASS" : "BLOCKED"],
    ["environment_drift", "BLOCKED", judge({ environment: "B" }).status],
    ["model_drift", "BLOCKED", judge({ clientModel: "other" }).status],
    ["forged_pass", "FAIL", agreesWithClaim({ ...wrong, status: "PASS" }, wrong) ? "PASS" : "FAIL"]
  ];
  return { contract: NEGATIVE_CONTROLS_CONTRACT, runId, controls: cases.map(([kind, expected, observed]) => ({
    id: "D12-" + kind, kind, scenarioId, expected, observed, detected: observed === expected
  })) };
}

function expectedGroups(contract, questionBank, report) {
  const { trigger, fingerprints } = report;
  const { options } = runner.parseCli(["--trigger", trigger]);
  const { scenarios, problems } = runner.selectScenarios({ contract, trigger });
  check(!problems.length && scenarios.length, "invalid formal scenario selection");
  const groups = new Map();
  const legalControls = [];
  for (const scenario of scenarios) {
    const p = runner.resolveScenarioPlan({ scenario, questionBank, scaleProfileSatisfied: true });
    check(!p.problems.length, `unresolved plan for ${scenario.scenarioId}`);
    const shared = { cacheState: p.cacheState, concurrencyGroup: p.concurrencyGroup };
    const mcp = {
      ...shared, lane: "mcp", clientFingerprint: options.clientFingerprint, modelFingerprint: options.modelFingerprint,
      fixtureDigest: runner.fixtureDigestForPlan(p),
      planned: Math.max(p.lanes * p.waves, runner.sampleFloorFor(scenario, "formal"))
    };
    groups.set(p.scenarioId, { ...p, ...mcp, caseId: p.questionCaseId });
    if (p.legalControl) {
      groups.set(p.legalControl.scenarioId, { ...p.legalControl, ...mcp });
      legalControls.push({ denialScenarioId: p.scenarioId, controlScenarioId: p.legalControl.scenarioId });
    }
    if (["agent", "agent+mcp"].includes(scenario.lane)) {
      groups.set(p.scenarioId + "::agent", {
        ...shared, ...scenario, expectedOutcome: "allow", caseId: scenario.questionRef, lane: "agent", fixtureDigest: fingerprints.rosterDigest,
        clientFingerprint: fingerprints.clientFingerprint, modelFingerprint: fingerprints.modelFingerprint,
        turnCount: questionBank.cases.find((c) => c.id === scenario.questionRef)?.turns.length,
        planned: Math.max(p.lanes * p.waves, scenario.sampleFloors.formal.agent)
      });
    }
  }
  return { groups, legalControls };
}

function checkAttemptGroups(attempts, groups, report) {
  validate(validateAttempts(attempts));
  const byId = new Map(attempts.map((a) => [a.attemptId, a]));
  const planItems = new Map();
  const seenControls = new Set();
  const previous = new Map();
  for (const a of attempts) {
    const g = groups.get(a.scenarioId);
    check(g && budgetMatches(a, g), `unexpected scenario or budget class for ${a.scenarioId}`);
    matches(a, report, ["runId", "candidateFingerprint"], a.attemptId);
    matches(a, report.fingerprints, [...FROZEN, "environmentFingerprint"], a.attemptId);
    matches(a, g, ["caseId", "lane", "cacheState", "concurrencyGroup", "fixtureDigest",
      "clientFingerprint", "modelFingerprint", "expectedOutcome"], a.attemptId);
    check(a.clientModel === g.clientFingerprint + "::" + g.modelFingerprint && a.environment === a.environmentFingerprint,
      `incomparable group key for ${a.attemptId}`);
    if (g.legalControl) {
      const control = byId.get(a.legalControlAttemptId);
      check(control?.scenarioId === g.legalControl.scenarioId && !seenControls.has(control.attemptId),
        `missing or reused legal control for ${a.attemptId}`);
      seenControls.add(control.attemptId);
    }
    const planKey = JSON.stringify([a.scenarioId, a.planItemId]);
    const prior = previous.get(planKey);
    check(prior ? !prior.finalAttempt && !a.firstAttempt && a.retryOf === prior.attemptId :
      a.firstAttempt === true && a.retryOf == null, `invalid retry chain for ${a.attemptId}`);
    previous.set(planKey, a);
    if (["correct", "denied"].includes(a.outcome)) {
      const timings = [a.turnWallClockMs, ...(g.lane === "agent" ? [a.finalCorrectAnswerMs] :
        [a.initializeRttMs, a.journeyMs, ...(g.expectedOutcome === "allow" ? [a.firstCorrectResultMs] : [])])];
      check(a.correctness === "correct" && timings.every((ms) => Number.isFinite(ms) && ms >= 0) && a.mcpCalls.length,
        `missing outcome, MCP calls or numeric timing for ${a.attemptId}`);
      if (g.lane === "agent") {
        check(a.outcome === "correct" && a.finalAnswerReceived && !a.blocked && !a.hardLimitExceeded &&
          Array.isArray(a.turns) && a.turns.length === g.turnCount && a.turns.every((turn, i) =>
            turn.turnIndex === i && turn.ok && turn.oracleVerdict === "correct" && !turn.timedOut &&
            (turn.exitCode == null || turn.exitCode === 0) && (!turn.model || "model:" + turn.model === g.modelFingerprint) &&
            Number.isFinite(turn.turnWallClockMs) && turn.turnWallClockMs >= 0 && turn.turnWallClockMs <= TURN_WALL_CLOCK_HARD_LIMIT_MS &&
            (g.turnCount < 2 || (a.sameSession === true && /^[a-f0-9]{64}$/.test(a.hostSessionId) && turn.sessionId === a.hostSessionId))) &&
          a.turns.at(-1).finalAnswerMs === a.finalCorrectAnswerMs, `incomplete Agent turns or oracle for ${a.attemptId}`);
      }
    } else {
      check(g.lane === "agent" && a.outcome === "error" && a.finalAttempt === false && a.claimedClass === "providerError",
        `unanswered or unexpected attempt ${a.attemptId}`);
    }
    if (!planItems.has(a.scenarioId)) planItems.set(a.scenarioId, new Set());
    planItems.get(a.scenarioId).add(a.planItemId);
  }
  for (const a of previous.values()) check(a.finalAttempt === true, `missing final attempt for ${a.planItemId}`);
  for (const [id, group] of groups) {
    check(planItems.get(id)?.size === group.planned, `expected ${group.planned} distinct planned attempts for ${id}`);
    if (group.lane === "mcp" && group.lanes > 1) {
      const verdict = runner.verifyMcpConcurrency(attempts.filter((a) => a.scenarioId === id), group);
      check(verdict.verdict === "PASS", `${id} concurrency evidence rejected: ${verdict.reasons.join(", ")}`);
    }
  }
}

export function compareFormalPressure(pre, post) {
  const lanes = [runner.comparePressureLane("soak", pre, post.soak), runner.comparePressureLane("long_follow", pre, post.longFollow)];
  const verdict = lanes.some((lane) => lane.verdict === "FAIL") ? "FAIL" :
    lanes.every((lane) => lane.verdict === "PASS") ? "PASS" : "BLOCKED";
  return { verdict, checks: lanes.flatMap((lane) => lane.checks), reasons: lanes.flatMap((lane) => lane.reasons) };
}

function recomputeMatrix({ report, attempts, baseline, laneOnly }) {
  const contract = runner.loadScenarioContract();
  const questionBank = runner.loadQuestionBank();
  const { fingerprints } = report;
  const current = runner.computeFingerprints({ contractPath: runner.DEFAULT_CONTRACT_PATH,
    questionBankPath: runner.DEFAULT_QUESTION_BANK_PATH, questionBank, deps: { git: () => ({}) } });
  matches(fingerprints, current, FROZEN, "frozen inputs");
  check(SHA.test(fingerprints.environmentFingerprint), "missing environmentFingerprint");
  if (laneOnly !== "mcp") {
    for (const key of ["rosterDigest", "identitySetDigest"]) {
      check(SHA.test(fingerprints[key]), `missing ${key}`);
    }
    for (const key of ["clientFingerprint", "modelFingerprint"]) {
      check(typeof fingerprints[key] === "string" && fingerprints[key].trim() && !/unknown|not_available/.test(fingerprints[key]),
        `missing ${key}`);
    }
  }
  const { groups, legalControls } = expectedGroups(contract, questionBank, report);
  if (laneOnly) for (const [id, group] of groups) if (group.lane !== laneOnly) groups.delete(id);
  checkAttemptGroups(attempts, groups, report);
  const result = recomputeFromAttempts(attempts, { tier: "formal", baselineScenarios: baseline?.scenarios, legalControls });
  const status = baseline ? "PASS" : "SEED_ONLY";
  const reasons = Object.values(result.aggregate.perScenario).flatMap((g) => g.reasons.map((reason) => g.scenarioId + ": " + reason));
  check(!result.problems.length && result.aggregate.status === status && (laneOnly || report.status === status),
    `formal recomputation expected ${status}, got ${result.aggregate.status} (${reasons.slice(0, 3).join(", ")})`);
  for (const lane of laneOnly ? [laneOnly] : ["mcp", "agent"]) {
    const perScenario = Object.fromEntries(Object.entries(result.aggregate.perScenario).filter(([, entry]) => entry.lane === lane));
    check(agreesWithClaim(report[lane], { status, perScenario }), `${lane} verdicts do not match the raw attempts`);
  }
  return { result, contract, questionSetVersion: questionBank.version };
}

// Preflight only. It cannot write a baseline or confer release readiness.
// Pass the lane's own rows, the coordinator's fingerprints and report[lane].
export function verifyFormalLane({ report, attempts, lane, baseline = null }) {
  check(lane === "mcp" || lane === "agent", "expected an mcp or agent lane");
  const { result } = recomputeMatrix({ report, attempts, baseline, laneOnly: lane });
  return { status: result.aggregate.status, lane, releaseReady: false, scenarios: result.scenarios };
}

export function recomputeFormalRun({ report, attempts, baseline = null }) {
  const { result, contract, questionSetVersion } = recomputeMatrix({ report, attempts, baseline });
  const { dependency } = runner.resolveLongFollowPackDependency({
    scenario: contract.scenarios.find((s) => s.scenarioId === "LONG_FOLLOW"), contract,
    deps: { pack: loadQuestionPack(DEFAULT_PACK_PATH) }
  });
  check(dependency.ok, "missing or changed long-follow question pack");
  const pressure = { soak: report.soak, longFollow: report.longFollow };
  const verified = runner.verifyPressureEvidence(pressure, { runId: report.runId, packDigest: dependency.digest });
  check(verified.verdict === "PASS", `pressure evidence rejected: ${verified.reasons.slice(0, 3).join(", ")}`);
  if (baseline) {
    const comparison = compareFormalPressure(baseline.pressure, pressure);
    check(comparison.verdict === "PASS" && isDeepStrictEqual(comparison, report.pressureComparison),
      "pressure comparison missing, inconsistent or regressed");
  }
  return { ...result, pressure, questionSetVersion };
}

function readReports(evidenceDir, readFile = readFileSync) {
  const raw = readFile(path.join(evidenceDir, "formal.json"));
  const report = JSON.parse(raw);
  const body = readFile(path.join(evidenceDir, "negative-controls.json"));
  const negative = JSON.parse(body);
  validate(validateNegativeControls(negative));
  check(negative.controls.every((c) => c.detected) && isDeepStrictEqual(negative, runFormalNegativeControls(report.runId)),
    "D12 controls are incomplete or do not replay");
  return { report, formalDigest: hash(raw), negativeControlsDigest: hash(body) };
}

function seedFromArchive({ evidenceDir, gitSha, environmentProfile }) {
  const { report, formalDigest, negativeControlsDigest } = readReports(evidenceDir);
  const { runId, fingerprints, candidateFingerprint } = report;
  check(report.trigger === "nightly" && report.status === "SEED_ONLY" && report.releaseReady === false &&
    !report.baselineRunId && !report.baselineDigest, "formal seed requires a first, unwaived nightly SEED_ONLY run");
  check(/^mip-[a-zA-Z0-9_-]+$/.test(runId) && path.basename(evidenceDir) === runId, "seed runId does not match its archive");
  check(/^[a-f0-9]{40}$/.test(gitSha) && gitSha === report.gitSha && candidateFingerprint === "git:" + gitSha,
    "formal seed requires a clean git candidate");
  check(typeof environmentProfile === "string" && NAME.test(environmentProfile) && environmentProfile === report.environmentProfile, "invalid environmentProfile");
  const plain = path.join(evidenceDir, "attempts.ndjson");
  const gz = existsSync(plain + ".gz") ? gunzipSync(readFileSync(plain + ".gz")) : null;
  const body = existsSync(plain) ? readFileSync(plain) : gz;
  check(body && (!gz || gz.equals(body)), "missing or inconsistent seed attempts");
  check(hash(body) === report.attemptsDigest, "seed attempts digest mismatch");
  const attempts = body.toString().split("\n").filter((s) => s.trim()).map((s) => JSON.parse(s));
  const { pressure, questionSetVersion } = recomputeFormalRun({ report, attempts });
  const summary = {
    runId, tier: "formal", questionSetVersion, environmentProfile, gitSha, candidateFingerprint,
    clientModelHash: sha256Hex(fingerprints.clientFingerprint + "::" + fingerprints.modelFingerprint).slice(0, 16)
  };
  const candidate = {
    ...buildBaselineCandidate({ summary, attempts, evidenceBodyDigest: report.attemptsDigest }),
    fingerprints, formalDigest, negativeControlsDigest
  };
  validate(validateBaseline(candidate, { requireAcceptance: false }));
  return { candidate, pressure };
}

export function buildFormalBaselineCandidate(options) {
  return seedFromArchive(options).candidate;
}

export function loadFormalBaseline({ file = POINTER, fingerprints, required = true } = {}) {
  check(path.basename(file) === "LATEST.json", "formal baseline requires LATEST.json");
  if (!existsSync(file) && !required) return null;
  const dir = path.dirname(file);
  const { pointer, baseline, problems } = readLatestPointer(dir);
  check(pointer && baseline && !problems.length, "missing or invalid formal LATEST.json: " + problems.map((p) => p.message).join(", "));
  validate(validateBaseline(baseline));
  const { acceptedBy, acceptedAt, runId, gitSha, environmentProfile } = baseline;
  check(/^mip-[a-zA-Z0-9_-]+$/.test(runId) && pointer.baselineFile === baselineFileName(baseline) && baseline.status === "PASS" &&
    baseline.releaseReady === true && typeof acceptedBy === "string" && acceptedBy.trim() && Number.isFinite(Date.parse(acceptedAt)),
    "formal baseline is not explicitly accepted");
  matches(pointer, baseline, ["acceptedBy", "acceptedAt", "gitSha", "environmentProfile", "questionSetVersion", "clientModelHash"], "pointer");
  matches(baseline.fingerprints, fingerprints, COMPARABLE, "formal baseline");
  const { candidate, pressure } = seedFromArchive({ evidenceDir: path.join(dir, "..", "evidence", runId), gitSha, environmentProfile });
  const rebuilt = { ...candidate, status: "PASS", releaseReady: true, acceptedBy, acceptedAt,
    scenarios: candidate.scenarios.map((row) => ({ ...row, acceptedBy, acceptedAt })) };
  check(isDeepStrictEqual(rebuilt, baseline), "accepted baseline does not match its archived evidence");
  return { ...rebuilt, baselineDigest: "sha256:" + pointer.baselineDigest, pressure };
}

export function verifyFormalRelease({ input, evidenceDir, attempts, readFile, file = POINTER }) {
  check(input.trigger === "release" && input.tier === "formal" && input.exitCode === 0 && SHA.test(input.candidateDigest) &&
    input.attemptCount === attempts.length, "formal release requires a bound candidate, complete attempts and exit code 0");
  const reports = readReports(evidenceDir, readFile);
  const { report } = reports;
  matches(input, reports, ["formalDigest", "negativeControlsDigest"], "release input");
  matches(input, report, ["trigger", "runId", "status", "candidateFingerprint", "attemptsDigest", "baselineRunId", "baselineDigest"], "release input");
  matches(input, report.fingerprints, ["environmentFingerprint", "questionSetDigest", "configDigest", "budgetDigest"], "release input");
  check(report.releaseReady === true && report.candidateFingerprint === input.candidateDigest, "invalid release candidate or readiness");
  const baseline = loadFormalBaseline({ file, fingerprints: report.fingerprints });
  check(report.baselineRunId === baseline.runId && report.baselineDigest === baseline.baselineDigest &&
    report.runId !== baseline.runId && report.attemptsDigest !== baseline.evidenceBodyDigest &&
    report.environmentProfile === baseline.environmentProfile, "release must use an independent run against the accepted formal baseline");
  return recomputeFormalRun({ report, attempts, baseline });
}
