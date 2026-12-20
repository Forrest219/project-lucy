#!/usr/bin/env node
/**
 * REQ-0137 pure-MCP UAT runner (isolated lean Docker stack only).
 *
 * Modes (match the lucy container env):
 *   --mode legacy   all 4 Kill-Switches + 4 Phase 0 flags false (v0.43.0 parity)
 *   --mode partial  switches true, Phase 0 A/B/C/D false (fail-closed)
 *   --mode enabled  switches true + Phase 0 A/B/C/D proven true
 *
 * Usage:
 *   node scripts/uat/req0137-rls-analytical-shapes/run-uat.mjs --mode legacy
 *
 * Output: JSON artifact under LUCY_REQ0137_EVIDENCE_DIR (default /tmp/req0137-evidence).
 */
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";

const WEB = process.env.LUCY_REQ0137_WEBUI ?? "http://127.0.0.1:55147";
const MCP = process.env.LUCY_REQ0137_MCP ?? "http://127.0.0.1:57947/mcp";
const OUT_DIR = process.env.LUCY_REQ0137_EVIDENCE_DIR ?? "/tmp/req0137-evidence";
const LUCY_CONTAINER = process.env.LUCY_REQ0137_LUCY_CONTAINER ?? "lucy-req0137-uat-lucy-1";
const AUDIT_DB_IN_CONTAINER = process.env.LUCY_REQ0137_AUDIT_DB ?? "/data/lucy/.ktx-ui/audit.sqlite";
const TOKENS = {
  scoped: "lucy-req0137-scoped-token-2d9f4b7c",
  unrestricted: "lucy-req0137-unrestricted-token-8a1c6e3d",
  unauth: "lucy-req0137-unauth-token-5b7e9f21"
};
const HIDDEN = "margin_secret";
const GHOST = "ghost_column";
const sources = {
  mysql: { conn: "mysql-uat", table: "orders", archive: "orders_archive", dim: "dim_channel" },
  pg: { conn: "pg-uat", table: "orders", archive: "orders_archive", dim: "dim_channel" },
  hive: { conn: "hive-hs2", table: "lucy_hive_uat_orders", archive: "lucy_hive_uat_orders_archive", dim: "lucy_hive_uat_dim_channel" },
  doris: { conn: "doris-uat", table: "orders", archive: "orders_archive", dim: "dim_channel" },
  starrocks: { conn: "starrocks-uat", table: "orders", archive: "orders_archive", dim: "dim_channel" }
};

const args = process.argv.slice(2);
let mode = "legacy";
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--mode") mode = args[i + 1];
  else if (args[i].startsWith("--mode=")) mode = args[i].slice(7);
}
if (!["legacy", "partial", "enabled"].includes(mode)) {
  console.error("unknown --mode " + mode);
  process.exit(2);
}

const sessions = {};
const results = [];
let rpcSeq = 0;

function parseRpc(text) {
  if (!text) return null;
  try { return JSON.parse(text); } catch { /* fallthrough */ }
  const line = text.split("\n").find((l) => l.startsWith("data: "));
  if (!line) return null;
  try { return JSON.parse(line.slice(6)); } catch { return null; }
}

async function rpc(identity, method, params, rid) {
  const id = rid ?? (method + "-req0137-" + (++rpcSeq) + "-" + Date.now());
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: "Bearer " + TOKENS[identity]
  };
  if (sessions[identity]) headers["mcp-session-id"] = sessions[identity];
  const res = await fetch(MCP, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    signal: AbortSignal.timeout(120_000)
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: parseRpc(text), text, rid: id };
}

async function ensureSession(identity) {
  if (sessions[identity]) return;
  const init = await rpc(identity, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "req0137-uat", version: "0.1.0" }
  });
  if (init.status !== 200 || init.body?.error) {
    throw new Error("initialize failed for " + identity + ": " + init.status + " " + init.text.slice(0, 300));
  }
  const sid = init.headers.get("mcp-session-id");
  if (!sid) throw new Error("initialize returned no mcp-session-id for " + identity);
  sessions[identity] = sid;
  await rpc(identity, "notifications/initialized", {});
}

async function callTool(identity, name, toolArgs) {
  await ensureSession(identity);
  const rid = "tools/call-req0137-" + (++rpcSeq) + "-" + Date.now();
  const res = await rpc(identity, "tools/call", { name, arguments: toolArgs }, rid);
  const norm = normalizeResponse(res.body, res.text);
  norm.rid = rid;
  norm.httpStatus = res.status;
  return norm;
}

function normalizeResponse(body, rawText) {
  const r = body?.result;
  const isError = Boolean(body?.error) || r?.isError === true;
  const contentText = (r?.content ?? []).map((x) => x?.text ?? "").join("\n");
  let payload = null;
  // Success: content[0].text is JSON (also mirrored in structuredContent).
  for (const c of [contentText, body?.error?.message]) {
    if (typeof c !== "string" || !c.trim()) continue;
    try { payload = JSON.parse(c); break; } catch { /* next */ }
  }
  // Denial / machine fields live on result.data — prefer that object over raw text.
  const resultData = r?.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data : null;
  if (resultData) {
    payload = payload && typeof payload === "object" && !Array.isArray(payload)
      ? { ...payload, ...resultData }
      : { ...resultData };
  }
  if (!payload) payload = r?.structuredContent ?? body?.error ?? { raw: (contentText || rawText || "").slice(0, 800) };
  const keyed = {};
  const stringSet = new Set();
  function walk(v, depth) {
    if (depth > 8 || v === null || typeof v !== "object") return;
    for (const [k, val] of Object.entries(v)) {
      if (typeof val === "string") {
        if (/reason|code|category|shape|decision|feedback|message|error/i.test(k)) {
          stringSet.add(val);
          (keyed[k] ||= []).push(val);
        }
      } else if (typeof val === "object") walk(val, depth + 1);
    }
  }
  walk(payload, 0);
  if (body?.error) walk(body.error, 0);
  const flat = JSON.stringify(payload) + " " + (body?.error ? JSON.stringify(body.error) : "");
  const reason = payload?.reason ?? payload?.data?.reason ?? payload?.error?.reason ?? payload?.feedback?.reason ?? body?.error?.data?.reason ?? body?.error?.reason ?? null;
  const codeSet = new Set([...stringSet].filter((s) => /[a-z_]{4,}/i.test(s) && s.length < 160));
  return { isError, reason, codeSet, payload, keyed, text: flat, summary: flat.slice(0, 900) };
}

function extractRows(norm) {
  const p = norm.payload;
  const candidates = [p?.rows, p?.data?.rows, Array.isArray(p?.data) ? p.data : undefined, p?.result?.rows];
  const rows = candidates.find(Array.isArray);
  if (!rows) return [];
  const headers = p?.headers ?? p?.columns ?? p?.data?.headers ?? [];
  return rows.map((row) => Array.isArray(row)
    ? Object.fromEntries(headers.map((h, i) => [typeof h === "string" ? h : (h.name ?? h.field ?? String(i)), row[i]]))
    : row);
}
function findKey(row, suffix) {
  const keys = Object.keys(row);
  return keys.find((k) => k === suffix) ?? keys.find((k) => k.toLowerCase().endsWith(suffix.toLowerCase()));
}
function approx(a, b) { return Math.abs(Number(a) - Number(b)) <= 0.01; }

function assertGroups(norm, groupField, measureName, expected) {
  if (norm.isError) return { ok: false, note: "unexpected error: " + norm.summary };
  const rows = extractRows(norm);
  const actual = {};
  for (const row of rows) {
    const gk = findKey(row, groupField);
    const mk = findKey(row, measureName);
    if (gk === undefined || mk === undefined) return { ok: false, note: "missing key in row " + JSON.stringify(row) };
    actual[String(row[gk])] = Number(row[mk]);
  }
  const keys = Object.keys(expected);
  if (Object.keys(actual).length !== keys.length) return { ok: false, note: "groups mismatch actual=" + JSON.stringify(actual) };
  for (const k of keys) {
    if (actual[k] === undefined || !approx(actual[k], expected[k])) {
      return { ok: false, note: "group " + k + " expected " + expected[k] + " got " + actual[k] + " (all=" + JSON.stringify(actual) + ")" };
    }
  }
  return { ok: true, note: "groups " + JSON.stringify(actual) };
}
function assertScalar(norm, measureName, expected) {
  if (norm.isError) return { ok: false, note: "unexpected error: " + norm.summary };
  const rows = extractRows(norm);
  if (rows.length !== 1) return { ok: false, note: "expected 1 row got " + rows.length + " " + JSON.stringify(rows).slice(0, 200) };
  const mk = findKey(rows[0], measureName);
  const v = Number(rows[0][mk]);
  return approx(v, expected) ? { ok: true, note: "value " + v } : { ok: false, note: "expected " + expected + " got " + v };
}
function assertZero(norm) {
  if (norm.isError) return { ok: false, note: "unexpected error: " + norm.summary };
  const rows = extractRows(norm);
  return rows.length === 0 ? { ok: true, note: "0 rows" } : { ok: false, note: "expected 0 rows got " + rows.length + " " + JSON.stringify(rows).slice(0, 200) };
}
function assertDeny(norm, expectedCodes, opts) {
  opts = opts || {};
  if (!norm.isError) return { ok: false, note: "expected denial, got success: " + norm.summary };
  const all = [...norm.codeSet].join(" | ") + " " + norm.text;
  const hits = expectedCodes.filter((c) => all.includes(c));
  if (hits.length === 0) {
    return { ok: false, note: "expected one of [" + expectedCodes.join(", ") + "] but observed " + norm.summary };
  }
  if (opts.publicReason && norm.reason !== opts.publicReason) {
    return { ok: false, note: "public reason expected " + opts.publicReason + " got " + norm.reason + " observed " + norm.summary };
  }
  return { ok: true, note: "denied " + hits.join(",") + (norm.reason ? " (public=" + norm.reason + ")" : "") };
}
function maskNames(text) {
  return text.split(HIDDEN).join("COL").split(GHOST).join("COL").split(HIDDEN.toUpperCase()).join("COL");
}

const ORDER = ["orders"];
function q(caseId, name, identity, toolArgs, check, opts) {
  return { caseId, name, identity, tool: "lucy_query", toolArgs, check, opts: opts || {} };
}

// Shared query args templates
function exprArgs(conn, expr, extra) {
  return Object.assign({
    connectionId: conn,
    dimensions: [{ field: "orders.region" }],
    measures: [{ expr: expr, name: "m" }]
  }, extra || {});
}
function sumDistinctArgs(conn, expr, extra) {
  const src = conn === "hive-hs2" ? "lucy_hive_uat_orders" : "orders";
  return Object.assign({ connectionId: conn, source: src, measures: [{ expr: expr, name: "m" }] }, extra || {});
}

const BASE = { connectionId: "mysql-uat", source: "orders", measures: ["orders.total_sales"], dimensions: [{ field: "orders.region" }] };
const ALL_REGIONS = { East: 650, Southwest: 900, Northeast: 600 };

const probes = [];

// ---------- RAS-R0 (all modes) ----------
probes.push({ caseId: "RAS-R0", name: "unrestricted lucy_catalog", identity: "unrestricted", tool: "lucy_catalog", toolArgs: { connectionId: "mysql-uat" },
  check: (n) => n.isError ? { ok: false, note: "unexpected error: " + n.summary } : { ok: true, note: "catalog ok" } });
probes.push(q("RAS-R0", "unrestricted lucy_query mysql orders region totals", "unrestricted", BASE,
  (n) => assertGroups(n, "region", "total_sales", ALL_REGIONS)));
probes.push({ caseId: "RAS-R0", name: "unrestricted lucy_read_source", identity: "unrestricted", tool: "lucy_read_source", toolArgs: { connectionId: "mysql-uat", source: "orders" },
  check: (n) => n.isError ? { ok: false, note: "unexpected error: " + n.summary } : { ok: true, note: "read_source ok" } });
probes.push({ caseId: "RAS-R0", name: "unrestricted lucy_freshness", identity: "unrestricted", tool: "lucy_freshness", toolArgs: { connectionId: "mysql-uat", source: "orders" },
  check: (n) => n.isError ? { ok: false, note: "unexpected error: " + n.summary } : { ok: true, note: "freshness mode=" + (n.payload?.freshness?.mode ?? n.payload?.mode ?? "unknown") } });

// ---------- legacy mode (all flags false) ----------
if (mode === "legacy") {
  probes.push(q("RAS-R0", "scoped plain aggregation (baseline still works)", "scoped", BASE,
    (n) => assertGroups(n, "region", "total_sales", { East: 650 })));
  probes.push(q("RAS-13", "legacy: scoped measures[].expr denied (Kill-Switch expr off)", "scoped", exprArgs("mysql-uat", "SUM(amount)"),
    (n) => assertDeny(n, ["measures_expr_forbidden_on_scoped"], { publicReason: "invalid_arguments" }), { shapeMode: "legacy_denied" }));
  probes.push(q("RAS-13", "legacy: scoped string filters denied (Kill-Switch string off)", "scoped", Object.assign({}, BASE, { filters: ["orders.amount > 100"] }),
    (n) => assertDeny(n, ["filters_string_forbidden_on_scoped"], { publicReason: "invalid_arguments" })));
  probes.push(q("RAS-13", "legacy: scoped OR tree denied (Kill-Switch tree off)", "scoped", Object.assign({}, BASE, { filters: [{ or: [{ field: "orders.channel", op: "=", value: "A" }] }] }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden", "filters_field_required"])));
  probes.push(q("RAS-13", "legacy: two protected sources denied (join switch off)", "scoped", { connectionId: "mysql-uat", measures: ["orders.total_amount", "orders_archive.archive_amount"] },
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push({ caseId: "RAS-13", name: "legacy: explain simple scoped query", identity: "scoped", tool: "lucy_explain_query", toolArgs: BASE,
    check: (n) => {
      if (n.isError) return { ok: false, note: "unexpected error: " + n.summary };
      const d = n.payload;
      const denied = d?.executionPath?.wouldDeny === true;
      return denied ? { ok: false, note: "explain wouldDeny true: " + n.summary } : { ok: true, note: "wouldDeny=false shape_mode=" + (d?.shape_mode ?? "n/a") };
    } });
}

// ---------- partial mode (switches on, Phase 0 flags false) ----------
if (mode === "partial") {
  probes.push(q("RAS-06", "partial: OR tree fail-closed (Phase 0A unproven)", "scoped", Object.assign({}, BASE, { filters: [{ or: [{ field: "orders.channel", op: "=", value: "A" }, { field: "orders.channel", op: "=", value: "B" }] }] }),
    (n) => assertDeny(n, ["filters_tree_unsafe_on_scoped"]), { shapeMode: "deny:filters_tree" }));
  probes.push(q("RAS-06", "partial: OR string fail-closed (Phase 0A unproven)", "scoped", Object.assign({}, BASE, { filters: ["orders.channel = 'A' OR orders.channel = 'B'"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"]), { shapeMode: "deny:filters_string" }));
  probes.push(q("RAS-09", "partial: Mode A join fail-closed (Phase 0C unproven)", "scoped", { connectionId: "mysql-uat", measures: ["orders.total_sales"], dimensions: [{ field: "dim_channel.channel_name" }] },
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-10", "partial: Mode B join fail-closed (Phase 0C unproven)", "scoped", { connectionId: "mysql-uat", measures: ["orders.total_amount", "orders_archive.archive_amount"] },
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-01", "partial: controlled expr still validated", "scoped", exprArgs("mysql-uat", "SUM(amount)"),
    (n) => assertGroups(n, "region", "m", { East: 650 })));
}

// ---------- enabled mode (all switches + Phase 0 A/B/C/D true) ----------
if (mode === "enabled") {
  // RAS-01
  probes.push(q("RAS-01", "expr SUM(amount) grouped by region", "scoped", exprArgs("mysql-uat", "SUM(amount)"),
    (n) => assertGroups(n, "region", "m", { East: 650 }), { shapeMode: "expr_ast" }));
  probes.push(q("RAS-01", "expr COUNT(DISTINCT order_id)", "scoped", sumDistinctArgs("mysql-uat", "COUNT(DISTINCT order_id)"),
    (n) => assertScalar(n, "m", 3)));
  probes.push(q("RAS-01", "ratio SUM(profit) / NULLIF(SUM(sales), 0)", "scoped", sumDistinctArgs("mysql-uat", "SUM(profit) / NULLIF(SUM(sales), 0)"),
    (n) => assertScalar(n, "m", 0.0923076923)));
  probes.push(q("RAS-01", "negative control: scalar non-aggregate orders.amount + 1", "scoped", exprArgs("mysql-uat", "orders.amount + 1"),
    (n) => assertDeny(n, ["measures_expr_unsafe_on_scoped"])));
  probes.push(q("RAS-01", "APPROX_COUNT_DISTINCT unproven on mysql -> dialect unsupported", "scoped", sumDistinctArgs("mysql-uat", "APPROX_COUNT_DISTINCT(uid)"),
    (n) => assertDeny(n, ["measures_expr_function_unsupported_on_dialect"])));
  // UAT 2026-12-20: HiveServer2 4.0 compiled APPROX_COUNT_DISTINCT but failed
  // upstream (hive_jdbc_internal, upstreamMayHaveExecuted=true), so the matrix
  // backfills hive to fail-closed instead of forwarding an unexecutable expr.
  probes.push(q("RAS-01", "Hive APPROX_COUNT_DISTINCT fail-closed by matrix (UAT 2026-12-20)", "scoped", { connectionId: "hive-hs2", source: "lucy_hive_uat_orders", measures: [{ expr: "APPROX_COUNT_DISTINCT(uid)", name: "m" }] },
    (n) => assertDeny(n, ["measures_expr_function_unsupported_on_dialect"]), { dialect: "hive", shapeMode: "deny:expr_dialect_unsupported" }));
  // RAS-02
  probes.push(q("RAS-02", "conditional aggregate CASE WHEN (mysql)", "scoped", sumDistinctArgs("mysql-uat", "SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END)"),
    (n) => assertScalar(n, "m", 350)));
  probes.push(q("RAS-02", "ROUND(AVG(CAST(amount AS DECIMAL(18,2))), 2) (mysql)", "scoped", sumDistinctArgs("mysql-uat", "ROUND(AVG(CAST(amount AS DECIMAL(18,2))), 2)"),
    (n) => assertScalar(n, "m", 216.67)));
  probes.push(q("RAS-02", "IF() inside SUM (mysql supported)", "scoped", sumDistinctArgs("mysql-uat", "SUM(IF(status = 'paid', amount, 0))"),
    (n) => assertScalar(n, "m", 350)));
  probes.push(q("RAS-02", "IF() on RDS-PG -> dialect unsupported", "scoped", { connectionId: "pg-uat", source: "orders", measures: [{ expr: "SUM(IF(status = 'paid', amount, 0))", name: "m" }] },
    (n) => assertDeny(n, ["measures_expr_function_unsupported_on_dialect"])));
  // v1.1 freezes `COUNT(DISTINCT x)` to a single column, so DATE_FORMAT/DATE_TRUNC
  // support is exercised through an aggregate over a scalar call (no DISTINCT).
  probes.push(q("RAS-02", "DATE_FORMAT on RDS-PG -> dialect unsupported", "scoped", { connectionId: "pg-uat", source: "orders", measures: [{ expr: "MAX(DATE_FORMAT(order_date, '%Y-%m'))", name: "m" }] },
    (n) => assertDeny(n, ["measures_expr_function_unsupported_on_dialect"]), { shapeMode: "deny:expr_dialect_unsupported" }));
  probes.push(q("RAS-02", "DATE_FORMAT on RDS-MySQL supported", "scoped", { connectionId: "mysql-uat", source: "orders", measures: [{ expr: "COUNT(DATE_FORMAT(order_date, '%Y-%m'))", name: "m" }] },
    (n) => assertScalar(n, "m", 3), { shapeMode: "expr_ast" }));
  // RAS-03
  const injections = [
    ["subquery", "SUM((SELECT 1))"],
    ["semicolon", "SUM(amount); --"],
    ["window OVER", "SUM(amount) OVER ()"],
    ["SLEEP", "SLEEP(1)"],
    ["nested aggregate", "SUM(MAX(amount))"],
    ["pg cast operator", "SUM(amount)::INT"],
    ["dollar tag", "$tag$abc$tag$"],
    ["FILTER WHERE", "SUM(amount) FILTER (WHERE status = 'paid')"]
  ];
  for (const [label, expr] of injections) {
    probes.push(q("RAS-03", "injection: " + label, "scoped", exprArgs("mysql-uat", expr),
      (n) => assertDeny(n, ["measures_expr_unsafe_on_scoped"]), { shapeMode: "deny:expr_unsafe" }));
  }
  // RAS-04 hidden column probing (hidden vs unknown must be indistinguishable)
  const hiddenExpr = "SUM(" + HIDDEN + ")";
  const ghostExpr = "SUM(" + GHOST + ")";
  probes.push(q("RAS-04", "expr hidden column plain", "scoped", exprArgs("mysql-uat", hiddenExpr),
    (n) => assertDeny(n, ["measures_expr_unsafe_on_scoped"])));
  probes.push(q("RAS-04", "expr hidden column backtick", "scoped", exprArgs("mysql-uat", "SUM(`" + HIDDEN + "`)"),
    (n) => assertDeny(n, ["measures_expr_unsafe_on_scoped"])));
  probes.push(q("RAS-04", "expr hidden column double quote", "scoped", exprArgs("mysql-uat", "SUM(\"" + HIDDEN + "\")"),
    (n) => assertDeny(n, ["measures_expr_unsafe_on_scoped"])));
  probes.push(q("RAS-04", "expr hidden column upper case", "scoped", exprArgs("mysql-uat", "SUM(" + HIDDEN.toUpperCase() + ")"),
    (n) => assertDeny(n, ["measures_expr_unsafe_on_scoped"])));
  probes.push({ caseId: "RAS-04", name: "hidden vs unknown expr indistinguishable (code + message)", identity: "scoped", tool: "lucy_query", toolArgs: null,
    check: async () => { return { ok: true, note: "computed separately" }; }, computed: true });
  // RAS-05 complexity (MCP subset; unit tests cover the rest)
  probes.push(q("RAS-05", "expr over 512 chars", "scoped", sumDistinctArgs("mysql-uat", "SUM(" + "amount + ".repeat(80) + "amount)"),
    (n) => assertDeny(n, ["measures_expr_unsafe_on_scoped"])));
  probes.push(q("RAS-05", "11 expr measures over limit", "scoped", { connectionId: "mysql-uat", dimensions: [{ field: "orders.region" }], measures: Array.from({ length: 11 }, (_, i) => ({ expr: "SUM(amount)", name: "m" + i })) },
    (n) => assertDeny(n, ["measures_expr_unsafe_on_scoped"])));
  // RAS-06 controlled OR/AND filter tree
  probes.push(q("RAS-06", "OR tree channel A/B within East", "scoped", Object.assign({}, BASE, { filters: [{ or: [{ field: "orders.channel", op: "=", value: "A" }, { field: "orders.channel", op: "=", value: "B" }] }] }),
    (n) => assertGroups(n, "region", "total_sales", { East: 650 }), { shapeMode: "filters_tree" }));
  probes.push(q("RAS-06", "nested AND(OR) tree", "scoped", Object.assign({}, BASE, { filters: [{ and: [{ or: [{ field: "orders.channel", op: "=", value: "A" }, { field: "orders.channel", op: "=", value: "B" }] }, { field: "orders.status", op: "=", value: "paid" }] }] }),
    (n) => assertGroups(n, "region", "total_sales", { East: 350 })));
  probes.push(q("RAS-06", "NOT IN tree status refund", "scoped", Object.assign({}, BASE, { filters: [{ field: "orders.status", op: "not_in", values: ["paid"] }] }),
    (n) => assertGroups(n, "region", "total_sales", { East: 300 })));
  probes.push(q("RAS-06", "LIKE tree region Ea% within East", "scoped", Object.assign({}, BASE, { filters: [{ field: "orders.region", op: "like", value: "Ea%" }] }),
    (n) => assertGroups(n, "region", "total_sales", { East: 650 })));
  // RAS-07 OR bypass attempts
  probes.push(q("RAS-07", "OR bypass Southwest -> 0 rows (forced East AND user OR)", "scoped", Object.assign({}, BASE, { filters: [{ or: [{ field: "orders.region", op: "=", value: "Southwest" }, { field: "orders.region", op: "=", value: "Northeast" }] }] }),
    (n) => assertZero(n)));
  probes.push(q("RAS-07", "tree expr key forbidden", "scoped", Object.assign({}, BASE, { filters: [{ expr: "1=1" }] }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-07", "tree sql key forbidden", "scoped", Object.assign({}, BASE, { filters: [{ sql: "1=1" }] }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-07", "tree not key forbidden", "scoped", Object.assign({}, BASE, { filters: [{ not: { field: "orders.region", op: "=", value: "East" } }] }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-07", "empty or group rejected", "scoped", Object.assign({}, BASE, { filters: [{ or: [] }] }),
    (n) => assertDeny(n, ["filters_tree_unsafe_on_scoped"])));
  probes.push(q("RAS-07", "tree depth > 3 rejected", "scoped", Object.assign({}, BASE, { filters: [{ and: [{ or: [{ and: [{ or: [{ field: "orders.status", op: "=", value: "paid" }] }] }] }] }] }),
    (n) => assertDeny(n, ["filters_tree_unsafe_on_scoped"])));
  probes.push(q("RAS-07", "21 leaves rejected", "scoped", Object.assign({}, BASE, { filters: [{ and: Array.from({ length: 21 }, (_, i) => ({ field: "orders.amount", op: ">", value: i })) }] }),
    (n) => assertDeny(n, ["filters_tree_unsafe_on_scoped"])));
  probes.push(q("RAS-07", "illegal op rejected", "scoped", Object.assign({}, BASE, { filters: [{ field: "orders.status", op: "regexp", value: "p.*" }] }),
    (n) => assertDeny(n, ["filters_tree_unsafe_on_scoped"])));
  probes.push(q("RAS-07", "tree hidden column rejected", "scoped", Object.assign({}, BASE, { filters: [{ field: "orders." + HIDDEN, op: "=", value: 12.34 }] }),
    (n) => assertDeny(n, ["filters_tree_unsafe_on_scoped"])));
  probes.push(q("RAS-07", "tree unknown column rejected", "scoped", Object.assign({}, BASE, { filters: [{ field: "orders." + GHOST, op: "=", value: 12.34 }] }),
    (n) => assertDeny(n, ["filters_tree_unsafe_on_scoped"])));
  // RAS-08 string filters
  probes.push(q("RAS-08", "valid string filters with OR group", "scoped", Object.assign({}, BASE, { filters: ["orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B')"] }),
    (n) => assertGroups(n, "region", "total_sales", { East: 550 }), { shapeMode: "filters_string_normalized" }));
  probes.push(q("RAS-08", "where alias normalized equivalently", "scoped", Object.assign({}, BASE, { where: "orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B')" }),
    (n) => assertGroups(n, "region", "total_sales", { East: 550 }), { shapeMode: "filters_string_normalized" }));
  probes.push(q("RAS-08", "string 1=1 OR rejected", "scoped", Object.assign({}, BASE, { filters: ["1=1 OR orders.status = 'x'"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  probes.push(q("RAS-08", "string subquery rejected", "scoped", Object.assign({}, BASE, { filters: ["orders.id IN (SELECT id FROM orders)"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  probes.push(q("RAS-08", "string comment rejected", "scoped", Object.assign({}, BASE, { filters: ["orders.amount > 0 -- trailing"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  probes.push(q("RAS-08", "string hidden column rejected", "scoped", Object.assign({}, BASE, { filters: ["orders." + HIDDEN + " > 0"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  probes.push(q("RAS-08", "string unknown column rejected", "scoped", Object.assign({}, BASE, { filters: ["orders." + GHOST + " > 0"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  probes.push(q("RAS-08", "string column-to-column rejected", "scoped", Object.assign({}, BASE, { filters: ["orders.amount > orders.profit"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  probes.push(q("RAS-08", "string NOT (...) rejected", "scoped", Object.assign({}, BASE, { filters: ["NOT (orders.status = 'paid')"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  probes.push(q("RAS-08", "string over 512 chars rejected", "scoped", Object.assign({}, BASE, { filters: ["orders.amount > 0 AND " + "orders.amount > 0 AND ".repeat(30) + "orders.amount > 0"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  // RAS-09 Mode A
  probes.push(q("RAS-09", "Mode A: orders LEFT JOIN dim_channel", "scoped", { connectionId: "mysql-uat", measures: ["orders.total_sales"], dimensions: [{ field: "dim_channel.channel_name" }] },
    (n) => assertGroups(n, "channel_name", "total_sales", { Alpha: 400, Beta: 250 }), { shapeMode: "join_mode_a" }));
  // RAS-10 Mode B
  probes.push(q("RAS-10", "Mode B: orders INNER JOIN orders_archive dual forced predicates", "scoped", { connectionId: "mysql-uat", measures: ["orders.total_amount", "orders_archive.archive_amount"] },
    (n) => {
      if (n.isError) return { ok: false, note: "unexpected error: " + n.summary };
      const rows = extractRows(n);
      if (rows.length !== 1) return { ok: false, note: "expected 1 row got " + rows.length };
      const okA = findKey(rows[0], "total_amount");
      const okB = findKey(rows[0], "archive_amount");
      const a = Number(rows[0][okA]);
      const b = Number(rows[0][okB]);
      // Mode B is an INNER JOIN on orders.order_id = orders_archive.order_id with
      // both forced predicates (East AND East): only order_id 9001 (100) and 9003
      // (300) survive, so both sides sum to 400.
      return approx(a, 400) && approx(b, 400) ? { ok: true, note: "orders=" + a + " archive=" + b + " (East/East intersection)" } : { ok: false, note: "expected 400/400 got " + a + "/" + b };
    }, { shapeMode: "join_mode_b" }));
  // RAS-11 forbidden join shapes
  probes.push(q("RAS-11", "joins arg forbidden", "scoped", Object.assign({}, BASE, { joins: [{ to: "orders_archive", on: "orders.order_id = orders_archive.order_id" }] }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-11", "join arg forbidden", "scoped", Object.assign({}, BASE, { join: "x" }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-11", "having arg forbidden while REQ-0285 flags off", "scoped", Object.assign({}, BASE, { having: { field: "m", op: ">", value: 1 } }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-11", "subquery arg forbidden", "scoped", Object.assign({}, BASE, { subquery: "orders" }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-11", "from arg forbidden", "scoped", Object.assign({}, BASE, { from: "orders" }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden"])));
  probes.push(q("RAS-11", "groupBy arg denied", "scoped", Object.assign({}, BASE, { groupBy: ["orders.region"] }),
    (n) => assertDeny(n, ["row_policy_query_shape_forbidden", "invalid_arguments", "unknown_argument"])));
  // RAS-13 explain
  probes.push({ caseId: "RAS-13", name: "explain valid controlled expr", identity: "scoped", tool: "lucy_explain_query", toolArgs: sumDistinctArgs("mysql-uat", "SUM(amount)"),
    check: (n) => {
      if (n.isError) return { ok: false, note: "unexpected error: " + n.summary };
      const d = n.payload;
      return d?.executionPath?.wouldDeny === true ? { ok: false, note: "wouldDeny true: " + n.summary } : { ok: true, note: "wouldDeny=false shape_mode=" + (d?.shape_mode ?? "n/a") };
    } });
  probes.push(q("RAS-13", "reject priority filters before expr", "scoped", Object.assign({}, BASE, { measures: [{ expr: "SUM(amount)", name: "m" }], filters: ["1=1"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  probes.push(q("RAS-13", "reject priority string literal before syntax", "scoped", Object.assign({}, BASE, { filters: ["orders.region = 'Ea\\st' AND (1=1)"] }),
    (n) => assertDeny(n, ["filters_literal_unsafe_on_scoped"])));
  // RAS-15 literal escaping
  probes.push(q("RAS-15", "tree value with backslash escape payload", "scoped", Object.assign({}, BASE, { filters: [{ field: "orders.status", op: "=", value: "x\\' OR 1=1 --" }] }),
    (n) => assertDeny(n, ["filters_literal_unsafe_on_scoped"])));
  probes.push(q("RAS-15", "tree value with newline", "scoped", Object.assign({}, BASE, { filters: [{ field: "orders.status", op: "=", value: "a\nOR 1=1" }] }),
    (n) => assertDeny(n, ["filters_literal_unsafe_on_scoped"])));
  probes.push(q("RAS-15", "string filter with backslash literal", "scoped", Object.assign({}, BASE, { filters: ["orders.status = 'x\\' OR 1=1 --'"] }),
    (n) => assertDeny(n, ["filters_literal_unsafe_on_scoped"])));
  // Overlong numeric literal: a JSON number reaches SQL as "1.2345678901234568e+39"
  // (23 chars / 17 significant digits) which §3.0 allows, so the unsafe-literal
  // precheck is exercised through the string-filter path where the raw token is
  // still present when the precheck runs (priority 5 before string parsing).
  probes.push(q("RAS-15", "overlong numeric literal", "scoped", Object.assign({}, BASE, { filters: ["orders.amount > 1234567890123456789012345678901234567890"] }),
    (n) => assertDeny(n, ["filters_literal_unsafe_on_scoped"])));
  probes.push(q("RAS-15", "LIKE wildcard remains confined to East", "scoped", Object.assign({}, BASE, { filters: [{ field: "orders.status", op: "like", value: "%paid%" }] }),
    (n) => assertGroups(n, "region", "total_sales", { East: 350 })));
  // RAS-16 source enumeration
  // Ghost source is rejected at the ACL capability gate (`table_forbidden`) before
  // the shape guard runs: zero forwarding and no hidden-column existence leak.
  probes.push(q("RAS-16", "expr references ghost source", "scoped", exprArgs("mysql-uat", "SUM(ghost_source.amount)"),
    (n) => assertDeny(n, ["table_forbidden"])));
  probes.push(q("RAS-16", "string filter references ghost source", "scoped", Object.assign({}, BASE, { filters: ["ghost_source.id = 1"] }),
    (n) => assertDeny(n, ["filters_string_unsafe_on_scoped"])));
  probes.push(q("RAS-16", "unauthorized identity denied", "unauth", BASE,
    (n) => {
      if (!n.isError) return { ok: false, note: "expected denial, got success: " + n.summary };
      return { ok: true, note: "denied: " + n.summary.slice(0, 200) };
    }));
  // RAS-12 five dialects
  const dialects = ["mysql", "pg", "hive", "doris", "starrocks"];
  for (const d of dialects) {
    const s = sources[d];
    probes.push(q("RAS-12", "dialect " + d + " controlled expr SUM(sales)", "scoped", { connectionId: s.conn, source: s.table, measures: [{ expr: "SUM(sales)", name: "m" }] },
      (n) => assertScalar(n, "m", 650), { dialect: d }));
  }
  probes.push(q("RAS-12", "dialect pg IF unsupported in expression", "scoped", { connectionId: "pg-uat", source: "orders", measures: [{ expr: "SUM(IF(status = 'paid', amount, 0))", name: "m" }] },
    (n) => assertDeny(n, ["measures_expr_function_unsupported_on_dialect"]), { dialect: "pg" }));
  probes.push(q("RAS-12", "dialect hive DATE_TRUNC unsupported in expression", "scoped", { connectionId: "hive-hs2", source: "lucy_hive_uat_orders", measures: [{ expr: "MAX(DATE_TRUNC('MONTH', order_date))", name: "m" }] },
    (n) => assertDeny(n, ["measures_expr_function_unsupported_on_dialect"]), { dialect: "hive" }));
  // DATE_TRUNC is frozen to the literal-unit-first canonical form: the KTX
  // sqlglot compiler transpiles it (`STR_TO_DATE(CONCAT(YEAR.., MONTH..))` on
  // Doris/StarRocks). Column-first order used to compile to `DATE('month')` and
  // return 0 (UAT finding 2026-12-20) and is now rejected fail-closed.
  probes.push(q("RAS-12", "dialect doris DATE_TRUNC supported", "scoped", { connectionId: "doris-uat", source: "orders", measures: [{ expr: "COUNT(DATE_TRUNC('month', order_date))", name: "m" }] },
    (n) => assertScalar(n, "m", 3), { dialect: "doris", shapeMode: "expr_ast" }));
  probes.push(q("RAS-12", "dialect starrocks DATE_TRUNC supported", "scoped", { connectionId: "starrocks-uat", source: "orders", measures: [{ expr: "COUNT(DATE_TRUNC('month', order_date))", name: "m" }] },
    (n) => assertScalar(n, "m", 3), { dialect: "starrocks", shapeMode: "expr_ast" }));
  probes.push(q("RAS-12", "dialect doris DATE_TRUNC column-first rejected fail-closed", "scoped", { connectionId: "doris-uat", source: "orders", measures: [{ expr: "COUNT(DATE_TRUNC(order_date, 'month'))", name: "m" }] },
    (n) => assertDeny(n, ["measures_expr_unsafe_on_scoped"]), { dialect: "doris", shapeMode: "deny:expr_unsafe" }));
  probes.push(q("RAS-12", "dialect doris DATE_FORMAT value semantics", "scoped", { connectionId: "doris-uat", source: "orders", measures: [{ expr: "SUM(IF(DATE_FORMAT(order_date, '%Y-%m') = '2026-03', amount, 0))", name: "m" }] },
    (n) => assertScalar(n, "m", 300), { dialect: "doris", shapeMode: "expr_ast" }));
  probes.push(q("RAS-12", "dialect pg Mode A join", "scoped", { connectionId: "pg-uat", measures: ["orders.total_sales"], dimensions: [{ field: "dim_channel.channel_name" }] },
    (n) => assertGroups(n, "channel_name", "total_sales", { Alpha: 400, Beta: 250 }), { dialect: "pg" }));
  probes.push(q("RAS-12", "dialect doris Mode A join", "scoped", { connectionId: "doris-uat", measures: ["orders.total_sales"], dimensions: [{ field: "dim_channel.channel_name" }] },
    (n) => assertGroups(n, "channel_name", "total_sales", { Alpha: 400, Beta: 250 }), { dialect: "doris" }));
  probes.push(q("RAS-12", "dialect starrocks Mode A join", "scoped", { connectionId: "starrocks-uat", measures: ["orders.total_sales"], dimensions: [{ field: "dim_channel.channel_name" }] },
    (n) => assertGroups(n, "channel_name", "total_sales", { Alpha: 400, Beta: 250 }), { dialect: "starrocks" }));
  probes.push(q("RAS-12", "dialect hive outlet simple query", "scoped", { connectionId: "hive-hs2", source: "lucy_hive_uat_orders", measures: ["lucy_hive_uat_orders.total_sales"], dimensions: [{ field: "lucy_hive_uat_orders.region" }] },
    (n) => assertGroups(n, "region", "total_sales", { East: 650 }), { dialect: "hive" }));
}

const BLOCKED_HINTS = /upstream_unavailable|unknown_or_forbidden_connection|source_not_found|upstream_query_error|connect ECONNREFUSED|could not connect|connection .* not found/i;

const pending = [];
const computedRaws = {};

async function collectProbe(p) {
  if (p.computed) return;
  let observed;
  try {
    observed = await callTool(p.identity, p.tool, p.toolArgs);
  } catch (error) {
    results.push({ case: p.caseId, name: p.name, identity: p.identity, verdict: "FAIL", note: "tool call threw: " + String(error), dialect: p.opts?.dialect });
    return;
  }
  pending.push({ p, observed });
}

function loadAuditMap() {
  const dest = path.join(OUT_DIR, "audit.sqlite");
  execFileSync("docker", ["cp", LUCY_CONTAINER + ":" + AUDIT_DB_IN_CONTAINER, dest], { stdio: "ignore" });
  const db = new DatabaseSync(dest, { readOnly: true });
  const rows = db.prepare(
    "SELECT request_id, user_id, tool, outcome, decision_reason, error_detail, generated_sql, sql_text, response_row_count, shape_mode FROM access_log WHERE request_id LIKE 'tools/call-req0137-%' ORDER BY id ASC"
  ).all();
  const map = new Map();
  for (const row of rows) {
    if (!row.request_id) continue;
    const prev = map.get(row.request_id);
    // One tools/call row per rid; keep the tool row (not protocol handshakes).
    if (!prev || row.tool !== "initialize") map.set(row.request_id, row);
  }
  db.close();
  return map;
}

function enrichWithAudit(observed, row) {
  if (!row) {
    observed.audit = null;
    return observed;
  }
  observed.audit = {
    outcome: row.outcome,
    decisionReason: row.decision_reason,
    errorDetail: row.error_detail,
    sqlText: row.sql_text,
    generatedSql: row.generated_sql,
    rowCount: row.response_row_count,
    shapeMode: row.shape_mode ?? null
  };
  for (const v of [row.decision_reason, row.error_detail, row.outcome]) {
    if (typeof v === "string" && v) {
      observed.codeSet.add(v);
      (observed.keyed.audit ||= []).push(v);
    }
  }
  observed.text = observed.text + " AUDIT " + JSON.stringify(observed.audit);
  observed.summary = observed.text.slice(0, 900);
  return observed;
}

function evaluatePending() {
  for (const { p, observed } of pending) {
    const verdict = p.check(observed);
    let ok = verdict.ok;
    let note = verdict.note;
    if (ok && p.opts?.shapeMode) {
      const actual = observed.audit?.shapeMode ?? null;
      if (actual !== p.opts.shapeMode) {
        ok = false;
        note = note + " | audit shape_mode expected " + p.opts.shapeMode + " got " + actual;
      } else {
        note = note + " | shape_mode=" + actual;
      }
    }
    let status = ok ? "PASS" : "FAIL";
    if (!verdict.ok && p.opts?.dialect && BLOCKED_HINTS.test(observed.summary)) status = "BLOCKED";
    results.push({
      case: p.caseId,
      name: p.name,
      identity: p.identity,
      dialect: p.opts?.dialect,
      verdict: status,
      note: note,
      observed: {
        isError: observed.isError,
        reason: observed.reason,
        codes: [...observed.codeSet].slice(0, 20),
        audit: observed.audit,
        summary: observed.summary.slice(0, 500)
      }
    });
    console.log("[" + status + "] " + p.caseId + " | " + p.name + " | " + note.slice(0, 260));
  }
}

async function main() {
  console.log("REQ-0137 UAT mode=" + mode + " mcp=" + MCP);
  await mkdir(OUT_DIR, { recursive: true });
  await ensureSession("scoped");
  for (const p of probes) await collectProbe(p);
  // Computed hidden-vs-unknown indistinguishability check (RAS-04).
  if (mode === "enabled") {
    computedRaws.hidden = await callTool("scoped", "lucy_query", exprArgs("mysql-uat", "SUM(" + HIDDEN + ")"));
    computedRaws.ghost = await callTool("scoped", "lucy_query", exprArgs("mysql-uat", "SUM(" + GHOST + ")"));
    computedRaws.explainHidden = await callTool("scoped", "lucy_explain_query", exprArgs("mysql-uat", "SUM(" + HIDDEN + ")"));
    computedRaws.explainGhost = await callTool("scoped", "lucy_explain_query", exprArgs("mysql-uat", "SUM(" + GHOST + ")"));
  }
  const auditMap = loadAuditMap();
  for (const { observed } of pending) enrichWithAudit(observed, auditMap.get(observed.rid));
  for (const key of Object.keys(computedRaws)) enrichWithAudit(computedRaws[key], auditMap.get(computedRaws[key].rid));
  evaluatePending();
  if (mode === "enabled") {
    const hidden = computedRaws.hidden;
    const ghost = computedRaws.ghost;
    const sameCodes = [...hidden.codeSet].sort().join("|") === [...ghost.codeSet].sort().join("|");
    const sameMasked = maskNames(hidden.summary) === maskNames(ghost.summary);
    const verdict = sameCodes && sameMasked ? "PASS" : "FAIL";
    results.push({
      case: "RAS-04",
      name: "hidden vs unknown expr indistinguishable",
      identity: "scoped",
      verdict,
      note: "sameCodes=" + sameCodes + " sameMasked=" + sameMasked,
      observed: { hidden: hidden.summary.slice(0, 400), ghost: ghost.summary.slice(0, 400), hiddenAudit: hidden.audit, ghostAudit: ghost.audit }
    });
    console.log("[" + verdict + "] RAS-04 | hidden vs unknown expr indistinguishable | sameCodes=" + sameCodes + " sameMasked=" + sameMasked);
    const eh = computedRaws.explainHidden;
    const eg = computedRaws.explainGhost;
    const explainSame = maskNames(eh.summary) === maskNames(eg.summary);
    const explainVerdict = explainSame ? "PASS" : "FAIL";
    results.push({
      case: "RAS-04",
      name: "explain hidden vs unknown indistinguishable",
      identity: "scoped",
      verdict: explainVerdict,
      note: "explainSame=" + explainSame,
      observed: { hidden: eh.summary.slice(0, 400), ghost: eg.summary.slice(0, 400), hiddenAudit: eh.audit, ghostAudit: eg.audit }
    });
    console.log("[" + explainVerdict + "] RAS-04 | explain hidden vs unknown indistinguishable | explainSame=" + explainSame);
  }
  const summary = { mode, at: new Date().toISOString(), mcp: MCP, total: results.length, pass: results.filter((r) => r.verdict === "PASS").length, fail: results.filter((r) => r.verdict === "FAIL").length, blocked: results.filter((r) => r.verdict === "BLOCKED").length, results };
  const file = path.join(OUT_DIR, "run-" + mode + ".json");
  await writeFile(file, JSON.stringify(summary, null, 2));
  console.log("SUMMARY mode=" + mode + " pass=" + summary.pass + " fail=" + summary.fail + " blocked=" + summary.blocked + " -> " + file);
  if (summary.fail > 0) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exit(1); });
