/**
 * REQ-0219 UAT-SUITE-LUCY-IO-FULL-RECORD 共用助手（ior-suite-runner.mjs 及其用例模块使用）。
 *
 * 纪律（suite.md「执行与 oracle」）：
 *   - 期望值（字节数、SHA-256、规范 JSON、漏记键、交付终态）一律由本文件的纯函数按 Spec D6／D7／§2.3
 *     从客户端自己发出／收到的内容独立算出，不从 Lucy 审计 API／导出复制。
 *   - 审计库与 security.sqlite 只读打开（docker exec + better-sqlite3 readonly）。
 *   - 夹具缺失记 BLOCKED 并给出稳定原因码；不得改判 PASS。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export const SUITE_ID = "UAT-SUITE-LUCY-IO-FULL-RECORD";
export const AUDIT_DB_PATH = "/data/lucy/.ktx-ui/audit.sqlite";
export const SECURITY_DB_PATH = "/data/lucy/.ktx-ui/security.sqlite";
export const SQLITE_MODULE = "/app/node_modules/better-sqlite3";
/** Spec D7。 */
export const EXEC_ARGS_MAX_BYTES = 64 * 1024;
export const SQL_MAX_BYTES = 256 * 1024;
export const PREVIEW_MAX_BYTES = 4096;
export const REDACTED = "[REDACTED]";
/** Spec D6：只掩码凭据形态的键（独立于产品源码的同义表述）。 */
const CREDENTIAL_KEY_RE =
  /(?:password|passwd|pwd|token|secret|api[-_]?key|authorization|credential|private[-_]?key|client[-_]?secret|access[-_]?key|cookie|bearer|session)|(?:^|[-_])key$/i;

export const IOR12_SKIP_REASON = "委托人指示 optimization-ab 不做";

// ── 状态与判定 ───────────────────────────────────────────────────────────────

export const STATUS = { PASS: "PASS", FAIL: "FAIL", BLOCKED: "BLOCKED", SKIPPED: "SKIPPED" };

/** 子检查：status ∈ PASS|FAIL|BLOCKED|INFO；INFO 不参与判定。 */
export function makeCheck(name, status, detail = {}, reason) {
  return { name, status, ...(reason ? { reason } : {}), detail };
}
export const pass = (name, detail) => makeCheck(name, "PASS", detail);
export const fail = (name, reason, detail) => makeCheck(name, "FAIL", detail, reason);
export const blocked = (name, reason, detail) => makeCheck(name, "BLOCKED", detail, reason);
export const info = (name, detail) => makeCheck(name, "INFO", detail);
export const cond = (name, ok, reason, detail) => (ok ? pass(name, detail) : fail(name, reason, detail));

/** FAIL > BLOCKED > PASS；没有任何可判定检查时 BLOCKED（不得空 PASS）。 */
export function verdictOf(checks) {
  const judged = checks.filter((c) => c.status !== "INFO");
  if (judged.some((c) => c.status === "FAIL")) return STATUS.FAIL;
  if (judged.length === 0 || judged.some((c) => c.status === "BLOCKED")) return STATUS.BLOCKED;
  return STATUS.PASS;
}

export function caseResult(id, checks, extra = {}) {
  const reasons = checks.filter((c) => c.status === "BLOCKED" || c.status === "FAIL").map((c) => ({ check: c.name, status: c.status, reason: c.reason }));
  return { id, status: verdictOf(checks), checks, reasons, ...extra };
}

export const blockedCase = (id, reason, detail = {}) =>
  ({ id, status: STATUS.BLOCKED, checks: [blocked("precondition", reason, detail)], reasons: [{ check: "precondition", status: "BLOCKED", reason }] });

export const skippedCase = (id, reason) =>
  ({ id, status: STATUS.SKIPPED, checks: [], reasons: [{ check: "skipped", status: "SKIPPED", reason }], skippedReason: reason });

/**
 * 整套判定：永不输出裸 PASS。requiredIds 给出时，缺跑任一必做用例即为 SUBSET（不得当整套结论）。
 */
export function suiteVerdict(results, requiredIds) {
  const list = Object.values(results);
  const worst = list.some((r) => r.status === STATUS.FAIL) ? "FAIL"
    : list.some((r) => r.status === STATUS.BLOCKED) ? "BLOCKED"
      : list.some((r) => r.status === STATUS.SKIPPED) ? "SKIPPED" : "PASS";
  const missing = (requiredIds ?? []).filter((id) => !results[id]);
  if (missing.length > 0) return `SUBSET_RUN_${worst}（未跑 ${missing.join("、")}；≠ 整套结论）`;
  if (worst === "FAIL") return "SUITE_FAIL";
  if (worst === "BLOCKED") return "SUITE_BLOCKED";
  if (worst === "SKIPPED") return "SUITE_PASS_EXCEPT_SKIPPED（≠ 整套 PASS）";
  return "SUITE_ALL_REQUIRED_PASS";
}

/** 2026-12-10 委托人缩小范围：只验收普通问数留痕。完整合同仍看整套，这些用例不进入本轮裁决。 */
export const NARROW_REQUIRED = Object.freeze(["IOR-R0", "IOR-01", "IOR-04", "IOR-08", "IOR-10", "IOR-11"]);
/** 延期到 v0.45.0 完整发布再验：超长 SQL、全路径 SQL、不留数、入口故障、在途结算、迁移、性能。 */
export const DEFERRED_UNTIL_045 = Object.freeze(["IOR-02", "IOR-03", "IOR-05", "IOR-06", "IOR-07", "IOR-09", "IOR-12"]);

/**
 * 缩小范围跑次的判定。通过只表示这 6 项在本轮成交，不改整套 FAIL，也不等于 S5。
 */
export function narrowCheckpointVerdict(results) {
  const list = NARROW_REQUIRED.map((id) => results[id]).filter(Boolean);
  const worst = NARROW_REQUIRED.some((id) => !results[id]) ? "MISSING"
    : list.some((r) => r.status === STATUS.FAIL) ? "FAIL"
      : list.some((r) => r.status === STATUS.BLOCKED) ? "BLOCKED"
        : list.some((r) => r.status === STATUS.SKIPPED) ? "SKIPPED" : "PASS";
  const missing = NARROW_REQUIRED.filter((id) => !results[id]);
  if (missing.length > 0) return `NARROW_INCOMPLETE_${worst}（未跑 ${missing.join("、")}；≠ 整套结论）`;
  if (worst === "FAIL") return "NARROW_FAIL（≠ 整套结论）";
  if (worst === "BLOCKED") return "NARROW_BLOCKED（≠ 整套结论）";
  if (worst === "SKIPPED") return "NARROW_SKIPPED（≠ 整套结论）";
  return "NARROW_PASS（普通问数留痕；延期项见 DEFERRED_UNTIL_045；≠ 整套 PASS；≠ S5）";
}

/**
 * D10 窄合同：按表头顺序核对列名；类型为非空字符串，或上游未给类型时 reason 为 type_not_provided。
 * @param {string[]} headers Agent 收到的列名
 * @param {unknown} stored access_log.response_columns_json 原文或已解析值
 */
export function outputColumnRecordMatches(headers, stored) {
  let parsed = stored;
  if (typeof stored === "string") {
    try { parsed = JSON.parse(stored); } catch { return { ok: false, reason: "json_unparseable" }; }
  }
  const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.columns) ? parsed.columns : null);
  if (!list) return { ok: false, reason: "not_column_list" };
  const mismatches = [];
  headers.forEach((name, index) => {
    const col = list[index];
    const typeOk = Boolean(col) && (typeof col.type === "string" && col.type.length > 0 || col.reason === "type_not_provided");
    if (!col || col.name !== name || !typeOk) mismatches.push({ index, want: name, got: col ?? null });
  });
  return { ok: mismatches.length === 0 && list.length >= headers.length, mismatches, storedCount: list.length };
}

// ── 环境 ─────────────────────────────────────────────────────────────────────

export function iorEnv(env = process.env) {
  return {
    webui: env.LUCY_WEBUI || "http://127.0.0.1:55176",
    mcp: env.LUCY_MCP || "http://127.0.0.1:57882/mcp",
    token: env.LUCY_MCP_TOKEN || "lucy-demo-agent-token",
    container: env.UAT_LUCY_CONTAINER || "lucy-demo-lucy-1",
    dbContainer: env.IOR_DB_CONTAINER || "lucy-demo-demo-db-1",
    dbRootPassword: env.IOR_DB_ROOT_PASSWORD || "lucy_demo_root",
    dbSchema: env.IOR_DB_SCHEMA || "dataforai",
    adminId: env.LUCY_ADMIN_ID || "",
    adminPassword: env.LUCY_ADMIN_PASSWORD || "",
    connectionId: env.IOR_CONNECTION_ID || "demo-mysql",
    wideSource: env.IOR_WIDE_SOURCE || "superstore_wide_30d",
    ordersSource: env.IOR_ORDERS_SOURCE || "superstore_orders",
    s1Fallback: env.IOR_S1 || "UAT_IOR_CELL_demo_existing",
    isolatedContainer: env.UAT_IOR_ISOLATED_CONTAINER || env.IOR_ISOLATED_CONTAINER || "",
    isolatedWebui: env.IOR_ISOLATED_WEBUI || "",
    migrationContainer: env.IOR_MIGRATION_CONTAINER || "",
    allowKill: env.IOR_ALLOW_KILL === "1",
    allowRename: env.IOR_ALLOW_TABLE_RENAME === "1",
    s2Routed: env.IOR_S2_ROUTED === "1",
    mockPort: Number(env.IOR_MOCK_PORT || 18991),
    mockHost: env.IOR_MOCK_HOST || "127.0.0.1",
    s2RouteHost: env.IOR_S2_ROUTE_HOST || "host.docker.internal",
    mysqlContainer: env.IOR_MYSQL_CONTAINER || env.IOR_DB_CONTAINER || "lucy-demo-demo-db-1",
    mysqlUser: env.IOR_MYSQL_USER || "root",
    mysqlPassword: env.IOR_MYSQL_PASSWORD ?? env.IOR_DB_ROOT_PASSWORD ?? "lucy_demo_root",
    baseExportHashes: env.IOR_BASE_EXPORT_HASHES || "",
    env
  };
}

export const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");
export const randomTag = (n = 4) => randomBytes(n).toString("hex");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── D6／D7 独立编码 ──────────────────────────────────────────────────────────

/** 键排序规范 JSON；与产品无关的独立实现。 */
export function canonicalJson(value) {
  const norm = (v) => {
    if (v === null || v === undefined || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(norm);
    const out = {};
    for (const key of Object.keys(v).sort()) {
      const next = norm(v[key]);
      if (next !== undefined) out[key] = next;
    }
    return out;
  };
  return JSON.stringify(norm(value)) ?? "null";
}

export function maskCredentials(value) {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(maskCredentials);
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = CREDENTIAL_KEY_RE.test(key) ? REDACTED : maskCredentials(item);
  return out;
}

export function truncateUtf8(text, maxBytes) {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.byteLength <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString("utf8");
}

/** D7 顺序：（规范化由调用方保证）→ 掩码 → 规范 JSON → 字节与 SHA → 上限。 */
export function expectedExecArgs(args, maxBytes = EXEC_ARGS_MAX_BYTES) {
  const canonical = canonicalJson(maskCredentials(args));
  const bytes = Buffer.byteLength(canonical, "utf8");
  const sha256 = sha256Hex(canonical);
  if (bytes <= maxBytes) return { canonical, bytes, sha256, truncated: false, stored: canonical };
  const wrapper = { _lucy_truncated: true, original_bytes: bytes, sha256, preview: truncateUtf8(canonical, PREVIEW_MAX_BYTES) };
  return { canonical, bytes, sha256, truncated: true, stored: canonicalJson(wrapper), wrapper };
}

export function expectedSql(sql, maxBytes = SQL_MAX_BYTES) {
  const bytes = Buffer.byteLength(sql, "utf8");
  return { bytes, sha256: sha256Hex(sql), truncated: bytes > maxBytes, stored: bytes > maxBytes ? truncateUtf8(sql, maxBytes) : sql };
}

// ── 响应解析 ─────────────────────────────────────────────────────────────────

export function parseMcpBody(text) {
  try { return JSON.parse(text); } catch { /* SSE 或非 JSON */ }
  const frames = [...text.matchAll(/^data:\s*(.*)$/gm)].map((m) => m[1]);
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    try { return JSON.parse(frames[i]); } catch { /* 继续 */ }
  }
  return null;
}

/** 取工具结果：isError、拼接文本、解析后的首个 JSON 文本块、structuredContent。 */
export function toolPayload(json) {
  const result = json?.result;
  const text = (result?.content ?? []).filter((c) => c?.type === "text").map((c) => c.text).join("\n");
  let parsed = null;
  try { parsed = JSON.parse(result?.content?.[0]?.text ?? ""); } catch { /* 非 JSON 文本 */ }
  return { isError: result?.isError === true || Boolean(json?.error), text, parsed, structured: result?.structuredContent ?? null, error: json?.error ?? null };
}

// ── M：客户端独立发送／接收清单 ──────────────────────────────────────────────

export function createMList() {
  const entries = [];
  return {
    entries,
    open(kind, rpcId, extra = {}) {
      const entry = { seq: entries.length + 1, kind, rpcId: rpcId ?? null, sentAt: new Date().toISOString(), sentAtMs: Date.now(), gotResponse: false, status: null, responseBytes: 0, ...extra };
      entries.push(entry);
      return entry;
    },
    close(entry, patch = {}) {
      Object.assign(entry, { doneAtMs: Date.now() }, patch);
      return entry;
    }
  };
}

export class McpClient {
  constructor({ mcp, token, m, label = "ior" }) {
    Object.assign(this, { mcp, token, m, label, sessionId: null });
  }

  headers(extra = {}) {
    const h = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${this.token}`, ...extra };
    if (this.sessionId) h["mcp-session-id"] = this.sessionId;
    return h;
  }

  async post(body, { kind, rpcId, headers, signal, rawBody } = {}) {
    const entry = this.m.open(kind ?? "post", rpcId ?? body?.id);
    try {
      const res = await fetch(this.mcp, { method: "POST", headers: this.headers(headers), body: rawBody ?? JSON.stringify(body), signal });
      const text = await res.text();
      const sid = res.headers.get("mcp-session-id");
      if (sid) this.sessionId = sid;
      this.m.close(entry, { status: res.status, gotResponse: true, responseBytes: Buffer.byteLength(text), responseSha256: sha256Hex(text) });
      return { status: res.status, text, json: parseMcpBody(text), bytes: Buffer.byteLength(text), entry, headers: res.headers };
    } catch (error) {
      this.m.close(entry, { gotResponse: false, error: String(error?.name || error) });
      return { status: 0, text: "", json: null, bytes: 0, entry, error };
    }
  }

  async init() {
    const r = await this.post({ jsonrpc: "2.0", id: `${this.label}-init`, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: this.label, version: "0.1" } } }, { kind: "protocol" });
    if (r.status === 200) await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }, { kind: "notification", rpcId: null });
    return r;
  }

  async call(tool, args, { id, kind = "tools_call", signal } = {}) {
    const rpcId = id ?? `${this.label}-${randomTag(3)}`;
    const r = await this.post({ jsonrpc: "2.0", id: rpcId, method: "tools/call", params: { name: tool, arguments: args } }, { kind, rpcId, signal });
    return { ...r, rpcId, payload: toolPayload(r.json) };
  }

  async rpc(method, params, { id, kind = "protocol" } = {}) {
    const rpcId = id ?? `${this.label}-${randomTag(3)}`;
    const r = await this.post({ jsonrpc: "2.0", id: rpcId, method, params }, { kind, rpcId });
    return { ...r, rpcId };
  }
}

// ── 容器内只读 sqlite ────────────────────────────────────────────────────────

const SQLITE_RUNNER = `
const D=require(process.env.IOR_SQLITE_MODULE);
const q=JSON.parse(process.env.IOR_QUERIES);
const out={};
for(const [file,list] of Object.entries(q)){
  let db;
  try{db=new D(file,{readonly:true,fileMustExist:true});}catch(e){for(const it of list)out[it.name]={error:String(e.message||e)};continue;}
  for(const it of list){
    try{out[it.name]={rows:db.prepare(it.sql).all(...(it.params||[]))};}catch(e){out[it.name]={error:String(e.message||e)};}
  }
  db.close();
}
console.log(JSON.stringify(out));
`;

/** queries: [{name, db:"audit"|"security", sql, params}]；返回 {name: {rows}|{error}}。 */
export function sqliteRun(container, queries, { run = execFileSync } = {}) {
  const byFile = {};
  for (const q of queries) (byFile[q.db === "security" ? SECURITY_DB_PATH : AUDIT_DB_PATH] ||= []).push({ name: q.name, sql: q.sql, params: q.params });
  const out = run("docker", ["exec", "-i", "-e", `IOR_SQLITE_MODULE=${SQLITE_MODULE}`, "-e", `IOR_QUERIES=${JSON.stringify(byFile)}`, container, "node", "-"], { input: SQLITE_RUNNER, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(out.trim().split("\n").pop());
}

export function sqliteRows(container, db, sql, params = [], deps) {
  const res = sqliteRun(container, [{ name: "q", db, sql, params }], deps).q;
  if (res.error) throw new Error(`sqlite(${db}) ${res.error}`);
  return res.rows;
}

const placeholders = (n) => Array.from({ length: n }, () => "?").join(",");

/** 按 request_id 轮询 access_log 行（投影异步写入）。 */
export async function waitAuditRows(container, requestIds, { timeoutMs = 20_000, columns = "*", settleMs = 250, deps } = {}) {
  const ids = [...requestIds];
  const deadline = Date.now() + timeoutMs;
  let rows = [];
  while (Date.now() < deadline) {
    rows = sqliteRows(container, "audit", `SELECT ${columns} FROM access_log WHERE request_id IN (${placeholders(ids.length)}) ORDER BY id`, ids, deps);
    const seen = new Set(rows.map((r) => r.request_id));
    if (ids.every((id) => seen.has(id))) return rows;
    await sleep(settleMs);
  }
  return rows;
}

export function auditColumns(container, deps) {
  return sqliteRows(container, "audit", "SELECT name FROM pragma_table_info('access_log')", [], deps).map((r) => r.name);
}

/** 全库文本哨兵扫描：返回 [{db, table, column, count}]。 */
export function scanSqliteSentinel(container, dbName, sentinel, deps) {
  const dbPath = dbName === "security" ? SECURITY_DB_PATH : AUDIT_DB_PATH;
  const script = `
const D=require(process.env.IOR_SQLITE_MODULE);const s=process.env.IOR_S;
const db=new D(${JSON.stringify(dbPath)},{readonly:true,fileMustExist:true});const hits=[];
const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
for(const t of tables){const cols=db.prepare("SELECT name FROM pragma_table_info(?)").all(t.name);
 for(const c of cols){const q='"'+t.name.replaceAll('"','""')+'"';const qc='"'+c.name.replaceAll('"','""')+'"';
  try{const n=db.prepare("SELECT COUNT(*) n FROM "+q+" WHERE CAST("+qc+" AS TEXT) LIKE ? ESCAPE '\\\\'").get("%"+s.replaceAll("_","\\\\_")+"%").n;
   if(n>0)hits.push({table:t.name,column:c.name,count:n});}catch(e){}}}
console.log(JSON.stringify(hits));`;
  const run = deps?.run ?? execFileSync;
  const out = run("docker", ["exec", "-i", "-e", `IOR_SQLITE_MODULE=${SQLITE_MODULE}`, "-e", `IOR_S=${sentinel}`, container, "node", "-"], { input: script, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(out.trim().split("\n").pop()).map((h) => ({ db: dbName, ...h }));
}

/** 容器运行日志里的哨兵出现次数（自某时刻起）。 */
export function scanContainerLogs(container, sentinel, sinceIso, { run = spawnSync } = {}) {
  const res = run("docker", ["logs", "--since", sinceIso, container], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const text = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
  const lines = text.split("\n").filter((l) => l.includes(sentinel));
  return { count: lines.length, sample: lines.slice(0, 3).map((l) => l.slice(0, 200)) };
}

// ── 入口账本与对账（独立实现） ───────────────────────────────────────────────

/** 账本中 [fromMs, toMs] 内收到的 HTTP 入口（phase=received）。 */
export function readLedgerReceived(container, fromMs, toMs, deps) {
  return sqliteRows(container, "security",
    "SELECT operation_id, seq, created_at, actor, network_info, result_summary FROM security_events WHERE phase='received' AND created_at BETWEEN ? AND ? ORDER BY seq", [fromMs, toMs], deps)
    .map((r) => ({ ...r, summary: safeJson(r.result_summary) }));
}

export function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

/** 一批操作 ID 的账本事件、投影、调用流水事实。 */
export function readOperationFacts(container, opIds, deps) {
  if (opIds.length === 0) return { ledger: {}, sop: {}, access: {}, cursor: 0, lastSeq: 0 };
  const ph = placeholders(opIds.length);
  const res = sqliteRun(container, [
    { name: "events", db: "security", sql: `SELECT operation_id, seq, phase, verdict, result_summary, created_at FROM security_events WHERE operation_id IN (${ph}) ORDER BY seq`, params: opIds },
    { name: "sop", db: "audit", sql: `SELECT operation_id, state, last_seq, detail FROM security_operation_projection WHERE operation_id IN (${ph})`, params: opIds },
    { name: "access", db: "audit", sql: `SELECT operation_id, request_id, tool, outcome, ingress_kind, direct_write, reconstructed_from_ledger, id FROM access_log WHERE operation_id IN (${ph})`, params: opIds },
    { name: "cursor", db: "audit", sql: "SELECT last_seq FROM security_projection_cursor WHERE projector='audit.operations'", params: [] }
  ], deps);
  const group = (rows) => { const m = {}; for (const r of rows ?? []) (m[r.operation_id] ||= []).push(r); return m; };
  const events = group(res.events.rows);
  const lastSeq = Math.max(0, ...(res.events.rows ?? []).map((e) => e.seq));
  return {
    ledger: events,
    sop: Object.fromEntries((res.sop.rows ?? []).map((r) => [r.operation_id, r])),
    access: group(res.access.rows),
    cursor: res.cursor.rows?.[0]?.last_seq ?? 0,
    lastSeq
  };
}

export const TERMINAL_PHASES = new Set(["response_delivered", "response_failed", "interrupted"]);

/**
 * Spec §2.3 交付终态（独立实现，顺序即规范）。输入来自账本事实，而不是产品读数。
 * live：该操作是否仍在进程存活集合（脚本只能用「近期且无终态」近似，由调用方给出）。
 */
export function deriveDelivery({ ledgerEvents, sop, accessRows = [], sopCursor = 0, live = false, windowSettled = true }) {
  if (!ledgerEvents || ledgerEvents.length === 0) return { state: "unknown", reason: "legacy" };
  if (sop?.state === "delivered") return { state: "delivered" };
  if (sop?.state === "failed") return { state: "failed", reason: sop.detail || "failed" };
  if (accessRows.some((r) => Number(r.direct_write) === 1)) return { state: "unknown", reason: "admission_direct_write" };
  if (sop?.state === "interrupted") return { state: "interrupted" };
  if (live) return { state: "pending", reason: "in_flight" };
  const lastSeq = Math.max(...ledgerEvents.map((e) => e.seq));
  if (lastSeq > sopCursor) return { state: "pending", reason: "cursor_lag" };
  if (!windowSettled) return { state: "pending", reason: "window_not_settled" };
  return { state: "unknown", reason: "no_terminal" };
}

/** 账本侧终态（不经投影）：用于「Lucy 持久化了什么」的第二视角。 */
export function ledgerTerminal(ledgerEvents) {
  const t = (ledgerEvents ?? []).filter((e) => TERMINAL_PHASES.has(e.phase)).at(-1);
  return t ? { phase: t.phase, verdict: t.verdict, summary: safeJson(t.result_summary) } : null;
}

/**
 * 独立对账：全集＝账本 HTTP 入口；漏记＝无调用流水行；重复＝多于一行；缺终态＝账本无终态事件。
 * accessCounts: {opId: rowCount}；terminalOps: Set。
 */
export function reconcileIndependent(ledgerOps, accessCounts, terminalOps) {
  const missing = [], duplicate = [], noTerminal = [];
  for (const op of ledgerOps) {
    const n = accessCounts[op] ?? 0;
    if (n === 0) missing.push(op);
    if (n > 1) duplicate.push(op);
    if (!terminalOps.has(op)) noTerminal.push(op);
  }
  return { missing: missing.sort(), duplicate: duplicate.sort(), noTerminal: noTerminal.sort() };
}

export const sameSet = (a, b) => {
  const x = [...new Set(a)].sort(), y = [...new Set(b)].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

// ── 管理端、故障点、健康 ─────────────────────────────────────────────────────

export async function adminLogin(webui, id, password) {
  if (!id || !password) return { ok: false, reason: "admin_credentials_absent" };
  const res = await fetch(`${webui}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId: id, password }) });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  return res.ok && cookie ? { ok: true, cookie } : { ok: false, reason: `admin_login_${res.status}` };
}

export async function adminFetch(webui, cookie, route, { method = "GET", body, raw = false } = {}) {
  const res = await fetch(`${webui}${route}`, { method, headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (raw) return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()), headers: res.headers };
  const text = await res.text();
  return { status: res.status, text, json: safeJson(text), headers: res.headers };
}

export const FAULTS_ROUTE = "/api/admin/audit/test-faults";

/** 故障点路由句柄；未登录或路由不存在时 available=false 并给原因码。 */
export async function faultsHandle({ webui, adminId, adminPassword }) {
  const login = await adminLogin(webui, adminId, adminPassword);
  if (!login.ok) return { available: false, reason: login.reason };
  const probe = await adminFetch(webui, login.cookie, FAULTS_ROUTE);
  if (probe.status === 404) return { available: false, reason: "test_faults_route_absent", cookie: login.cookie };
  if (probe.status !== 200) return { available: false, reason: `test_faults_route_${probe.status}`, cookie: login.cookie };
  return {
    available: true,
    cookie: login.cookie,
    get: () => adminFetch(webui, login.cookie, FAULTS_ROUTE).then((r) => r.json),
    put: (config) => adminFetch(webui, login.cookie, FAULTS_ROUTE, { method: "PUT", body: config }).then((r) => r.json),
    clear: () => adminFetch(webui, login.cookie, FAULTS_ROUTE, { method: "DELETE" }).then((r) => r.json),
    /** 清故障配置，并清空 15 分钟写入健康环（避免前序注入把本轮 N 读数污染）。 */
    resetHealth: () => adminFetch(webui, login.cookie, `${FAULTS_ROUTE}?writeHealth=1`, { method: "DELETE" }).then((r) => r.json),
    /** 对账一个小时窗口（产品读账本＋两个投影）；nowMs 仅覆盖结算时钟。路由缺失返回 { unavailable }。 */
    reconcile: (body = {}) => postRoute(webui, login.cookie, `${FAULTS_ROUTE}/reconcile`, body),
    /** 仅含账本已知字段的元数据回填；`{ operationIds }` 或 `{ windowStartMs }`（该窗已持久化的漏记键）。 */
    backfill: (body = {}) => postRoute(webui, login.cookie, `${FAULTS_ROUTE}/backfill`, body)
  };
}

async function postRoute(webui, cookie, route, body) {
  const res = await adminFetch(webui, cookie, route, { method: "POST", body });
  if (res.status === 404) return { unavailable: "test_reconcile_route_absent", status: 404 };
  return { status: res.status, ...(res.json ?? {}) };
}

/** 杀进程用例授权：IOR_ALLOW_KILL=1 且目标是隔离栈容器（名含 ior、非 lucy-demo*）。 */
export function killAuthorization(cfg) {
  if (!cfg.allowKill) return { ok: false, reason: "kill_not_authorized", hint: "隔离栈上设 IOR_ALLOW_KILL=1（会 SIGKILL 目标容器内 Lucy 进程）" };
  const name = String(cfg.container ?? "");
  if (!/ior/i.test(name) || /^lucy-demo/.test(name)) return { ok: false, reason: "kill_target_not_isolated", hint: `容器 ${name} 不是隔离栈（须含 ior 且非 lucy-demo*）` };
  return { ok: true };
}

export async function readHealth(webui) {
  const res = await fetch(`${webui}/api/health`);
  return (await res.json().catch(() => null)) ?? { ok: false };
}

export function dockerInspect(container, { run = execFileSync } = {}) {
  const fmt = "{{.Image}}|{{.State.Health.Status}}|{{.State.Running}}|{{.Config.Image}}";
  const [imageId, health, running, imageTag] = run("docker", ["inspect", container, "--format", fmt], { encoding: "utf8" }).trim().split("|");
  return { imageId, health, running: running === "true", imageTag };
}

export const containerEnv = (container, name, { run = execFileSync } = {}) => {
  try { return run("docker", ["exec", container, "printenv", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
};

/** 等待容器恢复 healthy 且 /api/health 数据 ready（杀进程类用例用）。 */
export async function waitReady(webui, container, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (!dockerInspect(container).running) spawnSync("docker", ["start", container]);
      const h = await readHealth(webui);
      if (h?.ok && h?.data?.status === "ok" && h?.data?.ktxRuntime?.ready === true && dockerInspect(container).health === "healthy") return true;
    } catch { /* 重启中 */ }
    await sleep(2000);
  }
  return false;
}

// ── 隔离库 MySQL（夹具表改写／DBL）与外部脚本 ────────────────────────────────

export function mysqlExec(cfg, sql, { run = execFileSync, database = cfg.dbSchema } = {}) {
  return run("docker", ["exec", "-i", "-e", `MYSQL_PWD=${cfg.dbRootPassword}`, cfg.dbContainer, "mysql", "-uroot", "--default-character-set=utf8mb4", "-N", database], { input: sql, encoding: "utf8" });
}

const sqlLit = (v) => `'${String(v).replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;
export { sqlLit };

/** 跑 node 脚本并取最后一行 JSON；stdout 的 PASS/FAIL 行作为明细。 */
export function runNodeScript(script, args, { env = process.env, timeoutMs = 600_000, cwd } = {}) {
  const t0 = Date.now();
  const res = spawnSync(process.execPath, [script, ...args], { env, encoding: "utf8", timeout: timeoutMs, maxBuffer: 128 * 1024 * 1024, cwd });
  const lines = (res.stdout ?? "").split("\n").filter(Boolean);
  let summary = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) { const j = safeJson(lines[i]); if (j && typeof j === "object") { summary = j; break; } }
  return { code: res.status ?? -1, summary, lines, stderr: (res.stderr ?? "").slice(-2000), elapsedMs: Date.now() - t0 };
}

// ── EP：出口清单扫描 ─────────────────────────────────────────────────────────

/** 取出 zip 成员文本（系统 unzip；成员名与文本）。 */
export function unzipMembers(buffer, { run = spawnSync } = {}) {
  const dir = path.join(process.env.TMPDIR || "/tmp", `ior-zip-${randomTag(4)}`);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "pack.zip");
  writeFileSync(file, buffer);
  const list = run("unzip", ["-Z1", file], { encoding: "utf8" });
  if (list.status !== 0) return { error: "unzip_failed", members: [] };
  const members = list.stdout.split("\n").filter(Boolean).map((name) => {
    const body = run("unzip", ["-p", file, name], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return { name, text: body.stdout ?? "" };
  });
  return { members };
}

/**
 * 扫描 EP 清单（Spec 附录 A.1）：API 列表／问询详情／v1、v2 CSV／两代证据包成员／阶段记录。
 * 返回 [{surface, status, hits:[{member?, count}]}]；surface 取不到记 fetch_<status>。
 */
export async function scanEpSurfaces({ webui, cookie, sentinels, fromIso, untilIso, traceIds = [], turnIds = [] }) {
  const q = new URLSearchParams({ from: fromIso, until: untilIso, limit: "500" }).toString();
  const v2 = new URLSearchParams({ mode: "diagnostic", confirmDiagnostic: "true", from: fromIso, until: untilIso, exportedBy: "ior-suite", exportReason: "ior-uat-scan" }).toString();
  const surfaces = [
    { surface: "api.list", route: `/api/admin/audit?${q}` },
    { surface: "api.turns", route: `/api/admin/audit/turns?limit=200` },
    ...turnIds.map((id) => ({ surface: `api.turn.${id}`, route: `/api/admin/audit/turns/${encodeURIComponent(id)}` })),
    { surface: "csv.v1", route: `/api/admin/audit/export?${q}` },
    { surface: "csv.turns", route: `/api/admin/audit/turns/export` },
    { surface: "csv.v2", route: `/api/admin/audit/export-v2?${v2}` },
    { surface: "pack.v1", route: `/api/admin/audit/export-pack?${q}`, zip: true },
    { surface: "pack.v2", route: `/api/admin/audit/export-pack-v2?${v2}`, zip: true },
    ...traceIds.map((id) => ({ surface: `trace.${id}`, route: `/api/admin/trace/events?traceId=${encodeURIComponent(id)}&limit=500` }))
  ];
  const out = [];
  for (const s of surfaces) {
    const res = await adminFetch(webui, cookie, s.route, { raw: true }).catch((e) => ({ status: 0, error: String(e) }));
    if (res.status !== 200) { out.push({ surface: s.surface, status: `fetch_${res.status}`, hits: [] }); continue; }
    const texts = s.zip ? (unzipMembers(res.buffer).members ?? []).map((m) => ({ member: m.name, text: m.text })) : [{ text: res.buffer.toString("utf8") }];
    const hits = [];
    for (const t of texts) for (const sentinel of sentinels) {
      const count = t.text.split(sentinel).length - 1;
      if (count > 0) hits.push({ sentinel, ...(t.member ? { member: t.member } : {}), count });
    }
    out.push({ surface: s.surface, status: "ok", members: s.zip ? texts.map((t) => t.member) : undefined, hits });
  }
  return out;
}

// ── 运行产物 ─────────────────────────────────────────────────────────────────

export function resolveOutBase(out, now = new Date(), caseSel = "all") {
  const day = now.toISOString().slice(0, 10);
  const def = `docs/qa/uat/suites/lucy-io-full-record/runs/${day}-ior-suite${caseSel === "all" ? "" : `-${caseSel.toLowerCase()}`}`;
  if (!out) return def;
  if (/\.(json|md)$/.test(out)) return out.replace(/\.(json|md)$/, "");
  return path.join(out, `${day}-ior-suite${caseSel === "all" ? "" : `-${caseSel.toLowerCase()}`}`);
}

const mdCell = (v) => String(v ?? "").replaceAll("|", "\\|").replaceAll("\n", " ").slice(0, 220);

export function renderRunMarkdown(report, jsonName) {
  const L = [];
  const narrow = report.profile === "narrow";
  L.push(`# ${SUITE_ID} — ${report.at.slice(0, 10)} ${narrow ? "缩小范围（普通问数留痕）" : "全量 IOR 探针矩阵"}`, "");
  L.push("| 元数据 | 内容 |", "|---|---|");
  L.push(`| 文档名称 | ${narrow ? "IOR 缩小范围跑次" : "IOR 全量探针矩阵跑次"} |`, "| 文档类型 | Test Report |", "| 版本 | v1.0 |", `| 撰写日期 | ${report.at.slice(0, 10)} |`, "| 撰写人 | Claude (Builder) |", "| 委托人 | xingchen |");
  L.push(`| 基于材料 | Spec v1.2／Plan v1.1（REQ-0219）；\`scripts/uat/ior-suite-runner.mjs --case ${report.caseSelector}\` |`);
  L.push("| 适用范围 | 隔离本机 Docker 的 IOR 探针结果；不是整套 PASS、功能合同收口或可上线结论 |");
  L.push(`| 输出位置 | \`${report.outBase}.md\` |`, "");
  const rule = narrow
    ? "只裁决 IOR-R0／01／04／08／10／11。IOR-02／03／05／06／07／09／12 延期到 v0.45.0 完整发布，不进入本轮。通过 ≠ 整套 PASS，≠ S5。"
    : "必做用例任一 FAIL／BLOCKED／SKIPPED 即整套不得 PASS／PASS WITH GAP。";
  L.push("## 判定", "", `**${report.suiteVerdict}** — ${rule}`, "");
  L.push("| 用例 | 结果 | 原因码／摘要 |", "|---|---|---|");
  for (const r of Object.values(report.cases)) {
    const why = (r.reasons ?? []).map((x) => `${x.check}:${x.reason ?? x.status}`).join("；") || (r.status === "PASS" ? "全部子检查通过" : "");
    L.push(`| ${r.id} | ${r.status} | ${mdCell(why)} |`);
  }
  L.push("", "## 环境", "", "| 项 | 值 |", "|---|---|");
  for (const [k, v] of Object.entries(report.environment)) L.push(`| ${k} | ${mdCell(typeof v === "object" ? JSON.stringify(v) : v)} |`);
  for (const r of Object.values(report.cases)) {
    L.push("", `## ${r.id} — ${r.status}`, "");
    if (r.skippedReason) { L.push(`SKIPPED：${r.skippedReason}`); continue; }
    L.push("| 子检查 | 结果 | 原因码 | 明细 |", "|---|---|---|---|");
    for (const c of r.checks) L.push(`| ${mdCell(c.name)} | ${c.status} | ${mdCell(c.reason ?? "")} | ${mdCell(JSON.stringify(c.detail ?? {}))} |`);
    if (r.table) {
      L.push("", `| ${r.table.head.join(" | ")} |`, `|${r.table.head.map(() => "---").join("|")}|`);
      for (const row of r.table.rows) L.push(`| ${row.map(mdCell).join(" | ")} |`);
    }
  }
  L.push("", "## 非结论", "", "- 本跑次不主张整套 PASS、功能合同收口或可上线。", `- IOR-12：SKIPPED（${IOR12_SKIP_REASON}）。`, `- 机器 JSON：[${jsonName}](./${jsonName})。`, "");
  return L.join("\n");
}

export function writeRunArtifacts(report) {
  const jsonPath = `${report.outBase}.json`;
  const mdPath = `${report.outBase}.md`;
  mkdirSync(path.dirname(path.resolve(jsonPath)), { recursive: true });
  writeFileSync(path.resolve(jsonPath), JSON.stringify(report, null, 2));
  writeFileSync(path.resolve(mdPath), renderRunMarkdown(report, path.basename(jsonPath)));
  return { jsonPath, mdPath };
}

/** Day-0 only. A sent attempt or a successful RPC cannot prove projection health. */
export function checkNormalQueryDelivery(s) {
  return s.initialized === true && s.clientResult === true && s.missing?.length === 0
    && s.rows === 1 && s.accessRows === 1 && s.tool === "lucy_query" && s.outcome === "ok"
    && s.argsMatch === true && s.sqlHash === true && s.attempt === "sent"
    && s.phases?.[0] === "received" && s.phases.filter(p => TERMINAL_PHASES.has(p)).length === 1
    && s.phases.at(-1) === "response_delivered" && s.terminal === "response_delivered"
    && s.projection === "delivered" && s.projectionSeq === s.lastSeq
    && [s.lastSeq, s.cursor, s.maxSeq].every(Number.isSafeInteger)
    && s.lastSeq > 0 && s.lastSeq <= s.cursor && s.cursor <= s.maxSeq;
}
