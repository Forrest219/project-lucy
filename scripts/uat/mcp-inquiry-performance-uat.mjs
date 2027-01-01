#!/usr/bin/env node
/**
 * mcp-inquiry-performance-uat.mjs — P1-78 Task 5：隔离 Docker baseline-seed 测程入口。
 *
 * 步骤（Plan Task 5）：
 *   1. 启动独立 compose 项目（专用网络／卷，端口经 env 覆盖隔离）；
 *   2. 按全局规模基线灌夹具：大 Schema（P1-34）→ access → MCP-PERF 50 身份
 *      → Wiki／Skill → 审计行（全部幂等、固定 seed，本套件不造第二套数）；
 *   3. 规模断言：默认档＋ `--profile mcp-perf`（未达标即失败，不缩规模开跑）；
 *   4. R0 测程自检：已知正常请求通过＋已知错误被检出（2× 延迟与受控慢请求
 *      归完整 R0 跑次执行）；
 *   5. baseline-seed 跑次：调用 `run-mcp-inquiry-performance.mjs --trigger <t>`，
 *      GitHub PR lite 档必须相对认可基线通过。独立采样仍可产出 SEED_ONLY。
 *
 * 用法：node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger nightly [--down] [--skip-runner] [--lite --ci-baseline]
 * 覆盖：MIP_STACK_PROJECT／MIP_STACK_WEBUI_PORT／MIP_STACK_PROXY_PORT／MIP_STACK_MYSQL_PORT、
 *       UAT_MCP_PERF_TOKEN_FILE（隔离栈 Token 文件，默认 <repo>/../.lucy-secrets/mcp-perf-tokens-uat.json）
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_STACK,
  dbContainer,
  lucyContainer,
  seedEnv,
  stackRunning,
  startStack,
  stopStack,
  waitHealthy,
} from "./lib/mcp-inquiry-performance-docker.mjs";
import { startSoakSentinel } from "./lib/soak-sentinel-companion.mjs";
import {
  prepareMipAdminPaths,
  ensureMipAdmin,
  generateMipAdminPassword,
  MIP_ADMIN_ID,
  persistMipAdminCredentials,
} from "./lib/mip-admin-bootstrap.mjs";

import {
  DEFAULT_EVIDENCE_DIR, loadQuestionBank, loadScenarioContract, resolveScenarioPlan, selectScenarios,
  sampleFloorFor, validateAttemptRecord, sha256FileDigest
} from "../e2e/run-mcp-inquiry-performance.mjs";
import { judgeAbsolute, MCP_RELATIVE, SAMPLE_FLOORS } from "../e2e/lib/mcp-inquiry-performance.mjs";
import { checkPrSample, loadPrBaseline } from "./lib/mcp-inquiry-performance-pr-baseline.mjs";
import { isPressureProject, requiresPressureFixtures } from "./lib/mip-pressure-fixtures.mjs";
import { RUN_ID_RE } from "../e2e/lib/common.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function parseArgs(argv) {
  const options = { command: null, trigger: "nightly", down: false, skipRunner: false, lite: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "seed") options.command = "seed";
    else if (a === "--trigger") options.trigger = argv[++i] ?? "";
    else if (a === "--down") options.down = true;
    else if (a === "--skip-runner") options.skipRunner = true;
    else if (a === "--ci-baseline") options.ciBaseline = true;
    else if (a === "--lite") options.lite = true;
    else if (a === "--help" || a === "-h") options.command = "help";
    else {
      console.error(`[mip-uat] 未知参数：${a}`);
      options.command = null;
      return options;
    }
  }
  return options;
}

function stackFromEnv() {
  return {
    project: process.env.MIP_STACK_PROJECT || DEFAULT_STACK.project,
    webuiPort: Number(process.env.MIP_STACK_WEBUI_PORT || DEFAULT_STACK.webuiPort),
    proxyPort: Number(process.env.MIP_STACK_PROXY_PORT || DEFAULT_STACK.proxyPort),
    mysqlPort: Number(process.env.MIP_STACK_MYSQL_PORT || DEFAULT_STACK.mysqlPort),
  };
}

/** 读取仓外 token 文件（{"NAME":"plain",...}）为环境变量映射。 */
function readJsonTokens(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    console.warn(`[mip-uat] 警告：token 文件不可读 ${file}（相关场景将 TOKEN_MISSING）`);
    return {};
  }
}

function runStep(name, cmd, args, env, { optional = false } = {}) {
  console.log(`\n[mip-uat] ▶ ${name}`);
  const r = spawnSync(cmd, args, { stdio: "inherit", env, cwd: REPO_ROOT });
  if (r.status !== 0) {
    if (optional) {
      console.log(`[mip-uat] ⚠ ${name} 未通过（可选步骤，继续）`);
      return false;
    }
    throw new Error(`${name} 失败（exit=${r.status}）`);
  }
  return true;
}

/** R0 测程自检：已知正常请求通过＋已知错误被检出。 */
export async function r0SelfCheck(stack, tokenFile, pressureTokens = null) {
  console.log("\n[mip-uat] ▶ R0 测程自检");
  const mcpUrl = `http://127.0.0.1:${stack.proxyPort}/mcp`;
  const tokens = JSON.parse((await import("node:fs")).readFileSync(tokenFile, "utf8")).tokens;
  const results = [];

  async function callAs(token, name, args) {
    const open = await fetch(mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: "init", method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "mip-r0", version: "0" } } }),
    });
    const session = open.headers.get("mcp-session-id");
    await fetch(mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "mcp-session-id": session },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    const r = await fetch(mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "mcp-session-id": session },
      body: JSON.stringify({ jsonrpc: "2.0", id: "call", method: "tools/call", params: { name, arguments: args } }),
    });
    const j = await r.json();
    const res = j.result;
    return { isError: res?.isError === true, text: res?.content?.[0]?.text ?? "", status: r.status,
      reason: res?.data?.reason ?? null };
  }

  // ① 已知正常请求通过：superstore total_sales 对 _baseline.json
  const adminToken = tokens["uat_perf_001"];
  const baseline = JSON.parse((await import("node:fs")).readFileSync(
    new URL("../../examples/docker-demo/mysql/_baseline.json", import.meta.url), "utf8"));
  const ok = await callAs(adminToken, "lucy_query", { connectionId: "demo-mysql", measures: ["superstore_orders.total_sales"] });
  let salesVal = null;
  try {
    const parsed = JSON.parse(ok.text);
    const rows = parsed?.data?.rows ?? parsed?.rows ?? (Array.isArray(parsed?.data) ? parsed.data : null) ?? [];
    const first = Array.isArray(rows) ? rows[0] : null;
    if (first && typeof first === "object") {
      salesVal = Object.values(first).map((v) => Number(v)).find((n) => Number.isFinite(n)) ?? null;
    }
  } catch { salesVal = null; }
  const normalOk = !ok.isError && salesVal !== null &&
    Math.abs(Number(salesVal) - Number(baseline.measures.total_sales)) <= 0.01;
  results.push({ check: "已知正常请求通过（total_sales 对基线）", ok: normalOk, detail: `total_sales=${salesVal ?? "n/a"}` });

  // ② 已知错误被检出：未知连接必须被拒绝
  const deny = await callAs(adminToken, "lucy_query", { connectionId: "no-such-conn-perf", measures: ["x.y"] });
  const denyOk = deny.isError || /forbidden|denied|unknown/i.test(deny.text);
  results.push({ check: "已知错误被检出（未知连接拒绝）", ok: denyOk, detail: deny.text.slice(0, 80) });

  if (pressureTokens) {
    // Check both the permitted query and the specific refusal. A timeout,
    // invalid token, or unrelated permission failure is not evidence.
    const a = pressureTokens.COMPAT_TOKEN_CHAIN_A;
    const b = pressureTokens.COMPAT_TOKEN_CHAIN_B;
    if (!a || !b || a === b) throw new Error("P1-79 missing independent restricted users");
    const cases = loadQuestionBank().cases;
    const probe = (token, id) => callAs(token, "lucy_query", cases.find(c => c.id === id).mcpControls[0].query);
    for (const [who, token, id, rows, refusal] of [
      ["A", a, "QB-BIZ-01", 1], ["A", a, "QB-JOIN-01", 0, "table_forbidden"],
      ["B", b, "QB-JOIN-01", 4], ["B", b, "QB-ACL-03c", 0, "field_not_exposed"]
    ]) {
      const result = await probe(token, id);
      let count = null;
      try { const payload = JSON.parse(result.text); count = (payload.data?.rows ?? payload.rows)?.length; }
      catch { /* a denial can carry plain text */ }
      const passed = result.status === 200 && (refusal
        ? result.isError && result.reason === refusal
        : !result.isError && count === rows);
      results.push({ check: `P1-79 ${who} ${id}`, ok: passed, detail: refusal ? `expected=${refusal}, matched=${passed}` : `rows=${count ?? "n/a"}` });
    }
  }

  let failed = 0;
  for (const r of results) {
    console.log(`[mip-uat] R0 ${r.ok ? "PASS" : "FAIL"}｜${r.check}｜${r.detail}`);
    if (!r.ok) failed++;
  }
  if (failed > 0) throw new Error(`R0 自检 ${failed} 项未通过`);
  console.log("[mip-uat] R0 自检通过");
}

/**
 * 幂等管理员引导（2026-11-30 正式臂缺陷修复）：哨兵 /api/auth/login 探活要求
 * 栈内已认领管理员；未认领时登录一律 400 AUTH_BOOTSTRAP_REQUIRED，gate 必 FAIL。
 * 凭据落仓外 0600 文件，哨兵默认接线；已配置但凭据失配时给出明确 remediation。
 */
async function ensureMipStackAdmin(stack, paths) {
  const webuiUrl = `http://127.0.0.1:${stack.webuiPort}`;
  const bootstrapToken = readFileSync(paths.bootstrapTokenFile, "utf8").trim();
  if (!bootstrapToken) throw new Error(`[mip-uat] bootstrap token 文件为空：${paths.bootstrapTokenFile}`);
  let adminId = MIP_ADMIN_ID;
  let password = "";
  try {
    const existing = JSON.parse(readFileSync(paths.adminFile, "utf8"));
    if (existing?.adminId) adminId = String(existing.adminId);
    if (typeof existing?.password === "string" && existing.password) password = existing.password;
  } catch {
    // 无既有凭据（首次跑次或文件缺失）：新生成并落盘。
  }
  if (!password) password = generateMipAdminPassword();
  const result = await ensureMipAdmin({ baseUrl: webuiUrl, bootstrapToken, adminId, password });
  persistMipAdminCredentials({ ...paths, adminId: result.adminId, password: result.password });
  console.log(
    `[mip-uat] 管理员就绪（${result.outcome === "claimed" ? "本次认领" : "已配置，登录验证通过"}）：` +
      `adminId=${result.adminId} 哨兵口令文件=${paths.sentinelPasswordFile}`
  );
  return result;
}

/** Only a complete PR seed may lack a relative baseline. It remains SEED_ONLY. */
export class MipRelativeRegressionError extends Error {
  constructor(reasons) {
    super(`PR relative regression: ${reasons.join("; ")}`);
    this.name = "MipRelativeRegressionError";
    this.reasons = reasons;
  }
}

export function validateMipRun({ trigger, child, sentinel, summary, evidenceDir = DEFAULT_EVIDENCE_DIR, contract, baseline }) {
  if (child?.error || child?.signal) {
    throw new Error(`runner failed (exit=${child?.status}, signal=${child?.signal ?? "-"}, status=${summary?.status ?? "UNKNOWN"})`);
  }
  const gate = sentinel?.summary;
  if (sentinel?.passed !== true || sentinel.exitCode !== 0 || gate?.mode !== "gate" || gate.verdict !== "PASS" ||
      !Number.isInteger(gate.sampleCount) || gate.sampleCount < 1 || !Array.isArray(gate.violations) || gate.violations.length) {
    throw new Error(`伴随稳定性哨兵门禁 FAIL（详见 ${sentinel?.outPath ?? "missing summary"}）`);
  }
  const tier = trigger === "pr" ? "pr" : "formal";
  const relativeCandidate = trigger === "pr" && Boolean(baseline) && summary?.status === "FAIL" &&
      summary.trigger === "pr" && summary.tier === "pr" && summary.lane === "mcp" &&
      Array.isArray(summary.reasons) && summary.reasons.length === 0 &&
      RUN_ID_RE.test(summary.runId ?? "") && Number.isInteger(summary.attemptCount) && summary.attemptCount >= 1;
  if (child?.status !== 0 && !relativeCandidate) {
    throw new Error(`runner failed (exit=${child?.status}, signal=${child?.signal ?? "-"}, status=${summary?.status ?? "UNKNOWN"})`);
  }
  if (!summary || (summary.status !== "PASS" && !(trigger === "pr" && summary.status === "SEED_ONLY") && !relativeCandidate) ||
      summary.trigger !== trigger || summary.tier !== tier || summary.lane !== "mcp" ||
      !Array.isArray(summary.reasons) || summary.reasons.length || !RUN_ID_RE.test(summary.runId ?? "") ||
      !Number.isInteger(summary.attemptCount) || summary.attemptCount < 1) {
    throw new Error("runner result missing, inconsistent or unsuccessful");
  }
  const file = path.join(evidenceDir, summary.runId, "attempts.ndjson");
  if (summary.evidencePath !== file || !summary.attemptsDigest || summary.attemptsDigest !== sha256FileDigest(file)) {
    throw new Error("runner evidence missing or digest mismatch");
  }
  const expected = new Map();
  const questionBank = loadQuestionBank();
  const { scenarios } = selectScenarios({ contract: contract ?? loadScenarioContract(), trigger });
  for (const scenario of scenarios) {
    const plan = resolveScenarioPlan({ scenario, questionBank, scaleProfileSatisfied: true });
    if (plan.problems.length) throw new Error("unresolved runner scenario");
    const floor = Math.max(sampleFloorFor(scenario, tier), SAMPLE_FLOORS[tier].mcp, plan.lanes * plan.waves);
    for (const item of [plan, plan.legalControl].filter(Boolean)) {
      expected.set(item.scenarioId, {
        floor, budgetClass: item.budgetClass, deny: item.expectedOutcome === "deny", oracleRef: item.oracle.ref,
        cacheState: plan.cacheState, concurrencyGroup: plan.concurrencyGroup, samples: []
      });
    }
  }
  const reference = new Map(baseline?.scenarios.map(row => [row.scenarioId, row]));
  if (baseline && (trigger !== "pr" || baseline.runId === summary.runId || baseline.evidenceBodyDigest === summary.attemptsDigest ||
      baseline.scenarios.length !== expected.size || reference.size !== expected.size ||
      (summary.status !== "PASS" && !relativeCandidate))) {
    throw new Error("PR requires a complete, independent comparison to the accepted baseline");
  }
  const ids = new Map();
  const planned = new Set();
  const validTime = (ms) => Number.isFinite(ms) && ms >= 0;
  for (const line of readFileSync(file, "utf8").trimEnd().split("\n")) {
    const a = JSON.parse(line);
    const spec = expected.get(a?.scenarioId);
    if (!spec || a.runId !== summary.runId || a.lane !== "mcp" || !validateAttemptRecord(a).ok ||
        !a.attemptId || ids.has(a.attemptId) || !a.planItemId || planned.has(a.planItemId) ||
        a.budgetClass !== spec.budgetClass || a.cacheState !== spec.cacheState || a.concurrencyGroup !== spec.concurrencyGroup ||
        a.correctness !== "correct" || a.oracle?.status !== "matched" || a.oracle.ref !== spec.oracleRef ||
        a.outcome !== (spec.deny ? "denied" : "correct") || !a.mcpCalls.length || !a.stages.length ||
        !validTime(a.initializeRttMs) || !validTime(a.journeyMs) || !validTime(a.turnWallClockMs) ||
        (!spec.deny && !validTime(a.firstCorrectResultMs))) throw new Error("invalid or conflicting attempt evidence");
    if (baseline) checkPrSample(a, reference.get(a.scenarioId));
    ids.set(a.attemptId, { control: a.legalControlAttemptId, parent: a.pairedDenialAttemptId, deny: spec.deny });
    planned.add(a.planItemId);
    spec.samples.push({ journeyMs: a.journeyMs, turnWallClockMs: a.turnWallClockMs,
      initializeRttMs: a.initializeRttMs, firstCorrectResultMs: a.firstCorrectResultMs });
  }
  for (const [id, { control, parent, deny }] of ids) {
    if ((deny && ids.get(control)?.parent !== id) || (parent && ids.get(parent)?.control !== id)) {
      throw new Error("denial/control evidence mismatch");
    }
  }
  if (ids.size !== summary.attemptCount || Object.keys(summary.perScenario ?? {}).length !== expected.size) {
    throw new Error("runner evidence count mismatch");
  }
  let seedOnly = false;
  const relativeFailures = [];
  for (const [id, { floor, samples, budgetClass, cacheState, concurrencyGroup }] of expected) {
    const group = summary.perScenario[id];
    const count = samples.length;
    const recomputed = judgeAbsolute({
      tier, lane: "mcp", budgetClass, cacheState, concurrencyGroup, turns: samples,
      latencies: samples.map((a) => a.journeyMs),
      initializeSamples: samples.map((a) => a.initializeRttMs),
      firstCorrectResultSamples: samples.map((a) => a.firstCorrectResultMs).filter(Number.isFinite)
    });
    if (count < floor || recomputed.verdict !== "PASS" ||
        group?.scenarioId !== id || group.lane !== "mcp" ||
        group.absolute?.verdict !== "PASS" || !["PASS", "SEED_ONLY", "FAIL"].includes(group.relative?.verdict) ||
        group.effectiveVerdict !== group.relative.verdict || group.counts?.started !== count ||
        group.counts.correct !== count || group.counts.planned !== count || group.counts.completed !== count ||
        group.counts.failed !== 0 || group.counts.missingEvidence !== 0 || group.counts.timeout !== 0) {
      throw new Error(`runner scenario evidence missing or inconsistent: ${id}`);
    }
    if (group.effectiveVerdict === "SEED_ONLY") {
      if (group.relative.deltas !== null) throw new Error("unexpected relative comparison for SEED_ONLY");
      seedOnly = true;
    } else {
      const p95 = group.relative.deltas?.p95Ms;
      if (!validTime(p95?.baselineMs) || (baseline && p95.baselineMs !== reference.get(id)?.p95Ms) ||
          p95.currentMs !== recomputed.summary.p95Ms ||
          p95.deltaMs !== p95.currentMs - p95.baselineMs ||
          p95.ratio !== (p95.baselineMs > 0 ? p95.deltaMs / p95.baselineMs : 0)) {
        throw new Error("runner relative comparison mismatch");
      }
      const exceeds = p95.deltaMs > MCP_RELATIVE.absMs && p95.ratio > MCP_RELATIVE.ratio;
      if (group.effectiveVerdict === "FAIL") {
        const relativeReasons = group.relative?.reasons;
        if (!exceeds || group.verdict !== "FAIL" || !Array.isArray(relativeReasons) || relativeReasons.length === 0 ||
            !Array.isArray(group.reasons) || group.reasons.length !== relativeReasons.length ||
            group.reasons.some((r, i) => r !== relativeReasons[i])) {
          throw new Error(`runner scenario evidence missing or inconsistent: ${id}`);
        }
        relativeFailures.push(`${id}: ${relativeReasons.join("; ")}`);
      } else if (exceeds || group.verdict !== "PASS") {
        throw new Error("runner relative comparison mismatch");
      }
    }
  }
  if (relativeFailures.length > 0) {
    if (summary.status !== "FAIL") throw new Error("runner status conflicts with scenario verdicts");
    throw new MipRelativeRegressionError(relativeFailures);
  }
  if (summary.status === "FAIL") throw new Error("runner status conflicts with scenario verdicts");
  if (seedOnly !== (summary.status === "SEED_ONLY")) throw new Error("runner status conflicts with scenario verdicts");
  return summary.status;
}

export async function runWithSentinel({ trigger, sentinel, env, reference, args = [
  "scripts/e2e/run-mcp-inquiry-performance.mjs", "--trigger", trigger,
  ...(reference ? ["--baseline", reference.file] : [])
] }) {
  let proc, interrupted, timer, child, sentinelResult;
  let stdout = "";
  const abort = (signal) => {
    if (interrupted) return;
    interrupted = signal;
    if (proc?.exitCode === null && !proc.signalCode) {
      proc.kill(signal);
      timer = setTimeout(() => proc.kill("SIGKILL"), 5000);
      timer.unref();
    }
  };
  process.on("SIGTERM", abort);
  process.on("SIGINT", abort);
  try {
    try {
      proc = spawn(process.execPath, args, { cwd: REPO_ROOT, env, stdio: ["ignore", "pipe", "inherit"] });
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk) => { stdout += chunk; });
      child = await new Promise((resolve) => {
        proc.once("error", (error) => resolve({ error }));
        proc.once("close", (status, signal) => resolve({ status, signal }));
      });
    } finally {
      clearTimeout(timer);
      sentinelResult = await sentinel.stop();
    }
  } finally {
    process.off("SIGTERM", abort);
    process.off("SIGINT", abort);
  }
  if (interrupted) throw new Error(`runner interrupted: ${interrupted}`);
  let summary;
  try { summary = JSON.parse(stdout); } catch { summary = null; }
  console.log(`[mip-uat] runner exit=${child.status} signal=${child.signal ?? "-"} status=${summary?.status ?? "UNKNOWN"} ` +
    `sentinel=${sentinelResult.summary?.verdict ?? "UNKNOWN"} out=${sentinelResult.outPath}`);
  if (summary && RUN_ID_RE.test(summary.runId ?? "")) {
    const dir = path.join(DEFAULT_EVIDENCE_DIR, summary.runId);
    if (summary.evidencePath === path.join(dir, "attempts.ndjson")) {
      if (reference) writeFileSync(path.join(dir, "baseline.json"), JSON.stringify(reference.pointer), { flag: "wx" });
      writeFileSync(path.join(dir, "runner.json"), stdout, { flag: "wx" });
      writeFileSync(path.join(dir, "sentinel.json"), JSON.stringify(sentinelResult.summary ?? null), { flag: "wx" });
    }
    process.stdout.write(stdout);
  }
  return validateMipRun({ trigger, child, sentinel: sentinelResult, summary, baseline: reference?.baseline });
}

/**
 * PR 相对门禁复测确认（D13 记录 docs/reviews/2026-12-28-mip-pr-relative-confirmation.md）。
 * 仅当一次完整 PR 采样除 D8 相对回退外全部通过时，才允许一次独立复测；
 * 两次独立采样都触发相对回退才阻断。首轮失败证据保留。
 */
export async function confirmPrRelativeRegression({ runAttempt, maxAttempts = 2, log = console.log }) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await runAttempt(attempt);
      if (attempt > 1) log(`[mip-uat] PR 相对门禁复测确认通过（第 ${attempt} 轮独立采样）`);
      return result;
    } catch (error) {
      if (!(error instanceof MipRelativeRegressionError)) throw error;
      if (attempt >= maxAttempts) {
        throw new Error(
          `PR relative regression confirmed in ${maxAttempts} independent runs: ${error.reasons.join(" | ")}`
        );
      }
      log(`[mip-uat] PR 仅相对门禁未通过（第 ${attempt} 轮，证据保留），启动独立复测：${error.reasons.join("; ")}`);
    }
  }
}

async function seed(options) {
  if (options.ciBaseline && (options.trigger !== "pr" || !options.lite || options.skipRunner ||
      process.platform !== "linux" || process.arch !== "x64" || process.env.GITHUB_ACTIONS !== "true")) {
    throw new Error("--ci-baseline requires the GitHub Linux x64 PR lite job");
  }
  const reference = options.ciBaseline ? loadPrBaseline() : null;
  if (reference) console.log("[mip-uat] PR baseline", reference.baseline.runId, reference.pointer.baselineDigest);
  const stack = stackFromEnv();
  const pressure = requiresPressureFixtures({ ...options, project: stack.project });
  const pair = !pressure && process.env.UAT_COMPAT_P154_READONLY === "1";
  if (pair && (!options.lite || options.trigger !== "pr" ||
      !/^lucy-ops-accept-mip[a-z0-9-]+$/.test(process.env.MIP_STACK_PROJECT ?? "") ||
      !process.env.UAT_COMPAT_TOKEN_FILE)) {
    throw new Error("P1-54 calibration requires an isolated PR lite run");
  }
  const tokenFile = process.env.UAT_MCP_PERF_TOKEN_FILE ||
    path.resolve(REPO_ROOT, "..", ".lucy-secrets", "mcp-perf-tokens-uat.json");
  const compatTokenFile = process.env.UAT_COMPAT_TOKEN_FILE ||
    path.resolve(REPO_ROOT, "..", ".lucy-secrets", "mcp-compat-tokens-uat.json");
  const lucy = lucyContainer(stack);
  const db = dbContainer(stack);
  const env = seedEnv(stack, { UAT_MCP_PERF_TOKEN_FILE: tokenFile });

  const adminPaths = await prepareMipAdminPaths(REPO_ROOT, process.env);
  console.log(`[mip-uat] 隔离栈 project=${stack.project} lucy=${lucy} db=${db}`);
  if (!stackRunning(stack)) {
    startStack(stack, console.log);
  } else {
    console.log("[mip-uat] 隔离栈已在运行，复用");
  }
  await waitHealthy(stack, { log: console.log });

  // 1.5) 管理员引导：必须在哨兵启动与任何探活之前完成。
  const mipAdmin = await ensureMipStackAdmin(stack, adminPaths);

  // 2) 夹具装载。--lite（PR 档）：PR 家族不含 WIDE／SOAK／LONG_FOLLOW，无规模档
  // 前置——只造 compat 专用身份，跳过大 Schema／access 规模人口／
  // Wiki／Skill／审计行与两档断言（不缩正式档规模：正式档仍走全量 seed）。
  if (options.lite) {
    // PR still needs the perf token pool and shared roles; omit only bulk data.
    runStep("MCP-PERF identities (lite)",
      "node", ["scripts/uat/seed-scale-mcp-perf-identities.mjs"], env);
    runStep("compat 专用身份（lite）",
      "node", ["scripts/uat/seed-scale-compat-identities.mjs"], seedEnv(stack, {
        UAT_COMPAT_TOKEN_FILE: compatTokenFile,
        UAT_COMPAT_P154_LITE: pair ? "1" : "0",
        MIP_STACK_PROJECT: stack.project,
        UAT_MIP_PRESSURE_FIXTURES: isPressureProject(stack.project) ? "0" : "",
      }));
  } else {
    runStep("大 Schema 夹具（P1-34，mysql 档）",
      "bash", ["scripts/uat/seed-large-schema-fixtures.sh", "mysql"], env);
    runStep("access.yaml（200 角色／500 Agent）",
      "node", ["scripts/uat/seed-scale-access.mjs"], env);
    runStep("MCP-PERF 50 压测身份＋Token 文件",
      "node", ["scripts/uat/seed-scale-mcp-perf-identities.mjs"], env);
    runStep("P1-54 题库 compat 专用身份＋Token 文件",
      "node", ["scripts/uat/seed-scale-compat-identities.mjs"], seedEnv(stack, {
        UAT_COMPAT_TOKEN_FILE: compatTokenFile,
        MIP_STACK_PROJECT: stack.project,
        UAT_COMPAT_P154_READONLY: pressure ? "1" : "0",
        UAT_COMPAT_P154_LITE: "0",
        UAT_MIP_PRESSURE_FIXTURES: pressure ? "1" :
          isPressureProject(stack.project) ? "0" : "",
      }));
    runStep("Wiki 300 页＋Skill 100 个",
      "node", ["scripts/uat/seed-scale-wiki-skills.mjs"], env);
    runStep("审计行（窗内 20 万＋全历史 100 万）",
      "node", ["scripts/uat/seed-scale-audit-rows.mjs",
        "--container", lucy, "--i-know-this-writes-container"], env);
    // audit seed 在宿主侧长事务灌库后，WAL 可能滞留导致后续审计读取/写入
    // 漂移（实测：TRUNCATE checkpoint 后 Lucy 审计写入恢复）。灌库收尾固定
    // checkpoint 一次（PASSIVE，不要求独占）。
    runStep("审计库 WAL checkpoint",
      "docker", ["exec", lucy, "node", "-e",
        "const D=require('/app/node_modules/better-sqlite3');" +
        "const db=new D('/data/lucy/.ktx-ui/audit.sqlite',{fileMustExist:true});" +
        "console.log('checkpoint:',JSON.stringify(db.pragma('wal_checkpoint',{simple:true})));" +
        "db.close();"], env);

    // 3) 规模断言（默认档＋MCP-PERF profile）
    runStep("规模断言（默认档）", "node", ["scripts/uat/check-uat-scale-baseline.mjs"], env);
    runStep("规模断言（MCP-PERF profile）",
      "node", ["scripts/uat/check-uat-scale-baseline.mjs", "--profile", "mcp-perf"], env);
  }

  // 4) R0 自检
  // Identity seed scripts restart the service; HTTP 200 alone is insufficient.
  await waitHealthy(stack, { log: console.log });
  await r0SelfCheck(stack, tokenFile, pressure ? readJsonTokens(compatTokenFile) : null);

  // 5) baseline-seed 跑次
  if (!options.skipRunner) {
    console.log(`\n[mip-uat] ▶ baseline-seed 跑次（trigger=${options.trigger}）`);
    // 并发档身份池：fixtures §5 要求 20／50 路各自独立 Token。排除绑定
    // lucy_ops_reader 的 uat_perf_050（该角色无 demo-mysql 表权限，查询被拒
    // 是按角色设计的正确拒绝，不进并发池）。
    const poolFile = path.resolve(path.dirname(tokenFile), "mcp-perf-pool-uat.json");
    try {
      const perfTokens = JSON.parse(readFileSync(tokenFile, "utf8")).tokens ?? {};
      const pool = Object.entries(perfTokens)
        .filter(([id]) => id !== "uat_perf_050")
        .map(([, plain]) => plain);
      if (pressure) {
        const independent = readJsonTokens(compatTokenFile).COMPAT_TOKEN_QUERY_ONLY;
        if (!independent || pool.length !== 49 || new Set([...pool, independent]).size !== 50) {
          throw new Error("the formal C50 pool requires 50 independent eligible identities");
        }
        pool.push(independent);
      }
      writeFileSync(poolFile, JSON.stringify(pool, null, 2) + "\n", { mode: 0o600 });
      chmodSync(poolFile, 0o600);
      console.log(`[mip-uat] 并发身份池已写 ${poolFile}（${pool.length} token，0600）`);
    } catch (e) {
      if (pressure) throw new Error("formal C50 identity pool unavailable");
      console.warn(`[mip-uat] 警告：并发池生成失败（${e?.message || e}），并发档将退回单 token`);
    }
    const runnerEnv = seedEnv(stack, {
      UAT_MCP_PERF_TOKEN_FILE: tokenFile,
      LUCY_WEBUI_URL: `http://127.0.0.1:${stack.webuiPort}`,
      LUCY_MCP_URL: `http://127.0.0.1:${stack.proxyPort}/mcp`,
      MIP_SCALE_PROFILE_SATISFIED: "1",
      MIP_CONCURRENCY_TOKEN_FILE: poolFile,
      // 题库 tokenRef（env:COMPAT_TOKEN_*）从仓外 0600 文件展开注入，
      // 不把明文写进 argv／证据。
      ...readJsonTokens(compatTokenFile),
    });
    mkdirSync(path.join(REPO_ROOT, "inbox"), { recursive: true });
    const sentinelAdminId = (process.env.LUCY_SENTINEL_ADMIN_ID || "").trim() || mipAdmin.adminId;
    const sentinelPasswordFile = (process.env.LUCY_SENTINEL_PASSWORD_FILE || "").trim() || adminPaths.sentinelPasswordFile;
    const runAttempt = async (attempt) => {
      const sentinelDir = mkdtempSync(path.join(REPO_ROOT, "inbox", "mip-sentinel-"));
      const sentinel = startSoakSentinel({
        baseUrl: `http://127.0.0.1:${stack.webuiPort}`,
        mcpUrl: `http://127.0.0.1:${stack.proxyPort}/mcp`,
        intervalMs: 15_000,
        adminId: sentinelAdminId,
        passwordFile: sentinelPasswordFile,
        outPath: path.join(sentinelDir, "stability-sentinel-summary.json"),
        logPath: path.join(sentinelDir, "stability-sentinel.jsonl"),
      });
      console.log(`[mip-uat] 伴随稳定性哨兵已启动 pid=${sentinel.pid} out=${sentinelDir}（第 ${attempt} 轮）`);
      return runWithSentinel({ trigger: options.trigger, sentinel, env: runnerEnv, reference });
    };
    if (options.ciBaseline) {
      await confirmPrRelativeRegression({ runAttempt, log: console.log });
    } else {
      await runAttempt(1);
    }
  } else {
    console.log("[mip-uat] --skip-runner：跳过 baseline-seed 跑次");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2));
  if (options.command === "help" || !options.command) {
    console.log("用法：node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger <pr|nightly|release> [--down] [--skip-runner] [--lite --ci-baseline]");
    process.exitCode = options.command ? 0 : 2;
  } else {
    try {
      if (options.lite && options.trigger !== "pr") throw new Error("--lite is only valid for PR runs");
      await seed(options);
      if (options.down) stopStack(stackFromEnv(), console.log);
      else console.log("[mip-uat] 隔离栈保留（--down 可清理）");
    } catch (err) {
      console.error(`[mip-uat] 执行失败：${err?.message || err}`);
      process.exitCode = 1;
    }
  }
}
