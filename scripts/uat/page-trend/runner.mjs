/**
 * REQ-0146 — WebUI 页面趋势只读 runner（D2/D3/D5/D6/D9/D18）。
 *
 *   node scripts/uat/page-trend/runner.mjs [--rounds 20] [--module <id>]... [--out <dir>]
 *
 * 凭据只读 LUCY_ADMIN_ID / LUCY_ADMIN_PASSWORD（D4）。报告与日志不写出口令。
 * Playwright 与 TypeScript 加载器从 webui/package.json 解析（D5）。
 * 预热 1 轮不进统计；预热超时只进 warmupFailures；正式 failures > 0 整次非零退出。
 */

import { mkdirSync, lstatSync, readlinkSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPageModules, webuiRequire, REPO_ROOT, PAGE_TREND_ROOT } from "./registry.mjs";
import { summarize, emptyAggregate, compareReports } from "./stats.mjs";

export const DEFAULT_BASE = "http://127.0.0.1:55176";
export const DEFAULT_ROUNDS = 20;
export const ROUND_TIMEOUT_MS = 20_000;
export const VISIBILITY_TIMEOUT_MS = 20_000;
export const VIEWPORT = { width: 1920, height: 1080 };
export const REPORT_SCHEMA = "lucy-webui-page-trend/v1";

/** D18 排除的接口路径。 */
export const EXCLUDED_API_PATHS = [
  "/api/livez",
  "/api/admin/ui-usage/page-view",
  "/api/admin/ui-usage/catalog-navigation-event"
];

/**
 * 只读方法守卫（D13/SC-07 只读半边）。
 * 放行：GET／HEAD；两条 ui-usage 遥测 POST；连接页进页连通探测（Spec 108
 * `POST /api/connections/:id/test`，不改业务对象）；行级策略只读预览与模板
 * batch 查询；语义表编辑器 `dryRun: true` 的预览 PUT／POST（body 必带）。
 * 其余 POST／PUT／PATCH／DELETE 判失败。
 */
export function isDisallowedWrite(method, pathname, body) {
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "HEAD") return false;
  if (verb === "POST" && (pathname === "/api/admin/ui-usage/page-view" || pathname === "/api/admin/ui-usage/catalog-navigation-event")) {
    return false;
  }
  // Spec 108：连接概览进页并行连通探测，不创建／修改／删除业务对象。
  if (verb === "POST" && /^\/api\/connections\/[^/]+\/test$/.test(pathname)) {
    return false;
  }
  // 行级策略最终约束预览与模板 batch 查询：合同写明只读，不落盘。
  if (
    verb === "POST" &&
    (pathname === "/api/admin/roles/preview-row-policy" || pathname === "/api/admin/row-policy/templates/batch")
  ) {
    return false;
  }
  // 语义表编辑器自动／手动预览：必须 dryRun=true，否则仍判写入。
  if (
    (verb === "PUT" || verb === "POST") &&
    /^\/api\/sources\/[^/]+\/[^/]+\/[^/]+(?:\/import)?$/.test(pathname) &&
    body &&
    body.dryRun === true
  ) {
    return false;
  }
  return true;
}

/**
 * D18 纯函数：从同源 /api/ 的 PerformanceResourceTiming 原始条目里挑出计入 apiMs 的请求。
 * 条件：requestStart 不早于时钟起点、responseEnd > 0 且不晚于就绪时刻；
 * 单次耗时 = responseEnd - requestStart，取最大值；排除路径见 EXCLUDED_API_PATHS。
 * 0 条 → {apiMs: null, apiCount: 0}。
 */
export function pickApiTimings(entries, { clockStart, readyNow }) {
  const kept = (entries ?? []).filter((entry) => {
    let pathname;
    try {
      pathname = new URL(entry.name, "http://localhost").pathname;
    } catch {
      return false;
    }
    if (entry.requestStart < clockStart) return false;
    if (!(entry.responseEnd > 0)) return false;
    if (entry.responseEnd > readyNow) return false;
    return !EXCLUDED_API_PATHS.includes(pathname);
  });
  if (kept.length === 0) return { apiMs: null, apiCount: 0 };
  return {
    apiMs: Math.max(...kept.map((entry) => entry.responseEnd - entry.requestStart)),
    apiCount: kept.length
  };
}

/**
 * 轮次状态机（D9/D3）：预热 warmup 轮不进统计；预热超时只加 warmupFailures；
 * 正式轮超时或单轮 20 秒不可见 → 正式 failures 加一并停止本序列采样。
 * 预热最多重试 WARMUP_MAX_ATTEMPTS 次（合同未定义上限；无限重试会让跑次挂死），
 * 耗尽后本序列停止采样，但仍不算正式失败（D9：预热超时不让整次非零退出）。
 * runRound(isWarmup) 返回 {ok, sample} | {ok:false} | {invisible:true}。
 */
export const WARMUP_MAX_ATTEMPTS = 5;

/** 可见性作废重采上限：连续 10 轮作废后按不可见失败处理，防止死循环。 */
export const VISIBILITY_RETRY_MAX = 10;

/**
 * 轮次状态机（D9/D3）：预热 warmup 轮不进统计；预热超时只加 warmupFailures；
 * 正式轮超时或单轮 20 秒不可见 → 正式 failures 加一并停止本序列采样。
 * 预热最多重试 WARMUP_MAX_ATTEMPTS 次（合同未定义上限；无限重试会让跑次挂死），
 * 耗尽后本序列停止采样，但仍不算正式失败（D9：预热超时不让整次非零退出）。
 * 致命失败（{ok:false, fatal:true}，如清理失败／夹具缺口）无论预热还是正式轮，
 * 一律计入正式 failures 并立即停止——不可被预热豁免（D14/SC-07，F-08）。
 * {retry:true}＝该轮作废重采（如轮中隐藏，F-14 增强），不进 20 轮也不进 failures；
 * 连续重采超过 VISIBILITY_RETRY_MAX 次按不可见失败处理。
 * runRound(isWarmup) 返回 {ok, sample} | {ok:false, fatal?} | {invisible:true} | {retry:true}。
 */
export async function sampleSeries({ rounds, warmup = 1, runRound }) {
  const samples = [];
  let failures = 0;
  let warmupFailures = 0;
  let warmupsDone = 0;
  let retries = 0;
  const stopOnFatal = (round) => {
    if (!round.fatal) return false;
    failures += 1;
    return true;
  };
  while (warmupsDone < warmup && warmupFailures < WARMUP_MAX_ATTEMPTS) {
    const round = await runRound(true);
    if (round.invisible) {
      failures += 1;
      return { samples, failures, warmupFailures };
    }
    if (round.retry) {
      retries += 1;
      if (retries > VISIBILITY_RETRY_MAX) {
        failures += 1;
        return { samples, failures, warmupFailures };
      }
      continue;
    }
    if (!round.ok) {
      if (stopOnFatal(round)) return { samples, failures, warmupFailures };
      warmupFailures += 1;
      continue;
    }
    warmupsDone += 1;
  }
  if (warmupsDone < warmup) {
    // 预热重试耗尽：本序列停止采样，不进入正式轮（预热超时不让整次非零退出）。
    return { samples, failures, warmupFailures };
  }
  while (samples.length < rounds) {
    const round = await runRound(false);
    if (round.invisible) {
      failures += 1;
      break;
    }
    if (round.retry) {
      retries += 1;
      if (retries > VISIBILITY_RETRY_MAX) {
        failures += 1;
        break;
      }
      continue;
    }
    if (!round.ok) {
      failures += 1;
      break;
    }
    samples.push(round.sample);
  }
  return { samples, failures, warmupFailures };
}

/**
 * 把 tab-inventory.json 与页面模块拼成 tab 序列计划。
 * 页面行按 owner 归属；详情行按 detailOf 归属到该模块的 details.tabs。
 * 返回 {pageTabs: Map<moduleId, Array<plan>>, detailTabs: Map<moduleId, Array<plan>>, unowned}。
 * plan = {seriesId, tablistKey, source, tabKey, select, panel, detail: bool}
 */
export function joinTabPlans(inventory, modules) {
  const pageTabs = new Map();
  const detailTabs = new Map();
  const unowned = [];
  const moduleByNavTo = new Map(modules.map((module) => [module.navTo, module]));
  for (const row of inventory.rows) {
    if (row.mode !== "measure") continue;
    const tabs = row.tabs ?? [];
    const selectsByKey = new Map(tabs.map((tab) => [tab.key, tab.select ?? null]));
    for (const tab of tabs) {
      const siblingKey = tabs.find((other) => other.key !== tab.key)?.key ?? null;
      const plan = {
        seriesId: `tab:${row.source}::${row.tablist}::${tab.key}`,
        tablistKey: row.tablist,
        source: row.source,
        tabKey: tab.key,
        select: tab.select ?? null,
        siblingSelect: siblingKey != null ? (selectsByKey.get(siblingKey) ?? null) : null,
        panel: null,
        detail: row.detailOf != null
      };
      let owner = null;
      if (row.owner != null) {
        owner = moduleByNavTo.get(row.owner) ?? null;
        if (!owner) {
          unowned.push(`${row.source}::${row.tablist}::${tab.key}（owner ${row.owner} 没有页面模块）`);
          continue;
        }
        if (!owner.tabs?.includes(row.tablist)) {
          unowned.push(`${row.source}::${row.tablist}（owner ${row.owner} 未在模块里登记该 tablist）`);
          continue;
        }
        pageTabs.set(owner.id, [...(pageTabs.get(owner.id) ?? []), plan]);
      } else if (row.detailOf != null) {
        owner = moduleByNavTo.get(row.detailOf) ?? null;
        if (!owner?.details) {
          unowned.push(`${row.source}::${row.tablist}::${tab.key}（detailOf ${row.detailOf} 没有带 details 的页面模块）`);
          continue;
        }
        if (!owner.details.tabs?.includes(row.tablist)) {
          unowned.push(`${row.source}::${row.tablist}（detailOf ${row.detailOf} 的 details 未登记该 tablist）`);
          continue;
        }
        plan.select = owner.details.tabSelects?.[tab.key] ?? plan.select;
        // 详情行的 select 在模块的 tabSelects 里；sibling 同样从那里解析（F-10）。
        plan.siblingSelect = siblingKey != null ? (owner.details.tabSelects?.[siblingKey] ?? null) : null;
        plan.panel = owner.details.tabPanels?.[tab.key] ?? null;
        detailTabs.set(owner.id, [...(detailTabs.get(owner.id) ?? []), plan]);
      }
    }
  }
  return { pageTabs, detailTabs, unowned };
}

// ---------------------------------------------------------------------------
// 以下为浏览器侧实现（单测不启动浏览器；测试台 WPT-01 覆盖）。
// ---------------------------------------------------------------------------

function gitInfo() {
  const run = (args) => execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  const gitSha = run(["rev-parse", "HEAD"]);
  const dirty = run(["status", "--porcelain"]).length > 0;
  return { gitSha, worktreeGitDirty: dirty };
}
export { gitInfo };

async function fetchHealth(base) {
  const response = await fetch(new URL("/api/health", base));
  if (!response.ok) throw new Error(`/api/health HTTP ${response.status}`);
  const body = await response.json();
  const data = body.data ?? body;
  return { instanceGitSha: data.gitSha ?? null, instanceGitDirty: Boolean(data.gitDirty) };
}

/**
 * 统一就绪描述形状（F-02）：{ ready: {any: [...]}, gone: [...], emptySelector, timeoutMs, tab }。
 * 兼容旧的顶层 any／gone 写法；readyList 为空时视作「无条件就绪」。
 */
export function toReadySpec(source, { gone = [], emptySelector = null, timeoutMs = ROUND_TIMEOUT_MS } = {}) {
  const normalized = normalizeSelectorList(source?.ready ?? source);
  return {
    ready: { any: normalized.any ?? [] },
    gone: source?.gone ?? gone,
    emptySelector,
    timeoutMs,
    tab: null
  };
}

/** 页面内就绪轮询（D2/D7/D18）。在拥有时钟的文档里返回就绪时刻 performance.now()。 */
export async function waitReadyInPage(page, spec) {
  return page.evaluate((spec) => {
    const findNode = (entry) => {
      if (typeof entry === "string" && entry.startsWith("xpath:")) {
        return document.evaluate(entry.slice(6), document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      }
      if (typeof entry === "object" && entry.xpath) {
        return document.evaluate(entry.xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      }
      return document.querySelector(entry);
    };
    const matches = (entry) => {
      const visibleEl = (el) => Boolean(el && el.getClientRects().length > 0);
      const node = findNode(entry);
      return Boolean(node && visibleEl(node));
    };
    const readyList = spec.ready?.any ?? spec.any ?? [];
    const pageReady = () => readyList.length === 0 || readyList.some((entry) => matches(entry));
    const tabOk = () => {
      if (!spec.tab) return true;
      const el = findNode(spec.tab.select);
      if (!el || el.getAttribute("aria-selected") !== "true") return false;
      if (spec.tab.panel) return matches(spec.tab.panel);
      return pageReady();
    };
    const goneOk = () => !(spec.gone ?? []).some((entry) => matches(entry));
    return new Promise((resolve, reject) => {
      const startedAt = performance.now();
      const poll = () => {
        if (pageReady() && tabOk() && goneOk()) {
          const readyNow = performance.now();
          const entries = performance
            .getEntriesByType("resource")
            .filter((entry) => {
              try {
                const url = new URL(entry.name, location.href);
                return url.origin === location.origin && url.pathname.startsWith("/api/");
              } catch {
                return false;
              }
            })
            .map((entry) => ({ name: entry.name, requestStart: entry.requestStart, responseEnd: entry.responseEnd }));
          const empty = spec.emptySelector ? matches(spec.emptySelector) : false;
          resolve({ readyNow, empty, entries });
          return;
        }
        if (performance.now() - startedAt > spec.timeoutMs) {
          reject(new Error("READY_TIMEOUT"));
          return;
        }
        setTimeout(poll, 20);
      };
      poll();
    });
  }, spec).catch((error) => {
    if (String(error).includes("READY_TIMEOUT")) return { timeout: true };
    throw error;
  });
}

/** 在页面里点击并返回被捕获的点击时刻（同一文档的 t0，D2）。 */
export async function clickInPageTimed(page, select, timeoutMs = ROUND_TIMEOUT_MS) {
  return page.evaluate(({ select, timeoutMs }) => {
    if (!window.__wptClicks) {
      window.__wptClicks = [];
      document.addEventListener(
        "click",
        (event) => {
          window.__wptClicks.push({ ts: performance.now(), target: event.target instanceof Element ? event.target.tagName : "" });
          if (window.__wptClicks.length > 20) window.__wptClicks.shift();
        },
        true
      );
    }
    const find = () => {
      if (typeof select === "string" && select.startsWith("xpath:")) {
        return document.evaluate(select.slice(6), document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      }
      if (typeof select === "object" && select.xpath) {
        return document.evaluate(select.xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      }
      return document.querySelector(select);
    };
    return new Promise((resolve, reject) => {
      const startedAt = performance.now();
      const poll = () => {
        const el = find();
        if (el) {
          el.click();
          const clicks = window.__wptClicks;
          const last = clicks[clicks.length - 1];
          resolve(last ? last.ts : performance.now());
          return;
        }
        if (performance.now() - startedAt > timeoutMs) {
          reject(new Error("CLICK_TIMEOUT"));
          return;
        }
        setTimeout(poll, 50);
      };
      poll();
    });
  }, { select, timeoutMs }).catch((error) => {
    if (String(error).includes("CLICK_TIMEOUT")) return null;
    throw error;
  });
}

export function normalizeSelectorList(descriptor) {
  if (!descriptor) return { any: [] };
  if (Array.isArray(descriptor)) return { any: descriptor };
  return descriptor;
}

/** 侧栏点击（无计时）。 */
async function sidebarClick(page, to) {
  const select = `aside.pl-sidebar a[href="${to}"]`;
  const clicked = await clickInPageTimed(page, select, 5_000);
  if (clicked == null) throw new Error(`侧栏找不到 ${to} 的入口`);
}

/** 页内查询某 tab 是否已被选中（F-10：计时前判断是否需要先切离）。 */
async function isTabSelectedInPage(page, select) {
  return page.evaluate((select) => {
    const findNode = (entry) => {
      if (typeof entry === "string" && entry.startsWith("xpath:")) {
        return document.evaluate(entry.slice(6), document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      }
      return document.querySelector(entry);
    };
    const el = findNode(select);
    return Boolean(el && el.getAttribute("aria-selected") === "true");
  }, select);
}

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

export async function login(page, base) {
  const adminId = process.env.LUCY_ADMIN_ID;
  const password = process.env.LUCY_ADMIN_PASSWORD;
  if (!adminId || !password) throw new Error("缺少 LUCY_ADMIN_ID 或 LUCY_ADMIN_PASSWORD（凭据只走环境变量）");
  await page.goto(new URL("/login", base).toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.getByPlaceholder("例：lucy").fill(adminId);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForTimeout(2_000);
  const loggedIn = await page.evaluate(async () => {
    const response = await fetch("/api/auth/status", { credentials: "include" });
    const body = await response.json();
    return Boolean(body?.data?.me);
  });
  if (!loggedIn) throw new Error("登录失败：/api/auth/status 无 me");
}

export async function snapshotCounts(page) {
  return page.evaluate(async () => {
    const envelope = async (path) => {
      const response = await fetch(path, { credentials: "include" });
      const body = await response.json();
      if (!body?.ok) throw new Error(`${path} 读取失败`);
      return body.data;
    };
    // 服务端契约（F-05）：admin 列表 pageSize 固定 50，roles 返回 data.page.total；
    // roster 返回 data.agents 数组（全量，无分页元数据）。
    const roles = await envelope("/api/admin/roles?includeTemplates=false&page=1");
    const agents = await envelope("/api/admin/agents?view=roster");
    const project = await envelope("/api/project");
    const connectionsList = Array.isArray(project.connections) ? project.connections : Object.values(project.connections ?? {});
    const enabledTables = connectionsList.reduce(
      (sum, connection) => sum + (Array.isArray(connection.enabledTables) ? connection.enabledTables.length : 0),
      0
    );
    return { roles: roles.page?.total ?? null, agents: Array.isArray(agents.agents) ? agents.agents.length : null, enabledTables };
  });
}

function seriesEntry(id, kind, target, { samples, failures, warmupFailures }) {
  const summary = summarize(samples.map((sample) => sample.primaryReadyMs));
  const apiValues = samples.map((sample) => sample.apiMs).filter((value) => value != null);
  return {
    id,
    kind,
    target,
    // SC-05：对比键声明——只有浏览器 primaryReadyMs 的 p95 参与相对判定。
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

/** 轮开始可见性（D3）：不可见则等最多 20 秒；始终不可见 → {invisible:true}。 */
async function ensureRoundVisible(page) {
  if ((await page.evaluate(() => document.visibilityState)) === "visible") return null;
  const becameVisible = await page
    .waitForFunction(() => document.visibilityState === "visible", { timeout: VISIBILITY_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  return becameVisible ? null : { invisible: true };
}

/** 轮末可见性（F-14 增强）：轮中隐藏的样本作废重采，不进 20 轮也不进 failures。 */
async function roundEndVisible(page) {
  return (await page.evaluate(() => document.visibilityState)) === "visible";
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const inventory = JSON.parse(readFileSync(path.join(PAGE_TREND_ROOT, "tab-inventory.json"), "utf8"));
  const { modules } = await loadPageModules();
  const filtered = options.modules.length > 0;
  const selected = filtered ? modules.filter((module) => options.modules.includes(module.id)) : modules;
  if (selected.length === 0) throw new Error(`--module 没有命中任何页面模块：${options.modules.join("、")}`);

  const health = await fetchHealth(options.base).catch((error) => {
    throw new Error(`demo 不可达（${options.base}）：${error.message}`);
  });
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

    // 只读方法守卫在登录之后、任何测量之前挂载（Spec §统计与对比）：
    // 否则会把登录 POST /api/auth/login 记成违规写入（F-03）。
    const guardViolations = [];
    context.on("request", (request) => {
      try {
        const url = new URL(request.url());
        if (url.origin !== options.base) return;
        if (!url.pathname.startsWith("/api/")) return;
        let body;
        try {
          body = request.postDataJSON();
        } catch {
          body = undefined;
        }
        if (isDisallowedWrite(request.method(), url.pathname, body)) {
          guardViolations.push(`${request.method()} ${url.pathname}`);
        }
      } catch {
        /* 非 URL 请求忽略 */
      }
    });

    const counts = await snapshotCounts(page);

    const plans = joinTabPlans(inventory, modules);
    if (plans.unowned.length > 0) throw new Error(`tab 计划有未归属行：${plans.unowned.join("；")}`);

    const series = [];
    const skips = [];
    let totalFailures = 0;
    let totalWarmupFailures = 0;

    for (const module of selected) {
      const readySpec = toReadySpec(module.ready, { emptySelector: module.empty ?? null });

      // document-load：同一已登录上下文 reload，新文档 timeOrigin 起点取值（D2）。
      await page.goto(new URL(module.navTo, options.base).toString(), { waitUntil: "domcontentloaded" });
      const loadResult = await sampleSeries({
        rounds: options.rounds,
        runRound: async () => {
          const invisible = await ensureRoundVisible(page);
          if (invisible) return invisible;
          await page.reload({ waitUntil: "domcontentloaded" });
          const result = await waitReadyInPage(page, readySpec);
          if (result.timeout) return { ok: false };
          if (!(await roundEndVisible(page))) return { retry: true };
          const api = pickApiTimings(result.entries, { clockStart: 0, readyNow: result.readyNow });
          return { ok: true, sample: { primaryReadyMs: result.readyNow, apiMs: api.apiMs, apiCount: api.apiCount, empty: result.empty } };
        }
      });
      series.push(seriesEntry(`document-load:${module.navTo}`, "document-load", module.navTo, loadResult));
      totalFailures += loadResult.failures;
      totalWarmupFailures += loadResult.warmupFailures;

      // spa-return：目标是 /overview 时先开 /admin/version 再点回；否则离开到 /overview 再点回（D2/D16）。
      const awayTo = module.navTo === "/overview" ? "/admin/version" : "/overview";
      const awayModule = modules.find((m) => m.navTo === awayTo);
      const awaySpec = toReadySpec(awayModule?.ready, {});
      const returnResult = await sampleSeries({
        rounds: options.rounds,
        runRound: async () => {
          const invisible = await ensureRoundVisible(page);
          if (invisible) return invisible;
          await sidebarClick(page, awayTo);
          const awayResult = await waitReadyInPage(page, awaySpec);
          if (awayResult.timeout) return { ok: false }; // F-18：离开页超时按序列失败处理，不中断进程
          const t0 = await clickInPageTimed(page, `aside.pl-sidebar a[href="${module.navTo}"]`);
          if (t0 == null) return { ok: false };
          const result = await waitReadyInPage(page, readySpec);
          if (result.timeout) return { ok: false };
          if (!(await roundEndVisible(page))) return { retry: true };
          const api = pickApiTimings(result.entries, { clockStart: t0, readyNow: result.readyNow });
          return { ok: true, sample: { primaryReadyMs: result.readyNow - t0, apiMs: api.apiMs, apiCount: api.apiCount, empty: result.empty } };
        }
      });
      series.push(seriesEntry(`spa-return:${module.navTo}`, "spa-return", module.navTo, returnResult));
      totalFailures += returnResult.failures;
      totalWarmupFailures += returnResult.warmupFailures;

      // tab：页面就绪后按 tab 键点击，序列按 tab 键分开（D7）。
      // F-10：目标 tab 已被选中时先切到同 tablist 的另一个键并等其就绪，再计时点击目标。
      for (const plan of plans.pageTabs.get(module.id) ?? []) {
        const tabResult = await sampleSeries({
          rounds: options.rounds,
          runRound: async () => {
            const invisible = await ensureRoundVisible(page);
            if (invisible) return invisible;
            const pageReadyNow = await waitReadyInPage(page, readySpec);
            if (pageReadyNow.timeout) return { ok: false };
            const selected = await isTabSelectedInPage(page, plan.select);
            if (selected && plan.siblingSelect) {
              const switched = await clickInPageTimed(page, plan.siblingSelect);
              if (switched == null) return { ok: false };
              const siblingReady = await waitReadyInPage(page, {
                ...readySpec,
                tab: { select: plan.siblingSelect, panel: null }
              });
              if (siblingReady.timeout) return { ok: false };
            }
            const t0 = await clickInPageTimed(page, plan.select);
            if (t0 == null) return { ok: false };
            const result = await waitReadyInPage(page, {
              ...readySpec,
              tab: { select: plan.select, panel: plan.panel }
            });
            if (result.timeout) return { ok: false };
            if (!(await roundEndVisible(page))) return { retry: true };
            const api = pickApiTimings(result.entries, { clockStart: t0, readyNow: result.readyNow });
            return { ok: true, sample: { primaryReadyMs: result.readyNow - t0, apiMs: api.apiMs, apiCount: api.apiCount, empty: result.empty } };
          }
        });
        series.push(seriesEntry(plan.seriesId, "tab", `${module.navTo}::${plan.tablistKey}::${plan.tabKey}`, tabResult));
        totalFailures += tabResult.failures;
        totalWarmupFailures += tabResult.warmupFailures;
      }

      // 详情（角色／Agent／语义表）：父页面就绪后打开第一条已有记录再测 Tab（Spec §模块）。
      if (module.details) {
        const detailReady = toReadySpec(module.details.ready, { emptySelector: module.details.empty ?? null });
        await page.goto(new URL(module.navTo, options.base).toString(), { waitUntil: "domcontentloaded" });
        await waitReadyInPage(page, readySpec).catch(() => null);
        const opened = await module.details.open(page).catch(() => false);
        if (!opened) {
          for (const plan of plans.detailTabs.get(module.id) ?? []) {
            skips.push({ id: plan.seriesId, reason: "没有可打开的记录" });
          }
        } else {
          await waitReadyInPage(page, detailReady).catch(() => null);
          for (const plan of plans.detailTabs.get(module.id) ?? []) {
            const tabResult = await sampleSeries({
              rounds: options.rounds,
              runRound: async () => {
                const invisible = await ensureRoundVisible(page);
                if (invisible) return invisible;
                const selected = await isTabSelectedInPage(page, plan.select);
                if (selected && plan.siblingSelect) {
                  const switched = await clickInPageTimed(page, plan.siblingSelect);
                  if (switched == null) return { ok: false };
                  const siblingReady = await waitReadyInPage(page, {
                    ...detailReady,
                    tab: { select: plan.siblingSelect, panel: null }
                  });
                  if (siblingReady.timeout) return { ok: false };
                }
                const t0 = await clickInPageTimed(page, plan.select);
                if (t0 == null) return { ok: false };
                const result = await waitReadyInPage(page, {
                  ...detailReady,
                  tab: { select: plan.select, panel: plan.panel }
                });
                if (result.timeout) return { ok: false };
                if (!(await roundEndVisible(page))) return { retry: true };
                const api = pickApiTimings(result.entries, { clockStart: t0, readyNow: result.readyNow });
                return { ok: true, sample: { primaryReadyMs: result.readyNow - t0, apiMs: api.apiMs, apiCount: api.apiCount, empty: result.empty } };
              }
            });
            series.push(seriesEntry(plan.seriesId, "tab", `${module.navTo}::${plan.tablistKey}::${plan.tabKey}`, tabResult));
            totalFailures += tabResult.failures;
            totalWarmupFailures += tabResult.warmupFailures;
          }
        }
      }
    }

    if (guardViolations.length > 0) {
      totalFailures += guardViolations.length;
      console.error(`只读方法守卫失败：${guardViolations.slice(0, 5).join("；")}`);
    }

    const report = {
      schema: REPORT_SCHEMA,
      generatedAt: new Date().toISOString(),
      webui: options.base,
      viewport: VIEWPORT,
      headless: options.headless,
      filtered,
      rounds: options.rounds,
      tier: options.tier,
      gitSha: git.gitSha,
      worktreeGitDirty: git.worktreeGitDirty,
      instanceGitSha: health.instanceGitSha,
      instanceGitDirty: health.instanceGitDirty,
      counts,
      failures: totalFailures,
      warmupFailures: totalWarmupFailures,
      guardViolations,
      series,
      skips,
      relative: null
    };

    // 相对判定恒计算（F-12/D11）：没有上一份正式报告时 compareReports 返回 baseline-seed。
    const latest = resolveLatestReport();
    try {
      const previous = latest ? JSON.parse(readFileSync(latest, "utf8")) : null;
      report.relative = compareReports(report, previous);
    } catch (error) {
      report.relative = { status: "skip", note: `上一份报告读取失败：${error.message}`, series: [] };
    }

    const outDir = options.out ?? path.join(REPO_ROOT, "inbox", "webui-page-trends", `${stamp()}-${git.gitSha.slice(0, 7)}`);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ ok: totalFailures === 0, outDir, failures: totalFailures, warmupFailures: totalWarmupFailures, series: series.length }, null, 2));
    return totalFailures === 0 ? 0 : 1;
  } finally {
    await browser.close().catch(() => {});
  }
}

function stamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/** 解析 docs/qa/perf-baselines/page-trends/LATEST（符号链接或单行目录名，D15）。 */
export function resolveLatestReport(formalRoot = path.join(REPO_ROOT, "docs", "qa", "perf-baselines", "page-trends")) {
  const latest = path.join(formalRoot, "LATEST");
  let dirName;
  try {
    const stats = lstatSync(latest);
    if (stats.isSymbolicLink()) {
      dirName = path.basename(readlinkSync(latest));
    } else {
      dirName = readFileSync(latest, "utf8").trim().split("\n")[0];
    }
  } catch {
    return null;
  }
  if (!dirName) return null;
  return path.join(formalRoot, dirName, "report.json");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // F-04：main() 的非零返回值必须透传为进程退出码（D12：failures>0 非零退出）。
  main()
    .then((code) => {
      process.exitCode = code ?? 0;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
