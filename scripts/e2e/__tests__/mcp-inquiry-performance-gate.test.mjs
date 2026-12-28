/**
 * P1-78 Task 6 step 6 — workflow contract tests for the MCP inquiry performance
 * release gate (Spec SC-10).
 *
 * Proves, as pure functions over files on disk:
 *   - skipped run / missing input / missing attempts / wrong digest / old null
 *     baseline / CI subset can never produce releaseReady=true;
 *   - only a full formal PASS bound to the gated candidate sets releaseReady=true;
 *   - D22 is bidirectional: without a waiver BLOCKED/SEED_ONLY stay blocked; a valid
 *     waiver yields releaseReady="waived" (never displayed as PASS) and lets the real
 *     applyMcpInquiryPerformanceReleaseGate pass its bound candidate; expired,
 *     out-of-scope, candidate-mismatched or unparsable waivers are refused.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  PERFORMANCE_RELEASE_INPUT_CONTRACT,
  PERFORMANCE_RELEASE_INPUT_FILE,
  applyMcpInquiryPerformanceReleaseGate,
  evaluateMcpInquiryPerformanceGate,
  findValidWaiver,
  readPerformanceReleaseInput,
  verifyPerformanceEvidence
} from "../lib/mcp-inquiry-performance-gate.mjs";

import * as runner from "../run-mcp-inquiry-performance.mjs";
import { simulatedPressure } from "./helpers/mcp-inquiry-performance-pressure.mjs";
import { runAgentPerformanceJourneys } from "../lib/mcp-inquiry-performance-agent.mjs";
import { safeAttempt } from "../run-mcp-inquiry-performance-formal.mjs";
import { aggregatePerformance } from "../lib/mcp-inquiry-performance.mjs";
import { redactEvidence, validateAttempt } from "../lib/mcp-inquiry-performance-evidence.mjs";
import {
  compareFormalPressure, loadFormalBaseline, recomputeFormalRun, runFormalNegativeControls, verifyFormalLane
} from "../lib/mcp-inquiry-performance-formal-baseline.mjs";
import { formalBaselineCommand } from "../../uat/mcp-inquiry-performance-formal-baseline.mjs";
import { writeReleaseInput } from "../../uat/write-mcp-inquiry-performance-release-input.mjs";

const DIGEST_A = "sha256:" + "a".repeat(64);
const DIGEST_B = "sha256:" + "b".repeat(64);
const NOW = Date.parse("2026-11-26T12:00:00Z");

function makeAttempt(overrides = {}) {
  return {
    kind: "mcp-inquiry-performance-attempt",
    contract: "lucy-mcp-inquiry-performance-attempt-v1",
    schemaVersion: "1",
    clientVersion: "1.0.0",
    runId: "mip-test",
    scenarioId: "SIMPLE_WARM",
    caseId: "QB-BIZ-01",
    attemptId: "mip-test-SIMPLE_WARM-0001-r0",
    planItemId: "mip-test-SIMPLE_WARM-0001",
    lane: "mcp",
    roleClass: "demo_readonly",
    cacheState: "warm",
    concurrencyGroup: "single",
    clientModel: "lucy-mcp-perf@1.0.0::mcp-control:no-model",
    environment: "sha256:" + "e".repeat(64),
    budgetClass: "simple",
    questionSetDigest: "sha256:" + "1".repeat(64),
    configDigest: "sha256:" + "2".repeat(64),
    fixtureDigest: null,
    budgetDigest: "sha256:" + "3".repeat(64),
    clientFingerprint: "lucy-mcp-perf@1.0.0",
    modelFingerprint: "mcp-control:no-model",
    environmentFingerprint: "sha256:" + "4".repeat(64),
    candidateFingerprint: DIGEST_A,
    outcome: "correct",
    correctness: "correct",
    errorClass: null,
    timeoutMs: null,
    firstAttempt: true,
    finalAttempt: true,
    journeyMs: 500,
    ...overrides
  };
}

/** Build a runDir with results/<file> and perf-evidence/<runId>/attempts(.gz). */
function buildRunDir({ status = "PASS", candidateDigest = DIGEST_A, rows = null, gz = false, inputOverrides = {} } = {}) {
  const runDir = mkdtempSync(path.join(tmpdir(), "mip-gate-"));
  const realRows = rows ?? Array.from({ length: 20 }, (_, i) =>
    makeAttempt({ attemptId: `mip-test-SIMPLE_WARM-${String(i + 1).padStart(4, "0")}-r0`, planItemId: `mip-test-SIMPLE_WARM-${String(i + 1).padStart(4, "0")}` }));
  const body = Buffer.from(`${realRows.map((r) => JSON.stringify(r)).join("\n")}\n`);
  const evidenceRel = path.join("perf-evidence", "mip-test");
  mkdirSync(path.join(runDir, evidenceRel), { recursive: true });
  mkdirSync(path.join(runDir, "results"), { recursive: true });
  const attemptsDigest = "sha256:" + createHashOf(body);
  if (gz) writeFileSync(path.join(runDir, evidenceRel, "attempts.ndjson.gz"), gzipSync(body));
  else writeFileSync(path.join(runDir, evidenceRel, "attempts.ndjson"), body);
  const input = {
    contract: PERFORMANCE_RELEASE_INPUT_CONTRACT,
    runId: "mip-test",
    trigger: "release",
    tier: "formal",
    status,
    exitCode: 0,
    candidateDigest,
    candidateFingerprint: DIGEST_A,
    environmentFingerprint: "sha256:" + "4".repeat(64),
    questionSetDigest: "sha256:" + "1".repeat(64),
    configDigest: "sha256:" + "2".repeat(64),
    budgetDigest: "sha256:" + "3".repeat(64),
    attemptsDigest,
    attemptCount: realRows.length,
    evidenceDir: evidenceRel,
    generatedAt: "2026-11-26T00:00:00Z",
    ...inputOverrides
  };
  writeFileSync(path.join(runDir, "results", PERFORMANCE_RELEASE_INPUT_FILE), `${JSON.stringify(input, null, 2)}\n`);
  return { runDir, input, body, rows: realRows };
}

function createHashOf(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function waiverText(overrides = {}) {
  const meta = {
    candidateDigest: DIGEST_A,
    verdict: "SEED_ONLY",
    scopes: [],
    expiresAt: "2026-12-03T00:00:00Z",
    approvedBy: "委托人",
    incidentRef: "INC-test",
    ...overrides
  };
  const yaml = Object.entries(meta)
    .map(([k, v]) => (Array.isArray(v) ? `${k}: [${v.join(", ")}]` : `${k}: ${JSON.stringify(v)}`))
    .join("\n");
  return `---\n${yaml}\n---\n事故修复放行（测试夹具）。\n`;
}

test("missing release input is BLOCKED, never releaseReady", () => {
  const runDir = mkdtempSync(path.join(tmpdir(), "mip-gate-"));
  const gate = evaluateMcpInquiryPerformanceGate({ results: { performance: readPerformanceReleaseInput(runDir), runDir }, candidateDigest: DIGEST_A, now: NOW });
  assert.equal(gate.status, "BLOCKED");
  assert.equal(gate.releaseReady, false);
});

test("candidate digest mismatch is FAIL (not comparable, D9)", () => {
  const { runDir } = buildRunDir({ status: "PASS", candidateDigest: DIGEST_A });
  const gate = evaluateMcpInquiryPerformanceGate({ results: { performance: readPerformanceReleaseInput(runDir), runDir }, candidateDigest: DIGEST_B, now: NOW });
  assert.equal(gate.status, "FAIL");
  assert.equal(gate.releaseReady, false);
  assert.ok(gate.problems.some((p) => p.code === "candidate_digest_mismatch"));
});

test("attempts digest tampering is FAIL", () => {
  const { runDir } = buildRunDir({ status: "PASS", inputOverrides: { attemptsDigest: "sha256:" + "f".repeat(64) } });
  const gate = evaluateMcpInquiryPerformanceGate({ results: { performance: readPerformanceReleaseInput(runDir), runDir }, candidateDigest: DIGEST_A, now: NOW });
  assert.equal(gate.status, "FAIL");
  assert.equal(gate.releaseReady, false);
  assert.ok(gate.problems.some((p) => p.code === "attempts_digest_mismatch"));
});

test("gzip-packed attempts verify to the same body digest", () => {
  const { runDir } = buildRunDir({ status: "SEED_ONLY", gz: true });
  const loaded = readPerformanceReleaseInput(runDir);
  const verified = verifyPerformanceEvidence({ runDir, input: loaded.input });
  assert.equal(verified.ok, true);
  assert.equal(verified.attemptsDigest, loaded.input.attemptsDigest);
});

for (const status of ["SEED_ONLY", "FAIL", "BLOCKED", "NOT RUN"]) {
  test(`${status} without a waiver is blocked/failed and never releaseReady`, () => {
    const { runDir } = buildRunDir({ status });
    const gate = evaluateMcpInquiryPerformanceGate({ results: { performance: readPerformanceReleaseInput(runDir), runDir }, candidateDigest: DIGEST_A, now: NOW });
    assert.equal(gate.releaseReady, false);
    // 聚合器保留 runner 的申报状态词（TOTAL_VERDICTS 含 SEED_ONLY）；放行与否则看 releaseReady。
    assert.equal(gate.status, status);
  });
}

test("a lone twenty-row PR group cannot pass as formal evidence", () => {
  const { runDir } = buildRunDir({ status: "PASS" });
  const gate = evaluateMcpInquiryPerformanceGate({ results: { performance: readPerformanceReleaseInput(runDir), runDir }, candidateDigest: DIGEST_A, now: NOW });
  assert.equal(gate.status, "BLOCKED");
  assert.equal(gate.releaseReady, false);
});

test("ci-subset never sets releaseReady=true even on PASS", () => {
  const { runDir } = buildRunDir({ status: "PASS" });
  const gate = evaluateMcpInquiryPerformanceGate({ results: { performance: readPerformanceReleaseInput(runDir), runDir }, candidateDigest: DIGEST_A, ciSubset: true, now: NOW });
  assert.equal(gate.status, "BLOCKED");
  assert.equal(gate.releaseReady, false);
});

test("valid D22 waiver yields releaseReady=waived for its bound candidate", () => {
  const { runDir } = buildRunDir({ status: "SEED_ONLY" });
  const waiversDir = mkdtempSync(path.join(tmpdir(), "mip-waivers-"));
  writeFileSync(path.join(waiversDir, "20261126-test.md"), waiverText());
  const gate = evaluateMcpInquiryPerformanceGate({ results: { performance: readPerformanceReleaseInput(runDir), runDir }, candidateDigest: DIGEST_A, now: NOW, waiversDir });
  assert.equal(gate.releaseReady, "waived");
  assert.equal(gate.status, "SEED_ONLY"); // waived is a releaseReady value, NOT a PASS
  assert.ok(gate.problems.some((p) => p.code === "d22_waiver_applied"));
});

test("waiver bound to another candidate is refused (releaseReady stays false)", () => {
  const { runDir } = buildRunDir({ status: "SEED_ONLY" });
  const waiversDir = mkdtempSync(path.join(tmpdir(), "mip-waivers-"));
  writeFileSync(path.join(waiversDir, "20261126-test.md"), waiverText({ candidateDigest: DIGEST_B }));
  const gate = evaluateMcpInquiryPerformanceGate({ results: { performance: readPerformanceReleaseInput(runDir), runDir }, candidateDigest: DIGEST_A, now: NOW, waiversDir });
  assert.equal(gate.releaseReady, false);
});

test("expired waiver is refused", () => {
  const { runDir } = buildRunDir({ status: "SEED_ONLY" });
  const waiversDir = mkdtempSync(path.join(tmpdir(), "mip-waivers-"));
  writeFileSync(path.join(waiversDir, "20261126-test.md"), waiverText({ expiresAt: "2026-11-20T00:00:00Z" }));
  const w = findValidWaiver({ waiversDir, candidateDigest: DIGEST_A, status: "SEED_ONLY", now: NOW });
  assert.equal(w.valid, false);
  assert.ok(/expired/.test(w.reason));
});

test("FAIL waiver without per-scenario failScenarios is refused (D22②)", () => {
  const { runDir } = buildRunDir({ status: "FAIL" });
  const waiversDir = mkdtempSync(path.join(tmpdir(), "mip-waivers-"));
  writeFileSync(path.join(waiversDir, "20261126-test.md"), waiverText({ verdict: "FAIL" }));
  const gate = evaluateMcpInquiryPerformanceGate({ results: { performance: readPerformanceReleaseInput(runDir), runDir }, candidateDigest: DIGEST_A, now: NOW, waiversDir });
  assert.equal(gate.releaseReady, false);
  assert.ok(gate.problems.some((p) => p.code === "d22_no_valid_waiver" && /failScenarios/.test(p.message)));
});

test("unparsable waiver text is refused (forgery fails closed)", () => {
  const waiversDir = mkdtempSync(path.join(tmpdir(), "mip-waivers-"));
  writeFileSync(path.join(waiversDir, "20261126-fake.md"), "伪造成豁免的正文，无 frontmatter。");
  const w = findValidWaiver({ waiversDir, candidateDigest: DIGEST_A, status: "SEED_ONLY", now: NOW });
  assert.equal(w.valid, false);
});

test("applyMcpInquiryPerformanceReleaseGate accepts a verified PASS", () => {
  const { runDir } = buildRunDir({ status: "PASS" });
  const out = applyMcpInquiryPerformanceReleaseGate({
    runDir,
    verdict: { status: "passed", exitCode: 0, releaseReady: true, problems: [] },
    candidateDigest: DIGEST_A,
    now: NOW,
    evaluateGate: () => ({status: "PASS", releaseReady: true, problems: [], performance: { status: "PASS" }})
  });
  assert.equal(out.status, "passed");
  assert.equal(out.releaseReady, true);
  assert.equal(out.mcpInquiryPerformance.status, "PASS");
});

test("applyMcpInquiryPerformanceReleaseGate: prior passed verdict + SEED_ONLY gate is blocked (fail closed)", () => {
  const { runDir } = buildRunDir({ status: "SEED_ONLY" });
  const out = applyMcpInquiryPerformanceReleaseGate({
    runDir,
    verdict: { status: "passed", exitCode: 0, releaseReady: true, problems: [] },
    candidateDigest: DIGEST_A,
    now: NOW
  });
  assert.equal(out.status, "blocked"); // SEED_ONLY maps onto the readiness vocabulary as blocked
  assert.equal(out.releaseReady, false);
});

test("applyMcpInquiryPerformanceReleaseGate: valid waiver turns a blocked verdict into waived (not PASS) and lets the bound candidate through", () => {
  const { runDir } = buildRunDir({ status: "SEED_ONLY" });
  const waiversDir = mkdtempSync(path.join(tmpdir(), "mip-waivers-"));
  writeFileSync(path.join(waiversDir, "20261126-test.md"), waiverText());
  const out = applyMcpInquiryPerformanceReleaseGate({
    runDir,
    verdict: { status: "passed", exitCode: 0, releaseReady: true, problems: [] },
    candidateDigest: DIGEST_A,
    now: NOW,
    waiversDir
  });
  assert.equal(out.status, "passed_with_waiver");
  assert.equal(out.releaseReady, "waived");
  assert.equal(out.exitCode, 0);
  // 放行只对绑定候选成立：换候选即不放行。
  const other = applyMcpInquiryPerformanceReleaseGate({
    runDir,
    verdict: { status: "passed", exitCode: 0, releaseReady: true, problems: [] },
    candidateDigest: DIGEST_B,
    now: NOW,
    waiversDir
  });
  assert.equal(other.releaseReady, false);
});

test("D21 retains a provider retry without confusing it with a successful final answer", () => {
  const provider = makeAttempt({ lane: "agent", claimedClass: "providerError", outcome: "error", correctness: "incorrect",
    finalAttempt: false, finalAnswerReceived: false, fixtureDigest: DIGEST_A, statusCode: 429,
    timestamp: "2026-11-26T12:00:00Z", audit: { reconciled: true, failedCallsThisTurn: 0 },
    traceId: "trace", rpcRequestId: "rpc", retryOfMissingReason: "first", questionStartedAt: 0,
    firstObservableMs: 1, firstTokenMs: "not_available", firstCorrectResultMs: "not_available",
    finalCorrectAnswerMs: "not_available", turnWallClockMs: 100, unattributedMs: 100, mcpCalls: [], stages: [] });
  assert.equal(validateAttempt(provider).ok, true);
  for (const mutation of [{ finalAttempt: true }, { audit: { reconciled: false } }, { timestamp: null },
    { audit: { reconciled: true, failedCallsThisTurn: 1 } }]) {
    assert.equal(validateAttempt({ ...provider, ...mutation }).ok, false);
  }
});

test("D12 isolated controls exercise ten failure modes before measurement", () => {
  const controls = runFormalNegativeControls("mip-test");
  assert.equal(controls.controls.length, 10);
  assert.deepEqual(controls.controls.filter((c) => !c.detected), []);
});

test("missing, malformed or mixed candidate evidence is rejected without throwing", () => {
  const { runDir, input, body } = buildRunDir({ status: "PASS", gz: true });
  const archive = path.join(runDir, input.evidenceDir, "attempts.ndjson.gz");
  for (const [bytes, attemptsDigest] of [[Buffer.from("bad gzip"), input.attemptsDigest],
    [gzipSync("bad JSON"), "sha256:" + createHashOf("bad JSON")], [gzipSync(body), input.attemptsDigest]]) {
    writeFileSync(archive, bytes);
    const result = verifyPerformanceEvidence({ runDir, input: { ...input, attemptsDigest, candidateFingerprint: DIGEST_B } });
    assert.equal(result.ok, false);
  }
  assert.equal(verifyPerformanceEvidence({ runDir, input: { ...input, attemptsDigest: null } }).ok, false);
  assert.equal(verifyPerformanceEvidence({ runDir, input: { ...input, evidenceDir: "../evidence" } }).ok, false);
});

function concurrencyFixture(plan, i) {
  if (plan.lanes === 1) return {};
  const slot = i % plan.lanes;
  const laneId = `lane-${slot}-a${i+1}-r0`;
  const admittedAtMs = Math.floor(i / plan.lanes) * 200;
  const roleClass = slot % 2 ? "restricted_A" : "restricted_B";
  return {
    identityId: "uat_agent_" + slot, roleCategory: roleClass, roleClass,
    concurrency: { laneId, plannedLanes: plan.lanes, receipts: [{
      receiptId: "rcpt-" + i, laneId, admittedAtMs, settledAtMs: admittedAtMs + 100, outcome: "response"
    }] }
  };
}

// Use the real Agent planner and serializer with an offline host and a test
// clock. This exercises all 680 jobs, including the C20 and C50 waves.
async function agentFixture({ runId, scenarios, questionBank, fingerprints, candidateFingerprint, workDir }) {
  const { clientFingerprint, modelFingerprint, environmentFingerprint } = fingerprints;
  const identities = Array.from({ length: 50 }, (_, i) => ({
    identityId: "uat_agent_" + i, role: i % 2 ? "restricted_A" : "restricted_B"
  }));
  const selected = { id: "fixture", candidate: { id: "fixture", multiTurn: true },
    probe: { status: "ready", model: "fixture" }, adapter: { mod: {} }, clientFingerprint, modelFingerprint };
  let clock = 1000;
  const run = await runAgentPerformanceJourneys({
    runId, contract: { scenarios: scenarios.filter((s) => s.lane === "agent+mcp") }, questionBank,
    selectedClientId: "fixture", workDir, env: {}, identities, tokenForIdentity: (id) => id,
    environment: environmentFingerprint, environmentFingerprint,
    digests: { ...fingerprints, candidateFingerprint, fixtureDigest: fingerprints.rosterDigest },
    deps: {
      detection: { ready: [selected] }, now: () => clock, oracleChecker: () => ({ verdict: "correct" }),
      async runTurn({ attemptId }) {
        clock += 10;
        return {
          ok: true, sessionId: "fixture-" + attemptId, model: "fixture", finalAnswer: "fixture",
          finalAnswerAt: clock, events: [
            { type: "tool", hostToolId: "t", name: "mcp__lucy__lucy_query", atMs: clock - 5 },
            { type: "tool_result", hostToolId: "t", result: {}, atMs: clock - 1 }
          ]
        };
      }
    }
  });
  assert.equal(run.status, "PASS", run.reasons.join(", "));
  assert.equal(run.attempts.length, 680);
  return run.judgeInput.groups.map((g) => ({ ...g, scenarioId: g.scenarioId + "::agent", attempts: g.attempts.map((a) => ({
    ...a, scenarioId: a.scenarioId + "::agent", attemptId: a.attemptId + "::agent"
  })) }));
}

// Full, isolated, synthetic contract fixture. No product calls or repository writes.
async function formalFixture(t, root, runId, baseline = null) {
  const trigger = baseline ? "release" : "nightly";
  const { options } = runner.parseCli(["--trigger", trigger]);
  const contract = runner.loadScenarioContract();
  const questionBank = runner.loadQuestionBank();
  const gitSha = "1".repeat(40);
  const candidateFingerprint = baseline ? DIGEST_A : "git:" + gitSha;
  const fingerprints = {
    ...runner.computeFingerprints({ ...options, questionBank, deps: { git: () => ({}) } }),
    environmentFingerprint: DIGEST_B, rosterDigest: DIGEST_A, identitySetDigest: baseline ? DIGEST_A : DIGEST_B,
    clientFingerprint: "fixture:1", modelFingerprint: "model:fixture"
  };
  const { scenarios } = runner.selectScenarios({ contract, trigger });
  const groups = await agentFixture({ runId, scenarios, questionBank, fingerprints, candidateFingerprint,
    workDir: path.join(root, "agent-host") });
  const legalControls = [];
  for (const scenario of scenarios) {
    const plan = runner.resolveScenarioPlan({ scenario, questionBank, scaleProfileSatisfied: true });
    for (const row of [plan, plan.legalControl].filter(Boolean)) {
      const { scenarioId, budgetClass, ownerBudgetClass, expectedOutcome } = row;
      const plannedCount = Math.max(plan.lanes * plan.waves, scenario.sampleFloors.formal.mcp);
      const { clientFingerprint, modelFingerprint } = options;
      const clientModel = clientFingerprint + "::" + modelFingerprint;
      const group = { scenarioId, lane: "mcp", clientModel, environment: fingerprints.environmentFingerprint,
        cacheState: plan.cacheState, concurrencyGroup: plan.concurrencyGroup, budgetClass,
        ownerBudgetClass, expectedOutcome, plannedCount };
      const attempts = Array.from({ length: plannedCount }, (_, i) => makeAttempt({
        ...fingerprints, ...group, runId, ...concurrencyFixture(plan, i),
        attemptId: scenarioId + "-" + i, planItemId: scenarioId + "-" + i,
        caseId: row.questionCaseId ?? row.caseId, retryOfMissingReason: "first", traceId: "trace", rpcRequestId: "rpc",
        clientFingerprint, modelFingerprint, candidateFingerprint, fixtureDigest: runner.fixtureDigestForPlan(plan),
        outcome: row.expectedOutcome === "deny" ? "denied" : "correct",
        legalControlAttemptId: row.legalControl ? row.legalControl.scenarioId + "-" + i : null,
        firstTokenMs: "not_available", firstCorrectResultMs: 90, firstObservableMs: 1, turnWallClockMs: 100,
        journeyMs: 100, finalCorrectAnswerMs: 100, mcpCalls: [{ method: "tools/call" }], stages: [],
        unattributedMs: 1, initializeRttMs: 50, questionStartedAt: 1
      }));
      groups.push({ ...group, attempts });
    }
    if (plan.legalControl) legalControls.push({ denialScenarioId: scenario.scenarioId, controlScenarioId: plan.legalControl.scenarioId });
  }
  for (const g of groups) g.baseline = baseline?.scenarios.find((s) => g.scenarioId === s.scenarioId);
  const judge = (lane) => aggregatePerformance({ groups: groups.filter((g) => g.lane === lane), legalControls, tier: "formal" });
  const attempts = groups.flatMap((g) => g.attempts).map((a) => safeAttempt(a, { sessionScope: runId }));
  const { soak, longFollow } = await simulatedPressure(t, runId, baseline?.pressure);
  const raw = attempts.map((a) => JSON.stringify(a) + "\n").join("");
  const dir = path.join(root, runId);
  mkdirSync(dir, { recursive: true });
  const report = JSON.parse(JSON.stringify(redactEvidence({
    runId, gitSha, environmentProfile: "fixture", trigger, candidateFingerprint, fingerprints,
    mcp: judge("mcp"), agent: judge("agent"), soak, longFollow,
    pressureComparison: baseline ? compareFormalPressure(baseline.pressure, { soak, longFollow }) : null,
    status: baseline ? "PASS" : "SEED_ONLY", releaseReady: Boolean(baseline),
    baselineRunId: baseline?.runId, baselineDigest: baseline?.baselineDigest, attemptsDigest: "sha256:" + createHashOf(raw)
  }, { sessionScope: runId })));
  writeFileSync(path.join(dir, "formal.json"), JSON.stringify(report));
  writeFileSync(path.join(dir, "attempts.ndjson.gz"), gzipSync(raw));
  writeFileSync(path.join(dir, "negative-controls.json"), JSON.stringify(runFormalNegativeControls(runId)));
  return { report, attempts, dir, fingerprints };
}

test("formal baseline review, named acceptance, fresh release and independent raw checks", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "mip-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const evidence = path.join(dir, "evidence");
  const file = path.join(dir, "baselines", "LATEST.json");
  assert.equal(loadFormalBaseline({ file, required: false }), null);
  assert.throws(() => loadFormalBaseline({ file }));
  const seed = await formalFixture(t, evidence, "mip-seed");
  const cli = (...args) => formalBaselineCommand([args[0], "--run-id", "mip-seed", ...args.slice(1)], evidence);
  const { candidateDigest } = cli("candidate");
  assert.equal(existsSync(file), false);
  assert.throws(() => cli("accept", "--candidate-digest", candidateDigest));
  assert.throws(() => cli("accept", "--candidate-digest", DIGEST_B, "--accepted-by", "synthetic-reviewer"), /digest mismatch/);
  const accepted = cli("accept", "--candidate-digest", candidateDigest, "--accepted-by", "synthetic-reviewer");
  const load = (overrides = {}) => loadFormalBaseline({ file, fingerprints: { ...seed.fingerprints, ...overrides } });
  assert.throws(() => load({ modelFingerprint: "other" }), /modelFingerprint/);
  const baseline = load();
  assert.equal(baseline.scenarios.length, 46);
  assert.throws(() => cli("candidate"), /refusing/);
  const release = await formalFixture(t, evidence, "mip-release", baseline);
  const args = { outDir: path.join(dir, "package"), runId: "mip-release", candidateDigest: DIGEST_A, status: "PASS", exit: 0 };
  assert.throws(() => writeReleaseInput({ ...args, candidateDigest: DIGEST_B }, evidence), /inconsistent/);
  for (const [lane, expected] of [["mcp", 29], ["agent", 17]]) {
    const attempts = release.attempts.filter((row) => row.lane === lane);
    const checked = verifyFormalLane({ report: release.report, attempts, lane, baseline });
    assert.equal(checked.status, "PASS");
    assert.equal(checked.releaseReady, false);
    assert.equal(Object.keys(checked.scenarios).length, expected);
    assert.throws(() => verifyFormalLane({ report: release.report, lane, attempts: attempts.slice(1), baseline }), /planned attempts/);
  }
  const input = writeReleaseInput(args, evidence);
  assert.equal(input.attemptCount, 3680);
  const verify = (overrides = {}) => evaluateMcpInquiryPerformanceGate({
    results: { runDir: args.outDir, performance: { input: { ...input, ...overrides } } },
    candidateDigest: DIGEST_A, baselineFile: file
  });
  const gate = verify();
  assert.equal(gate.status, "PASS", JSON.stringify(gate.problems));
  assert.equal(gate.releaseReady, true);
  for (const changed of [{ exitCode: 2 }, { trigger: "pr" }, { tier: "pr" }, { baselineDigest: DIGEST_A }, { formalDigest: null }]) {
    assert.equal(verify(changed).releaseReady, false);
  }
  const rerun = () => recomputeFormalRun({ ...release, baseline });
  const agent = release.attempts.find((a) => a.lane === "agent");
  agent.turns[0].oracleVerdict = "unknown";
  assert.throws(rerun, /Agent turns/);
  agent.turns[0].oracleVerdict = "correct";
  const follow = release.attempts.find((a) => a.lane === "agent" && a.turns.length > 1);
  assert.equal(follow.sameSession, true);
  follow.turns[1].sessionId = "lost-session";
  assert.throws(rerun, /Agent turns/);
  follow.turns[1].sessionId = follow.hostSessionId;
  const concurrent = release.attempts.find((a) => a.lane === "mcp" && a.concurrencyGroup === "c50");
  const saved = concurrent.concurrency.receipts;
  concurrent.concurrency.receipts = [];
  assert.throws(rerun, /concurrency evidence/);
  concurrent.concurrency.receipts = saved;
  const first = release.attempts.find((a) => a.lane === "mcp");
  first.initializeRttMs = 31000;
  assert.throws(rerun, /recomputation/);
  first.initializeRttMs = 50;
  first.budgetClass = "complex";
  assert.throws(rerun, /budget class/);
  first.budgetClass = "simple";
  release.attempts.shift();
  assert.throws(rerun, /planned attempts/);
  const changed = JSON.parse(readFileSync(accepted.file));
  changed.scenarios[0].p95Ms = 10000;
  writeFileSync(accepted.file, JSON.stringify(changed));
  const pointer = JSON.parse(readFileSync(file));
  pointer.baselineDigest = createHashOf(JSON.stringify(changed));
  writeFileSync(file, JSON.stringify(pointer));
  assert.throws(() => load(), /archived evidence/);
  writeFileSync(path.join(seed.dir, "negative-controls.json"), JSON.stringify({ ...runFormalNegativeControls("mip-seed"), controls: [] }));
  assert.throws(() => load(), /negative-controls/);
});
