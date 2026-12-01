/**
 * REQ-0146 — 写操作跑次（D13/D14/SC-07）。
 *
 *   node scripts/uat/page-trend/writes.mjs [--rounds 20] [--module <id>]... [--out <dir>]
 *
 * 顺序：清掉遗留 uat_wpt_ 对象 → 采三项计数（夹具出现之前）→ 每个写模块：
 * ensureFixture（自建 uat_wpt_ 夹具）→ 预热 1 轮 + 计入统计轮次（填表在钟外，
 * 计时从提交点击开始；角色保存有审阅抽屉时起点是抽屉确认）→ 每轮清理并读回。
 * 清理失败（或 LUCY_PAGE_TREND_FAIL_CLEANUP=1）→ 在下一轮之前非零退出。
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadWriteModules, webuiRequire } from "./registry.mjs";
import { summarize, emptyAggregate, compareReports } from "./stats.mjs";
import {
  DEFAULT_BASE,
  DEFAULT_ROUNDS,
  REPORT_SCHEMA,
  ROUND_TIMEOUT_MS,
  VIEWPORT,
  pickApiTimings,
  sampleSeries,
  resolveLatestReport,
  clickInPageTimed,
  waitReadyInPage,
  normalizeSelectorList,
  gitInfo,
  login,
  snapshotCounts
} from "./runner.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const WRITE_PREFIX = "uat_wpt_";
export const EXECUTION_STATUS_PATH = "/api/admin/mcp-runtime/status";

function parseArgs(argv) {
  const out = { rounds: DEFAULT_ROUNDS, modules: [], out: null, base: (process.env.LUCY_WEBUI || DEFAULT_BASE).replace(/\/+$/, ""), headless: process.env.HEADLESS === "1", tier: process.env.LUCY_PAGE_TREND_TIER || "lean" };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--rounds") out.rounds = Number(argv[++i]);
    else if (flag === "--module") out.modules.push(argv[++i]);
    else if (flag === "--out") out.out = argv[++i];
    else if (flag === "--base") out.base = argv[++i];
    else if (flag === "--tier") out.tier = argv[++i];
    else if (flag === "--headless") out.headless = true;
    else throw new Error(`未知参数：${flag}`);
  }
  if (!Number.isInteger(out.rounds) || out.rounds <= 0) throw new Error("--rounds 必须是正整数");
  return out;
}

/** 页内认证 fetch。返回 {ok, status, body}。 */
async function api(ctx, pathname, method = "GET", body) {
  return ctx.page.evaluate(async ({ pathname, method, body }) => {
    const response = await fetch(pathname, {
      method,
      credentials: "include",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const json = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, body: json };
  }, { pathname, method, body });
}

/**
 * D14：等待 execution.reload.state 不为 running；若本轮把 activation 变成
 * reload_required，等到它结束。不等待 reloadingConnections。超时 → 抛错（清理失败）。
 * F-11：status 读取失败或缺 execution 对象不算收敛，继续轮询直至超时。
 */
export async function waitExecutionSettled(ctx, { timeoutMs = 60_000 } = {}) {
  const startedAt = Date.now();
  for (;;) {
    const response = await api(ctx, EXECUTION_STATUS_PATH).catch(() => null);
    const execution = response?.ok ? (response.body?.data?.execution ?? response.body?.execution) : null;
    const reloadState = execution?.reload?.state;
    const activation = execution?.activation;
    if (execution && reloadState !== "running" && activation !== "reload_required") return true;
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`EXECUTION_RELOAD_TIMEOUT：reload.state=${reloadState} activation=${activation}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** 构造写模块共享上下文。 */
async function buildContext(page, base) {
  const ctx = { page, base, api: (pathname, method, body) => api({ page }, pathname, method, body) };
  ctx.clickTimed = (select) => clickInPageTimed(page, select);
  // F-02：waitReadyInPage 的 canonical 形状是 { ready: {any}, gone, ... }；
  // 写模块把 gone 放在 act.ready.gone，这里显式带过去。
  ctx.waitReady = (spec) => waitReadyInPage(page, { ready: normalizeSelectorList(spec.ready), gone: spec.ready?.gone ?? [], emptySelector: null, timeoutMs: ROUND_TIMEOUT_MS });
  ctx.goto = async (to) => {
    await page.goto(new URL(to, base).toString(), { waitUntil: "domcontentloaded" });
  };
  ctx.waitVisible = async (select, timeoutMs = ROUND_TIMEOUT_MS) => {
    await page.waitForSelector(select, { state: "visible", timeout: timeoutMs });
  };
  return ctx;
}

/** 清掉遗留 uat_wpt_ 对象（连接／Agent／角色）。返回删除清单；失败抛错。 */
export async function removeLeftovers(ctx) {
  const removed = [];
  // F-05/F-06：服务端契约——/api/connections 返回 data.connections；
  // roles 返回 data.roles（pageSize 固定 50，需翻页）；roster 返回 data.agents（全量）。
  const connections = (await api(ctx, "/api/connections")).body?.data?.connections ?? [];
  for (const connection of connections) {
    if (typeof connection?.id === "string" && connection.id.startsWith(WRITE_PREFIX)) {
      const response = await api(ctx, `/api/connections/${encodeURIComponent(connection.id)}/remove`, "POST", { dryRun: false });
      if (!response.ok) throw new Error(`清理遗留连接 ${connection.id} 失败：HTTP ${response.status}`);
      removed.push(`connection:${connection.id}`);
    }
  }
  const agents = (await api(ctx, "/api/admin/agents?view=roster")).body?.data?.agents ?? [];
  for (const agent of agents) {
    if (typeof agent?.id === "string" && agent.id.startsWith(WRITE_PREFIX)) {
      const response = await api(ctx, `/api/admin/agents/${encodeURIComponent(agent.id)}`, "DELETE", { dryRun: false });
      if (!response.ok) throw new Error(`清理遗留 Agent ${agent.id} 失败：HTTP ${response.status}`);
      removed.push(`agent:${agent.id}`);
    }
  }
  for (let page2 = 1; ; page2 += 1) {
    const roles = (await api(ctx, `/api/admin/roles?includeTemplates=false&page=${page2}`)).body?.data;
    const roleItems = roles?.roles ?? [];
    for (const role of roleItems) {
      if (typeof role?.id === "string" && role.id.startsWith(WRITE_PREFIX)) {
        const response = await api(ctx, `/api/admin/roles/${encodeURIComponent(role.id)}`, "DELETE", { dryRun: false });
        if (!response.ok) throw new Error(`清理遗留角色 ${role.id} 失败：HTTP ${response.status}`);
        removed.push(`role:${role.id}`);
      }
    }
    const total = roles?.page?.total ?? 0;
    if (roleItems.length === 0 || page2 * 50 >= total) break;
  }
  return removed;
}

function seriesEntry(id, module, { samples, failures, warmupFailures }) {
  const summary = summarize(samples.map((sample) => sample.primaryReadyMs));
  const apiValues = samples.map((sample) => sample.apiMs).filter((value) => value != null);
  return {
    id,
    kind: "write",
    target: module.id,
    metric: "primaryReadyMs",
    summary,
    apiSummary: summarize(apiValues),
    apiCount: samples.map((sample) => sample.apiCount),
    empty: emptyAggregate(samples),
    failures,
    warmupFailures,
    samples
  };
}

/**
 * 单轮写操作（含 D3 可见性检查、夹具、钟外填表、提交点击计时、就绪等待、清理）。
 * F-08：清理失败与夹具缺口是致命失败（fatal:true）——无论预热还是正式轮都计入
 * 正式 failures 并立即停止，不得被预热重试豁免。提交/就绪超时在预热轮按预热超时
 * 重试（D9），在正式轮记正式失败。
 */
export async function runWriteRound(module, ctx, { failCleanup = false } = {}) {
  // D3：计入统计的每一轮开始时页面必须可见；20 秒不可见记入正式 failures。
  if ((await ctx.page.evaluate(() => document.visibilityState)) !== "visible") {
    const becameVisible = await ctx.page
      .waitForFunction(() => document.visibilityState === "visible", { timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    if (!becameVisible) return { invisible: true };
  }
  try {
    await module.fixture(ctx);
  } catch (error) {
    // 缺候选表或工具等夹具缺口：致命失败，不记 skip（D14）。
    return { ok: false, fatal: true, reason: `${module.id} 夹具失败：${error.message}` };
  }
  await module.act.fill(ctx);
  const t0 = await ctx.clickTimed(module.act.commit.select);
  if (t0 == null) return { ok: false, reason: `${module.id} 找不到提交点击目标` };
  const ready = await ctx.waitReady(module.act);
  if (ready.timeout) {
    // 就绪超时可能发生在写操作已提交之后（如弹窗关闭慢）：尽力清理恢复状态再判失败；
    // 清理也失败才算 fatal（状态脏会污染后续轮次）。清理成功则按普通失败处理，
    // 预热轮可重试（D9）。
    try {
      if (failCleanup) throw new Error("LUCY_PAGE_TREND_FAIL_CLEANUP=1：按测试开关让清理失败");
      await module.cleanup(ctx);
    } catch (error) {
      return { ok: false, fatal: true, reason: `${module.id} 就绪超时且清理失败：${error.message}` };
    }
    return { ok: false, reason: `${module.id} 提交后就绪超时（已尽力清理）` };
  }
  const apiWindow = pickApiTimings(ready.entries, { clockStart: t0, readyNow: ready.readyNow });
  const sample = { primaryReadyMs: ready.readyNow - t0, apiMs: apiWindow.apiMs, apiCount: apiWindow.apiCount, empty: false };
  // R-02：写操作已真实提交，无论轮末是否隐藏都必须先清理（受 failCleanup 约束），
  // 再决定该轮是作废重采还是计入统计——跳过清理会让重采轮撞唯一键冲突或超时。
  try {
    if (failCleanup) throw new Error("LUCY_PAGE_TREND_FAIL_CLEANUP=1：按测试开关让清理失败");
    await module.cleanup(ctx);
  } catch (error) {
    return { ok: false, fatal: true, reason: `${module.id} 清理失败：${error.message}` };
  }
  if ((await ctx.page.evaluate(() => document.visibilityState)) !== "visible") {
    return { retry: true };
  }
  return { ok: true, sample };
}

/**
 * 单模块执行（R-01）：sampleSeries 结束（含失败提前停止）后立即销毁本模块自建的
 * 夹具并读回，随后才轮到下一个模块——避免共享 ctx 键被覆盖导致夹具泄漏，
 * 也避免未进入循环的模块拿 undefined 发请求。
 */
export async function runWriteModule(module, ctx, { rounds, failCleanup = false }) {
  const failureLog = [];
  let result;
  try {
    result = await sampleSeries({
      rounds,
      runRound: async () => {
        const round = await runWriteRound(module, ctx, { failCleanup });
        if (!round.ok && round.reason) failureLog.push(round.reason);
        return round;
      }
    });
  } finally {
    if (typeof module.teardown === "function") {
      try {
        await module.teardown(ctx);
      } catch (error) {
        failureLog.push(`${module.id} teardown 失败：${error.message}`);
        if (result) result.failures += 1;
        else result = { samples: [], failures: 1, warmupFailures: 0 };
      }
    }
  }
  return { result, failureLog };
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const modules = await loadWriteModules();
  const selected = options.modules.length > 0 ? modules.filter((module) => options.modules.includes(module.id)) : modules;
  if (selected.length === 0) throw new Error(`--module 没有命中任何写模块：${options.modules.join("、")}`);

  const git = gitInfo();
  const { require } = webuiRequire();
  const { chromium } = require("playwright");
  const browser = await chromium.launch({
    headless: options.headless,
    ...(options.headless ? {} : { channel: "chrome" }),
    viewport: VIEWPORT
  });
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();

  try {
    await login(page, options.base);
    const ctx = await buildContext(page, options.base);

    const removedLeftovers = await removeLeftovers(ctx);
    // D19：写操作跑次的计数快照采在清掉遗留之后、创建夹具之前。
    const counts = await snapshotCounts(page);

    const series = [];
    const skips = [];
    const failureLog = [];
    let totalFailures = 0;
    let totalWarmupFailures = 0;
    const failCleanup = process.env.LUCY_PAGE_TREND_FAIL_CLEANUP === "1";

    for (const module of selected) {
      // R-01：每个模块跑完（含失败提前停止）立即 teardown 自身夹具，
      // 不再在外层统一销毁——共享 ctx 键不会跨模块覆盖，未进入循环的模块不发请求。
      const { result, failureLog: moduleFailures } = await runWriteModule(module, ctx, {
        rounds: options.rounds,
        failCleanup
      });
      failureLog.push(...moduleFailures);
      series.push(seriesEntry(`write:${module.id}`, module, result));
      totalFailures += result.failures;
      totalWarmupFailures += result.warmupFailures;
      // F-08：致命失败（清理失败／夹具缺口／teardown 失败）与正式失败都会让
      // failures>0，在下一轮之前退出（D14/SC-07）；预热超时不算（warmupFailures 分列）。
      if (result.failures > 0) break;
    }

    // R-03：cleanupFailure 只算一次，report.json 与 stdout 共用同一口径。
    const cleanupFailure = failureLog.find((reason) => reason.includes("清理失败") || reason.includes("teardown 失败")) ?? null;
    const report = {
      schema: REPORT_SCHEMA,
      generatedAt: new Date().toISOString(),
      webui: options.base,
      viewport: VIEWPORT,
      headless: options.headless,
      filtered: options.modules.length > 0,
      rounds: options.rounds,
      tier: options.tier,
      gitSha: git.gitSha,
      worktreeGitDirty: git.worktreeGitDirty,
      instanceGitSha: null,
      instanceGitDirty: null,
      counts,
      removedLeftovers,
      failures: totalFailures,
      warmupFailures: totalWarmupFailures,
      failureLog,
      cleanupFailure,
      series,
      skips,
      relative: null
    };

    const healthResponse = await api(ctx, "/api/health").catch(() => null);
    if (healthResponse?.ok) {
      report.instanceGitSha = healthResponse.body?.data?.gitSha ?? null;
      report.instanceGitDirty = Boolean(healthResponse.body?.data?.gitDirty);
    }
    // 相对判定恒计算（F-12/D11）：没有上一份正式报告时返回 baseline-seed。
    const latest = resolveLatestReport();
    try {
      const previous = latest ? JSON.parse(readFileSync(latest, "utf8")) : null;
      report.relative = compareReports(report, previous);
    } catch (error) {
      report.relative = { status: "skip", note: `上一份报告读取失败：${error.message}`, series: [] };
    }

    const outDir = options.out ?? path.join(REPO_ROOT, "inbox", "webui-page-trends-writes", `${stampText()}-${git.gitSha.slice(0, 7)}`);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");

    const exitCode = totalFailures === 0 ? 0 : 1;
    console.log(JSON.stringify({ ok: exitCode === 0, outDir, failures: totalFailures, cleanupFailure, series: series.length }, null, 2));
    return exitCode;
  } finally {
    await browser.close().catch(() => {});
  }
}

function stampText() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // F-04：非零返回值透传为进程退出码。
  main()
    .then((code) => {
      process.exitCode = code ?? 0;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
