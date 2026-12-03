#!/usr/bin/env node
/**
 * REQ-0171 T01 — 受控负载 runner（测试专用 CLI）。
 *
 * 用途：对「显式提供的候选 localhost Public MCP 端点 + 私有名单文件」执行
 * C20/C35/C50 配对等长窗口与 200/300/500 身份的 30 秒计划周期开放负载，
 * 产出归一化结果（results.ndjson）、summary.json 与 manifest.json；
 * manifest 与私有夹具状态（名单 token、会话明细）严格分离，输出不含任何密钥。
 *
 * 注入模型：本 runner 从不执行注入。故障工况由操作员在 runner 之外完成具体
 * 测试操作，并把人工回执（--receipts）交本 runner 核对；无任何 Docker／编排
 * 命令执行路径，也不支持非 localhost 端点。
 *
 * 子命令：
 *   run       执行一次负载跑次并落证据
 *   plan      只打印确定性计划摘要（用于健康／故障跑次前比对 scheduleDigest）
 *   evaluate  以基线 manifest + 一个或多个故障 manifest 做 SC-09 配对评估
 *
 * 判定语义见 lib/req0171-controlled-load.mjs（evaluatePairedRun）。
 */

import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { parse as parseYaml } from "yaml";

import { EXIT_CODES } from "./lib/common.mjs";
import { resolveTokenRef, tokenFingerprint } from "./lib/mcp-compatibility-client.mjs";
import {
  createPerformanceMcpClient,
  runMcpPerformanceJourney
} from "./lib/mcp-inquiry-performance-client.mjs";
import {
  assertNoLeaks,
  canonicalJson,
  redactEvidence,
  sha256Hex,
  writeFileAtomic,
  writePrivateFile
} from "./lib/mcp-inquiry-performance-evidence.mjs";
import {
  HEALTHY_CONDITION,
  INJECTION_CONDITIONS,
  MANIFEST_KIND,
  MANIFEST_SCHEMA_VERSION,
  RECEIPTS_KIND,
  SC09_LOAD_CONTRACT,
  TIER_DEFS,
  buildLoadPlan,
  classifyInquiry,
  evaluatePairedRun,
  normalizeReceiptWindows,
  runLoadPlan,
  summarizeRun,
  validateInjectionReceipts
} from "./lib/req0171-controlled-load.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_QUESTION_BANK_PATH = path.join(HERE, "contracts", "mcp-upgrade-journeys.yaml");
const DEFAULT_CASES = ["QB-BIZ-01"];

const USAGE = `Usage:
  node run-req0171-controlled-load.mjs plan --roster FILE --tier TIER --seed N [options]
  node run-req0171-controlled-load.mjs run --endpoint URL --roster FILE --tier TIER --seed N --profile NAME --candidate-image DIGEST --out DIR [--condition CONDITION] [--receipts FILE] [options]
  node run-req0171-controlled-load.mjs evaluate --baseline FILE --stress FILE [--stress FILE...] [--out FILE]

Common options:
  --tier c20|c35|c50|e200|e300|e500   负载档（车道 / 开放身份模式）
  --roster FILE                       私有名单（0600；identities + tokens/tokenRef）
  --question-bank FILE                固定题库（默认 P1-54 mcp-upgrade-journeys.yaml）
  --cases ID[,ID...]                  题组（默认 ${DEFAULT_CASES.join(",")}，健康／故障必须一致）
  --seed N                            确定性 seed（相位／抖动由它唯一决定）
  --window-seconds N                  计量观察窗秒数（e200/e300 ≥ 1800；e500 ≥ 600）
  --ramp-seconds N                    计量窗外爬坡段秒数（默认 0）
  --recovery-seconds N                计量窗外恢复段秒数（默认 0）
  --jitter-ms N                       逐笔抖动上限（默认 0；≤ 周期 25%）
  --miss-threshold-ms N               本地产生漏发阈值（默认 5000）

run options:
  --endpoint URL                      候选 localhost Public MCP 端点（必填，仅 localhost）
  --condition healthy|<injection>     工况（默认 healthy；故障工况必须带 --receipts）
  --profile NAME                      环境画像（如 local-req0171-2c2gi；配对必须一致）
  --candidate-image DIGEST            候选镜像摘要（配对必须一致）
  --receipts FILE                     人工注入回执 JSON（健康跑次禁止携带）
  --run-id ID                         覆盖 runId

evaluate exit codes: PASS=0, FAIL=1, BLOCKED=2。
run 在计量完成并落证据后退出 0；配置／计划错误退出 2（BLOCKED）。
配对通过与否只由 evaluate 给出；正式通过字样仅在精确可比且门禁全过时出现。
注入工况词表：healthy, ${Object.keys(INJECTION_CONDITIONS).join(", ")}`;

// ---------------------------------------------------------------------------
// 载入：题库、名单、回执（全部显式路径；名单强制 0600）
// ---------------------------------------------------------------------------

function loadQuestionBank(filePath = DEFAULT_QUESTION_BANK_PATH) {
  const body = readFileSync(filePath, "utf8");
  const bank = parseYaml(body);
  if (bank?.kind !== "mcp-upgrade-question-bank" || !Array.isArray(bank?.cases)) {
    throw new Error(`question bank ${filePath} must be a mcp-upgrade-question-bank with cases`);
  }
  return { bank, digest: `sha256:${sha256Hex(body)}` };
}

function resolveCasesFromBank(bank, caseIds) {
  const byId = new Map(bank.cases.map((testCase) => [testCase.id, testCase]));
  return caseIds.map((id) => {
    const testCase = byId.get(id);
    if (!testCase) throw new Error(`question bank has no case ${id}`);
    const control = Array.isArray(testCase.mcpControls) ? testCase.mcpControls[0] : null;
    if (!control?.query || typeof control.query !== "object") {
      throw new Error(`case ${id} carries no deterministic mcpControls query`);
    }
    return {
      caseId: testCase.id,
      ownerBudgetClass: testCase.budgetClass,
      controls: { begin: control.begin ?? null, query: control.query },
      oracle: testCase.oracle ?? null
    };
  });
}

/**
 * 私有名单：{ kind?: "req0171-load-roster", identities: [{identityId, role,
 * roleClass?, token?, tokenRef?}], tokens?: {identityId: token} }。
 * token 直填或 env:/file 引用（resolveTokenRef）；文件必须 0600。
 */
function loadRoster(filePath, env = process.env) {
  if (!filePath) throw new Error("--roster is required");
  if ((statSync(filePath).mode & 0o077) !== 0) {
    throw new Error(`roster ${filePath} must be mode 0600 (private fixture state)`);
  }
  const roster = JSON.parse(readFileSync(filePath, "utf8"));
  const identities = Array.isArray(roster?.identities) ? roster.identities : null;
  if (!identities || identities.length === 0) throw new Error("roster.identities must be a non-empty array");
  const tokensById = new Map();
  const tokenOwners = new Map();
  for (const identity of identities) {
    const identityId = String(identity?.identityId ?? "").trim();
    if (!identityId) throw new Error("every roster identity needs a non-empty identityId");
    if (tokensById.has(identityId)) throw new Error(`duplicate roster identity ${identityId}`);
    let token = identity?.token ?? roster?.tokens?.[identityId] ?? null;
    if (token == null && identity?.tokenRef != null) {
      const resolved = resolveTokenRef(identity.tokenRef, env);
      if (!resolved.ok) throw new Error(`roster ${identityId}: tokenRef ${identity.tokenRef} unresolved (${resolved.reason})`);
      token = resolved.token;
    }
    if (typeof token !== "string" || token.trim() === "") {
      throw new Error(`roster identity ${identityId} has no usable token`);
    }
    // 同一 token 不得充当两个身份：配对计量以「N 个独立活跃 Agent」为前提，
    // 复用 token 会悄悄破坏该前提。仅比对指纹，错误信息不带出 token 内容。
    const fingerprint = tokenFingerprint(token);
    if (tokenOwners.has(fingerprint)) {
      throw new Error(`roster identity ${identityId} reuses the token already assigned to ${tokenOwners.get(fingerprint)} (duplicate token identity refused)`);
    }
    tokenOwners.set(fingerprint, identityId);
    tokensById.set(identityId, token);
  }
  const rosterTokenDigest = `sha256:${sha256Hex(canonicalJson(
    [...tokensById.entries()].map(([id, token]) => [id, tokenFingerprint(token)]).sort(([a], [b]) => a.localeCompare(b))
  ))}`;
  return {
    identities: identities.map((identity) => ({
      identityId: String(identity.identityId).trim(),
      role: identity.role ?? null,
      roleClass: identity.roleClass ?? identity.role ?? null
    })),
    tokensById,
    rosterTokenDigest,
    secrets: [...tokensById.values()]
  };
}

function loadReceipts(filePath) {
  if (!filePath) return [];
  const parsed = JSON.parse(readFileSync(filePath, "utf8"));
  if (Array.isArray(parsed)) return parsed;
  if (parsed?.kind !== RECEIPTS_KIND || !Array.isArray(parsed?.receipts)) {
    throw new Error(`receipts file must be ${RECEIPTS_KIND} (or a bare array)`);
  }
  return parsed.receipts;
}

/** 候选端点必须是显式给出的 localhost Public MCP URL——不接触任何非本机目标。 */
function assertLocalEndpoint(raw) {
  if (!raw) throw new Error("--endpoint is required (explicit candidate localhost public MCP endpoint)");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`--endpoint is not a valid URL: ${raw}`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
    throw new Error(`--endpoint must be a localhost endpoint, got host ${url.hostname}`);
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`--endpoint must be http(s), got ${url.protocol}`);
  }
  return url.toString().replace(/\/$/, "");
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function isLoopbackUrl(raw) {
  try {
    const host = new URL(raw).hostname.replace(/^\[|\]$/g, "");
    return LOOPBACK_HOSTS.has(host);
  } catch {
    return false;
  }
}

/**
 * 只读本机端点的 fetch 守卫：每次请求复验 loopback，重定向一律不跟随
 * （redirect: "manual"；3xx 带 Location 直接拒绝）。候选服务无论如何都不能
 * 把本 runner 的流量引到 loopback 之外，token 也不会随跳转泄漏给第三方。
 */
function createLoopbackFetch() {
  const base = globalThis.fetch;
  if (typeof base !== "function") {
    throw new Error("globalThis.fetch is required for the controlled load runner");
  }
  return async (input, init = {}) => {
    const target = typeof input === "string" ? input : input?.url;
    if (!isLoopbackUrl(target)) {
      throw new Error("refusing request to a non-loopback URL (controlled load runner is loopback-only)");
    }
    const response = await base(target, { ...init, redirect: "manual" });
    if (response.status >= 300 && response.status < 400 && response.headers?.get?.("location")) {
      throw new Error(`refusing redirect from the loopback endpoint (HTTP ${response.status}); this runner never follows redirects`);
    }
    return response;
  };
}

// ---------------------------------------------------------------------------
// 真实执行器：P1-78 确定性 journey + exact-oracle 判官
// ---------------------------------------------------------------------------

function createJourneyExecutor({ endpoint, roster, plan }) {
  const casesById = new Map(plan.cases.map((caseDef) => [caseDef.caseId, caseDef]));
  const identitiesById = new Map(plan.identities.map((identity) => [identity.identityId, identity]));
  const loopbackFetch = createLoopbackFetch();
  return async (arrival, { signal, deadlineMs }) => {
    const caseDef = casesById.get(arrival.caseId);
    const identity = identitiesById.get(arrival.identityId);
    const token = roster.tokensById.get(arrival.identityId);
    if (!caseDef || !identity) throw new Error(`plan identity/case resolution failed for ${arrival.inquiryId}`);
    if (!token) throw new Error(`no token for roster identity ${arrival.identityId}`);
    const client = createPerformanceMcpClient({ baseUrl: endpoint, token, fetchImpl: loopbackFetch });
    const journey = await runMcpPerformanceJourney({
      client,
      scenario: {
        scenarioId: `SC09_${plan.tier.toUpperCase()}_${caseDef.budgetClass.toUpperCase()}`,
        questionRef: caseDef.caseId,
        budgetClass: caseDef.budgetClass,
        ownerBudgetClass: caseDef.ownerBudgetClass,
        cacheState: "warm",
        concurrencyGroup: plan.tier
      },
      control: {
        identityId: arrival.identityId,
        role: identity.roleClass ?? null,
        begin: caseDef.controls.begin,
        query: caseDef.controls.query
      },
      oracle: caseDef.oracle,
      expectedOutcome: "allow",
      deadlineMs,
      signal
    });
    return { ...journey, mcpSessionId: client.sessionId ?? null };
  };
}

// ---------------------------------------------------------------------------
// 证据落位：公开归一化结果 / manifest 与私有会话明细严格分离
// ---------------------------------------------------------------------------

function normalizedResultLine(record, flags) {
  const journey = record.journey ?? {};
  return {
    inquiryId: record.inquiryId,
    identityId: record.identityId,
    laneId: record.laneId,
    cycleIndex: record.cycleIndex,
    caseId: record.caseId,
    budgetClass: record.budgetClass,
    phase: record.phase,
    plannedOffsetMs: Math.round(record.plannedOffsetMs * 1000) / 1000,
    plannedUtc: new Date(record.plannedUtcMs).toISOString(),
    deadlineMs: record.deadlineMs,
    warmBudgetMs: record.warmBudgetMs,
    sent: record.sent,
    missed: record.missed,
    missedReason: record.missedReason,
    deferredMs: record.deferredMs != null ? Math.round(record.deferredMs * 1000) / 1000 : null,
    actualStartOffsetMs: record.actualStartOffsetMs != null ? Math.round(record.actualStartOffsetMs * 1000) / 1000 : null,
    settledOffsetMs: record.settledOffsetMs != null ? Math.round(record.settledOffsetMs * 1000) / 1000 : null,
    outcome: journey.outcome ?? null,
    correctness: journey.correctness ?? null,
    errorClass: journey.errorClass ?? null,
    journeyMs: journey.journeyMs ?? null,
    initializeRttMs: journey.initializeRttMs ?? null,
    oracleStatus: journey.oracle?.status ?? null,
    flags,
    traceId: journey.traceId ?? null,
    rpcRequestId: journey.rpcRequestId ?? null
  };
}

function assertPublicBodyClean(body, secrets, label) {
  const scan = assertNoLeaks(body, { secrets });
  if (!scan.ok) {
    throw new Error(`${label} failed the credential leak check (${scan.hits.map((h) => h.kind).join(", ")})`);
  }
}

function writeRunEvidence({
  outDir,
  plan,
  runId,
  condition,
  profile,
  candidateImageDigest,
  endpoint,
  questionBankDigest,
  roster,
  receipts,
  summary,
  records
}) {
  const secrets = roster.secrets;
  const redaction = { secrets, sessionScope: runId };

  const resultLines = records.map((record) => normalizedResultLine(
    record,
    classifyInquiry({ record, receiptWindows: normalizeReceiptWindows(receipts) })
  ));
  const resultsBody = resultLines.map((line) => JSON.stringify(redactEvidence(line, redaction))).join("\n") + "\n";
  const summaryBody = JSON.stringify(redactEvidence({
    runId,
    condition,
    tier: plan.tier,
    profile,
    seed: plan.seed,
    summary
  }, redaction), null, 2) + "\n";

  const sessionLines = records.map((record) => {
    const { journey, ...rest } = record;
    return JSON.stringify({
      ...rest,
      journey: journey ?? null
    });
  });
  const sessionsBody = sessionLines.join("\n") + "\n";
  // 私有会话明细允许包含原始 payload，但同样绝不允许出现名单密钥明文。
  if (secrets.some((secret) => secret && sessionsBody.includes(secret))) {
    throw new Error("session evidence contains a roster secret; refusing to write");
  }

  assertPublicBodyClean(resultsBody, secrets, "results.ndjson");
  assertPublicBodyClean(summaryBody, secrets, "summary.json");

  const sessionsWrite = writePrivateFile(path.join(outDir, "sessions", "sessions.ndjson"), sessionsBody);
  const resultsWrite = writeFileAtomic(path.join(outDir, "results.ndjson"), resultsBody);
  const summaryWrite = writeFileAtomic(path.join(outDir, "summary.json"), summaryBody);

  return {
    resultsFile: path.relative(outDir, resultsWrite.path),
    resultsDigest: resultsWrite.digest,
    summaryFile: path.relative(outDir, summaryWrite.path),
    summaryDigest: summaryWrite.digest,
    sessionsFile: path.relative(outDir, sessionsWrite.path),
    sessionsDigest: sessionsWrite.digest,
    resultLines
  };
}

function buildManifest({
  plan,
  runId,
  condition,
  profile,
  candidateImageDigest,
  endpoint,
  questionBankDigest,
  roster,
  normalizedReceipts,
  summary,
  evidence
}) {
  return {
    kind: MANIFEST_KIND,
    contract: SC09_LOAD_CONTRACT,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    runId,
    createdAtUtc: new Date().toISOString(),
    tier: plan.tier,
    mode: plan.mode,
    condition,
    profile,
    candidateImageDigest,
    endpointDigest: `sha256:${sha256Hex(endpoint)}`,
    seed: plan.seed,
    cycleMs: plan.cycleMs,
    jitterMs: plan.jitterMs,
    missThresholdMs: plan.missThresholdMs,
    windowSeconds: plan.windowSeconds,
    rampSeconds: plan.rampSeconds,
    recoverySeconds: plan.recoverySeconds,
    cases: plan.cases.map((caseDef) => ({
      caseId: caseDef.caseId,
      ownerBudgetClass: caseDef.ownerBudgetClass,
      budgetClass: caseDef.budgetClass,
      oracleKind: caseDef.oracle?.kind ?? null,
      oracleRef: caseDef.oracle?.ref ?? null
    })),
    casesDigest: plan.casesDigest,
    questionBankDigest,
    identityCount: plan.agentCount,
    identitySetDigest: plan.identitySetDigest,
    rosterTokenDigest: roster.rosterTokenDigest,
    scheduleDigest: plan.scheduleDigest,
    window: {
      startUtc: new Date(summary.runMeta.windowStartUtcMs).toISOString(),
      endUtc: new Date(summary.runMeta.windowEndUtcMs).toISOString(),
      seconds: plan.windowSeconds
    },
    receipts: normalizedReceipts,
    counts: summary.counts,
    phases: summary.phases,
    goodputPerMinute: summary.goodputPerMinute,
    inFlight: { average: summary.inFlight.average, peak: summary.inFlight.peak, windowSample: summary.inFlight.windowSample },
    perLane: summary.perLane,
    perClass: summary.perClass,
    initializeSummary: summary.initializeSummary,
    absoluteGate: summary.absoluteGate,
    loadPlanComplete: summary.loadPlanComplete,
    evidence: {
      resultsFile: evidence.resultsFile,
      resultsDigest: evidence.resultsDigest,
      summaryFile: evidence.summaryFile,
      summaryDigest: evidence.summaryDigest,
      sessionsFile: evidence.sessionsFile,
      sessionsDigest: evidence.sessionsDigest
    },
    runner: { name: "run-req0171-controlled-load.mjs", contract: SC09_LOAD_CONTRACT }
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseCommonOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      endpoint: { type: "string" },
      roster: { type: "string" },
      tier: { type: "string" },
      condition: { type: "string", default: HEALTHY_CONDITION },
      seed: { type: "string" },
      "window-seconds": { type: "string", default: "600" },
      "ramp-seconds": { type: "string", default: "0" },
      "recovery-seconds": { type: "string", default: "0" },
      "jitter-ms": { type: "string", default: "0" },
      "miss-threshold-ms": { type: "string", default: "5000" },
      profile: { type: "string" },
      "candidate-image": { type: "string" },
      cases: { type: "string" },
      "question-bank": { type: "string" },
      receipts: { type: "string" },
      out: { type: "string" },
      "run-id": { type: "string" },
      baseline: { type: "string" },
      stress: { type: "string", multiple: true },
      help: { type: "boolean", default: false }
    }
  });
  return values;
}

function requireOption(values, name) {
  const value = values[name];
  if (value == null || String(value).trim() === "") throw new Error(`--${name} is required`);
  return value;
}

function buildPlanFromCli(values, roster, cases) {
  return buildLoadPlan({
    tier: requireOption(values, "tier"),
    seed: Number(requireOption(values, "seed")),
    identities: roster.identities,
    cases,
    windowSeconds: Number(values["window-seconds"]),
    rampSeconds: Number(values["ramp-seconds"]),
    recoverySeconds: Number(values["recovery-seconds"]),
    jitterMs: Number(values["jitter-ms"]),
    missThresholdMs: Number(values["miss-threshold-ms"]),
    profile: values.profile ?? null
  });
}

function planArrivalStats(plan) {
  const perPhase = { ramp: 0, measured: 0, recovery: 0 };
  for (const arrival of plan.arrivals) perPhase[arrival.phase] += 1;
  return {
    agents: plan.agentCount,
    arrivals: plan.arrivals.length,
    perPhase,
    firstPlannedOffsetMs: plan.arrivals[0]?.plannedOffsetMs ?? null,
    lastPlannedOffsetMs: plan.arrivals[plan.arrivals.length - 1]?.plannedOffsetMs ?? null
  };
}

async function main(argv = process.argv.slice(2), io = {}) {
  const [command, ...rest] = argv;
  const values = parseCommonOptions(rest);
  const wantsHelp = values.help === true || ["-h", "--help", "help"].includes(command ?? "");
  if (wantsHelp || !["plan", "run", "evaluate"].includes(command ?? "")) {
    console.log(USAGE);
    return wantsHelp ? EXIT_CODES.passed : EXIT_CODES.blocked;
  }

  if (command === "evaluate") {
    const baselinePath = requireOption(values, "baseline");
    const stressPaths = values.stress ?? [];
    if (stressPaths.length === 0) throw new Error("at least one --stress manifest is required");
    const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
    const report = evaluatePairedRun({
      baseline: readJson(baselinePath),
      stress: stressPaths.map(readJson)
    });
    const body = JSON.stringify(report, null, 2) + "\n";
    if (values.out) writeFileAtomic(values.out, body);
    console.log(JSON.stringify({
      verdict: report.verdict,
      formalPassLabel: report.formalPassLabel,
      healthyGoodputPerMinute: report.healthyGate.goodputPerMinute,
      pairs: report.pairs.map((pair) => ({ condition: pair.condition, verdict: pair.verdict, ratio: pair.goodput?.ratio ?? null })),
      reasons: report.reasons
    }));
    return report.verdict === "PASS" ? EXIT_CODES.passed : report.verdict === "BLOCKED" ? EXIT_CODES.blocked : EXIT_CODES.failed;
  }

  const roster = loadRoster(requireOption(values, "roster"));
  const caseIds = (values.cases ?? DEFAULT_CASES.join(",")).split(",").map((id) => id.trim()).filter(Boolean);
  const { bank, digest: questionBankDigest } = loadQuestionBank(values["question-bank"] ?? DEFAULT_QUESTION_BANK_PATH);
  const cases = resolveCasesFromBank(bank, caseIds);
  const plan = buildPlanFromCli(values, roster, cases);

  if (command === "plan") {
    console.log(JSON.stringify({
      scheduleDigest: plan.scheduleDigest,
      casesDigest: plan.casesDigest,
      identitySetDigest: plan.identitySetDigest,
      ...planArrivalStats(plan)
    }));
    return EXIT_CODES.passed;
  }

  // run
  const endpoint = assertLocalEndpoint(requireOption(values, "endpoint"));
  const condition = values.condition ?? HEALTHY_CONDITION;
  if (condition !== HEALTHY_CONDITION && !INJECTION_CONDITIONS[condition]) {
    throw new Error(`unknown --condition ${condition}`);
  }
  const profile = requireOption(values, "profile");
  const candidateImageDigest = requireOption(values, "candidate-image");
  const outDir = requireOption(values, "out");
  const receipts = loadReceipts(values.receipts);
  const receiptPrecheck = validateInjectionReceipts({ receipts, condition });
  if (!receiptPrecheck.ok) {
    throw new Error(`injection receipts rejected before the run: ${receiptPrecheck.problems.join("; ")}`);
  }

  const runId = values["run-id"] ?? `sc09-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const executor = createJourneyExecutor({ endpoint, roster, plan });
  const { records, runMeta } = await runLoadPlan({
    plan,
    journeyExecutor: (arrival, ctx) => executor(arrival, ctx)
  });

  // 跑次结束后再按真实计量窗 UTC 边界复核回执覆盖。
  const receiptCheck = validateInjectionReceipts({
    receipts,
    condition,
    windowStartUtcMs: runMeta.windowStartUtcMs,
    windowEndUtcMs: runMeta.windowEndUtcMs
  });
  const summary = summarizeRun({ plan, records, receipts, runMeta });
  const evidence = writeRunEvidence({
    outDir,
    plan,
    runId,
    condition,
    profile,
    candidateImageDigest,
    endpoint,
    questionBankDigest,
    roster,
    receipts,
    summary,
    records
  });
  const manifest = buildManifest({
    plan,
    runId,
    condition,
    profile,
    candidateImageDigest,
    endpoint,
    questionBankDigest,
    roster,
    normalizedReceipts: receiptCheck.normalized,
    summary,
    evidence
  });
  if (receiptCheck.problems.length > 0) {
    manifest.receiptProblems = receiptCheck.problems;
    manifest.loadPlanComplete = false;
  }
  const manifestBody = JSON.stringify(manifest, null, 2) + "\n";
  assertPublicBodyClean(manifestBody, roster.secrets, "manifest.json");
  writeFileAtomic(path.join(outDir, "manifest.json"), manifestBody);

  console.log(JSON.stringify({
    runId,
    out: outDir,
    condition,
    scheduled: summary.counts.scheduled,
    sent: summary.counts.sent,
    missed: summary.counts.missed,
    uniqueCorrectWithinBudget: summary.uniqueCorrectWithinBudget,
    goodputPerMinute: summary.goodputPerMinute,
    inFlight: { average: Math.round(summary.inFlight.average * 1000) / 1000, peak: summary.inFlight.peak },
    absoluteGate: summary.absoluteGate.verdict,
    loadPlanComplete: manifest.loadPlanComplete,
    receiptProblems: receiptCheck.problems
  }));
  return EXIT_CODES.passed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(`[req0171-controlled-load] BLOCKED: ${error.message}`);
    process.exitCode = EXIT_CODES.blocked;
  });
}
