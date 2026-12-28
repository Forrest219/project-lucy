#!/usr/bin/env node
// P1-78: one formal run owns MCP, the real Agent lane, SOAK and its chain evidence.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import * as claude from "./adapters/claude-code.mjs";
import { locateBinary } from "./adapters/_contract.mjs";
import { EXIT_CODES, REPO_ROOT } from "./lib/common.mjs";
import { runAgentPerformanceJourneys } from "./lib/mcp-inquiry-performance-agent.mjs";
import { buildModelFingerprint } from "./lib/mcp-agent-journeys.mjs";
import { resolveTokenRef } from "./lib/mcp-compatibility-client.mjs";
import {
  cleanupChainWorkDir, createChainSessionExecutor, writeMcpConfig
} from "./lib/mcp-inquiry-performance-chain-executor.mjs";
import {
  buildBaselineCandidate, redactEvidence, scanEvidenceForLeaks, scenarioGroupKey, writeFileAtomic
} from "./lib/mcp-inquiry-performance-evidence.mjs";
import { planChainInstances, selectChainInstances } from "./lib/mcp-inquiry-performance-soak.mjs";
import { DEFAULT_PACK_PATH, loadQuestionPack } from "./lib/mcp-inquiry-question-pack.mjs";
import { createFormalAgentOracle } from "./lib/mcp-inquiry-performance-agent-oracle.mjs";
import * as formalBaseline from "./lib/mcp-inquiry-performance-formal-baseline.mjs";
import { aggregatePerformance } from "./lib/mcp-inquiry-performance.mjs";
import {
  computeFingerprints, DEFAULT_EVIDENCE_DIR, loadQuestionBank, loadScenarioContract,
  parseCli, verifyPressureEvidence, resolveLongFollowPackDependency, runMcpInquiryPerformance,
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
  const tokens = { ...(perf.tokens ?? {}), uat_compat_demo_readonly: compat.COMPAT_TOKEN_QUERY_ONLY };
  const used = identities.map(({ identityId }) => tokens[identityId]);
  if (!compat.COMPAT_TOKEN_READONLY?.trim() || used.includes(compat.COMPAT_TOKEN_READONLY) ||
      identities.length !== 50 || new Set(identities.map(({ identityId }) => identityId)).size !== 50 ||
      new Set(used).size !== 50 || used.some((token) => typeof token !== "string" || !token.trim()) ||
      identities.some(({ roleClass, identityId }) => !roleClass || !/^uat_[a-z_0-9]+$/.test(identityId))) {
    throw new Error("formal flow requires 50 distinct eligible seeded fixture identities and credentials");
  }
  return { identities, tokens, concurrencyTokens: used };
}

// A and B in the P1-79 pack have narrowly scoped permissions, unlike the
// JOIN-capable perf identities. Freeze two reserved chain slots before the run.
// Never swap a credential or add a second conversation mid-run.
export function buildPressureRoster(perf, compat, roster) {
  const identities = roster.identities.slice();
  const tokens = { ...roster.tokens };
  for (const suffix of ["a", "b"]) {
    const role = `uat_perf_role_${suffix}`;
    const index = identities.findIndex(i => i.role === role);
    const identityId = `uat_compat_chain_${suffix}`;
    const token = compat[`COMPAT_TOKEN_CHAIN_${suffix.toUpperCase()}`];
    if (index < 0 || !token?.trim() || Object.values(perf.tokens).includes(token) ||
        Object.values(compat).filter(value => value === token).length !== 1) {
      throw new Error("formal pressure requires distinct, dedicated P1-79 fixtures A and B");
    }
    identities[index] = { identityId, role: `uat_chain_role_${suffix}`, roleClass: identities[index].roleClass };
    tokens[identityId] = token;
  }
  const selected = Object.fromEntries(identities.map(({ identityId }) => [identityId, tokens[identityId]]));
  if (identities.length !== 50 || Object.keys(selected).length !== 50 || new Set(Object.values(selected)).size !== 50) {
    throw new Error("formal pressure requires 50 independent identities");
  }
  return { identities, tokens: selected };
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
      .map((block) => ({ type: "tool", name: block.name, hostToolId: block.id }));
  }
  if (event.type === "user") {
    return blocks.filter((block) => block.type === "tool_result")
      .map((block) => ({ type: "tool_result", hostToolId: block.tool_use_id,
        ...(block.is_error ? { isError: true, result: null } : { result: block.content }) }));
  }
  return null;
}

export function parseFormalResult({ stdout, exitCode }) {
  let final = null;
  const models = new Set();
  for (const line of stdout.split("\n")) {
    try {
      const event = JSON.parse(line);
      if (event.type === "result") final = event;
      if (event.type === "assistant" && typeof event.message?.model === "string") models.add(event.message.model.trim());
    } catch { /* only structured host events count */ }
  }
  const model = models.size === 1 ? [...models][0] : "";
  const ok = exitCode === 0 && final?.is_error !== true && Boolean(final?.result && model);
  // Preserve only the structured transport receipt, never raw provider output.
  const providerReceipt = !ok && (final?.api_error_status != null || final?.error)
    ? { statusCode: Number.isInteger(final.api_error_status) ? final.api_error_status : null,
      timestamp: final.timestamp ?? null, errorKind: ["connection_reset", "provider_timeout"].includes(final.error) ? final.error : null }
    : null;
  return { ok, finalAnswer: ok ? String(final.result) : "", sessionId: final?.session_id ?? null, model, providerReceipt };
}

// CLI 2.1 can put the provider rejection in a synthetic assistant block
// and leave the result status empty. Classify only, never echo the block.
export function diagnoseFormalProbe({ stdout = "", stderr = "", status, error }, model) {
  const parsed = parseFormalResult({ stdout: stdout ?? "", exitCode: status });
  if (parsed.ok && parsed.model === model) return { ok: true };
  const text = [stdout, stderr].join("\n");
  const code = parsed.providerReceipt?.statusCode ??
    Number(/(?:api error|http|status(?:_code)?)[\s:"=]+([45]\d{2})\b/i.exec(text)?.[1]);
  const kinds = [
    ["quota", /insufficient (?:credit|balance)|billing_error|balance is too low|usage limit|exceeded.*quota|余额不足|用量已达|额度不足/i],
    ["authentication", /authentication_failed|invalid (?:api[ _-]?key|token)|unauthorized|authentication_error|auth failed/i],
    ["model unavailable", /model.{0,48}(?:unavailable|not (?:found|supported|exist)|does not exist)|unknown model/i],
    ["permission", /permission_error|permission.denied|forbidden|access.denied/i],
    ["rate limit", /rate.limit|too many requests/i],
    ["client options", /unknown option|invalid option|unrecognized argument/i],
    ["transport", /ECONN|connection error|EAI_AGAIN|ENOTFOUND|timed? ?out|fetch failed/i]
  ];
  const reason = error?.code === "ETIMEDOUT" ? "host timeout" : parsed.ok ? "model mismatch" :
    kinds.find(([, pattern]) => pattern.test(text))?.[0] ?? "invalid host response";
  return { ok: false, reason, status: Number.isInteger(status) ? status : null,
    http: Number.isInteger(code) && code >= 400 && code <= 599 ? code : null,
    modelMatched: parsed.model === model, synthetic: parsed.model === "<synthetic>" };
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
      return parseFormalResult({ stdout, exitCode });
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

export function safeAttempt(attempt, redaction) {
  const { turnRecords, turns, text, finalAnswer, ...rest } = attempt;
  const safeTurns = (items) => items.map(({ text, finalAnswer, toolResults, ...turn }) => turn);
  return redactEvidence({
    ...rest,
    ...(Array.isArray(turnRecords) ? { turnRecords: safeTurns(turnRecords) } : {}),
    ...(Array.isArray(turns) ? { turns: safeTurns(turns) } : {})
  }, redaction);
}

function worstStatus(statuses) {
  if (!statuses.every((status) => STATUS_ORDER.includes(status))) return "BLOCKED";
  return statuses.reduce((worst, status) => STATUS_ORDER.indexOf(status) > STATUS_ORDER.indexOf(worst) ? status : worst, "PASS");
}

export async function runFormalPerformance({ options, runId, contract, questionBank, baseline, host, roster, compat, executor,
  fingerprints, candidateFingerprint, workDir, env, pressureBaseline = baseline?.pressure, pressureRoster = roster }, deps = {}) {
  const mcpRunner = deps.runMcp ?? runMcpInquiryPerformance;
  const agentRunner = deps.runAgent ?? runAgentPerformanceJourneys;
  const pressureRunner = deps.runPressure ?? runSoakLongFollowLane;
  const packScenario = contract.scenarios.find(({ scenarioId }) => scenarioId === "LONG_FOLLOW");
  const pack = loadQuestionPack(DEFAULT_PACK_PATH);
  const { dependency } = resolveLongFollowPackDependency({ scenario: packScenario, contract, deps: { pack } });
  if (!dependency.ok) throw new Error("the frozen long-follow question pack did not validate");
  const packPlan = planChainInstances({ pack, identities: pressureRoster.identities, runId });
  const chainInstances = selectChainInstances(packPlan.instances, Math.ceil(0.1 * packPlan.plannedChainCount));
  const tokenOf = (id) => roster.tokens[id];
  const git = () => ({ candidateFingerprint });
  const common = { runId, contract, questionBank, git };
  const mcpBaseline = baseline && { scenarios: baseline.scenarios.filter(({ lane }) => lane === "mcp") };
  const container = env.UAT_LUCY_CONTAINER ??
    (options.mcpUrl === "http://127.0.0.1:57981/mcp" ? "lucy-mip-uat-lucy-1" : undefined);
  const mcp = await mcpRunner(options, {
    ...common,
    env: { ...compat, UAT_LUCY_CONTAINER: container },
    concurrencyTokens: roster.concurrencyTokens, concurrencyIdentities: roster.identities,
    baselineDocument: mcpBaseline,
    digests: { ...fingerprints, candidateFingerprint },
    scaleProfileSatisfied: env.MIP_SCALE_PROFILE_SATISFIED === "1"
  });

  deps.checkpoint?.("mcp", mcp.attempts, mcp);
  const selection = selectScenarios({ contract, trigger: options.trigger });
  const scenarios = selection.scenarios.filter(({ lane }) => lane === "agent+mcp" || lane === "agent");
  const agent = await agentRunner({
    contract: { ...contract, scenarios }, questionBank, runId, workDir, mcpUrl: options.mcpUrl,
    selectedClientId: "claude-code", env, identities: roster.identities,
    environment: fingerprints.environmentFingerprint, environmentFingerprint: fingerprints.environmentFingerprint,
    digests: { ...fingerprints, candidateFingerprint, fixtureDigest: fingerprints.rosterDigest },
    tokenForCase: ({ identities }) => resolveTokenRef(identities?.find((identity) => identity.expect?.outcome === "allow")?.tokenRef, compat).token,
    tokenForIdentity: tokenOf,
    deps: {
      detection: host.detection,
      oracleChecker: createFormalAgentOracle({ container })
    }
  });
  // The coordinator keeps the lane in its own denominator and baseline key.
  const agentAttempts = agent.attempts.map((attempt) => ({
    ...attempt, scenarioId: `${attempt.scenarioId}::agent`, attemptId: `${attempt.attemptId}::agent`,
    ...Object.fromEntries(["retryOf", "firstAttemptId", "finalAttemptId"]
      .filter((key) => attempt[key]).map((key) => [key, `${attempt[key]}::agent`]))
  }));
  const baselineByGroup = new Map((baseline?.scenarios ?? []).map((record) => [scenarioGroupKey(record), record]));
  const groups = agent.judgeInput.groups.map((group) => {
    const scenarioId = `${group.scenarioId}::agent`;
    const attempts = agentAttempts.filter((attempt) => attempt.scenarioId === scenarioId);
    return { ...group, scenarioId, attempts, baseline: baselineByGroup.get(scenarioGroupKey({ ...group, scenarioId, attempts })) ?? null };
  });
  const agentVerdict = aggregatePerformance({ tier: "formal", groups });

  deps.checkpoint?.("agent", [...mcp.attempts, ...agentAttempts], agentVerdict);
  const soakScenario = contract.scenarios.find(({ scenarioId }) => scenarioId === "SOAK");
  const questions = new Map(soakScenario.questionRef.map((ref, i) => [
    i === 0 ? "simple" : "complex", questionBank.cases.find(({ id }) => id === ref)
  ]));
  const fingerprint = { ...fingerprints, candidateFingerprint, packDigest: dependency.digest };
  const pressureOptions = { ...options, evidenceDir: null };
  const soak = await pressureRunner({ ...pressureOptions, trigger: "soak" }, {
    ...common, ...executor, pressureBaseline, fingerprint, identities: pressureRoster.identities, realtime: true,
    hostConcurrencyQuota: Number(env.MIP_HOST_CONCURRENCY),
    turnExecutor(ctx) {
      const testCase = questions.get(ctx.budgetClass);
      return executor.turnExecutor({
        ...ctx, testCase, question: testCase?.turns[0]?.text, oracle: testCase?.oracle
      });
    },
    chainOptions: {
      ...executor, pack, instances: chainInstances, expectedPackDigest: dependency.digest,
      plannedChainCount: packPlan.plannedChainCount, chainIdentityCount: chainInstances.length
    }
  });
  // Reuse is mandatory here. Even an empty or failed SOAK never starts chains again.
  const longFollow = await pressureRunner({ ...pressureOptions, trigger: "long_follow" }, {
    ...common, pressureBaseline, fingerprint, reuseFingerprint: fingerprint,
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
  return formalBaseline.compareFormalPressure(pre, post);
}

export function formalDecision({ trigger, result, pressure, pressureComparison, controls, baseline }) {
  const status = worstStatus([
    result.status, pressure.verdict, pressureComparison?.verdict ?? (baseline ? "BLOCKED" : "SEED_ONLY"),
    controls.controls.length && controls.controls.every((control) => control.detected) ? "PASS" : "FAIL"
  ]);
  const releaseReady = status === "PASS" && trigger === "release" && Boolean(baseline?.baselineDigest);
  const exitCode = status === "FAIL" ? EXIT_CODES.failed :
    (status === "PASS" && (trigger !== "release" || releaseReady)) || (trigger === "upgrade-pre" && status === "SEED_ONLY")
      ? EXIT_CODES.passed : EXIT_CODES.blocked;
  return { status, releaseReady, exitCode };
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
  const pressureRoster = buildPressureRoster(perf, compat, roster);
  if (!(Number(env.MIP_HOST_CONCURRENCY) >= 50)) throw new Error("the real host concurrency quota must be at least 50");
  if (!env.LUCY_E2E_CLAUDE_MODEL?.trim()) throw new Error("set the fixed model for the real Agent host");
  const host = formalHost(env);
  const contract = loadScenarioContract(options.contractPath);
  const questionBank = loadQuestionBank(options.questionBankPath);
  const { candidateFingerprint: sourceFingerprint, ...inputs } = computeFingerprints({
    contractPath: options.contractPath, questionBankPath: options.questionBankPath, questionBank
  });
  const candidateFingerprint = values["candidate-fingerprint"] || sourceFingerprint;
  const gitSha = /^git:([a-f0-9]{40})(?:\+dirty)?$/.exec(sourceFingerprint)?.[1];
  const environmentProfile = env.MIP_ENVIRONMENT_PROFILE ?? "lucy-mip-uat";
  if (!gitSha || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(environmentProfile)) throw new Error("invalid source or environment");
  if (trigger === "nightly" && (candidateFingerprint !== sourceFingerprint || sourceFingerprint.endsWith("+dirty"))) {
    throw new Error("nightly requires a clean checkout of the measured commit");
  }
  if (trigger === "release" && !/^sha256:[a-f0-9]{64}$/.test(candidateFingerprint)) {
    throw new Error("release requires the tested image digest");
  }
  const fingerprints = {
    ...inputs, clientFingerprint: host.clientFingerprint, modelFingerprint: host.modelFingerprint,
    rosterDigest: hash(JSON.stringify([roster.identities, pressureRoster.identities])),
    identitySetDigest: hash(JSON.stringify([
      ...roster.concurrencyTokens.map(hash), ...pressureRoster.identities.map(({ identityId }) => hash(pressureRoster.tokens[identityId])),
      ...Object.entries(compat).sort().map(([name, token]) => [name, hash(token)])
    ])),
    environmentFingerprint: hash(JSON.stringify({ mcpUrl: options.mcpUrl, instance: values["instance-id"] ?? environmentProfile }))
  };
  let baseline = null;
  let pre = null;
  let previousReport = null;
  if (trigger === "upgrade-post") {
    ({ pre, baseline, previousReport } = readUpgradePre(options.evidenceDir, fingerprints));
  } else if (!upgrade) {
    const file = values.baseline ?? BASELINE_FILE;
    baseline = formalBaseline.loadFormalBaseline({ file, fingerprints, required: trigger === "release" || Boolean(values.baseline) });
  }
  const runId = `mip-${Date.now().toString(36)}-${randomUUID()}`;
  const secrets = [...Object.values(roster.tokens), ...Object.values(pressureRoster.tokens), ...Object.values(compat), env.ANTHROPIC_API_KEY, env.ANTHROPIC_AUTH_TOKEN];
  const redaction = { secrets, sessionScope: runId };
  const controls = formalBaseline.runFormalNegativeControls(runId);
  const dir = path.join(options.evidenceDir, runId);
  mkdirSync(dir, { recursive: true });
  const controlsBody = JSON.stringify(controls, null, 2) + "\n";
  writeFileAtomic(path.join(dir, "negative-controls.json"), controlsBody);
  if (!controls.controls.length || controls.controls.some(({ detected }) => !detected)) {
    console.error("[mip-formal] FAIL: D12 control missed");
    return EXIT_CODES.failed;
  }
  function checkpoint(lane, attempts, verdict) {
    const rows = attempts.map((attempt) => JSON.stringify(safeAttempt(attempt, redaction)) + "\n").join("");
    const metadata = JSON.stringify(redactEvidence({ runId, trigger, candidateFingerprint, lane,
      status: "INCOMPLETE", laneStatus: verdict.status, reasons: verdict.reasons, attemptsDigest: hash(rows) }, redaction));
    if (scanEvidenceForLeaks(rows + metadata, { secrets }).length) throw new Error("unsafe intermediate evidence");
    writeFileAtomic(path.join(dir, "partial.ndjson"), rows);
    writeFileAtomic(path.join(dir, "partial.json"), metadata);
    console.error(JSON.stringify({ runId, lane, status: verdict.status, count: attempts.length }));
  }
  console.error(JSON.stringify({ runId, trigger, candidateFingerprint, environmentProfile, status: "STARTED" }));
  const workDir = mkdtempSync(path.join(tmpdir(), "mip-agent-"));
  const executor = createChainSessionExecutor({
    tokenOf: (id) => pressureRoster.tokens[id], mcpUrl: options.mcpUrl,
    binaryPath: host.binaryPath, model: env.LUCY_E2E_CLAUDE_MODEL || env.ANTHROPIC_MODEL
  });
  let result;
  try {
    result = await runFormalPerformance({
      options, runId, contract, questionBank, baseline, host, roster, compat, executor,
      fingerprints, candidateFingerprint, workDir, env, pressureRoster, pressureBaseline: previousReport ?? baseline?.pressure ?? null
    }, { checkpoint });
  } finally {
    executor.closeAll();
    cleanupChainWorkDir(executor.workDirRoot);
    rmSync(workDir, { recursive: true, force: true });
  }
  const attempts = result.attempts.map((attempt) => safeAttempt(attempt, redaction));
  const attemptsBody = attempts.map((attempt) => JSON.stringify(attempt) + "\n").join("");
  const digest = hash(attemptsBody);
  const pressureReport = { soak: result.soak.soak, longFollow: result.longFollow.longFollow };
  const pressure = verifyPressureEvidence(pressureReport, { runId, packDigest: loadQuestionPack(DEFAULT_PACK_PATH).packDigest });
  const reference = previousReport ?? baseline?.pressure;
  const pressureComparison = reference ? compareUpgradePressure(reference, pressureReport) : null;
  let { status, releaseReady, exitCode } = formalDecision({ trigger, result, pressure, pressureComparison, controls, baseline });
  const report = redactEvidence({
    runId, gitSha, environmentProfile, trigger, status, releaseReady, candidateFingerprint,
    fingerprints, attemptsDigest: digest, preRunId: pre?.runId ?? null,
    baselineRunId: baseline?.runId ?? null, baselineDigest: baseline?.baselineDigest ?? null,
    reasons: [...result.reasons, ...pressure.reasons],
    mcp: result.mcp.verdict, agent: result.agentVerdict,
    ...pressureReport, pressureComparison
  }, redaction);
  // Check the exact serialized representation, including role attribution,
  // retry chains and scoped session IDs, before any positive claim is written.
  if (!upgrade && ["SEED_ONLY", "PASS"].includes(status)) {
    try {
      formalBaseline.recomputeFormalRun({ report: JSON.parse(JSON.stringify(report)), attempts: JSON.parse(JSON.stringify(attempts)), baseline });
    } catch (error) {
      status = report.status = "BLOCKED";
      releaseReady = report.releaseReady = false;
      exitCode = EXIT_CODES.blocked;
      report.reasons.push(redactEvidence("formal evidence replay: " + error.message, redaction));
    }
  }
  const body = JSON.stringify(report, null, 2) + "\n";
  if (scanEvidenceForLeaks(body, { secrets }).length || scanEvidenceForLeaks(attemptsBody, { secrets }).length) {
    throw new Error("formal evidence failed credential leak check");
  }
  const evidence = writeAttemptsNdjson({ runId, attempts, evidenceDir: options.evidenceDir });
  writeFileAtomic(path.join(dir, "formal.json"), body);
  writeFileAtomic(path.join(dir, "summary.json"), JSON.stringify({
    runId, trigger, candidateFingerprint, gitSha, environmentProfile, status, releaseReady,
    attemptsDigest: digest, formalDigest: hash(body), negativeControlsDigest: hash(controlsBody),
    baselineRunId: report.baselineRunId, baselineDigest: report.baselineDigest, count: attempts.length,
    mcp: report.mcp?.status, agent: report.agent?.status, pressure: pressure.verdict, comparison: pressureComparison?.verdict
  }, null, 2) + "\n");
  for (const file of ["partial.json", "partial.ndjson"]) rmSync(path.join(dir, file), { force: true });
  if (trigger === "upgrade-pre" && status === "SEED_ONLY") {
    mkdirSync(options.evidenceDir, { recursive: true });
    writeFileSync(path.join(options.evidenceDir, "pre.json"), JSON.stringify({ runId, trigger, status,
      fingerprints, candidateFingerprint, attemptsDigest: digest, reportDigest: hash(body) }), { flag: "wx" });
  }
  console.log(JSON.stringify({ runId, trigger, status, releaseReady, evidence: evidence.dir }));
  return exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(`[mip-formal] BLOCKED: ${error.message}`);
    process.exitCode = EXIT_CODES.blocked;
  });
}
