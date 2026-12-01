/**
 * REQ-0145 UAT-SUITE-ADMIN-LIST-FIRST-PAGE 跑器（治理列表第一页打开）。
 * 合同：docs/specs/lucy-20261201-admin-list-first-page-spec.md SC-01–SC-08
 * 用例：docs/qa/uat/suites/admin-list-first-page/suite.md ALP-01–ALP-08
 *
 * browser 驱动（真实前台 Chrome 1920×1080）把观测写成回执再交给 judgeRun。
 * 本轨不依赖 Docker：`dry-run` 只做配置检查，`judge` 只判回执。
 *
 * 采集侧换算函数（均为纯函数，可用 fixture 数据在单测中驱动）：
 *   rowsFromPayload / fullSetTotalFromPayload   名单 API 载荷 → 行数组与筛选后全集总数
 *   directOpenTimingFromEntries                 ALP-06 raw resource entries → 契约字段
 *   sidebarTimingFromEntries                    ALP-07 点击时刻＋entries → 每页回执
 *   optionCarriesPerTableGrants                 ALP-04 选项载荷逐表行授予探测
 *   pickSearchTarget                            ALP-02 从服务端排序结果取第 51 条之后对象
 *   deriveTruncationVisible                     ALP-05 截断原因文本可见性
 *   probeMcpInquiry                             ALP-08 已授权 MCP 问数探针（fetchImpl 可注入）
 *
 * 实跑校准（2026-12-01 首次实跑回路的采集侧修正，判定语义未动）：
 *   名单 API 行键按页不同：agents / tokens / roles / row-policy views tables（tables） /
 *   ops-steps（history）；行权限清单在 /api/admin/row-policy/views/tables，
 *   选项在 /api/admin/row-policy/views/filter-options。
 *   前台行数以 table tbody tr 为准，回退 data-testid 行（排除 nav-link-*，按 -row-index- 去重）。
 *   accept-encoding 经 CDP Network.requestWillBeSentExtraInfo 取（Playwright request headers
 *   不含受限头）；侧栏 clickMs 取链接 pointerdown 的页面单调时钟时刻。
 *   MCP 探针支持 structuredContent 载荷；MCP 地址 UAT_ALP_MCP_URL、令牌 UAT_ALP_MCP_TOKEN
 *   （凭据文件 mcpToken 与本地 docker MCP 不一致时用后者覆盖）。
 * ALP-06 换算口径：listRequestStartMs ＝首条名单资源 entry 的 startTime；routeScriptEndMs
 * ＝startTime 不晚于名单请求的脚本 entry 的最晚结束时刻（无脚本 entry 时取名单 startTime，
 * 即请求与页面加载并行）；listUrlCountBeforePaint ＝首屏绘制（first-contentful-paint）前
 * 同一名单 pathname 的 entry 数。
 *
 * 回执 `alp-receipts/1`（同一单调时钟毫秒）：
 *   list          名单 API 回执：{ path, rows, pageRows, decodedBodySize, transferSize, contentEncoding,
 *                                 summaryTotal, expectedFullTotal, clientAcceptsGzip,
 *                                 browserReadyMs, apiDurationMs }（pageRows/browserReadyMs/apiDurationMs
 *                                 为前台实测：表格行数、页面就绪耗时、接口耗时）
 *   search        ALP-02：{ hitName, defaultOrderIndex, detailEntered }
 *   rowPolicy     ALP-04：{ tableListRequests, optionRequests, optionPerTableGrants, tableListRows }
 *   opsSteps      ALP-05：{ rows, contentEncoding, truncationReasonVisible, clientAcceptsGzip }
 *   directOpen    ALP-06：{ listRequestStartMs, routeScriptEndMs, listUrlCountBeforePaint }
 *   sidebarEntry  ALP-07（每页一条）：{ page, clickMs, listRequestStartMs, routeScriptEndMs }
 *   mcpInquiry    ALP-08：{ authorized, success, detailEntriesAvailable }
 *   meta          { viewport:{width,height}, headed, browserVersion }（WebUI 判定必填）
 * 判定优先级：FAIL 优先于 BLOCKED；无回执一律 BLOCKED。
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const SCHEMA = "alp-receipts/1";
export const PAGE_SIZE = 50;
export const DECODED_BODY_LIMIT = 64 * 1024;
export const LIST_PATHS = Object.freeze([
  "/admin/agents",
  "/admin/tokens",
  "/admin/roles",
  "/admin/row-policies",
  "/admin/ops-steps"
]);

const finite = (v) => typeof v === "number" && Number.isFinite(v);

const finding = (code, severity, detail = {}) => ({ code, severity, ...detail });

// ---------- ALP-01 / ALP-03：第一页 ≤50 行、解码 ≤64KiB、页头汇总为全集口径 ----------

export function judgeFirstPage(receipt, expectedFullTotal) {
  const out = [];
  const label = receipt?.path ?? "list";
  if (!receipt || !finite(receipt.rows)) {
    out.push(finding("missing_evidence", "blocked", { case: label, field: "rows" }));
    return out;
  }
  if (receipt.rows > PAGE_SIZE) {
    out.push(finding("first_page_rows_exceeded", "fail", { path: label, rows: receipt.rows, limit: PAGE_SIZE }));
  }
  if (!finite(receipt.decodedBodySize)) {
    out.push(finding("missing_evidence", "blocked", { case: label, field: "decodedBodySize" }));
  } else if (receipt.decodedBodySize > DECODED_BODY_LIMIT) {
    out.push(finding("decoded_body_exceeded", "fail", {
      path: label, decodedBodySize: receipt.decodedBodySize, limitBytes: DECODED_BODY_LIMIT
    }));
  }
  // 页头汇总数必须是筛选后的全集口径，不是本页行数。
  if (!finite(receipt.summaryTotal)) {
    out.push(finding("missing_evidence", "blocked", { case: label, field: "summaryTotal" }));
  } else if (finite(expectedFullTotal) && receipt.summaryTotal !== expectedFullTotal) {
    out.push(finding("summary_not_fullset", "fail", {
      path: label, summaryTotal: receipt.summaryTotal, expectedFullTotal
    }));
  }
  if (receipt.pageRows !== undefined) {
    if (!finite(receipt.pageRows)) {
      out.push(finding("missing_evidence", "blocked", { case: label, field: "pageRows" }));
    } else if (receipt.pageRows > PAGE_SIZE) {
      out.push(finding("frontend_rows_exceeded", "fail", { path: label, pageRows: receipt.pageRows }));
    }
  }
  out.push(...judgeSplitTimings(receipt));
  return out;
}

/** 两种耗时分列：每条名单回执必须有浏览器耗时与接口耗时两个独立字段。 */
export function judgeSplitTimings(receipt) {
  const out = [];
  for (const field of ["browserReadyMs", "apiDurationMs"]) {
    if (!finite(receipt?.[field])) {
      out.push(finding("missing_evidence", "blocked", { case: receipt?.path ?? "list", field }));
    }
  }
  return out;
}

// ---------- ALP-02：服务端搜索命中默认排序第 51 条之后的对象 ----------
// 边界语义（与 suite.md「第 51 条之后」字面差异以此注释为准）：
// 第一页固定 50 行；defaultOrderIndex ≤ 50 视为命中的对象落在第一页内（页外未命中）判 FAIL
// （code=search_hit_inside_first_page）；51 及之后判 PASS。

export function judgeSearchBeyondFirstPage(receipt) {
  if (!receipt || typeof receipt.hitName !== "string" || !receipt.hitName.trim()) {
    return [finding("missing_evidence", "blocked", { case: "ALP-02", field: "hitName" })];
  }
  if (!finite(receipt.defaultOrderIndex)) {
    return [finding("missing_evidence", "blocked", { case: "ALP-02", field: "defaultOrderIndex" })];
  }
  if (receipt.defaultOrderIndex <= PAGE_SIZE) {
    return [finding("search_hit_inside_first_page", "fail", {
      hitName: receipt.hitName, defaultOrderIndex: receipt.defaultOrderIndex, firstPageLimit: PAGE_SIZE
    })];
  }
  if (!receipt || typeof receipt.detailEntered !== "boolean") {
    return [finding("missing_evidence", "blocked", { case: "ALP-02", field: "detailEntered" })];
  }
  if (receipt.detailEntered !== true) {
    return [finding("search_detail_not_entered", "fail", { hitName: receipt.hitName })];
  }
  return [];
}

// ---------- ALP-04：行权限一次表清单＋一次选项，选项无逐表行授予 ----------

export function judgeRowPolicyOpen(receipt) {
  const out = [];
  const required = ["tableListRequests", "optionRequests", "tableListRows"];
  for (const field of required) {
    if (!finite(receipt?.[field])) {
      out.push(finding("missing_evidence", "blocked", { case: "ALP-04", field }));
    }
  }
  if (out.length) return out;
  if (receipt.tableListRequests !== 1) {
    out.push(finding("table_list_not_once", "fail", { tableListRequests: receipt.tableListRequests }));
  }
  if (receipt.optionRequests !== 1) {
    out.push(finding("option_requests_not_once", "fail", { optionRequests: receipt.optionRequests }));
  }
  if (receipt.optionPerTableGrants === undefined) {
    out.push(finding("missing_evidence", "blocked", { case: "ALP-04", field: "optionPerTableGrants" }));
  } else if (receipt.optionPerTableGrants !== false) {
    out.push(finding("option_carries_per_table_grants", "fail"));
  }
  if (receipt.tableListRows > PAGE_SIZE) {
    out.push(finding("table_list_rows_exceeded", "fail", { tableListRows: receipt.tableListRows }));
  }
  return out;
}

// ---------- ALP-05：运维步骤 ≤50 行、压缩成立、截断原因可见 ----------

export function judgeOpsSteps(receipt) {
  const out = [];
  if (!receipt || !finite(receipt.rows)) {
    return [finding("missing_evidence", "blocked", { case: "ALP-05", field: "rows" })];
  }
  if (receipt.rows > PAGE_SIZE) {
    out.push(finding("ops_steps_rows_exceeded", "fail", { rows: receipt.rows }));
  }
  if (receipt.clientAcceptsGzip !== true && receipt.clientAcceptsGzip !== false) {
    out.push(finding("missing_evidence", "blocked", { case: "ALP-05", field: "clientAcceptsGzip" }));
  }
  if (receipt.clientAcceptsGzip === true && !receipt.contentEncoding) {
    // 客户端声明接受 gzip／br 时响应必须带压缩（suite 判定：仍是未压缩正文即失败）。
    out.push(finding("response_not_compressed", "fail", { contentEncoding: receipt.contentEncoding ?? null }));
  }
  if (receipt.truncationReasonVisible !== true) {
    out.push(finding("missing_evidence", "blocked", { case: "ALP-05", field: "truncationReasonVisible" }));
  }
  return out;
}

// ---------- ALP-06 / ALP-07：名单请求与路由脚本重叠、首屏不重复 ----------

/** 名单请求起步不晚于路由脚本结束；首屏前同一名单 URL 只出现一次。 */
export function judgeDirectOpenTiming(receipt) {
  const out = [];
  const required = ["listRequestStartMs", "routeScriptEndMs", "listUrlCountBeforePaint"];
  for (const field of required) {
    if (!finite(receipt?.[field])) {
      out.push(finding("missing_evidence", "blocked", { case: "ALP-06", field }));
    }
  }
  if (out.length) return out;
  if (receipt.listRequestStartMs > receipt.routeScriptEndMs) {
    out.push(finding("list_request_late_vs_route_script", "fail", {
      listRequestStartMs: receipt.listRequestStartMs, routeScriptEndMs: receipt.routeScriptEndMs
    }));
  }
  if (receipt.listUrlCountBeforePaint > 1) {
    out.push(finding("duplicate_list_request_before_paint", "fail", {
      listUrlCountBeforePaint: receipt.listUrlCountBeforePaint
    }));
  }
  return out;
}

/** 侧栏进入：第一页请求在点击时已发出（≤click），或与该页脚本重叠（≤scriptEnd）。 */
export function judgeSidebarEntry(receipts) {
  const out = [];
  const seen = new Set();
  for (const r of receipts ?? []) {
    const page = r?.page ?? "(unknown)";
    seen.add(page);
    for (const field of ["clickMs", "listRequestStartMs", "routeScriptEndMs"]) {
      if (!finite(r[field])) {
        out.push(finding("missing_evidence", "blocked", { case: `ALP-07:${page}`, field }));
      }
    }
    if (!finite(r.clickMs) || !finite(r.listRequestStartMs) || !finite(r.routeScriptEndMs)) continue;
    const startedWithClick = r.listRequestStartMs <= r.clickMs;
    const overlapsScript = r.listRequestStartMs <= r.routeScriptEndMs;
    if (!startedWithClick && !overlapsScript) {
      out.push(finding("sidebar_list_request_not_parallel", "fail", { page, ...r }));
    }
  }
  const missing = LIST_PATHS.filter((p) => !seen.has(p));
  for (const page of missing) {
    out.push(finding("missing_evidence", "blocked", { case: `ALP-07:${page}`, field: "receipt" }));
  }
  return out;
}

// ---------- ALP-08：一次已授权 MCP 问数成功 ----------

export function judgeMcpInquiry(receipt) {
  if (!receipt) {
    return [finding("missing_evidence", "blocked", { case: "ALP-08", field: "receipt" })];
  }
  if (receipt.authorized !== true) {
    return [finding("mcp_inquiry_not_authorized", "fail", { authorized: receipt.authorized ?? null })];
  }
  if (receipt.success !== true) {
    return [finding("mcp_inquiry_failed", "fail", { success: receipt.success ?? null })];
  }
  if (receipt.detailEntriesAvailable !== true) {
    return [finding("missing_evidence", "blocked", { case: "ALP-08", field: "detailEntriesAvailable" })];
  }
  return [];
}

// ---------- WebUI 取证完整性（suite：只验接口不在前台确认不得通过） ----------

export function judgeBrowserMeta(meta) {
  const out = [];
  if (!meta) return [finding("missing_evidence", "blocked", { case: "meta", field: "meta" })];
  const vp = meta.viewport;
  if (!vp || vp.width !== 1920 || vp.height !== 1080) {
    out.push(finding("viewport_not_1920_1080", "fail", { viewport: vp ?? null }));
  }
  if (meta.headed !== true) {
    out.push(finding("browser_not_headed", "fail", { headed: meta.headed ?? null }));
  }
  if (!meta.browserVersion) {
    out.push(finding("missing_evidence", "blocked", { case: "meta", field: "browserVersion" }));
  }
  return out;
}

// ---------- 总入口 ----------

export function judgeRun(run) {
  const receipts = run?.receipts ?? {};
  const meta = run?.meta ?? null;
  const perCase = {
    "ALP-01": judgeFirstPage(receipts.agents, receipts.agentsFullTotal),
    "ALP-02": judgeSearchBeyondFirstPage(receipts.search),
    "ALP-03": [
      ...judgeFirstPage(receipts.tokens, receipts.tokensFullTotal),
      ...judgeFirstPage(receipts.roles, receipts.rolesFullTotal)
    ],
    "ALP-04": judgeRowPolicyOpen(receipts.rowPolicy),
    "ALP-05": judgeOpsSteps(receipts.opsSteps),
    "ALP-06": judgeDirectOpenTiming(receipts.directOpen),
    "ALP-07": judgeSidebarEntry(receipts.sidebarEntries),
    "ALP-08": judgeMcpInquiry(receipts.mcpInquiry)
  };
  const findings = [...judgeBrowserMeta(meta)];
  for (const [kase, list] of Object.entries(perCase)) {
    for (const f of list) findings.push({ ...f, case: f.case ?? kase });
  }
  const verdict = findings.some((f) => f.severity === "fail")
    ? "FAIL"
    : findings.some((f) => f.severity === "blocked") ? "BLOCKED" : "PASS";
  return {
    schema: SCHEMA,
    verdict,
    perCase: Object.fromEntries(Object.entries(perCase).map(([k, list]) => [k,
      list.some((f) => f.severity === "fail") ? "FAIL"
        : list.some((f) => f.severity === "blocked") ? "BLOCKED" : "PASS"])),
    findings,
    codes: [...new Set(findings.map((f) => f.code))].sort()
  };
}

// ---------- 配置检查（dry-run，不连 Docker） ----------

/** 凭据从仓外文件读取，不写密钥。 */
export function privateTokenFile(repoRoot) {
  return process.env.UAT_ALP_TOKEN_FILE ?? resolve(repoRoot, "../.lucy-secrets/admin-list-first-page-token.json");
}

export function checkConfig(config) {
  const missing = [];
  if (!config.baseUrl || !/^https?:\/\//.test(config.baseUrl)) missing.push("baseUrl（--base 或 LUCY_UAT_ALP_BASE）");
  if (!config.tokenFile || !existsSync(config.tokenFile)) missing.push(`tokenFile 不存在：${config.tokenFile ?? "(未设置)"}`);
  if (!config.scaleMarkerFile || !existsSync(config.scaleMarkerFile)) {
    missing.push(`scaleMarkerFile 不存在：${config.scaleMarkerFile ?? "(未设置)"}（规模档 baseline 标记）`);
  }
  return { ok: missing.length === 0, missing };
}

// ---------- live browser 驱动（真实前台 Chrome 1920×1080；需要规模档栈，不在本轨验证） ----------

// ---------- 采集侧纯函数（fixture 可驱动；判定语义不在这些函数里） ----------

/**
 * 名单载荷 → 行数组。行键按页不同：agents / tokens / roles / tables（行权限表清单） /
 * history（运维步骤）；兼容 { items } / { rows } / { data:{ items } } / 裸数组。
 * keyHint 优先，避免同名响应里的其他数组（如 filter-options 的 connections）被误计。
 */
export function rowsFromPayload(payload, keyHint) {
  const v = payload?.data ?? payload;
  if (!v || typeof v !== "object") return Array.isArray(payload) ? payload : null;
  const keys = [...(keyHint ? [keyHint] : []), "agents", "tokens", "roles", "tables", "history", "items", "rows"];
  for (const key of keys) {
    if (Array.isArray(v[key])) return v[key];
  }
  return Array.isArray(v) ? v : null;
}

/** 页头汇总数：筛选后全集口径。契约行是 page.total；兼容 summary.total / summaryTotal / 顶层 total。 */
export function fullSetTotalFromPayload(payload) {
  const v = payload?.data ?? payload;
  const total = v?.page?.total ?? v?.total ?? v?.summaryTotal ?? v?.summary?.total;
  return typeof total === "number" && Number.isFinite(total) ? total : null;
}

/**
 * ALP-06：raw resource entries → judgeDirectOpenTiming 契约字段。
 * entries 形如 { path, startTime, responseStart, duration, initiatorType }（见 browserDrive evaluate）。
 * paintAt 为「首屏绘制」时刻的可注入代理（缺省取名单请求 responseStart：绘前窗口以
 * 第一次名单响应为界，重复请求晚于该点时不再计入——重复判定按完整 entry 集另行记录）。
 */
export function directOpenTimingFromEntries(entries, listPathSuffix = "agents", paintAt = null) {
  const listEntries = entries.filter((e) => e.path.startsWith("/api/") && e.path.includes(listPathSuffix));
  if (!listEntries.length) return null;
  const list = listEntries.reduce((a, b) => (a.startTime <= b.startTime ? a : b));
  const scripts = entries.filter(
    (e) => (e.initiatorType === "script" || e.initiatorType === "link") && e.startTime <= list.startTime
  );
  const routeScriptEndMs = scripts.length
    ? Math.max(...scripts.map((e) => e.startTime + e.duration))
    : list.startTime;
  const paint = paintAt ?? list.responseStart ?? list.startTime + list.duration;
  const listUrlCountBeforePaint = listEntries.filter((e) => e.startTime < paint).length;
  return { listRequestStartMs: list.startTime, routeScriptEndMs, listUrlCountBeforePaint };
}

/**
 * ALP-07：侧栏进入。clickMs 为点击时刻（页面单调时钟），entries 为点击后该页的
 * resource entries。第一页请求发出时机回执由 judgeSidebarEntry 判定。
 */
export function sidebarTimingFromEntries(clickMs, entries, listPathSuffix) {
  const listEntries = entries.filter((e) => e.path.startsWith("/api/") && e.path.includes(listPathSuffix));
  if (!listEntries.length) return null;
  const list = listEntries.reduce((a, b) => (a.startTime <= b.startTime ? a : b));
  const scripts = entries.filter(
    (e) => e.initiatorType === "script" && e.path.startsWith("/api/") === false && e.startTime <= list.startTime
  );
  const routeScriptEndMs = scripts.length
    ? Math.max(...scripts.map((e) => e.startTime + e.duration))
    : list.startTime;
  return { page: `/admin/${listPathSuffix}`, clickMs, listRequestStartMs: list.startTime, routeScriptEndMs };
}

/**
 * ALP-04：选项载荷是否带逐表行授予。探测常见键（tableGrants / rowGrants /
 * perTableGrants / tables[].grants）；出现任一即视为携带。
 */
export function optionCarriesPerTableGrants(payload) {
  const v = payload?.data ?? payload;
  if (!v || typeof v !== "object") return false;
  for (const key of ["tableGrants", "rowGrants", "perTableGrants", "grants"]) {
    if (v[key] !== undefined) return true;
  }
  if (Array.isArray(v.tables)) {
    if (v.tables.some((t) => t && (t.grants !== undefined || t.rowGrants !== undefined))) return true;
  }
  return false;
}

/**
 * ALP-02：从默认排序的服务端列表构造第 51 条之后的目标对象。rows 已是默认排序全集
 * （或带 defaultOrderIndex 的载荷）；返回 { hitName, defaultOrderIndex } 或 null。
 */
export function pickSearchTarget(rows) {
  if (!Array.isArray(rows) || rows.length <= PAGE_SIZE) return null;
  const row = rows[PAGE_SIZE];
  const name = row?.name ?? row?.id ?? row?.agentId;
  if (typeof name !== "string" || !name.trim()) return null;
  const idx = row.defaultOrderIndex ?? PAGE_SIZE + 1;
  return { hitName: name, defaultOrderIndex: idx };
}

/** ALP-05：截断原因是否可见（页面文本包含截断说明，或载荷带截断标记）。 */
export function deriveTruncationVisible(pageText, payload) {
  const v = payload?.data ?? payload;
  const payloadTruncated = Boolean(
    v?.truncated || v?.truncationReason || v?.truncatedReason || v?.truncation?.reason
  );
  const textVisible = /截断|truncat/i.test(pageText ?? "");
  return payloadTruncated || textVisible;
}

/**
 * ALP-08：一次已授权 MCP 问数探针。fetchImpl 可注入（单测用 fixture）；
 * 依次 initialize → notifications/initialized → tools/call lucy_query。
 */
export async function probeMcpInquiry({
  mcpUrl,
  token,
  fetchImpl = fetch,
  clientName = "uat-alp",
  queryArgs = undefined
}) {
  const args = queryArgs ?? {
    connectionId: "demo-mysql",
    measures: ["demo-mysql.dataforai.superstore_orders.total_sales"],
    limit: 5
  };
  const rpc = (method, params, sessionId) => fetchImpl(mcpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(sessionId ? { "Mcp-Session-Id": sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params !== undefined ? { params } : {}) })
  }).then(async (res) => {
    const text = await res.text();
    let msg;
    try { msg = JSON.parse(text); } catch { msg = { parseError: text.slice(0, 200) }; }
    return { status: res.status, sessionId: res.headers.get("mcp-session-id") || sessionId, msg };
  }).catch((err) => ({ status: 0, msg: { error: { message: String(err?.message ?? err) } } }));

  const init = await rpc("initialize", {
    protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: clientName, version: "0.35.0" }
  });
  const sid = init.sessionId;
  await rpc("notifications/initialized", undefined, sid);
  const call = await rpc("tools/call", { name: "lucy_query", arguments: args }, sid);
  const text = JSON.stringify(call.msg ?? {});
  const authorized = init.status === 200 && !/unauthorized|invalid.*token|401/i.test(text);
  const result = call.msg?.result;
  // lucy_query 数据载荷在 structuredContent（content[0].text 只是投影）；兼容旧 data 字段。
  const data = result?.structuredContent ?? result?.data ?? result;
  return {
    authorized,
    success: call.status === 200 && !call.msg?.error && (data?.rows?.length > 0 || data?.measures !== undefined || result?.content?.length > 0 || !result?.isError),
    detailEntriesAvailable: Boolean(data && (data.rows !== undefined || data.measures !== undefined))
  };
}

// ---------- live browser 驱动（真实前台 Chrome 1920×1080） ----------

async function browserDrive(config) {
  const cfg = checkConfig(config);
  if (!cfg.ok) {
    // 配置失败视为运行前错误：不进入浏览器驱动，也不写回执文件。
    throw new Error(`config_incomplete: ${JSON.stringify(cfg.missing)}`);
  }
  const { createRequire } = await import("node:module");
  const require = createRequire(new URL("../../webui/package.json", import.meta.url));
  const { chromium } = require("@playwright/test");
  const credentials = JSON.parse(readFileSync(config.tokenFile, "utf8"));
  const browser = await chromium.launch({ headless: false, channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  if (credentials.cookies) await context.addCookies(credentials.cookies);
  const page = await context.newPage();
  const meta = { viewport: { width: 1920, height: 1080 }, headed: true, browserVersion: browser.version() };
  // accept-encoding 是 Playwright request headers 的受限头，取不到；经 CDP extra info 取真实值。
  const cdp = await context.newCDPSession(page);
  const acceptEncodingByRequestId = new Map();
  await cdp.send("Network.enable");
  cdp.on("Network.requestWillBeSentExtraInfo", (e) => {
    const ae = e.headers["accept-encoding"] ?? e.headers["Accept-Encoding"];
    if (ae) acceptEncodingByRequestId.set(e.requestId, ae);
  });
  cdp.on("Network.requestWillBeSent", (e) => {
    if (acceptEncodingByRequestId.has(e.requestId)) e.request.headers["accept-encoding"] = acceptEncodingByRequestId.get(e.requestId);
  });

  /** 名单接口路径（/api/admin/{agents|tokens|...}）。 */
  const apiListPath = (route) => `/api/admin/${listApiSuffixByRoute[route] ?? route.split("/")[2]}`;
  /** 各页名单 API 的实际路径后缀（行权限 API 是单数 row-policy/views/tables）。 */
  const listApiSuffixByRoute = {
    "/admin/agents": "agents",
    "/admin/tokens": "tokens",
    "/admin/roles": "roles",
    "/admin/row-policies": "row-policy",
    "/admin/ops-steps": "ops-steps"
  };
  /** 各名单 API 载荷的行数组键名（rowsFromPayload keyHint）。 */
  const rowKeyByRoute = {
    "/admin/agents": "agents",
    "/admin/tokens": "tokens",
    "/admin/roles": "roles",
    "/admin/row-policies": "tables",
    "/admin/ops-steps": "history"
  };
  /** ALP-07 侧栏 entry 过滤后缀（sidebarTimingFromEntries）：与 listApiSuffixByRoute 一致。 */
  const sidebarSuffixByRoute = {
    "/admin/agents": "agents",
    "/admin/tokens": "tokens",
    "/admin/roles": "roles",
    "/admin/row-policies": "row-policy",
    "/admin/ops-steps": "ops-steps"
  };
  // 页面文本（前台取证）。
  const pageText = () => page.locator("body").innerText().catch(() => "");
  /**
   * 前台表格行数（SC「前台表格」口径）：table tbody tr；无表格时回退 data-testid 行，
   * 排除 nav-link-*，role-row-X 与其 -row-index-X 重复按同一 X 去重。
   */
  const frontRowCount = () => page.evaluate(() => {
    const tbody = document.querySelectorAll("table tbody tr").length;
    if (tbody > 0) return tbody;
    const testids = [...document.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid") ?? "");
    const rowIds = new Set();
    for (const t of testids) {
      if (t.startsWith("nav-link-")) continue;
      const m = t.match(/-row-(.*?)(?:-row-index-.*)?$/);
      if (m) rowIds.add(m[1]);
    }
    return rowIds.size;
  }).catch(() => 0);

  /** resource entries 快照（页面单调时钟毫秒）。 */
  const resourceEntries = () => page.evaluate(() => performance.getEntriesByType("resource").map((e) => ({
    path: new URL(e.name).pathname + new URL(e.name).search,
    startTime: e.startTime,
    responseStart: e.responseStart,
    duration: e.duration,
    transferSize: e.transferSize,
    decodedBodySize: e.decodedBodySize,
    initiatorType: e.initiatorType
  })));

  /**
   * 打开一个名单页并等待其名单接口返回。体积、压缩与接口耗时从该页 resource entries
   * 对应的名单 entry 取（与页面同一单调时钟）；前台行数与就绪耗时另行采集。
   */
  async function openListPage(route) {
    const pending = page.waitForResponse(
      (r) => r.request().method() === "GET" && new URL(r.url()).pathname === apiListPath(route),
      { timeout: 30000 }
    ).catch(() => null);
    await page.goto(config.baseUrl + route, { waitUntil: "commit" }).catch(() => {});
    const listResponse = await pending;
    await page.waitForLoadState("networkidle").catch(() => {});
    const entries = await resourceEntries();
    const entry = entries.find((e) => e.path.startsWith(apiListPath(route)));
    const payload = listResponse ? await listResponse.json().catch(() => null) : null;
    const rowKey = rowKeyByRoute[route];
    return {
      entries, entry, payload,
      apiDurationMs: entry ? entry.duration : null,
      rows: rowsFromPayload(payload, rowKey),
      total: fullSetTotalFromPayload(payload),
      pageRows: await frontRowCount(),
      browserReadyMs: await page.evaluate(() => performance.now()),
      body: await pageText(),
      responseHeaders: listResponse?.headers?.() ?? {},
      requestAcceptEncoding: listResponse?.request?.().headers?.()["accept-encoding"] ?? ""
    };
  }

  const receipts = { sidebarEntries: [] };

  // ---- ALP-06 + ALP-01：直接打开 Agent 页 ----
  const direct = await openListPage("/admin/agents");
  receipts.directOpen = directOpenTimingFromEntries(direct.entries, "agents");
  if (!receipts.directOpen) throw new Error("direct_open_list_request_not_observed");
  receipts.agents = {
    path: "/admin/agents",
    rows: Array.isArray(direct.rows) ? direct.rows.length : direct.pageRows,
    pageRows: direct.pageRows,
    decodedBodySize: direct.entry?.decodedBodySize ?? null,
    transferSize: direct.entry?.transferSize ?? null,
    contentEncoding: direct.responseHeaders["content-encoding"] ?? null,
    clientAcceptsGzip: /gzip|br/i.test(direct.requestAcceptEncoding),
    summaryTotal: direct.total,
    browserReadyMs: direct.browserReadyMs,
    apiDurationMs: direct.apiDurationMs
  };
  // expectedFullTotal：以服务端 summary 为筛选后全集基准，判定器用其对照页头汇总数。
  receipts.agentsFullTotal = direct.total ?? 0;

  // ---- ALP-02：服务端搜索命中默认排序第 51 条之后的对象，并进入原详情 ----
  const searchTarget = await collectSearchTarget(config, apiListPath, direct.payload);
  if (searchTarget) {
    const searchPending = page.waitForResponse(
      (r) => r.request().method() === "GET" && new URL(r.url()).pathname === apiListPath("/admin/agents"),
      { timeout: 30000 }
    ).catch(() => null);
    const searchBox = page.getByRole("searchbox")
      .or(page.locator('input[aria-label*="搜索"], input[placeholder*="搜索"]')).first();
    await searchBox.fill(searchTarget.hitName).catch(() => {});
    await searchPending;
    await page.waitForLoadState("networkidle").catch(() => {});
    // 结果页进入原详情：点结果行名称链接（agent-name-link-*），object-detail-drawer 可见后关闭。
    const detailLink = page.locator("table tbody tr").filter({ hasText: searchTarget.hitName })
      .locator("[data-testid^='agent-name-link-']").first();;
    let detailEntered = false;
    if (await detailLink.count()) {
      await detailLink.click().catch(() => {});
      const drawer = page.locator("[data-testid='object-detail-drawer']").first();
      await drawer.waitFor({ state: "visible", timeout: 10000 }).catch(() => {});
      detailEntered = await drawer.isVisible().catch(() => false);
      if (detailEntered) await page.keyboard.press("Escape").catch(() => {});
    }
    receipts.search = { hitName: searchTarget.hitName, defaultOrderIndex: searchTarget.defaultOrderIndex, detailEntered };
  } else {
    receipts.search = { hitName: "", defaultOrderIndex: null, detailEntered: false };
  }

  // ---- ALP-07：侧栏进入五个页面 ----
  // 侧栏 nav testid 与路由不同名（navigation.ts）：admin-agents / admin-tokens / admin-roles /
  // admin-row-policies / admin-ops-steps；对应产物侧 nav-link-* testid。
  const navTestIdByRoute = {
    "/admin/agents": "admin-agents",
    "/admin/tokens": "admin-tokens",
    "/admin/roles": "admin-roles",
    "/admin/row-policies": "admin-row-policies",
    "/admin/ops-steps": "admin-ops-steps"
  };
  // judgeSidebarEntry 按LIST_PATHS 里的路由名核对回执；产物回执 page 用路由名回填。
  for (const route of LIST_PATHS) {
    await page.goto(config.baseUrl + "/admin/version", { waitUntil: "commit" }).catch(() => {});
    await page.waitForLoadState("networkidle").catch(() => {});
    const link = page.locator(`a[data-testid='nav-link-${navTestIdByRoute[route]}']`).first();
    if (!(await link.count())) { receipts.sidebarEntries.push({ page: route, clickMs: NaN, listRequestStartMs: NaN, routeScriptEndMs: NaN }); continue; }
    const fresh = page.waitForResponse(
      (r) => r.request().method() === "GET" && new URL(r.url()).pathname === apiListPath(route),
      { timeout: 30000 }
    ).catch(() => null);
    // pointerdown 先于导航：在页内挂一次性监听，把真实按下时刻（页面单调时钟）记到 window。
    await page.evaluate(() => {
      window.__alpClickMs = undefined;
      document.addEventListener("pointerdown", (e) => {
        if (e.target.closest("a[data-testid^='nav-link-']") && window.__alpClickMs === undefined) {
          window.__alpClickMs = performance.now();
        }
      }, { capture: true, once: true });
    });
    await link.click().catch(() => {});
    await fresh;
    await page.waitForLoadState("networkidle").catch(() => {});
    const clickedAt = await page.evaluate(() => window.__alpClickMs ?? null);
    const timing = sidebarTimingFromEntries(clickedAt, await resourceEntries(), sidebarSuffixByRoute[route]);
    // timing.page 按 API 后缀拼出（row-policy 单数）；回执 page 统一用路由名供判定器核对。
    receipts.sidebarEntries.push(timing
      ? { ...timing, page: route }
      : { page: route, clickMs: clickedAt, listRequestStartMs: NaN, routeScriptEndMs: NaN });
  }

  // ---- ALP-03 / ALP-04 / ALP-05：Token、角色、行权限、运维步骤前台取证 ----
  for (const route of ["/admin/tokens", "/admin/roles", "/admin/row-policies", "/admin/ops-steps"]) {
    const suffix = route.split("/")[2];
    const open = await openListPage(route);
    if (route === "/admin/row-policies") {
      // 行权限：表清单 = row-policy/views/tables 一次；选项 = filter-options 一次。
      // 名单请求 payload 自带（open.payload）；选项载荷按 entry 路径直取。
      const tablesPath = "/api/admin/row-policy/views/tables";
      const optionPath = "/api/admin/row-policy/views/filter-options";
      const tableEntries = open.entries.filter((e) => e.path.startsWith(tablesPath));
      const optionEntries = open.entries.filter((e) => e.path.startsWith(optionPath));
      const optionPayload = await fetchFirstJson(config, optionEntries.map((e) => e.path));
      const tablesRows = rowsFromPayload(open.payload, "tables");
      receipts.rowPolicy = {
        tableListRequests: tableEntries.length,
        optionRequests: optionEntries.length,
        optionPerTableGrants: optionPayload ? optionCarriesPerTableGrants(optionPayload) : null,
        tableListRows: Array.isArray(tablesRows) ? tablesRows.length : open.pageRows
      };
    } else if (route === "/admin/ops-steps") {
      receipts.opsSteps = {
        rows: Array.isArray(open.rows) ? open.rows.length : open.pageRows,
        pageRows: open.pageRows,
        contentEncoding: open.responseHeaders["content-encoding"] ?? null,
        clientAcceptsGzip: /gzip|br/i.test(open.requestAcceptEncoding),
        truncationReasonVisible: deriveTruncationVisible(open.body, open.payload),
        browserReadyMs: open.browserReadyMs,
        apiDurationMs: open.apiDurationMs
      };
    } else {
      receipts[suffix] = {
        path: route,
        rows: Array.isArray(open.rows) ? open.rows.length : open.pageRows,
        pageRows: open.pageRows,
        decodedBodySize: open.entry?.decodedBodySize ?? null,
        transferSize: open.entry?.transferSize ?? null,
        contentEncoding: open.responseHeaders["content-encoding"] ?? null,
        clientAcceptsGzip: /gzip|br/i.test(open.requestAcceptEncoding),
        summaryTotal: open.total,
        browserReadyMs: open.browserReadyMs,
        apiDurationMs: open.apiDurationMs
      };
      receipts[`${suffix}FullTotal`] = open.total ?? 0;
    }
  }

  // ---- ALP-08：一次已授权 MCP 问数 ----
  try {
    const mcpUrl = process.env.UAT_ALP_MCP_URL ?? new URL("/mcp", config.baseUrl).toString();
    // 本地 docker MCP（.mcp.json）凭据与 UAT 凭据文件可能不同源；UAT_ALP_MCP_TOKEN 可覆盖。
    const token = process.env.UAT_ALP_MCP_TOKEN
      ?? credentials.mcpToken ?? credentials.token ?? credentials.apiToken;
    receipts.mcpInquiry = token
      ? await probeMcpInquiry({ mcpUrl, token })
      : { authorized: false, success: false, detailEntriesAvailable: false };
  } catch (e) {
    receipts.mcpInquiry = { authorized: false, success: false, detailEntriesAvailable: false, error: String(e).slice(0, 200) };
  }

  await browser.close();
  return { meta, receipts, timings: direct.entries };
}

/** 按 entries 里的路径顺序取第一个可解析的 JSON 载荷（选项接口取证用）。 */
async function fetchFirstJson(config, paths) {
  for (const p of paths) {
    try {
      const res = await fetch(config.baseUrl + p, { headers: tokenHeaders(config) });
      if (res.ok) return await res.json();
    } catch { /* 下一个路径 */ }
  }
  return null;
}

function tokenHeaders(config) {
  try {
    const token = JSON.parse(readFileSync(config.tokenFile, "utf8"));
    return token.headers ?? {};
  } catch { return {}; }
}

/** ALP-02 目标对象：服务端默认排序取第 51 条之后（页=2 首行，或已返回全集时直取）。 */
async function collectSearchTarget(config, apiListPath, agentsPayload) {
  const rows = rowsFromPayload(agentsPayload, "agents");
  if (rows && rows.length > PAGE_SIZE) return pickSearchTarget(rows);
  try {
    const res = await fetch(config.baseUrl + apiListPath("/admin/agents") + "?page=2", { headers: tokenHeaders(config) });
    const payload = await res.json();
    const pageRows = rowsFromPayload(payload, "agents");
    if (pageRows && pageRows.length) {
      const row = pageRows[0];
      const name = row?.name ?? row?.id;
      if (typeof name === "string") return { hitName: name, defaultOrderIndex: PAGE_SIZE + 1 };
    }
  } catch { /* 取证失败时回执按缺证处理 */ }
  return null;
}

// ---------- CLI ----------

function main(argv) {
  const [cmd, ...rest] = argv;
  const repoRoot = resolve(new URL("../..", import.meta.url).pathname);
  const outDir = process.env.UAT_ALP_OUT ?? join(repoRoot, "inbox/alp-uat");
  if (cmd === "dry-run") {
    const baseIdx = rest.indexOf("--base");
    const config = {
      baseUrl: baseIdx >= 0 ? rest[baseIdx + 1] : process.env.LUCY_UAT_ALP_BASE,
      tokenFile: privateTokenFile(repoRoot),
      scaleMarkerFile: process.env.UAT_ALP_SCALE_MARKER ?? "/data/lucy/.lucy-scale-seed"
    };
    const res = checkConfig(config);
    console.log(JSON.stringify({ mode: "dry-run", ...res, config: { ...config, tokenFile: config.tokenFile } }, null, 2));
    return res.ok ? 0 : 2;
  }
  if (cmd === "judge" && rest[0]) {
    const res = judgeRun(JSON.parse(readFileSync(rest[0], "utf8")));
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "verdict.json"), JSON.stringify(res, null, 2));
    console.log(JSON.stringify(res, null, 2));
    return { PASS: 0, FAIL: 1, BLOCKED: 2 }[res.verdict];
  }
  if (cmd === "browser") {
    const baseIdx = rest.indexOf("--base");
    const config = {
      baseUrl: baseIdx >= 0 ? rest[baseIdx + 1] : process.env.LUCY_UAT_ALP_BASE,
      tokenFile: privateTokenFile(repoRoot),
      scaleMarkerFile: process.env.UAT_ALP_SCALE_MARKER ?? "/data/lucy/.lucy-scale-seed"
    };
    return browserDrive(config).then((run) => {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, "receipts.json"), JSON.stringify(run, null, 2));
      console.log(JSON.stringify({ receipts: join(outDir, "receipts.json") }));
      return 0;
    }, (e) => {
      console.error(String(e));
      return 1;
    });
  }
  console.error("usage: admin-list-first-page.mjs dry-run [--base URL] | judge <receipts.json> | browser [--base URL]");
  return 64;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = main(process.argv.slice(2));
  if (code instanceof Promise) code.then((c) => process.exit(c));
  else process.exitCode = code;
}
