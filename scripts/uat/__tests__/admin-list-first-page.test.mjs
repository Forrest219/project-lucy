import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DECODED_BODY_LIMIT,
  checkConfig,
  deriveTruncationVisible,
  directOpenTimingFromEntries,
  fullSetTotalFromPayload,
  judgeBrowserMeta,
  judgeDirectOpenTiming,
  judgeFirstPage,
  judgeMcpInquiry,
  judgeOpsSteps,
  judgeRowPolicyOpen,
  judgeRun,
  judgeSearchBeyondFirstPage,
  judgeSidebarEntry,
  judgeSplitTimings,
  optionCarriesPerTableGrants,
  pickSearchTarget,
  privateTokenFile,
  probeMcpInquiry,
  rowsFromPayload,
  sidebarTimingFromEntries
} from "../admin-list-first-page.mjs";

const clone = (v) => JSON.parse(JSON.stringify(v));
const codes = (findings, code) => findings.filter((f) => f.code === code);

const META = { viewport: { width: 1920, height: 1080 }, headed: true, browserVersion: "Chrome 140" };
const AGENTS_OK = {
  path: "/admin/agents", rows: 50, pageRows: 50, decodedBodySize: 60_000,
  summaryTotal: 500, expectedFullTotal: 500, browserReadyMs: 900, apiDurationMs: 300
};
const TOKENS_OK = { ...AGENTS_OK, path: "/admin/tokens", summaryTotal: 1500, expectedFullTotal: 1500 };
const ROLES_OK = { ...AGENTS_OK, path: "/admin/roles", summaryTotal: 200, expectedFullTotal: 200 };
const GOOD_RUN = () => ({
  schema: "alp-receipts/1",
  meta: clone(META),
  receipts: {
    agents: clone(AGENTS_OK),
    agentsFullTotal: 500,
    tokens: clone(TOKENS_OK),
    tokensFullTotal: 1500,
    roles: clone(ROLES_OK),
    rolesFullTotal: 200,
    search: { hitName: "agent-055", defaultOrderIndex: 55, detailEntered: true },
    rowPolicy: { tableListRequests: 1, optionRequests: 1, optionPerTableGrants: false, tableListRows: 50 },
    opsSteps: { rows: 50, contentEncoding: "gzip", clientAcceptsGzip: true, truncationReasonVisible: true },
    directOpen: { listRequestStartMs: 100, routeScriptEndMs: 300, listUrlCountBeforePaint: 1 },
    sidebarEntries: LIST_PATHS_FIXTURE(),
    mcpInquiry: { authorized: true, success: true, detailEntriesAvailable: true }
  }
});
function LIST_PATHS_FIXTURE() {
  return ["/admin/agents", "/admin/tokens", "/admin/roles", "/admin/row-policies", "/admin/ops-steps"]
    .map((page, i) => ({ page, clickMs: 1000 + i, listRequestStartMs: 1000 + i, routeScriptEndMs: 1400 + i }));
}

test("good run: PASS with all cases green", () => {
  const res = judgeRun(GOOD_RUN());
  assert.equal(res.verdict, "PASS", JSON.stringify(res.findings));
  assert.deepEqual(res.perCase, {
    "ALP-01": "PASS", "ALP-02": "PASS", "ALP-03": "PASS", "ALP-04": "PASS",
    "ALP-05": "PASS", "ALP-06": "PASS", "ALP-07": "PASS", "ALP-08": "PASS"
  });
});

test("no receipts at all: BLOCKED", () => {
  const res = judgeRun({ meta: clone(META), receipts: {} });
  assert.equal(res.verdict, "BLOCKED");
  assert.ok(res.findings.every((f) => f.severity === "blocked"));
});

test("ALP-01: 51 rows fails; 64KiB boundary enforced", () => {
  const r = clone(AGENTS_OK);
  r.rows = 51;
  assert.ok(codes(judgeFirstPage(r, 500), "first_page_rows_exceeded").length === 1);
  r.decodedBodySize = DECODED_BODY_LIMIT + 1;
  assert.ok(codes(judgeFirstPage(r, 500), "decoded_body_exceeded").length === 1);
  r.rows = 50;
  r.decodedBodySize = DECODED_BODY_LIMIT;
  assert.deepEqual(judgeFirstPage(r, 500), []);
});

test("ALP-01: summary below full-set total (paged sum) fails", () => {
  const r = clone(AGENTS_OK);
  r.summaryTotal = 50;
  const f = judgeFirstPage(r, 500);
  assert.ok(codes(f, "summary_not_fullset").length === 1);
});

test("ALP-01: frontend draws more than 50 rows fails", () => {
  const r = clone(AGENTS_OK);
  r.pageRows = 500;
  assert.ok(codes(judgeFirstPage(r, 500), "frontend_rows_exceeded").length === 1);
});

test("ALP-01: browser and api timings must be split", () => {
  const r = clone(AGENTS_OK);
  delete r.browserReadyMs;
  assert.ok(judgeFirstPage(r, 500).some((f) => f.field === "browserReadyMs"));
});

test("ALP-02: hit inside first page fails; hit beyond 50 with detail passes", () => {
  assert.ok(codes(judgeSearchBeyondFirstPage({ hitName: "a", defaultOrderIndex: 50, detailEntered: true }), "search_hit_inside_first_page").length === 1);
  assert.deepEqual(judgeSearchBeyondFirstPage({ hitName: "a", defaultOrderIndex: 51, detailEntered: true }), []);
  assert.ok(codes(judgeSearchBeyondFirstPage({ hitName: "a", defaultOrderIndex: 80, detailEntered: false }), "search_detail_not_entered").length === 1);
  assert.ok(codes(judgeSearchBeyondFirstPage({ hitName: "a", defaultOrderIndex: 80 }), "missing_evidence").length === 1);
});

test("ALP-03: token and role judged independently", () => {
  const res = judgeRun({ ...GOOD_RUN(), receipts: { ...GOOD_RUN().receipts, tokens: { ...TOKENS_OK, rows: 51 } } });
  assert.equal(res.perCase["ALP-03"], "FAIL");
  assert.equal(res.perCase["ALP-01"], "PASS");
});

test("ALP-04: second full-table fetch or per-table grants in options fail", () => {
  const base = { tableListRequests: 1, optionRequests: 1, optionPerTableGrants: false, tableListRows: 50 };
  assert.deepEqual(judgeRowPolicyOpen(base), []);
  assert.ok(codes(judgeRowPolicyOpen({ ...base, tableListRequests: 2 }), "table_list_not_once").length === 1);
  assert.ok(codes(judgeRowPolicyOpen({ ...base, optionRequests: 2 }), "option_requests_not_once").length === 1);
  assert.ok(codes(judgeRowPolicyOpen({ ...base, optionPerTableGrants: true }), "option_carries_per_table_grants").length === 1);
  assert.ok(codes(judgeRowPolicyOpen({ ...base, tableListRows: 51 }), "table_list_rows_exceeded").length === 1);
});

test("ALP-05: uncompressed body with gzip client fails; truncation reason required", () => {
  const base = { rows: 50, contentEncoding: "gzip", clientAcceptsGzip: true, truncationReasonVisible: true };
  assert.deepEqual(judgeOpsSteps(base), []);
  assert.ok(codes(judgeOpsSteps({ ...base, contentEncoding: null }), "response_not_compressed").length === 1);
  assert.ok(codes(judgeOpsSteps({ ...base, rows: 51 }), "ops_steps_rows_exceeded").length === 1);
  const noTrunc = judgeOpsSteps({ ...base, truncationReasonVisible: undefined });
  assert.ok(noTrunc.some((f) => f.code === "missing_evidence" && f.field === "truncationReasonVisible"));
});

test("ALP-06: list request after route script end, or duplicate URL before paint, fails", () => {
  const base = { listRequestStartMs: 100, routeScriptEndMs: 300, listUrlCountBeforePaint: 1 };
  assert.deepEqual(judgeDirectOpenTiming(base), []);
  assert.ok(codes(judgeDirectOpenTiming({ ...base, listRequestStartMs: 400 }), "list_request_late_vs_route_script").length === 1);
  assert.ok(codes(judgeDirectOpenTiming({ ...base, listUrlCountBeforePaint: 2 }), "duplicate_list_request_before_paint").length === 1);
});

test("ALP-07: non-parallel sidebar entry fails; missing page is blocked", () => {
  const entries = LIST_PATHS_FIXTURE();
  assert.deepEqual(judgeSidebarEntry(entries), []);
  entries[2].listRequestStartMs = 2000;
  const f = judgeSidebarEntry(entries);
  assert.ok(codes(f, "sidebar_list_request_not_parallel").length === 1);
  assert.equal(f[0].page, "/admin/roles");
  const short = entries.slice(0, 4);
  const missing = judgeSidebarEntry(short);
  assert.ok(missing.some((x) => x.case === "ALP-07:/admin/ops-steps" && x.code === "missing_evidence"));
});

test("ALP-08: unauthorized or failed inquiry fails", () => {
  const base = { authorized: true, success: true, detailEntriesAvailable: true };
  assert.deepEqual(judgeMcpInquiry(base), []);
  assert.ok(codes(judgeMcpInquiry({ ...base, authorized: false }), "mcp_inquiry_not_authorized").length === 1);
  assert.ok(codes(judgeMcpInquiry({ ...base, success: false }), "mcp_inquiry_failed").length === 1);
  assert.ok(codes(judgeMcpInquiry({ ...base, detailEntriesAvailable: false }), "missing_evidence").length === 1);
});

test("WebUI meta: headless or wrong viewport fails; interface-only runs cannot pass", () => {
  assert.deepEqual(judgeBrowserMeta(META), []);
  assert.ok(codes(judgeBrowserMeta({ ...META, headed: false }), "browser_not_headed").length === 1);
  assert.ok(codes(judgeBrowserMeta({ ...META, viewport: { width: 800, height: 600 } }), "viewport_not_1920_1080").length === 1);
  assert.ok(judgeBrowserMeta(null).some((f) => f.code === "missing_evidence"));
});

test("judgeRun: fail beats blocked; verdict gate from receipts file is exercised", () => {
  const run = GOOD_RUN();
  run.receipts.directOpen.listUrlCountBeforePaint = 2;
  run.receipts.opsSteps = null;
  const res = judgeRun(run);
  assert.equal(res.verdict, "FAIL");
  assert.equal(res.perCase["ALP-06"], "FAIL");
  assert.equal(res.perCase["ALP-05"], "BLOCKED");
});

test("dry-run config check: missing token and scale marker are reported; existing files pass", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "alp-dryrun-"));
  try {
    const tokenFile = path.join(tmp, "token.json");
    const markerFile = path.join(tmp, ".lucy-scale-seed");
    writeFileSync(tokenFile, "{}");
    writeFileSync(markerFile, "profile=scale\n");
    assert.deepEqual(checkConfig({ baseUrl: "http://127.0.0.1:5174", tokenFile, scaleMarkerFile: markerFile }), { ok: true, missing: [] });
    const res = checkConfig({ baseUrl: null, tokenFile: path.join(tmp, "nope.json"), scaleMarkerFile: path.join(tmp, "no-marker") });
    assert.equal(res.ok, false);
    assert.equal(res.missing.length, 3);
    assert.ok(res.missing[0].includes("baseUrl"));
    assert.equal(privateTokenFile(tmp), path.resolve(tmp, "../.lucy-secrets/admin-list-first-page-token.json"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------- 采集侧换算函数（fixture 驱动；判定语义在判定器里另行覆盖） ----------

test("rowsFromPayload / fullSetTotalFromPayload: payload shape tolerance", () => {
  const rows = Array.from({ length: 51 }, (_, i) => ({ name: `agent-${i + 1}` }));
  assert.equal(rowsFromPayload({ items: rows, total: 500 }).length, 51);
  assert.equal(rowsFromPayload({ data: { rows } }).length, 51);
  assert.equal(rowsFromPayload(rows).length, 51);
  assert.equal(rowsFromPayload({}), null);
  // keyHint 优先，避免同名响应里的其他数组被误计（REQ-0145 各名单行键不同）。
  assert.equal(rowsFromPayload({ history: [1, 2], items: [1, 2, 3] }, "history").length, 2);
  assert.equal(rowsFromPayload({ agents: rows }, "agents").length, 51);
  assert.equal(rowsFromPayload({ tables: rows }, "tables").length, 51);
  assert.equal(rowsFromPayload({ connections: ["c1"] }, "tables"), null);
  // 全集总数契约行是 page.total（REQ-0145 服务端分页载荷）。
  assert.equal(fullSetTotalFromPayload({ page: { page: 1, pageSize: 50, total: 500 } }), 500);
  assert.equal(fullSetTotalFromPayload({ items: [], total: 500 }), 500);
  assert.equal(fullSetTotalFromPayload({ data: { summary: { total: 42 } } }), 42);
  assert.equal(fullSetTotalFromPayload({}), null);
});

test("directOpenTimingFromEntries: converts raw resource entries to contract fields", () => {
  const entries = [
    { path: "/_app/route-agents.js", startTime: 50, responseStart: 60, duration: 120, initiatorType: "script" },
    { path: "/api/admin/agents?page=1&pageSize=50", startTime: 80, responseStart: 200, duration: 300, initiatorType: "fetch" },
    { path: "/api/admin/agents?page=1&pageSize=50", startTime: 900, responseStart: 910, duration: 50, initiatorType: "fetch" }
  ];
  const t = directOpenTimingFromEntries(entries, "agents");
  assert.deepEqual(t, { listRequestStartMs: 80, routeScriptEndMs: 170, listUrlCountBeforePaint: 1 });
  assert.deepEqual(judgeDirectOpenTiming(t), []);
  // 绘制窗口取到第二次请求响应之内时，首屏前同 URL 出现两次 → duplicate 判 FAIL。
  const late = directOpenTimingFromEntries(entries, "agents", 905);
  assert.equal(late.listUrlCountBeforePaint, 2);
  assert.ok(codes(judgeDirectOpenTiming(late), "duplicate_list_request_before_paint").length === 1);
  assert.deepEqual(directOpenTimingFromEntries([], "agents"), null);
});

test("sidebarTimingFromEntries: click, list start and script end in one receipt", () => {
  const entries = [
    { path: "/api/admin/roles?page=1", startTime: 60, responseStart: 100, duration: 200, initiatorType: "fetch" },
    { path: "/_app/route-roles.js", startTime: 10, responseStart: 20, duration: 90, initiatorType: "script" }
  ];
  const r = sidebarTimingFromEntries(55, entries, "roles");
  assert.deepEqual(r, { page: "/admin/roles", clickMs: 55, listRequestStartMs: 60, routeScriptEndMs: 100 });
  assert.deepEqual(judgeSidebarEntry(LIST_PATHS_FIXTURE()), []);
  // 无任何名单 entry（例如只有非 /api 资源）时返回 null。
  assert.equal(sidebarTimingFromEntries(55, entries.filter((e) => !e.path.startsWith("/api")), "roles"), null);
});

test("optionCarriesPerTableGrants: detects per-table grants in options payload", () => {
  assert.equal(optionCarriesPerTableGrants({ connections: ["c1"], schemas: ["s1"] }), false);
  assert.equal(optionCarriesPerTableGrants({ tableGrants: {} }), true);
  assert.equal(optionCarriesPerTableGrants({ tables: [{ name: "t", rowGrants: [] }] }), true);
  assert.equal(optionCarriesPerTableGrants({ tables: [{ name: "t" }] }), false);
});

test("pickSearchTarget: server-ordered full set picks row 51", () => {
  const rows = Array.from({ length: 80 }, (_, i) => ({ name: `agent-${i + 1}` }));
  assert.deepEqual(pickSearchTarget(rows), { hitName: "agent-51", defaultOrderIndex: 51 });
  assert.equal(pickSearchTarget(rows.slice(0, 50)), null);
});

test("deriveTruncationVisible: payload marker or page text", () => {
  assert.equal(deriveTruncationVisible("已按 2000 行截断", {}), true);
  assert.equal(deriveTruncationVisible("无异常", { data: { truncated: true } }), true);
  assert.equal(deriveTruncationVisible("一切正常", {}), false);
});

test("probeMcpInquiry: authorized success, unauthorized and failure shapes", async () => {
  const okFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), {
        status: 200, headers: { "mcp-session-id": "sid-1" }
      });
    }
    // lucy_query 实际载荷在 structuredContent（content[0].text 只是投影）。
    return new Response(JSON.stringify({
      jsonrpc: "2.0", id: 1,
      result: {
        content: [{ type: "text", text: "projected" }],
        structuredContent: {
          rows: [[1459476]], headers: ["total_sales"],
          answer_verifiability: { sources: [{ connectionId: "demo-mysql" }] }
        }
      }
    }), { status: 200 });
  };
  assert.deepEqual(await probeMcpInquiry({ mcpUrl: "http://x/mcp", token: "t", fetchImpl: okFetch }),
    { authorized: true, success: true, detailEntriesAvailable: true });
  const denyFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === "initialize") return new Response("unauthorized", { status: 401 });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: { rows: [] } } }), { status: 200 });
  };
  const denied = await probeMcpInquiry({ mcpUrl: "http://x/mcp", token: "t", fetchImpl: denyFetch });
  assert.equal(denied.authorized, false);
  assert.ok(codes(judgeMcpInquiry(denied), "mcp_inquiry_not_authorized").length === 1);
  const failFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), {
        status: 200, headers: { "mcp-session-id": "sid-1" }
      });
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: "query failed" } }), { status: 200 });
  };
  const failed = await probeMcpInquiry({ mcpUrl: "http://x/mcp", token: "t", fetchImpl: failFetch });
  assert.equal(failed.authorized, true);
  assert.equal(failed.success, false);
  assert.ok(codes(judgeMcpInquiry(failed), "mcp_inquiry_failed").length === 1);
});

test("receipts produced by collection-side functions pass judgeRun end to end", () => {
  // browser 驱动按 openListPage 形状产出回执；这里用同一换算函数拼一份完整回执。
  const entries = [
    { path: "/_app/route-agents.js", startTime: 50, responseStart: 60, duration: 120, initiatorType: "script" },
    { path: "/api/admin/agents?page=1&pageSize=50", startTime: 80, responseStart: 200, duration: 300, initiatorType: "fetch" }
  ];
  const directOpen = directOpenTimingFromEntries(entries, "agents");
  const listReceipt = (path) => ({
    path, rows: 50, pageRows: 50, decodedBodySize: 60_000, transferSize: 20_000,
    contentEncoding: "gzip", clientAcceptsGzip: true, summaryTotal: 500,
    browserReadyMs: 900, apiDurationMs: 300
  });
  const run = {
    schema: "alp-receipts/1",
    meta: clone(META),
    receipts: {
      agents: listReceipt("/admin/agents"),
      agentsFullTotal: 500,
      tokens: { ...listReceipt("/admin/tokens"), summaryTotal: 1500 },
      tokensFullTotal: 1500,
      roles: { ...listReceipt("/admin/roles"), summaryTotal: 200 },
      rolesFullTotal: 200,
      search: pickSearchTarget(Array.from({ length: 80 }, (_, i) => ({ name: `agent-${i + 1}` }))) instanceof Object
        ? { ...pickSearchTarget(Array.from({ length: 80 }, (_, i) => ({ name: `agent-${i + 1}` }))), detailEntered: true }
        : null,
      rowPolicy: { tableListRequests: 1, optionRequests: 1, optionPerTableGrants: false, tableListRows: 50 },
      opsSteps: { rows: 50, pageRows: 50, contentEncoding: "gzip", clientAcceptsGzip: true, truncationReasonVisible: true, browserReadyMs: 900, apiDurationMs: 300 },
      directOpen,
      sidebarEntries: LIST_PATHS_FIXTURE(),
      mcpInquiry: { authorized: true, success: true, detailEntriesAvailable: true }
    }
  };
  const res = judgeRun(run);
  assert.equal(res.verdict, "PASS", JSON.stringify(res.findings));
});
