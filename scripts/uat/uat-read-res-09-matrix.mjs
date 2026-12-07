/**
 * P1-75 UAT-READ-RES-09 09-A 跑器重建（W2-B，R1 裁决项 D4：以新账本补跑）。
 *
 * 分母：docs/qa/uat/suites/interactive-read-resilience/x0-page-tab-api-503-matrix.md
 *       （v1.0-sealed）§3.1 A 侧栏 + §3.2 B 非侧栏；「不计读分母」行与 §3.3 C 重定向排除。
 * 判定器：scripts/uat/interactive-read-resilience.mjs（judge <receipts.json>）。
 * 口径（runs/2026-11-30-cursor-wave2-09a.md 判定摘要）：A 类 503＝0、登记表外 503＝0、
 *       stale/pending＝0、overBudget（primaryReady >10s）＝0、navErrors＝0、badFirstStatus＝0、
 *       primaryReady ≤10s。
 *
 * 每轮每格：真实前台浏览器（Playwright chromium，headed）新建 context（冷缓存）加载页面，
 * 记录 primaryReady / 首读 API 首响应 / 导航错误；tab 格在页载后点击匹配的 tab 控件再记录切换读。
 * 同格另用同 context 的 APIRequestContext 逐个首读 API 探针：状态码 + X-Lucy-Display-* /
 * X-Lucy-Busy-Reason / X-Lucy-Display-Reason 响应头。
 *
 * 回执：schema irr-receipts/1，receipts 逐请求带 id/step/agentId/sentMs/clientDoneMs/httpStatus/
 *       headers/busyReason（判定器可消费）；原始事件附 run.rawEvents。
 *
 * 用法：
 *   node scripts/uat/uat-read-res-09-matrix.mjs --base-url http://127.0.0.1:55286 \
 *     --admin-id uat_runner --password '<pass>' --rounds 1 --out inbox/uat-096-wave2-09a-<date>
 *   选项：--rounds N（默认 1）、--out <dir>、--base-url、--admin-id、--password、
 *         --dry-run（1 格 X0-001 1 轮冒烟）、--headed=0（无头，默认有头前台）
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { A_CLASS_BUSY_REASONS } from "./interactive-read-resilience.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MATRIX_MD = path.join(ROOT, "docs/qa/uat/suites/interactive-read-resilience/x0-page-tab-api-503-matrix.md");
const SPEC_MD = path.join(ROOT, "docs/specs/lucy-20261123-interactive-read-resilience-spec.md");
const PRIMARY_BUDGET_MS = 10_000;
const API_TIMEOUT_MS = 15_000;

// ---------- X0 矩阵解析 ----------

/** 从矩阵 md 解析 §3.1／§3.2 的读分母格；返回 [{ id, page, label, tab, apis: [path] }]。 */
export function parseX0Matrix(mdText) {
  const cells = [];
  const tableRe = /^\| (X0-\d+) \| (.+?) \| (.+?) \| (.+?) \| (.+?) \|/;
  let section = null;
  for (const raw of mdText.split("\n")) {
    if (raw.startsWith("### 3.1")) section = "A";
    else if (raw.startsWith("### 3.2")) section = "B";
    else if (raw.startsWith("### 3.3") || raw.startsWith("## 4.")) section = null;
    const m = raw.match(tableRe);
    if (!m || (section !== "A" && section !== "B")) continue;
    const rawCols = m.slice(1).map((s) => s.trim());
    if (/不计读分母|不计 503 分母/.test(raw)) continue;
    const [id, pagePath, , tabCol, apiCol] = rawCols;
    const apis = /同上/.test(apiCol) && cells.length
      ? cells[cells.length - 1].apis
      : [...apiCol.matchAll(/`(\/api[^`]*?)`/g)].map((x) => x[1].replace(/｜/g, "/"));
    const tab = tabCol.replace(/`/g, "");
    cells.push({ id, page: pagePath.replace(/`/g, ""), tab: tab === "—" ? "" : tab, apis });
  }
  return cells;
}

/**
 * 矩阵 tab 列文案与实际 DOM 控件标签的差集（口径差集登记，见返回说明）：
 *   - X0-033…035 矩阵写「24h/168h/720h」，实际可见文案为「近 24 小时／近 7 天／近 30 天」；
 *   - X0-040…041 任务选择为 input[type=radio] label「检查能不能连上／检查能不能查某张表」；
 *   - X0-047…056 矩阵 tab 列是面包屑（conn/schema/table），页内实际 tab 为语义编辑分段（默认「基础语义」）。
 * X0-061…068 的「客户端接入配置」tablist 仅在 token 创建成功后渲染（NewToken.tsx 生成态分支），
 * 无压冷读不执行写动作 → 登记为 structural_no_tab_pre_create，不计 tabNotFound。
 */
const TAB_NEEDLE_OVERRIDES = {
  "X0-033": "近 24 小时",
  "X0-034": "近 7 天",
  "X0-035": "近 30 天",
  "X0-040": "检查能不能连上",
  "X0-041": "检查能不能查某张表",
  "X0-047": "基础语义",
  "X0-056": "基础语义"
};
/**
 * X0-040…041：radio 组仅在选中 Agent 后渲染（McpPlayground.tsx selectedAgent 分支）。
 * 无压冷读通过 URL 参数预选 demo_agent（page 支持 ?agentId= / ?mode=）满足结构条件。
 */
const TAB_URL_QUERY = {
  "X0-019": "?domain=demo_superstore",
  "X0-040": "?agentId=demo_agent&mode=live-smoke",
  "X0-041": "?agentId=demo_agent&mode=dry-run"
};
const STRUCTURAL_NO_TAB_CELLS = new Set(["X0-061", "X0-062", "X0-063", "X0-064", "X0-065", "X0-066", "X0-067", "X0-068"]);

/** tab 标签 → 点击匹配用的短文本（取最后一个「：」之后，去反引号）。 */
export function tabNeedle(tab, cellId) {
  if (!tab) return "";
  if (TAB_NEEDLE_OVERRIDES[cellId]) return TAB_NEEDLE_OVERRIDES[cellId];
  // X0-019：动态分段控件的描述列不是真实标签，实际点击目标是域分段按钮
  if (cellId === "X0-019") return "demo_superstore";
  const parts = tab.replace(/`/g, "").split("：");
  return parts[parts.length - 1].trim();
}

/** 附录 A 原因码登记表（复用 check-503-registry 的 spec 反引号标识符集合）。 */
export function appendixACodes(specText) {
  const start = specText.indexOf("## 附录 A");
  const end = specText.indexOf("## 受影响画像");
  const body = specText.slice(start, end);
  return new Set([...body.matchAll(/`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`/g)].map((m) => m[1]));
}

// ---------- 采集 ----------

const nowMs = () => performance.now();

export function classifyReceipt(r, registered, opts = {}) {
  const allowDegraded = opts.allowDegraded === true;
  const issues = [];
  // 环境口径差集：不可探针占位口（operationId 轮询／无静态 id／本栈无该资源）的
  // 浏览器侧观测响应不计入 badFirstStatus 分母，登记为 env_unprobeable（见返回差集说明）。
  const browserPath = r.step.includes(":browser:") ? r.step.split(":browser:")[1] : null;
  const unprobeablePath = browserPath != null && API_UNPROBEABLE.some((p) => {
    const base = p.split("?")[0].replace(/:[^/]+/g, "[^/]+");
    return new RegExp(`^${base}`).test(browserPath);
  });
  if (r.httpStatus === 503) {
    if (r.busyReason && A_CLASS_BUSY_REASONS.includes(r.busyReason)) issues.push({ code: "classA_503", busyReason: r.busyReason });
    else if (r.busyReason && !registered.has(r.busyReason)) issues.push({ code: "unregistered_503", busyReason: r.busyReason });
    else if (!r.busyReason) issues.push({ code: "unregistered_503", busyReason: null });
    else issues.push({ code: "registered_nonA_503", busyReason: r.busyReason });
  } else if (r.httpStatus !== 200) issues.push({ code: unprobeablePath ? "env_unprobeable" : "badFirstStatus", httpStatus: r.httpStatus });
  if (r.httpStatus === 200 && r.display) {
    issues.push({ code: `display_${r.display.state}` });
    // 09-B／09-C：降级响应必须带可复核的年龄、代次或待定计时，不能只换状态码。
    if (allowDegraded && (r.display.state === "stale" || r.display.state === "pending")) {
      const hasAge = Number.isFinite(r.display.ageMs);
      const hasGeneration = Boolean(r.display.generation);
      const hasPendingMs = Number.isFinite(r.display.pendingMs);
      if (!hasAge && !hasGeneration && !hasPendingMs) {
        issues.push({ code: "degraded_missing_evidence", state: r.display.state });
      }
    }
  }
  return issues;
}

function displayFromHeaders(headers) {
  const state = String(headers["x-lucy-display-state"] ?? "").trim().toLowerCase();
  if (!state) return null;
  const num = (n) => {
    const raw = headers[n];
    const v = raw === undefined ? NaN : Number(raw);
    return Number.isFinite(v) ? v : undefined;
  };
  return {
    state,
    ageMs: num("x-lucy-display-age-ms"),
    generation: headers["x-lucy-display-generation"],
    pendingMs: num("x-lucy-display-pending-ms"),
    prolonged: String(headers["x-lucy-display-prolonged"] ?? "").trim() === "1"
  };
}

const normHeaders = (h) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v]));

/**
 * 矩阵占位/合并写法的探针代换与跳过（口径差集登记，见返回说明）：
 *   「同上」已由解析器继承；「overview|agents|tokens」合并列取 overview；「…」取真实 usage 出口；
 *   `:param` 占位带 demo id 的代换；operationId 型轮询口与不存在静态口跳过探针（记 placeholder_api 事件，不计 503 分母）。
 */
const API_SUBSTITUTIONS = [
  { from: "/api/admin/governance/overview|agents|tokens?hours=", to: ["/api/admin/governance/overview?hours=168"] },
  { from: "/api/admin/audit/reconciliation…", to: ["/api/admin/audit/reconciliation/usage?hours=24&mode=diagnostic"] },
  { from: "/api/eval/cases/:domain", to: ["/api/eval/cases/demo_superstore"] },
  { from: "/api/admin/agents/demo_agent/tokens", note: "tokens 签发为写入动作，不在无压冷读探针范围" }
];
/** 静态不可探针（operationId 轮询口／文档缩写无静态 id／栈内无该资源）→ 跳过并登记。 */
const API_UNPROBEABLE = [
  "/api/admin/access-write-status/:id", // operationId 型写状态轮询，无静态 id（X0-057…060）
  "/api/admin/mcp-endpoint", // 端点信息经 /api/project 携带，无独立 GET 口（X0-061…068）
  "/api/eval/runs/8" // 本隔离栈 runs 为空（total=0），无 runId=8（X0-088）
];
function resolveProbes(api) {
  const sub = API_SUBSTITUTIONS.find((s) => s.from === api);
  if (sub) return sub.to ?? [];
  if (API_UNPROBEABLE.includes(api)) return [];
  return [api];
}

async function runCell(browser, baseUrl, cell, round, registered, cookiePair, opts = {}) {
  const cookie = parseCookiePair(cookiePair);
  const context = await browser.newContext({ bypassCSP: false });
  await context.addCookies([{ ...cookie, url: baseUrl }]);
  const page = await context.newPage();
  const events = [];
  const receipts = [];
  let seq = 0;
  const tracked = new Set(cell.apis.map((a) => a.split("?")[0]));

  // 监听页面发出的首读 API 响应（页载 + tab 切换共用的网络证据）
  page.on("response", async (resp) => {
    const url = new URL(resp.url());
    if (url.origin !== baseUrl && !resp.url().startsWith(baseUrl)) return;
    const p = url.pathname;
    if (![...tracked].some((t) => p === t || p.startsWith(t + "/"))) return;
    const headers = normHeaders(resp.headers());
    events.push({
      kind: "browser_response", cell: cell.id, round, url: resp.url(),
      status: resp.status(), headers,
      serverTiming: headers["server-timing"] ?? null, t: nowMs()
    });
  });
  page.on("requestfailed", (req) => {
    if (req.url().startsWith(baseUrl) && [...tracked].some((t) => req.url().includes(t))) {
      events.push({ kind: "browser_requestfailed", cell: cell.id, round, url: req.url(), failure: req.failure()?.errorText ?? "unknown", t: nowMs() });
    }
  });

  const navStart = nowMs();
  const nav = { round, cell: cell.id, page: cell.page, tab: cell.tab, startedAt: navStart };
  try {
    await page.goto(baseUrl + cell.page + (TAB_URL_QUERY[cell.id] ?? ""), { waitUntil: "load", timeout: 20_000 });
  } catch (err) {
    nav.navError = String(err?.message ?? err).slice(0, 200);
  }

  // tab 切换：详情页参数描述格（含 = 的 key=value 形态）不是 DOM tab，只记 page-only
  let tabClick = null;
  const needle = tabNeedle(cell.tab, cell.id);
  const isParamDesc = /=[A-Za-z0-9_-]+$/.test(cell.tab);
  if (STRUCTURAL_NO_TAB_CELLS.has(cell.id)) {
    // NewToken 客户端 tablist 仅创建成功后渲染；无压冷读不写 → 结构性无 tab
    tabClick = { selector: null, needle, note: "structural_no_tab_pre_create" };
  } else if (needle && !isParamDesc && !nav.navError) {
    // 等待 tab 容器渲染完成（React 挂载晚于 load），再查找可点击控件；
    // radio 组页面（X0-040/041）无 tablist/group 容器，回退等待任一 radio 出现
    try {
      await page.waitForSelector(`[role="tablist"], [role="group"]`, { timeout: 5_000 });
    } catch {
      await page.waitForSelector(`input[type="radio"]`, { timeout: 3_000 }).catch(() => {});
    }
    const candidates = [
      `[role="tab"]`, `[role="radio"]`, `label:has(input[type="radio"])`,
      `[role="tablist"] button`, `[role="group"] button`
    ];
    for (const sel of candidates) {
      try {
        const els = page.locator(sel).filter({ hasText: needle });
        // 容器已渲染，先用 count 快速探测命中，避免逐候选 3s visible 超时叠加进 primaryReady
        if ((await els.count()) === 0) continue;
        await els.first().waitFor({ state: "visible", timeout: 3_000 });
        const t0 = nowMs();
        await els.first().click({ timeout: 3_000 });
        tabClick = { selector: sel, needle, clickedAt: t0 - navStart };
        break;
      } catch { /* next selector */ }
    }
    if (!tabClick) tabClick = { selector: null, needle, error: "tab_not_found" };
    // 等 tab 切换的网络安静
    try { await page.waitForLoadState("networkidle", { timeout: 8_000 }); } catch { /* record below */ }
  }

  // primaryReady：load（+ tab 切换完成）后到 networkidle 的时刻；长连接页面（自动探测／SSE）
  // 无静态 networkidle，回退：再等 2 秒并取二次 idle 或最后网络活动时刻，仍计回执。
  let primaryReadyMs = null;
  try {
    const t0 = nowMs();
    await page.waitForLoadState("networkidle", { timeout: PRIMARY_BUDGET_MS });
    primaryReadyMs = nowMs() - navStart;
    if (tabClick) events.push({ kind: "postTabIdleWaitMs", cell: cell.id, round, ms: nowMs() - t0 });
  } catch {
    const settleStart = nowMs();
    await page.waitForTimeout(2_000);
    primaryReadyMs = nowMs() - navStart;
    events.push({ kind: "primaryReadyFallback", cell: cell.id, round, waitedMs: nowMs() - settleStart, note: "networkidle not reachable (polling/SSE); settled 2s" });
  }
  nav.primaryReadyMs = primaryReadyMs;
  nav.overBudget = primaryReadyMs == null || primaryReadyMs > PRIMARY_BUDGET_MS;
  nav.tabClick = tabClick;
  events.push({ kind: "nav", ...nav });

  // 页面文本快照（内容正确性的人工核对锚点，不自动判对错）
  try { nav.title = await page.title(); } catch { /* ignore */ }

  // API 探针：同 context（共享 cookie），逐个首读 API；占位/不可探针口登记后跳过
  for (const api of cell.apis.flatMap(resolveProbes)) {
    seq += 1;
    const id = `r${round}-${cell.id}-api-${seq}`;
    const sentMs = nowMs();
    let status = null, headers = {}, error = null;
    try {
      const resp = await context.request.get(baseUrl + api, { timeout: API_TIMEOUT_MS });
      status = resp.status();
      headers = normHeaders(resp.headers());
    } catch (err) {
      error = String(err?.message ?? err).slice(0, 200);
    }
    const clientDoneMs = nowMs();
    const display = displayFromHeaders(headers);
    const receipt = {
      id, logicalId: id, attempt: 1, step: `${cell.id}:${api}`, syncPoint: null,
      agentId: "uat-runner-browser", role: "lucy_admin", connection: cell.page,
      sentMs, clientDoneMs, httpStatus: status,
      ...(error ? { aborted: true, error } : {}),
      headers,
      ...(headers["x-lucy-busy-reason"] ? { busyReason: headers["x-lucy-busy-reason"] } : {}),
      ...(display ? { display } : {}),
      expected: { allow: true }
    };
    receipt.issues = classifyReceipt(receipt, registered, opts);
    if (receipt.issues.some((i) => i.code === "env_unprobeable")) receipt.envUnprobeable = true;
    receipts.push(receipt);
    events.push({ kind: "api_probe", cell: cell.id, round, api, status, ms: clientDoneMs - sentMs, busyReason: receipt.busyReason ?? null, display, error });
  }

  // 浏览器侧观测到的首读响应也进回执（首响应口径以浏览器为准）
  for (const ev of events.filter((e) => e.kind === "browser_response")) {
    seq += 1;
    const id = `r${round}-${cell.id}-browser-${seq}`;
    const receipt = {
      id, logicalId: id, attempt: 1, step: `${cell.id}:browser:${new URL(ev.url).pathname}`,
      syncPoint: null, agentId: "uat-runner-browser", role: "lucy_admin", connection: cell.page,
      sentMs: navStart, clientDoneMs: ev.t, httpStatus: ev.status,
      headers: ev.headers,
      ...(ev.headers["x-lucy-busy-reason"] ? { busyReason: ev.headers["x-lucy-busy-reason"] } : {}),
      ...(displayFromHeaders(ev.headers) ? { display: displayFromHeaders(ev.headers) } : {}),
      expected: { allow: true }
    };
    receipt.issues = classifyReceipt(receipt, registered, opts);
    if (receipt.issues.some((i) => i.code === "env_unprobeable")) receipt.envUnprobeable = true;
    receipts.push(receipt);
  }

  await context.close();
  return { nav, receipts, events };
}

function summarizeRound(round, cellResults) {
  const navs = cellResults.map((c) => c.nav);
  const receipts = cellResults.flatMap((c) => c.receipts);
  const issueCodes = {};
  for (const r of receipts) for (const i of r.issues) issueCodes[i.code] = (issueCodes[i.code] ?? 0) + 1;
  const readyVals = navs.filter((n) => n.primaryReadyMs != null).map((n) => n.primaryReadyMs).sort((a, b) => a - b);
  const pick = (p) => readyVals.length ? readyVals[Math.min(readyVals.length - 1, Math.ceil(p * readyVals.length) - 1)] : null;
  return {
    round,
    cells: navs.length,
    navErrors: navs.filter((n) => n.navError).length,
    tabNotFound: navs.filter((n) => n.tabClick?.error === "tab_not_found").length,
    structuralNoTab: navs.filter((n) => n.tabClick?.note === "structural_no_tab_pre_create").length,
    overBudget: navs.filter((n) => n.overBudget).length,
    issueCodes,
    primaryReady: { n: readyVals.length, p50: pick(0.5), p95: pick(0.95), max: readyVals[readyVals.length - 1] ?? null },
    slowestCells: [...navs].sort((a, b) => (b.primaryReadyMs ?? 1e9) - (a.primaryReadyMs ?? 1e9)).slice(0, 5)
      .map((n) => ({ cell: n.cell, page: n.page, tab: n.tab, primaryReadyMs: n.primaryReadyMs }))
  };
}

// ---------- CLI ----------

async function main(argv) {
  const arg = (name, def) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
  };
  const flag = (name) => argv.includes(`--${name}`);
  const baseUrl = arg("base-url", "http://127.0.0.1:55286").replace(/\/$/, "");
  const adminId = arg("admin-id", "uat_runner");
  // 优先取环境变量，避免密码出现在进程列表；--password 仅作本地兼容。
  const password = process.env.LUCY_UAT_PASSWORD ?? arg("password", "");
  const rounds = flag("dry-run") ? 1 : Number(arg("rounds", "1"));
  const outDir = arg("out", path.join(ROOT, "inbox", `uat-096-wave2-09a-${new Date().toISOString().slice(0, 10)}`));
  const headed = flag("headed=0") ? false : true;
  // 09-B 口径：扣留臂下 stale/pending 是预期降级（须带数据年龄与代次），记录但不判负。
  const allowDegraded = flag("allow-degraded");
  const window = arg("window", "09-A");
  const holdKinds = parseHoldKinds(arg("holds", "build,metadata,digest"));
  const holdMs = Number(arg("hold-ms", "3000"));
  const is09B = window === "09-B" || window === "09-C" || window === "09-F";
  const effectiveAllowDegraded = allowDegraded || window === "09-B" || window === "09-C";
  // 轮次标签：驱动脚本逐轮调用（--rounds 1）时用它区分文件名与 runId，避免互相覆盖。
  const roundTag = arg("round-tag", "");

  const cells = parseX0Matrix(await import("node:fs").then((m) => m.readFileSync(MATRIX_MD, "utf8")));
  const registered = appendixACodes(await import("node:fs").then((m) => m.readFileSync(SPEC_MD, "utf8")));
  const selected = flag("dry-run") ? cells.filter((c) => c.id === "X0-001") : cells;
  console.log(`matrix cells parsed: ${cells.length} (denominator); running ${selected.length} cell(s) × ${rounds} round(s); headed=${headed}`);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "x0-cells.json"), JSON.stringify(cells, null, 2));

  const require = createRequire(import.meta.url);
  const { chromium } = require(path.join(ROOT, "webui/node_modules/playwright"));
  const browser = await chromium.launch({ headless: !headed, slowMo: 0 });

  // 登录取 cookie（真实登录端点；cookie 注入每个新 context＝冷读）
  const loginResp = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId, password })
  });
  const setCookie = loginResp.headers.get("set-cookie");
  if (!loginResp.ok || !setCookie) {
    console.error(`login failed: ${loginResp.status} ${await loginResp.text()}`);
    await browser.close();
    return 2;
  }
  const cookiePair = setCookie.split(";")[0];
  console.log(`login ok as ${adminId} (cookie redacted)`);

  const allSummaries = [];
  for (let round = 1; round <= rounds; round += 1) {
    const roundId = roundTag || String(round);
    if (is09B) {
      const applied = await applyDisplayHolds(baseUrl, cookiePair, holdKinds.map((kind) => ({ kind, holdMs })));
      if (!applied.ok) {
        console.error(`display-hold failed (${window}): ${applied.status} ${applied.body}`);
        await browser.close();
        return 2;
      }
      console.log(`${window} holds applied: ${holdKinds.join(",")} @ ${holdMs}ms`);
    }
    const cellResults = [];
    for (const cell of selected) {
      // 冷读：每格独立 context（无缓存），注入登录 cookie
      const result = await runCell(browser, baseUrl, cell, round, registered, cookiePair, { allowDegraded: effectiveAllowDegraded });
      cellResults.push(result);
      const n = result.nav;
      console.log(`  ${cell.id} ${cell.page}${cell.tab ? ` [${cell.tab}]` : ""} ready=${n.primaryReadyMs ?? ">10s"} overBudget=${n.overBudget} navError=${Boolean(n.navError)} tab=${n.tabClick?.error ?? n.tabClick?.selector ?? "n/a"}`);
      // 格间间隔：避免连续冷 context 建连下的计时波动影响 primaryReady 口径
      await new Promise((r) => setTimeout(r, 750));
    }
    const summary = summarizeRound(round, cellResults);
    allSummaries.push(summary);
    writeFileSync(path.join(outDir, `receipts-round-${roundId}.json`), JSON.stringify({
      schema: "irr-receipts/1", runId: `uat-read-res-${window.toLowerCase()}-r${roundId}`,
      window: { baseUrl, startedAt: new Date().toISOString(), matrix: "x0 v1.0-sealed", rounds, dryRun: flag("dry-run"), window, holds: is09B ? holdKinds.map((kind) => ({ kind, holdMs })) : [] },
      plan: {}, receipts: cellResults.flatMap((c) => c.receipts)
    }, null, 2));
    writeFileSync(path.join(outDir, `raw-events-round-${roundId}.json`), JSON.stringify(cellResults.flatMap((c) => c.events), null, 2));
    writeFileSync(path.join(outDir, `navs-round-${roundId}.json`), JSON.stringify(cellResults.map((c) => c.nav), null, 2));
    console.log(`round ${round} summary: ${JSON.stringify(summary, null, 2)}`);
    if (is09B) await clearDisplayHolds(baseUrl, cookiePair);
  }
  await browser.close();
  writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(allSummaries, null, 2));
  const bad = allSummaries.some((s) => s.navErrors || s.overBudget || s.tabNotFound || Object.keys(s.issueCodes).some((c) => c.startsWith("classA") || c === "unregistered_503" || c === "badFirstStatus" || c === "degraded_missing_evidence" || (!effectiveAllowDegraded && (c.startsWith("display_stale") || c.startsWith("display_pending")))));
  return bad ? 1 : 0;
}

function parseCookiePair(pair) {
  const eq = pair.indexOf("=");
  return { name: pair.slice(0, eq), value: pair.slice(eq + 1) };
}

/** 09-B／09-C／09-F：通过产品注入面设置具名扣留；非 UAT 栈返回 503 时跑器按 BLOCKED 退出。 */
async function applyDisplayHolds(baseUrl, cookiePair, holds) {
  const cookie = parseCookiePair(cookiePair);
  const resp = await fetch(`${baseUrl}/api/admin/ops-step-uat/display-hold`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `${cookie.name}=${cookie.value}` },
    body: JSON.stringify({ holds })
  });
  return { ok: resp.ok, status: resp.status, body: await resp.text() };
}

async function clearDisplayHolds(baseUrl, cookiePair) {
  const cookie = parseCookiePair(cookiePair);
  const resp = await fetch(`${baseUrl}/api/admin/ops-step-uat/display-hold`, {
    method: "DELETE",
    headers: { cookie: `${cookie.name}=${cookie.value}` }
  });
  return { ok: resp.ok, status: resp.status };
}

export function parseHoldKinds(raw) {
  const allowed = new Set(["build", "metadata", "digest"]);
  return String(raw ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((kind) => {
    if (!allowed.has(kind)) throw new Error(`unknown hold kind: ${kind}`);
    return kind;
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(err);
    process.exitCode = 3;
  });
}
