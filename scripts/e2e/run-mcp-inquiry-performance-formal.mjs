#!/usr/bin/env node
// P1-78: one formal run owns MCP, the real Agent lane, SOAK and its chain evidence.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import * as claude from "./adapters/claude-code.mjs";
import { locateBinary } from "./adapters/_contract.mjs";
import { EXIT_CODES, REPO_ROOT } from "./lib/common.mjs";
import { runAgentPerformanceJourneys } from "./lib/mcp-inquiry-performance-agent.mjs";
import { checkAgentDemoTurn } from "./lib/mcp-inquiry-performance-agent-oracle.mjs";
import { buildModelFingerprint } from "./lib/mcp-agent-journeys.mjs";
import { formalRoleForCase, formalTokenForCase } from "./lib/mip-agent-identity.mjs";
import {
  checkTurnOracle, cleanupChainWorkDir, createChainSessionExecutor, writeMcpConfig
} from "./lib/mcp-inquiry-performance-chain-executor.mjs";
import {
  buildBaselineCandidate, redactEvidence, scanEvidenceForLeaks, scenarioGroupKey, validateBaseline
} from "./lib/mcp-inquiry-performance-evidence.mjs";
import { planChainInstances, selectChainInstances } from "./lib/mcp-inquiry-performance-soak.mjs";
import { DEFAULT_PACK_PATH, loadQuestionPack } from "./lib/mcp-inquiry-question-pack.mjs";
import { AGENT_RELATIVE, aggregatePerformance, median, nearestRank } from "./lib/mcp-inquiry-performance.mjs";
import {
  computeFingerprints, DEFAULT_EVIDENCE_DIR, loadQuestionBank, loadScenarioContract,
  parseCli, readBaselineDocument, resolveLongFollowPackDependency, runMcpInquiryPerformance,
  runSoakLongFollowLane, selectScenarios, writeAttemptsNdjson
} from "./run-mcp-inquiry-performance.mjs";

const TRIGGERS = new Set(["nightly", "release", "upgrade-pre", "upgrade-post"]);
const STATUS_ORDER = ["PASS", "SEED_ONLY", "BLOCKED", "NOT RUN", "FAIL"];
const ROLE_CLASSES = {
  lucy_admin: "lucy_admin",
  uat_perf_role_a: "restricted_A",
  uat_perf_role_b: "restricted_B",
  uat_compat_readonly_mysql: "read_only"
};
const BASELINE_FILE = path.join(path.dirname(DEFAULT_EVIDENCE_DIR), "baselines", "LATEST.json");
const hash = (body) => "sha256:" + createHash("sha256").update(body).digest("hex");

function privateJson(filename) {
  if ((statSync(filename).mode & 0o077) !== 0) throw new Error("UAT credential files require mode 0600");
  return JSON.parse(readFileSync(filename, "utf8"));
}

export function buildFormalRoster(perf, compat) {
  // The ops-only identity cannot answer the SOAK catalog's business questions.
  // Use the baseline's independent compat read-only fixture in that slot.
  const identities = (perf.identities ?? [])
    .filter(({ role }) => role !== "lucy_ops_reader")
    .map(({ identityId, role }) => ({ identityId, role, roleClass: ROLE_CLASSES[role] }));
  identities.push({ identityId: "uat_compat_demo_readonly", role: "uat_compat_readonly_mysql", roleClass: "read_only" });
  const tokens = { ...(perf.tokens ?? {}), uat_compat_demo_readonly: compat.COMPAT_TOKEN_READONLY };
  const used = identities.map(({ identityId }) => tokens[identityId]);
  if (identities.length !== 50 || new Set(identities.map(({ identityId }) => identityId)).size !== 50 ||
      new Set(used).size !== 50 || used.some((token) => typeof token !== "string" || !token.trim()) ||
      identities.some(({ roleClass, identityId }) => !roleClass || !/^uat_[a-z_0-9]+$/.test(identityId))) {
    throw new Error("formal flow requires 50 distinct eligible seeded fixture identities and credentials");
  }
  return { identities, tokens, concurrencyTokens: used };
}

export function parseFormalHostEvent(line) {
  let event;
  try { event = JSON.parse(line); } catch { return null; }
  if (event.type === "result" && event.is_error !== true && typeof event.result === "string") return { type: "final" };
  const delta = event.type === "stream_event" && event.event?.delta;
  if (delta?.type === "text_delta" && delta.text) return { type: "delta" };
  const blocks = event.message?.content;
  if (!Array.isArray(blocks)) return null;
  if (event.type === "assistant") {
    return blocks.filter((block) => block.type === "tool_use" && /^mcp__lucy__/.test(block.name))
      .map((block) => {
        const parsed = { type: "tool", name: block.name, hostToolId: block.id };
        if (block.input !== undefined) parsed.input = block.input;
        return parsed;
      });
  }
  if (event.type === "user") {
    // Failed results that carry content stay visible to the in-memory history
    // builder (which excludes them); contentless error markers are dropped as
    // before for compatibility.
    return blocks
      .filter((block) => block.type === "tool_result" &&
        (block.is_error !== true || block.content !== undefined))
      .map((block) => {
        const parsed = { type: "tool_result", hostToolId: block.tool_use_id, result: block.content };
        if (block.is_error !== undefined) parsed.isError = block.is_error === true;
        return parsed;
      });
  }
  return null;
}

export { formalRoleForCase };

const POSITIVE_BUSINESS_KINDS = new Set(["exact", "invariant", "independent-query"]);

function isPositiveBusinessCase(testCase) {
  const oracle = testCase?.oracle ?? null;
  if (!oracle || !POSITIVE_BUSINESS_KINDS.has(oracle.kind)) return false;
  const identities = Array.isArray(testCase?.identities) ? testCase.identities : [];
  if (identities.length === 0) return true;
  return identities.some((identity) => identity?.expect?.outcome === "allow");
}

const OBVIOUS_NON_ANSWER_PATTERNS = [
  /(?:三|3)\s*轮(?:都|均)?(?:没能|没有?|未能|无法)(?:拿到|获取|取得|读到|查询到)/,
  /(?:没有|未能|无法|没能)(?:拿到|获取|取得|读到|查询到)[^。\n]{0,12}(?:数据|结果|答案)/,
  /(?:数据|结果|答案)[^。\n]{0,8}(?:没有|未能|无法|没能)(?:拿到|获取|取得|读到|查询)/
];
// An answer that first reports no data and then recovers with a concrete
// result is not a non-answer; only a declaration left unresolved counts.
const RECOVERY_AFTER_NON_ANSWER_PATTERN =
  /(?:但|不过|然而|后来|之后|随后|最终|最后|重试|恢复|成功)[^。\n]{0,24}(?:拿到|获取|取得|读到|查到|查询到|得到|恢复|返回|回答|为|是|\d)/;

function looksLikeObviousNonAnswer(finalAnswer) {
  const text = String(finalAnswer ?? "");
  if (text.trim() === "") return false;
  for (const pattern of OBVIOUS_NON_ANSWER_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const tail = text.slice(match.index + match[0].length);
    if (RECOVERY_AFTER_NON_ANSWER_PATTERN.test(tail)) continue;
    return true;
  }
  return false;
}

/**
 * The formal Agent-lane oracle. The demo oracle (fixed-SQL truth + same-session
 * tool evidence) judges the four independent-query cases first; every other
 * case keeps the original formal rules. Follow-ups need same-session history
 * proof, and an explicit "no data obtained" answer to a positive business
 * question is wrong — never masked as unknown.
 */
export function formalAgentOracle({
  testCase = null,
  turnIndex = 0,
  finalAnswer = "",
  toolResults = [],
  history = []
} = {}) {
  const positiveBusiness = isPositiveBusinessCase(testCase);
  const forceNonAnswer = (result) => {
    if (positiveBusiness && result?.verdict !== "wrong" && looksLikeObviousNonAnswer(finalAnswer)) {
      return {
        verdict: "wrong",
        reason: "positive business question was not answered: final answer declares no data obtained"
      };
    }
    return result;
  };

  if (turnIndex > 0 && (!Array.isArray(history) || history.length < turnIndex + 1)) {
    return { verdict: "wrong", reason: "follow-up turn has no same-session history proof" };
  }

  const demo = testCase
    ? checkAgentDemoTurn({ testCase, turnIndex, finalAnswer, history })
    : null;
  if (demo && typeof demo === "object") {
    if (turnIndex === 0 && !toolResults.length && demo.verdict === "correct") {
      return forceNonAnswer({
        verdict: "unknown",
        reason: "no real MCP tool result for the initial question"
      });
    }
    return forceNonAnswer({ verdict: demo.verdict ?? "unknown", reason: demo.reason ?? "agent demo oracle" });
  }

  const legacy = turnIndex === 0 && !toolResults.length
    ? { verdict: "unknown", reason: "no real MCP tool result for the initial question" }
    : checkTurnOracle(testCase?.oracle, finalAnswer);
  return forceNonAnswer(legacy);
}

export function formalHost(env) {
  const names = env.MIP_CHAIN_HOST_BIN ? [env.MIP_CHAIN_HOST_BIN] : ["claude"];
  const binaryPath = path.isAbsolute(names[0]) ? names[0] : locateBinary(names, env.PATH);
  const localGateway = binaryPath && path.basename(binaryPath) === "kscc";
  // kscc is the locally authorized Claude-compatible binary. Its --version
  // returns a plain number, and authentication is handled by the gateway CLI.
  const probe = localGateway ? probeGateway(binaryPath, env) : claude.probe({ env, spawnSync, locate: () => binaryPath });
  if (probe.status !== "ready") throw new Error("the real Claude-compatible host is unavailable (binary, version probe or credential)");
  const candidate = { id: "claude-code", multiTurn: true };
  const mod = {
    ...claude,
    prepare({ workDir, mcpUrl }) {
      return { mcpConfigPath: writeMcpConfig(workDir, mcpUrl) };
    },
    buildInvocation(args) {
      const invocation = claude.buildInvocation(args);
      const index = invocation.args.indexOf("--permission-mode");
      if (index !== -1) invocation.args.splice(index, 2);
      invocation.args.push("--tools", "", "--allowedTools", "mcp__lucy__*", "--include-partial-messages");
      return invocation;
    },
    parseStreamEvent: parseFormalHostEvent,
    parseResult({ stdout, exitCode }) {
      let final = null;
      let model = "";
      for (const line of stdout.split("\n")) {
        try {
          const event = JSON.parse(line);
          if (event.type === "result") final = event;
          if (event.type === "assistant" && event.message?.model) model = event.message.model;
        } catch { /* non-event host output has no evidence value */ }
      }
      const ok = exitCode === 0 && final?.is_error !== true && Boolean(final?.result);
      return { ok, finalAnswer: ok ? String(final.result) : "", sessionId: final?.session_id ?? null, model };
    }
  };
  const clientFingerprint = `${path.basename(binaryPath)}:${probe.version}`;
  const modelFingerprint = buildModelFingerprint(probe);
  const selected = { id: candidate.id, ready: true, candidate, adapter: { mod }, probe, clientFingerprint, modelFingerprint };
  return { detection: { ready: [selected], candidates: [selected] }, binaryPath, clientFingerprint, modelFingerprint };
}

function probeGateway(binaryPath, env) {
  const probe = spawnSync(binaryPath, ["--version"], { encoding: "utf8", env, timeout: 20_000 });
  const version = String(probe.stdout ?? "").trim();
  return { binaryPath, version, model: env.LUCY_E2E_CLAUDE_MODEL ?? "default",
    status: probe.status === 0 && /^\d+\.\d+\.\d+/.test(version) ? "ready" : "blocked" };
}

function safeAttempt(attempt, redaction) {
  const { turnRecords, ...rest } = attempt;
  return redactEvidence({
    ...rest,
    ...(turnRecords ? { turnRecords: turnRecords.map(({ text, finalAnswer, ...turn }) => turn) } : {})
  }, redaction);
}

function worstStatus(statuses) {
  return statuses.reduce((worst, status) => STATUS_ORDER.indexOf(status) > STATUS_ORDER.indexOf(worst) ? status : worst, "PASS");
}

export async function runFormalPerformance({ options, runId, contract, questionBank, baseline, host, roster, compat, executor,
  fingerprints, candidateFingerprint, workDir, env }, deps = {}) {
  const mcpRunner = deps.runMcp ?? runMcpInquiryPerformance;
  const agentRunner = deps.runAgent ?? runAgentPerformanceJourneys;
  const pressureRunner = deps.runPressure ?? runSoakLongFollowLane;
  const packScenario = contract.scenarios.find(({ scenarioId }) => scenarioId === "LONG_FOLLOW");
  const pack = loadQuestionPack(DEFAULT_PACK_PATH);
  const { dependency } = resolveLongFollowPackDependency({ scenario: packScenario, contract, deps: { pack } });
  if (!dependency.ok) throw new Error("the frozen long-follow question pack did not validate");
  const packPlan = planChainInstances({ pack, identities: roster.identities, runId });
  const chainInstances = selectChainInstances(packPlan.instances, Math.ceil(0.1 * packPlan.plannedChainCount));
  const tokenOf = (id) => roster.tokens[id];
  const git = () => ({ candidateFingerprint });
  const common = { runId, contract, questionBank, git };
  const mcpBaseline = baseline && { scenarios: baseline.scenarios.filter(({ lane }) => lane === "mcp") };
  const mcp = await mcpRunner(options, {
    ...common,
    env: { ...compat, UAT_LUCY_CONTAINER: env.UAT_LUCY_CONTAINER ??
      (options.mcpUrl === "http://127.0.0.1:57981/mcp" ? "lucy-mip-uat-lucy-1" : undefined) },
    concurrencyTokens: roster.concurrencyTokens,
    baselineDocument: mcpBaseline,
    digests: { ...fingerprints, candidateFingerprint },
    scaleProfileSatisfied: env.MIP_SCALE_PROFILE_SATISFIED === "1"
  });

  const selection = selectScenarios({ contract, trigger: options.trigger });
  const scenarios = selection.scenarios.filter(({ lane }) => lane === "agent+mcp" || lane === "agent");
  const agent = await agentRunner({
    contract: { ...contract, scenarios }, questionBank, runId, workDir, mcpUrl: options.mcpUrl,
    selectedClientId: "claude-code", env, identities: roster.identities,
    environment: fingerprints.environmentFingerprint, environmentFingerprint: fingerprints.environmentFingerprint,
    digests: { ...fingerprints, candidateFingerprint, fixtureDigest: fingerprints.rosterDigest },
    tokenForCase: (testCase) => formalTokenForCase(testCase, compat),
    tokenForIdentity: tokenOf,
    roleForCase: formalRoleForCase,
    deps: {
      detection: host.detection,
      oracleChecker: ({ testCase, turnIndex, finalAnswer, toolResults, history }) =>
        formalAgentOracle({ testCase, turnIndex, finalAnswer, toolResults, history })
    }
  });
  // The coordinator keeps the lane in its own denominator and baseline key.
  const agentAttempts = agent.attempts.map((attempt) => ({
    ...attempt, scenarioId: `${attempt.scenarioId}::agent`, attemptId: `${attempt.attemptId}::agent`,
    ...(attempt.retryOf ? { retryOf: `${attempt.retryOf}::agent` } : {})
  }));
  const baselineByGroup = new Map((baseline?.scenarios ?? []).map((record) => [scenarioGroupKey(record), record]));
  const groups = agent.judgeInput.groups.map((group) => {
    const scenarioId = `${group.scenarioId}::agent`;
    const attempts = agentAttempts.filter((attempt) => attempt.scenarioId === scenarioId);
    return { ...group, scenarioId, attempts, baseline: baselineByGroup.get(scenarioGroupKey({ ...group, scenarioId, attempts })) ?? null };
  });
  const agentVerdict = aggregatePerformance({ tier: "formal", groups });

  const soakScenario = contract.scenarios.find(({ scenarioId }) => scenarioId === "SOAK");
  const questions = new Map(soakScenario.questionRef.map((ref, i) => [
    i === 0 ? "simple" : "complex", questionBank.cases.find(({ id }) => id === ref)
  ]));
  const fingerprint = { ...fingerprints, candidateFingerprint, packDigest: dependency.digest };
  const pressureOptions = { ...options, evidenceDir: null };
  const soak = await pressureRunner({ ...pressureOptions, trigger: "soak" }, {
    ...common, ...executor, fingerprint, identities: roster.identities, realtime: true,
    hostConcurrencyQuota: Number(env.MIP_HOST_CONCURRENCY),
    turnExecutor(ctx) {
      const testCase = questions.get(ctx.budgetClass);
      return executor.turnExecutor({
        ...ctx, question: testCase?.turns[0]?.text, oracle: testCase?.oracle
      });
    },
    chainOptions: {
      ...executor, pack, instances: chainInstances, expectedPackDigest: dependency.digest,
      plannedChainCount: packPlan.plannedChainCount, chainIdentityCount: chainInstances.length
    }
  });
  // Reuse is mandatory here. Even an empty or failed SOAK never starts chains again.
  const longFollow = await pressureRunner({ ...pressureOptions, trigger: "long_follow" }, {
    ...common, fingerprint, reuseFingerprint: fingerprint,
    reuseChains: { chains: soak.soak?.chains ?? [], plannedChainCount: packPlan.plannedChainCount }
  });
  const reasons = [...mcp.reasons, ...agent.reasons, ...agentVerdict.reasons, ...soak.reasons, ...longFollow.reasons];
  const status = worstStatus([
    mcp.status, agent.status, agentVerdict.status, soak.status, longFollow.status,
    ...(agentAttempts.length === 0 || selection.problems.length ? ["BLOCKED"] : [])
  ]);
  return { runId, status, reasons: [...selection.problems, ...reasons],
    attempts: [...mcp.attempts, ...agentAttempts], mcp, agent, agentVerdict, soak, longFollow };
}

export function readUpgradePre(dir, fingerprints) {
  const pre = JSON.parse(readFileSync(path.join(dir, "pre.json"), "utf8"));
  if (pre.trigger !== "upgrade-pre" || pre.status !== "SEED_ONLY" ||
      JSON.stringify(pre.fingerprints) !== JSON.stringify(fingerprints) ||
      !/^mip-[a-z0-9-]+$/.test(pre.runId ?? "")) {
    throw new Error("upgrade POST requires a comparable SEED_ONLY PRE run on the same preserved instance");
  }
  const raw = readFileSync(path.join(dir, pre.runId, "attempts.ndjson"));
  if (hash(raw) !== pre.attemptsDigest) throw new Error("upgrade PRE attempts digest does not match");
  const pressure = readFileSync(path.join(dir, pre.runId, "formal.json"));
  if (hash(pressure) !== pre.reportDigest) throw new Error("upgrade PRE formal report digest does not match");
  const attempts = raw.toString().trimEnd().split("\n").map((line) => JSON.parse(line));
  if (attempts.some((attempt) => attempt.runId !== pre.runId || attempt.candidateFingerprint !== pre.candidateFingerprint)) {
    throw new Error("upgrade PRE attempts are not bound to the recorded run and image");
  }
  if (!["mcp", "agent"].every((lane) => attempts.some((attempt) => attempt.lane === lane))) {
    throw new Error("upgrade PRE evidence is missing a lane");
  }
  const baseline = buildBaselineCandidate({
    summary: { runId: pre.runId, candidateFingerprint: pre.candidateFingerprint, tier: "formal" },
    attempts, evidenceBodyDigest: pre.attemptsDigest
  });
  const previousReport = JSON.parse(pressure);
  if (previousReport.runId !== pre.runId || previousReport.attemptsDigest !== pre.attemptsDigest) {
    throw new Error("upgrade PRE pressure report does not belong to the recorded run");
  }
  return { pre, baseline, previousReport };
}

export function compareUpgradePressure(pre, post) {
  const byGroup = (report) => {
    const groups = new Map();
    for (const window of report.soak?.windowRecords ?? []) {
      for (const turn of window.turns) {
        const key = `SOAK/${window.windowIndex}/${turn.budgetClass}`;
        if (!groups.has(key)) groups.set(key, []);
        if (turn.outcome === "correct" && Number.isFinite(turn.wallClockMs)) groups.get(key).push(turn.wallClockMs);
      }
    }
    for (const chain of report.longFollow?.chains ?? []) {
      const key = `LONG_FOLLOW/${chain.templateId}/${chain.identityId}`;
      groups.set(key, chain.turns.filter((turn) => turn.outcome === "correct" && Number.isFinite(turn.wallClockMs))
        .map((turn) => turn.wallClockMs));
    }
    return groups;
  };
  const before = byGroup(pre);
  const after = byGroup(post);
  const checks = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const left = before.get(key) ?? [];
    const right = after.get(key) ?? [];
    if (!left.length || !right.length) {
      checks.push({ key, verdict: "BLOCKED", reason: "missing comparable PRE/POST samples" });
      continue;
    }
    const metrics = [["median", median(left), median(right)]];
    if (left.length >= 20 && right.length >= 20) metrics.push(["p95", nearestRank(left, 95), nearestRank(right, 95)]);
    for (const [metric, preMs, postMs] of metrics) {
      const delta = postMs - preMs;
      const regressed = delta > AGENT_RELATIVE.absMs && delta > preMs * AGENT_RELATIVE.ratio;
      checks.push({ key, metric, preMs, postMs, verdict: regressed ? "FAIL" : "PASS" });
    }
  }
  const complete = ["SOAK/", "LONG_FOLLOW/"].every((prefix) => checks.some(({ key }) => key.startsWith(prefix)));
  return { verdict: worstStatus([...checks.map(({ verdict }) => verdict), ...(complete ? [] : ["BLOCKED"])]), checks };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const { values } = parseArgs({ args: argv, options: {
    trigger: { type: "string" }, "evidence-dir": { type: "string" }, baseline: { type: "string" },
    "candidate-fingerprint": { type: "string" }, "instance-id": { type: "string" }, help: { type: "boolean" }
  } });
  const trigger = values.trigger;
  if (values.help) {
    console.log("Usage: --trigger nightly|release|upgrade-pre|upgrade-post [--evidence-dir DIR] [--baseline FILE] [--candidate-fingerprint ID] [--instance-id ID]");
    return EXIT_CODES.passed;
  }
  if (!TRIGGERS.has(trigger)) throw new Error("a formal trigger is required");
  const upgrade = trigger.startsWith("upgrade-");
  if (upgrade && (!values["instance-id"] || !values["evidence-dir"] || values.baseline)) {
    throw new Error("upgrade requires an instance ID and paired evidence directory");
  }
  if (env.MIP_SCALE_PROFILE_SATISFIED !== "1") throw new Error("run the MCP-PERF scale gate before entering the formal flow");
  const options = parseCli(["--trigger", trigger, ...(values["evidence-dir"] ? ["--evidence-dir", values["evidence-dir"]] : [])]).options;
  const secretsDir = path.resolve(REPO_ROOT, "..", ".lucy-secrets");
  const perf = privateJson(env.UAT_MCP_PERF_TOKEN_FILE || path.join(secretsDir, "mcp-perf-tokens-uat.json"));
  const exported = privateJson(env.UAT_COMPAT_TOKEN_FILE || path.join(secretsDir, "mcp-compat-tokens-uat.json"));
  const compat = exported.tokens ?? exported;
  const roster = buildFormalRoster(perf, compat);
  if (!(Number(env.MIP_HOST_CONCURRENCY) >= 50)) throw new Error("the real host concurrency quota must be at least 50");
  if (!env.LUCY_E2E_CLAUDE_MODEL?.trim()) throw new Error("set the fixed model for the real Agent host");
  const host = formalHost(env);
  const contract = loadScenarioContract(options.contractPath);
  const questionBank = loadQuestionBank(options.questionBankPath);
  const { candidateFingerprint: sourceFingerprint, ...inputs } = computeFingerprints({
    contractPath: options.contractPath, questionBankPath: options.questionBankPath, questionBank
  });
  const candidateFingerprint = values["candidate-fingerprint"] || sourceFingerprint;
  const fingerprints = {
    ...inputs, clientFingerprint: host.clientFingerprint, modelFingerprint: host.modelFingerprint,
    rosterDigest: hash(JSON.stringify(roster.identities)),
    identitySetDigest: hash(JSON.stringify([
      ...roster.concurrencyTokens.map(hash), ...Object.entries(compat).sort().map(([name, token]) => [name, hash(token)])
    ])),
    environmentFingerprint: hash(JSON.stringify({ mcpUrl: options.mcpUrl, instance: values["instance-id"] ?? env.MIP_ENVIRONMENT_PROFILE ?? "lucy-mip-uat" }))
  };
  let baseline = null;
  let pre = null;
  let previousReport = null;
  if (trigger === "upgrade-post") {
    ({ pre, baseline, previousReport } = readUpgradePre(options.evidenceDir, fingerprints));
  } else if (!upgrade) {
    const file = values.baseline ?? BASELINE_FILE;
    baseline = readBaselineDocument(file);
    if ((values.baseline || existsSync(file)) && !validateBaseline(baseline).ok) {
      throw new Error("the formal baseline is missing or has not been accepted");
    }
  }
  const runId = `mip-${Date.now().toString(36)}-${randomUUID()}`;
  const workDir = mkdtempSync(path.join(tmpdir(), "mip-agent-"));
  const executor = createChainSessionExecutor({
    tokenOf: (id) => roster.tokens[id], mcpUrl: options.mcpUrl,
    binaryPath: host.binaryPath, model: env.LUCY_E2E_CLAUDE_MODEL || env.ANTHROPIC_MODEL
  });
  let result;
  try {
    result = await runFormalPerformance({
      options, runId, contract, questionBank, baseline, host, roster, compat, executor,
      fingerprints, candidateFingerprint, workDir, env
    });
  } finally {
    executor.closeAll();
    cleanupChainWorkDir(executor.workDirRoot);
    rmSync(workDir, { recursive: true, force: true });
  }
  const secrets = [...Object.values(roster.tokens), ...Object.values(compat), env.ANTHROPIC_API_KEY, env.ANTHROPIC_AUTH_TOKEN];
  const redaction = { secrets, sessionScope: runId };
  const attempts = result.attempts.map((attempt) => safeAttempt(attempt, redaction));
  const attemptsBody = attempts.map((attempt) => JSON.stringify(attempt) + "\n").join("");
  const digest = hash(attemptsBody);
  const pressureComparison = previousReport && compareUpgradePressure(previousReport, {
    soak: result.soak.soak, longFollow: result.longFollow.longFollow
  });
  const status = worstStatus([result.status, pressureComparison?.verdict ?? "PASS"]);
  const report = redactEvidence({
    runId, trigger, status, releaseReady: false, candidateFingerprint,
    fingerprints, attemptsDigest: digest, preRunId: pre?.runId ?? null, reasons: result.reasons,
    mcp: result.mcp.verdict, agent: result.agentVerdict,
    soak: result.soak.soak, longFollow: result.longFollow.longFollow, pressureComparison
  }, redaction);
  const body = JSON.stringify(report, null, 2) + "\n";
  if (scanEvidenceForLeaks(body, { secrets }).length || scanEvidenceForLeaks(attemptsBody, { secrets }).length) {
    throw new Error("formal evidence failed credential leak check");
  }
  const evidence = writeAttemptsNdjson({ runId, attempts, evidenceDir: options.evidenceDir });
  writeFileSync(path.join(evidence.dir, "formal.json"), body);
  if (trigger === "upgrade-pre" && status === "SEED_ONLY") {
    mkdirSync(options.evidenceDir, { recursive: true });
    writeFileSync(path.join(options.evidenceDir, "pre.json"), JSON.stringify({ runId, trigger, status,
      fingerprints, candidateFingerprint, attemptsDigest: digest, reportDigest: hash(body) }), { flag: "wx" });
  }
  console.log(JSON.stringify({ runId, trigger, status, releaseReady: false, evidence: evidence.dir }));
  if (trigger === "upgrade-pre" && status === "SEED_ONLY") return EXIT_CODES.passed;
  return status === "FAIL" ? EXIT_CODES.failed : EXIT_CODES.blocked;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(`[mip-formal] BLOCKED: ${error.message}`);
    process.exitCode = EXIT_CODES.blocked;
  });
}
