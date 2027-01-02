#!/usr/bin/env node
/**
 * REQ-0214 旅程浏览器覆盖巡检（coverage survey，**不是**旅程 UAT PASS）。
 *
 * 对运行中的本机隔离 demo 用真实有头 Chrome 打开 webui/src/app/navigation.ts
 * 当前 28 个主导航入口，在两种桌面视口下记录：
 *   - 静态清单与 navigation.ts 的漂移校验（启动前强制，不一致即 BLOCKED）；
 *   - 就绪计时：导航开始至该页主要可见标记命中再过两帧（与 API 独立分列）；
 *   - 同窗就绪后 240ms 观察窗内已完成的最长 /api 单请求耗时（路径仅保留 pathname）；
 *   - pageerror、路由错误边界、文档级横向溢出、键盘焦点指示、截图；
 *   - 汇总 JSON 与控制台摘要。
 *
 * 只作为覆盖巡检，不推断交互/成功态/失败态，也不冒充旅程验收 PASS。
 * 不输出敏感值：凭据只进进程内存，不打印、不落盘；报告脱敏并丢弃 query 串。
 *
 * 用法（仓库根，先确认隔离 demo 在线）：
 *   node scripts/uat/req0214-journey-browser.mjs \
 *     --webui http://127.0.0.1:55176 \
 *     --creds /path/to/credentials.txt \
 *     --out inbox/uat-req0214-journey-2027-01-03
 *   node scripts/uat/req0214-journey-browser.mjs --only /overview,/admin/agents --viewports 1440x900
 *   node scripts/uat/req0214-journey-browser.mjs --selfcheck
 *
 * 凭据文件（第 1 行 URL，第 2 行管理员 id，第 3 行密码）或环境变量
 * UAT_WEBUI_URL / UAT_ADMIN_ID / UAT_ADMIN_PASSWORD（禁止命令行传密码）。
 * 默认目标 http://127.0.0.1:55176（仅 localhost/127.0.0.1）。
 *
 * 退出码：0 = 全部路由无异常（仍只是覆盖巡检）；1 = 有需关注项；2 = 环境/登录/漂移 BLOCKED。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseFlags, parseViewports } from "./ux-foundation-browser-uat.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const NAVIGATION_PATH = path.join(REPO_ROOT, "webui", "src", "app", "navigation.ts");
const DEFAULT_WEBUI_URL = "http://127.0.0.1:55176";
const DEFAULT_VIEWPORTS = "1440x900,1280x800";
const REPORT_NAME = "req0214-journey-browser.json";

// 静态清单：与 navigation.ts 的 28 个主导航入口同序一一对应。
// mark 为该页在隔离 demo 上的主要可见内容标记（取自 2027-01-02 B0 审计就绪标记）。
export const NAV_ROUTES = [
  { id: "overview", route: "/overview", label: "系统概览", mark: "检查 MCP 接入" },
  { id: "ops-calls", route: "/ops/calls", label: "调用监控", mark: "暂无排行数据" },
  { id: "admin-usage", route: "/admin/usage", label: "使用概况", mark: "活跃 0" },
  { id: "admin-ops-steps", route: "/admin/ops-steps", label: "运维步骤", mark: "已结束" },
  { id: "connections", route: "/connections", label: "连接概览", mark: "维护启用表范围" },
  { id: "connections-enabled-tables", route: "/connections/enabled-tables", label: "启用表范围", mark: "ops_agents" },
  { id: "catalog", route: "/catalog", label: "语义资产", mark: "ops_agents" },
  { id: "wiki", route: "/wiki", label: "业务 Wiki", mark: "lucy-ops" },
  { id: "skills", route: "/skills", label: "业务 Skill", mark: "ops-questioning" },
  { id: "metrics", route: "/metrics", label: "指标清单", mark: "还没有登记业务指标" },
  { id: "publish-workbench", route: "/publish/workbench", label: "发布工作台", mark: "待发布变更" },
  { id: "publish-history", route: "/publish/history", label: "发布记录", mark: "暂无发布记录" },
  { id: "eval-cases", route: "/eval/cases", label: "评测用例", mark: "未找到评测域|Case 总数" },
  { id: "eval-runs", route: "/eval/runs", label: "运行历史", mark: "暂无评测域|暂无 run 记录|Run ID" },
  { id: "eval-monitor", route: "/eval/monitor", label: "趋势监控", mark: "暂无评测域|最新通过率" },
  { id: "eval-field-questions", route: "/eval/field-questions", label: "现场提问", mark: "暂无现场提问" },
  { id: "eval-security-candidates", route: "/eval/security-candidates", label: "安全评测候选", mark: "暂无安全评测候选" },
  { id: "admin-agents", route: "/admin/agents", label: "Agent", mark: "demo_agent" },
  { id: "admin-tokens", route: "/admin/tokens", label: "Token 凭据", mark: "demo_agent" },
  { id: "admin-roles", route: "/admin/roles", label: "角色权限", mark: "sqlite_full" },
  { id: "admin-row-policies", route: "/admin/row-policies", label: "行权限视图", mark: "ops_agents" },
  { id: "admin-access-map", route: "/admin/access-map", label: "访问关系图", mark: "结果不完整" },
  { id: "admin-audit", route: "/admin/audit", label: "访问日志", mark: "暂无问询记录" },
  { id: "admin-mcp-playground", route: "/admin/mcp-playground", label: "MCP 调试台", mark: "east_agent" },
  { id: "admin-config-audit", route: "/admin/config-audit", label: "配置审计", mark: "bootstrap" },
  { id: "admin-branding", route: "/admin/branding", label: "品牌外观", mark: "侧栏品牌区" },
  { id: "admin-accounts", route: "/admin/accounts", label: "登录账户", mark: "新建账户" },
  { id: "admin-version", route: "/admin/version", label: "版本信息", mark: "产品版本" }
];

// ---------------------------------------------------------------------------
// Pure helpers (also exercised by --selfcheck)
// ---------------------------------------------------------------------------

export function extractNavigationRoutes(source) {
  return [...String(source).matchAll(/\bto:\s*["'](\/[^"']*)["']/g)].map((match) => match[1]);
}

export function checkRouteDrift(source, routes = NAV_ROUTES) {
  const expected = routes.map((route) => route.route);
  const actual = extractNavigationRoutes(source);
  const missing = expected.filter((route) => !actual.includes(route));
  const extra = actual.filter((route) => !expected.includes(route));
  const orderMismatchAt =
    missing.length === 0 && extra.length === 0
      ? expected.findIndex((route, index) => actual[index] !== route)
      : -1;
  return {
    ok:
      actual.length === expected.length &&
      missing.length === 0 &&
      extra.length === 0 &&
      orderMismatchAt === -1,
    staticCount: expected.length,
    navigationCount: actual.length,
    missing,
    extra,
    orderMismatchAt: orderMismatchAt === -1 ? null : orderMismatchAt
  };
}

export function selectRoutes(routes, onlyRaw) {
  if (onlyRaw === undefined || onlyRaw === false || onlyRaw === null) {
    return { selected: routes, unknown: [] };
  }
  const tokens = String(onlyRaw === true ? "" : onlyRaw)
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) return { selected: [], unknown: ["<empty>"] };
  const selected = [];
  const unknown = [];
  for (const token of tokens) {
    const routeToken = token.startsWith("/") ? token : `/${token}`;
    const hits = routes.filter(
      (route) =>
        route.route === token ||
        route.route === routeToken ||
        route.id === token ||
        route.label === token
    );
    if (hits.length === 0) {
      unknown.push(token);
      continue;
    }
    for (const hit of hits) if (!selected.includes(hit)) selected.push(hit);
  }
  return { selected, unknown };
}

export function normalizeBaseUrl(raw) {
  const url = new URL(String(raw).trim());
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export function isLocalHostname(hostname) {
  const value = String(hostname || "").toLowerCase();
  return value === "localhost" || value === "127.0.0.1" || value === "::1" || value === "[::1]";
}

export function scrubText(text, secrets = []) {
  let out = String(text ?? "");
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 4) out = out.split(secret).join("[REDACTED]");
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
  out = out.replace(/([?&](?:token|key|secret|password|sig|auth)=)[^&\s]+/gi, "$1[REDACTED]");
  return out.slice(0, 300);
}

export function summarize(pages, viewports) {
  const byViewport = {};
  for (const viewport of viewports) {
    const key = `${viewport.width}x${viewport.height}`;
    const list = pages.filter((page) => page.viewport === key);
    const ok = list.filter((page) => page.status === "ok").length;
    byViewport[key] = { total: list.length, ok, attention: list.length - ok };
  }
  const total = pages.length;
  const ok = pages.filter((page) => page.status === "ok").length;
  return {
    coverageOnly: true,
    journeyPass: false,
    total,
    ok,
    attention: total - ok,
    routesCovered: new Set(pages.map((page) => page.route)).size,
    byViewport
  };
}

// ---------------------------------------------------------------------------
// Environment / browser helpers
// ---------------------------------------------------------------------------

function readCredentials(flags) {
  let url = flags.webui && flags.webui !== true ? String(flags.webui) : "";
  let adminId = process.env.UAT_ADMIN_ID ? String(process.env.UAT_ADMIN_ID) : "";
  let password = process.env.UAT_ADMIN_PASSWORD ? String(process.env.UAT_ADMIN_PASSWORD) : "";
  if (!url && process.env.UAT_WEBUI_URL) url = process.env.UAT_WEBUI_URL;
  if (flags.creds && flags.creds !== true) {
    const lines = readFileSync(String(flags.creds), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim());
    if (!url && lines[0]) url = lines[0];
    if (!adminId && lines[1]) adminId = lines[1];
    if (!password && lines[2]) password = lines[2];
  }
  if (!url) url = DEFAULT_WEBUI_URL;
  let normalized = "";
  try {
    normalized = normalizeBaseUrl(url);
  } catch {
    normalized = "";
  }
  return { url: normalized, adminId, password };
}

function loadChromium() {
  const requireFromWebui = createRequire(path.join(REPO_ROOT, "webui", "package.json"));
  for (const name of ["playwright", "playwright-core"]) {
    try {
      const mod = requireFromWebui(name);
      if (mod?.chromium) return mod.chromium;
    } catch {
      /* try next */
    }
  }
  return null;
}

async function launchBrowser(chromium, flags) {
  const headless = false;
  const executablePath = flags["executable-path"] || process.env.LUX_CHROMIUM_PATH || undefined;
  const args = ["--window-size=1440,900", "--window-position=0,0"];
  const attempts = [];
  if (executablePath) attempts.push({ headless, executablePath, args });
  else if (flags.channel) attempts.push({ headless, channel: String(flags.channel), args });
  else if (!headless) attempts.push({ headless, channel: "chrome", args });
  attempts.push({ headless, args });
  let lastError = null;
  for (const options of attempts) {
    try {
      return await chromium.launch(options);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error("chromium launch failed");
}

async function login(context, creds) {
  const target = new URL(creds.url);
  if (target.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(target.hostname)) {
    return { ok: false, reason: "仅允许本机隔离环境" };
  }
  const response = await context.request.post(`${creds.url}/api/auth/login`, {
    maxRedirects: 0, data: { adminId: creds.adminId, password: creds.password }
  });
  if (!response.ok()) return { ok: false, reason: `登录接口返回 ${response.status()}` };
  const status = await context.request.get(`${creds.url}/api/auth/status`).catch(() => null);
  if (status) {
    const json = await status.json().catch(() => null);
    const me = json?.data?.me ?? json?.me ?? null;
    if (status.ok() && me === null) return { ok: false, reason: "登录后会话未建立" };
  }
  return { ok: true, method: "api" };
}

async function waitForMark(page, mark, timeout = 8_000) {
  await page.waitForFunction(
    (text) => {
      const body = document.querySelector(".pl-workspace")?.innerText ?? "";
      return text.split("|").some((marker) => body.includes(marker));
    },
    mark,
    { timeout, polling: "raf" }
  );
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
}

// ---------------------------------------------------------------------------
// In-page checks
// ---------------------------------------------------------------------------

async function auditPageState(page) {
  return page.evaluate(() => {
    const scope = document.querySelector(".pl-workspace") || document.body;
    const doc = document.documentElement;
    const innerWidth = window.innerWidth;
    const scrollWidth = Math.max(doc.scrollWidth, document.body ? document.body.scrollWidth : 0);
    return {
      title: document.title,
      heading: (document.querySelector("h1")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
      textLength: (scope?.innerText || "").replace(/\s+/g, " ").trim().length,
      routeBoundary: document.querySelectorAll(
        '[data-testid="route-render-error"], [data-testid="route-chunk-error"]'
      ).length,
      overflow: { innerWidth, scrollWidth, horizontal: scrollWidth > innerWidth + 1 }
    };
  });
}

async function collectApiTiming(page) {
  return page.evaluate(() => {
    const requests = [];
    for (const entry of performance.getEntriesByType("resource")) {
      let url;
      try {
        url = new URL(entry.name, location.origin);
      } catch {
        continue;
      }
      if (!url.pathname.startsWith("/api/")) continue;
      if (!["fetch", "xmlhttprequest", ""].includes(entry.initiatorType)) continue;
      // 仅保留 pathname，丢弃 query，避免参数中的 token/筛选值进入报告
      requests.push({
        path: url.pathname,
        durationMs: Number(entry.duration.toFixed(1)),
        startTimeMs: Number(entry.startTime.toFixed(1))
      });
    }
    if (requests.length === 0) return { durationMs: null, requests: [] };
    return {
      durationMs: Math.max(...requests.map((item) => item.durationMs)),
      requests: requests.sort((a, b) => a.startTimeMs - b.startTimeMs)
    };
  });
}

async function auditFocus(page) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  const visited = [];
  const violations = [];
  const seen = new Set();
  for (let i = 0; i < 140; i += 1) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      const scope = document.querySelector(".pl-workspace") || document.body;
      if (!(el instanceof HTMLElement) || !scope.contains(el)) return null;
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const outlineWidth = parseFloat(cs.outlineWidth);
      const hasOutline =
        cs.outlineStyle !== "none" &&
        Number.isFinite(outlineWidth) &&
        (outlineWidth >= 1.5 || cs.outlineStyle === "auto");
      const hasShadow = Boolean(cs.boxShadow && cs.boxShadow !== "none");
      return {
        tag: el.tagName.toLowerCase(),
        testid: el.getAttribute("data-testid") || null,
        label: (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40),
        visible: rect.width > 0 && rect.height > 0,
        indicator: hasOutline || hasShadow
      };
    });
    if (!info || !info.visible) continue;
    const key = `${info.tag}|${info.testid ?? ""}|${info.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    visited.push(key);
    if (!info.indicator) {
      violations.push({ tag: info.tag, testid: info.testid, label: info.label });
    }
    if (visited.length >= 25) break;
  }
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  return { checked: visited.length, violations };
}

// ---------------------------------------------------------------------------
// Route audit
// ---------------------------------------------------------------------------

async function auditRoute(context, creds, config, viewport, outDir, secrets) {
  const page = await context.newPage();
  const pageErrors = [];
  const apiResponses = [];
  let consoleErrorCount = 0;
  page.on("pageerror", (error) => pageErrors.push(scrubText(error?.message ?? error, secrets)));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrorCount += 1;
  });
  page.on("response", (response) => {
    try {
      const url = new URL(response.url());
      if (url.pathname.startsWith("/api/")) {
        apiResponses.push({ path: url.pathname, status: response.status() });
      }
    } catch {
      /* ignore malformed URL */
    }
  });

  const result = {
    id: config.id,
    route: config.route,
    label: config.label,
    mark: config.mark,
    viewport: `${viewport.width}x${viewport.height}`,
    status: "attention",
    readyMs: null,
    readyError: null,
    apiDurationMs: null,
    apiRequests: [],
    apiNon2xx: [],
    httpStatus: null,
    rendered: null,
    overflow: null,
    focus: null,
    pageErrors,
    consoleErrorCount: 0,
    screenshot: null,
    issues: []
  };

  try {
    await page.bringToFront();
    const navStart = performance.now();
    const response = await page.goto(`${creds.url}${config.route}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000
    });
    result.httpStatus = response?.status() ?? null;
    try {
      await waitForMark(page, config.mark);
      result.readyMs = Math.round(performance.now() - navStart);
    } catch (error) {
      result.readyError = scrubText(error?.message ?? error, secrets);
    }

    // 就绪后独立观察窗：此时完成的 /api 请求单独计时，可与页面就绪耗时分列
    await page.waitForTimeout(240);
    const api = await collectApiTiming(page).catch(() => ({ durationMs: null, requests: [] }));
    result.apiDurationMs = api.durationMs;
    result.apiRequests = api.requests;
    result.apiNon2xx = apiResponses.filter((item) => item.status >= 400);

    const state = await auditPageState(page);
    result.overflow = state.overflow;
    delete state.overflow;
    result.rendered = state;
    result.focus = await auditFocus(page).catch((error) => ({
      checked: 0,
      violations: [{ error: scrubText(error?.message ?? error, secrets) }]
    }));
    result.consoleErrorCount = consoleErrorCount;
    result.pageErrors = [...pageErrors];

    const shotName = `${config.id}-${viewport.width}x${viewport.height}.png`;
    if (!(await page.evaluate(() => document.hasFocus() && !document.hidden))) result.issues.push("前台焦点丢失");
    await page.screenshot({ path: path.join(outDir, "screenshots", shotName) });
    result.screenshot = path.posix.join("screenshots", shotName);

    if (result.httpStatus !== 200) result.issues.push(`HTTP ${result.httpStatus}`);
    if (result.readyMs === null) result.issues.push(`就绪标记未命中：「${config.mark}」`);
    if ((result.rendered?.heading?.length ?? 0) === 0 && (result.rendered?.textLength ?? 0) < 20) {
      result.issues.push("页面疑似空白");
    }
    if ((result.rendered?.routeBoundary ?? 0) > 0) result.issues.push("命中路由错误边界");
    if (result.overflow?.horizontal) {
      result.issues.push(`文档级横向溢出 ${result.overflow.scrollWidth}>${result.overflow.innerWidth}`);
    }
    if (result.pageErrors.length > 0) result.issues.push(`pageerror: ${result.pageErrors[0]}`);
    const fiveXx = result.apiNon2xx.filter((item) => item.status >= 500);
    if (fiveXx.length > 0) {
      result.issues.push(`API 5xx: ${fiveXx.length} 处（首条 ${fiveXx[0].status} ${fiveXx[0].path}）`);
    }
    if ((result.focus?.violations?.length ?? 0) > 0) {
      result.issues.push(`焦点指示缺失 ${result.focus.violations.length} 处`);
    }
    if (result.focus?.checked === 0) result.issues.push("键盘焦点未覆盖任何工作区控件");
    if (result.apiDurationMs === null) result.issues.push("未观测到已完成 /api 请求");
    result.status = result.issues.length === 0 ? "ok" : "attention";
  } catch (error) {
    result.readyError = result.readyError ?? scrubText(error?.message ?? error, secrets);
    result.pageErrors = [...pageErrors];
    result.consoleErrorCount = consoleErrorCount;
    result.issues.push(`巡检异常：${result.readyError}`);
  } finally {
    await page.close().catch(() => {});
  }
  return result;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export async function main(argv = process.argv.slice(2)) {
  const flags = parseFlags(argv);
  if (flags.selfcheck) return selfcheck();

  let navSource = "";
  try {
    navSource = readFileSync(NAVIGATION_PATH, "utf8");
  } catch {
    navSource = "";
  }
  const drift = checkRouteDrift(navSource);
  if (!drift.ok) {
    console.error(
      `BLOCKED：静态路由清单与 webui/src/app/navigation.ts 不一致` +
        `（清单 ${drift.staticCount} / 源码 ${drift.navigationCount}；` +
        `缺失 [${drift.missing.join(", ")}]；多余 [${drift.extra.join(", ")}]；` +
        `顺序偏差 ${drift.orderMismatchAt ?? "无"}）`
    );
    return 2;
  }

  let creds;
  try {
    creds = readCredentials(flags);
  } catch {
    console.error("BLOCKED：读取凭据失败");
    return 2;
  }
  if (!creds.url) {
    console.error("BLOCKED：缺少有效 WebUI 地址");
    return 2;
  }
  let hostname = "";
  try {
    hostname = new URL(creds.url).hostname;
  } catch {
    console.error("BLOCKED：WebUI 地址格式无效");
    return 2;
  }
  if (!isLocalHostname(hostname) || flags["allow-remote"]) {
    console.error("BLOCKED：默认仅巡检本机隔离 demo（localhost/127.0.0.1）");
    return 2;
  }
  if (!creds.adminId || !creds.password) {
    console.error("BLOCKED：缺少管理员凭据（--creds 文件或 UAT_ADMIN_ID / UAT_ADMIN_PASSWORD）");
    return 2;
  }
  const secrets = [creds.password];

  const onlyRaw = flags.only ?? flags.routes;
  const { selected, unknown } = selectRoutes(NAV_ROUTES, onlyRaw);
  if (unknown.length > 0) {
    console.error(`BLOCKED：--only 包含未知路由/标识：${unknown.join(", ")}`);
    return 2;
  }
  if (selected.length === 0) {
    console.error("BLOCKED：--only 未选中任何路由");
    return 2;
  }

  let viewports;
  try {
    viewports = parseViewports(flags.viewports ?? DEFAULT_VIEWPORTS);
  } catch (error) {
    console.error(`BLOCKED：视口参数无效（${scrubText(error?.message ?? error, secrets)}）`);
    return 2;
  }
  const today = new Date().toISOString().slice(0, 10);
  const outDir = path.resolve(
    REPO_ROOT,
    flags.out ? String(flags.out) : `inbox/uat-req0214-journey-${today}`
  );
  mkdirSync(path.join(outDir, "screenshots"), { recursive: true });

  const chromium = loadChromium();
  if (!chromium) {
    console.error("BLOCKED：playwright / playwright-core 不可用（请在 webui 依赖安装后重试）");
    return 2;
  }
  let browser;
  try {
    browser = await launchBrowser(chromium, flags);
  } catch (error) {
    console.error(`BLOCKED：浏览器启动失败：${scrubText(error?.message ?? error, secrets)}`);
    return 2;
  }

  const report = {
    schema: "req0214-journey-browser/1",
    kind: "coverage-survey",
    journeyPass: false,
    note:
      "覆盖巡检：仅记录 28 入口在隔离 demo 是否可打开、主要可见标记与呈现问题；" +
      "不等同旅程 UAT PASS，也不替代交互、成功/失败态与计时验收。",
    requirement: "REQ-0214",
    generatedAt: new Date().toISOString(),
    baseUrl: creds.url,
    browser: {
      version: browser.version(),
      headless: false,
      viewports
    },
    navigationDrift: {
      ok: true,
      staticCount: drift.staticCount,
      navigationCount: drift.navigationCount
    },
    selectedRoutes: selected.map((route) => route.route),
    pages: [],
    summary: null
  };

  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "zh-CN" });
      const loginResult = await login(context, creds).catch((error) => ({
        ok: false,
        reason: scrubText(error?.message ?? error, secrets)
      }));
      if (!loginResult.ok) {
        console.error(`BLOCKED：管理员登录失败（${loginResult.reason}）`);
        await context.close();
        report.summary = summarize(report.pages, viewports);
        writeFileSync(path.join(outDir, REPORT_NAME), `${JSON.stringify(report, null, 2)}\n`);
        return 2;
      }
      for (const config of selected) {
        const pageResult = await auditRoute(context, creds, config, viewport, outDir, secrets);
        report.pages.push(pageResult);
        console.log(
          `[req0214-journey] ${config.route} ${viewport.width}x${viewport.height} ` +
            `${pageResult.status.toUpperCase()} ready=${pageResult.readyMs ?? "null"}ms ` +
            `api=${pageResult.apiDurationMs ?? "null"}ms mark=「${config.mark}」`
        );
        if (pageResult.issues.length > 0) {
          console.log(`  issues: ${pageResult.issues.join("; ")}`);
        }
      }
      await context.close();
    }
  } finally {
    await browser.close().catch(() => {});
  }

  report.summary = summarize(report.pages, viewports);
  const reportPath = path.join(outDir, REPORT_NAME);
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `[req0214-journey] 覆盖巡检（非旅程 PASS）：${report.summary.ok}/${report.summary.total} 无异常，` +
      `${report.summary.attention} 需关注 → ${reportPath}`
  );
  return report.summary.attention === 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Selfcheck (pure helpers + route drift; no browser)
// ---------------------------------------------------------------------------

export function selfcheck() {
  const checks = [];
  const check = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail });

  let navSource = "";
  try {
    navSource = readFileSync(NAVIGATION_PATH, "utf8");
  } catch {
    navSource = "";
  }
  const drift = checkRouteDrift(navSource);
  check("静态清单 = 28 条", NAV_ROUTES.length === 28, String(NAV_ROUTES.length));
  check("navigation.ts 无路由漂移", drift.ok, `static=${drift.staticCount} nav=${drift.navigationCount}`);
  check(
    "路由唯一且以 / 开头",
    new Set(NAV_ROUTES.map((route) => route.route)).size === NAV_ROUTES.length &&
      NAV_ROUTES.every((route) => route.route.startsWith("/"))
  );
  check(
    "每页含非空主要可见标记",
    NAV_ROUTES.every((route) => typeof route.mark === "string" && route.mark.trim().length > 0)
  );
  check("每页标识唯一", new Set(NAV_ROUTES.map((route) => route.id)).size === NAV_ROUTES.length);

  const viewports = parseViewports(DEFAULT_VIEWPORTS);
  check(
    "默认双桌面视口 1440×900 / 1280×800",
    viewports.length === 2 &&
      viewports[0].width === 1440 &&
      viewports[0].height === 900 &&
      viewports[1].width === 1280 &&
      viewports[1].height === 800
  );

  const subset = selectRoutes(NAV_ROUTES, "/overview,admin-agents");
  check("--only 支持路由与标识子集", subset.selected.length === 2 && subset.unknown.length === 0);
  const unknown = selectRoutes(NAV_ROUTES, "/not-a-route");
  check("--only 未知项可识别", unknown.unknown.length === 1 && unknown.selected.length === 0);

  check("默认目标为 localhost", isLocalHostname(new URL(DEFAULT_WEBUI_URL).hostname));
  check(
    "仅本机主机判定",
    isLocalHostname("localhost") && isLocalHostname("127.0.0.1") && !isLocalHostname("example.com")
  );
  const normalized = normalizeBaseUrl("http://user:pass@127.0.0.1:55176/?token=abc#x");
  check("URL 去除凭据与查询串", normalized === "http://127.0.0.1:55176", normalized);

  const redacted = scrubText("login failed p@ssw0rd Bearer abc.def url?token=xyz", ["p@ssw0rd"]);
  check(
    "脱敏密码/Bearer/查询 token",
    !redacted.includes("p@ssw0rd") && !redacted.includes("abc.def") && !redacted.includes("xyz")
  );
  const bad = checkRouteDrift('to: "/overview"', NAV_ROUTES);
  check(
    "漂移检测可发现缺失/多余",
    bad.ok === false && bad.missing.length === 27 && bad.extra.length === 0,
    `missing=${bad.missing.length}`
  );

  let failed = 0;
  for (const item of checks) {
    if (!item.ok) failed += 1;
    console.log(`${item.ok ? "OK  " : "BAD "} ${item.name}${item.detail ? ` (${item.detail})` : ""}`);
  }
  return failed === 0 ? 0 : 1;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error("[req0214-journey] 未捕获错误：", error);
      process.exitCode = 1;
    });
}
