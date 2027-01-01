import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TRACE_ACCESS_CLASS_VALUES,
  TRACE_OUTCOME_VALUES,
  TRACE_QUESTION_STATE_VALUES,
  TRACE_SQL_EXEC_VALUES,
  TRACE_SQL_SENT_VALUES,
  TRACE_TRUNCATED_VALUES,
  TRACE_DELIVERY_STATE_VALUES
} from "../../src/lib/audit-inquiry-trace-contract.js";
import {
  accessGrade,
  accessGradeSql,
  isMcpProtocolMethod,
  protocolConditionSql
} from "../proxy/usage-classification.js";
import { projectAuditToolDisplay } from "../mcp/tool-name-projection.js";

type AppLike = Awaited<ReturnType<typeof import("../index").buildServer>>;

let projectRoot: string;
let auditDbPath: string;
let app: AppLike | undefined;

const TRACKED_ENV = [
  "KTX_PROJECT_ROOT",
  "LUCY_CONTENT_ROOT",
  "LUCY_AUDIT_DB",
  "LUCY_AUDIT_TRACE_MAX_ROWS",
  "LUCY_AUDIT_TRACE_STREAM_MAX_ROWS",
  "LUCY_AUDIT_TRACE_STREAM_MAX_MS",
  "LUCY_AUDIT_TRACE_FACET_MAX_ROWS",
  "LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB",
  "LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS"
] as const;

let savedEnv: Record<string, string | undefined> = {};

async function setupEnvironment() {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0314-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
}

async function startApp(): Promise<AppLike> {
  const audit = await import("../proxy/audit");
  audit.resetLiveIngressForTests();
  audit.attachTraceReadOwnerAdapter();
  const { buildServer } = await import("../index");
  const built = buildServer();
  await built.ready();
  app = built;
  return built;
}

async function injectJson(
  target: AppLike,
  url: string
): Promise<{ status: number; headers: Record<string, unknown>; body: any }> {
  const res = await target.inject({ method: "GET", url });
  let body: any;
  try {
    body = res.json();
  } catch {
    body = undefined;
  }
  return { status: res.statusCode, headers: res.headers as Record<string, unknown>, body };
}

async function withProxyDb<T>(fn: (database: Database.Database) => T): Promise<T> {
  const proxy = await import("../proxy/audit");
  const database = await proxy.getAuditDatabase();
  try {
    return fn(database);
  } finally {
    proxy.closeAuditDb();
  }
}

function buildTraceListUrl(view: "calls" | "turns", since: string, until: string, params: Record<string, string>): string {
  const q = new URLSearchParams({ traceSchema: "1", since, until, limit: "50" });
  if (view === "calls" && params.includeAuthFailures === undefined) q.set("includeAuthFailures", "0");
  for (const [key, value] of Object.entries(params)) q.set(key, value);
  return `${view === "calls" ? "/api/admin/audit" : "/api/admin/audit/turns"}?${q.toString()}`;
}

function echoTraceFiltersQuery(traceRead: any, extra: Record<string, string> = {}): URLSearchParams {
  const params = new URLSearchParams({ traceSchema: "1", ...extra });
  for (const [key, value] of Object.entries(traceRead.filters ?? {})) {
    if (value === null || value === undefined || value === "") continue;
    if (key === "readToken") continue;
    params.set(key, String(value));
  }
  if (traceRead.readToken) params.set("readToken", String(traceRead.readToken));
  return params;
}

const PASSTHROUGH_KEYS = [
  "user",
  "tokenHashPrefix",
  "tool",
  "outcome",
  "primaryStatus",
  "tableSearch",
  "sessionId",
  "turnId",
  "eventId",
  "key",
  "platform",
  "callSource",
  "accessGrade",
  "clientIp",
  "deviceName",
  "source",
  "q",
  "inquiryKind",
  "lookbackHours",
  "hours"
] as const;

function canonicalFromParams(
  view: "calls" | "turns",
  since: string,
  until: string,
  params: Record<string, string>
): any {
  const filters: any = {
    since,
    until,
    accessClass: params.accessClass ?? (view === "turns" ? "interactive" : "all")
  };
  for (const key of PASSTHROUGH_KEYS) {
    if (params[key] !== undefined && params[key] !== "") filters[key] = params[key];
  }
  if (params.includeProtocol !== undefined) filters.includeProtocol = params.includeProtocol;
  if (params.includeAuthFailures !== undefined) filters.includeAuthFailures = params.includeAuthFailures;
  for (const key of ["questionState", "truncated", "sqlSent", "sqlExec", "shape", "deliveryState"] as const) {
    if (params[key] !== undefined) filters[key] = params[key];
  }
  return filters;
}

// ─── Independent JS oracle (old JS filtering semantics over raw rows) ───────

function oracleIsLegacyCall(row: any): boolean {
  return row.operation_id == null
    && row.call_access_class == null
    && row.sql_sent == null
    && row.sql_exec == null
    && row.args_exec == null
    && row.attempts == null;
}

function oracleCallPassesBase(
  row: any,
  filters: any,
  inferredTurnId: string | undefined,
  serialByKey: Map<string, string>,
  omit?: string
): boolean {
  if (filters.since && String(row.ts) < String(filters.since)) return false;
  if (filters.until && String(row.ts) > String(filters.until)) return false;
  if (filters.user && row.user_id !== filters.user) return false;
  if (filters.tokenHashPrefix && row.token_hash_prefix !== filters.tokenHashPrefix) return false;
  if (omit !== "tool" && typeof filters.tool === "string" && filters.tool && row.tool !== filters.tool) return false;
  if (typeof filters.primaryStatus === "string" && filters.primaryStatus) {
    if (filters.primaryStatus === "unknown") {
      if (!(row.primary_status == null || row.primary_status === "unknown")) return false;
    } else if (row.primary_status !== filters.primaryStatus) return false;
  }
  if (typeof filters.tableSearch === "string" && filters.tableSearch) {
    if (row.tables == null) return false;
    if (!String(row.tables).toLowerCase().includes(filters.tableSearch.toLowerCase())) return false;
  }
  if (typeof filters.sessionId === "string" && filters.sessionId && row.lucy_session_id !== filters.sessionId) return false;
  if (typeof filters.clientIp === "string" && filters.clientIp) {
    if (!String(row.client_ip ?? "").toLowerCase().includes(filters.clientIp.toLowerCase())) return false;
  }
  if (typeof filters.deviceName === "string" && filters.deviceName) {
    if (!String(row.device_name ?? "").toLowerCase().includes(filters.deviceName.toLowerCase())) return false;
  }
  if (typeof filters.key === "string" && filters.key) {
    const needle = filters.key.toLowerCase();
    const hay = [String(row.id), String(row.lucy_turn_id ?? ""), String(inferredTurnId ?? "")].join(" ").toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  const turnRaw = typeof filters.turnId === "string" ? filters.turnId.trim() : "";
  if (turnRaw) {
    let resolved = turnRaw;
    if (/^\d+$/.test(turnRaw)) {
      const found = serialByKey.get(`#num:${Number(turnRaw)}`);
      resolved = found ?? "\u0000missing-inquiry-serial";
    }
    const ids = [String(row.lucy_turn_id ?? ""), String(inferredTurnId ?? "")];
    if (resolved.startsWith("lucy_") || resolved.startsWith("inf_") || resolved === "\u0000missing-inquiry-serial") {
      if (!ids.includes(resolved)) return false;
    } else {
      if (!ids.some((id) => id.toLowerCase().includes(resolved.toLowerCase()))) return false;
    }
  }
  const eventRaw = typeof filters.eventId === "string" ? filters.eventId.trim() : "";
  if (eventRaw) {
    if (/^\d+$/.test(eventRaw)) {
      if (Number(row.id) !== Number(eventRaw)) return false;
    } else if (!String(row.id).toLowerCase().includes(eventRaw.toLowerCase())) {
      return false;
    }
  }
  const callSource = typeof filters.callSource === "string" ? filters.callSource.trim() : "";
  const platform = typeof filters.platform === "string" ? filters.platform : "";
  if (callSource === "playground") {
    if (row.lucy_platform !== "mcp-playground") return false;
  } else if (callSource === "agent") {
    if (row.lucy_platform === "mcp-playground") return false;
    if (platform && row.lucy_platform !== platform) return false;
  } else if (platform && row.lucy_platform !== platform) {
    return false;
  }
  const includeProtocol = filters.includeProtocol === "true" || callSource === "playground";
  const turnScoped = Boolean((typeof filters.turnId === "string" && filters.turnId.trim()) || (typeof filters.key === "string" && filters.key.trim()));
  if (!includeProtocol && !turnScoped && isMcpProtocolMethod(row.tool)) return false;
  const gradeRaw = typeof filters.accessGrade === "string" ? filters.accessGrade : "";
  const grade = gradeRaw && gradeRaw !== "all" ? gradeRaw : "exclude_connect";
  if (grade !== "all") {
    const value = accessGrade(row.tool);
    if (grade === "exclude_connect") {
      if (value === "connect") return false;
    } else if (value !== grade) {
      return false;
    }
  }
  return true;
}

function oracleCallPassesEnhanced(lite: any, filters: any, omit?: string): boolean {
  if (omit !== "accessClass" && filters.accessClass !== "all" && lite.accessClass !== filters.accessClass) return false;
  if (omit !== "questionState" && filters.questionState && lite.questionState !== filters.questionState) return false;
  if (omit !== "truncated" && filters.truncated && lite.truncated !== filters.truncated) return false;
  if (omit !== "sqlSent" && filters.sqlSent && lite.sqlSentEffective !== filters.sqlSent) return false;
  if (omit !== "sqlExec" && filters.sqlExec && lite.sqlExecEffective !== filters.sqlExec) return false;
  if (omit !== "deliveryState" && filters.deliveryState && lite.deliveryState !== filters.deliveryState) return false;
  if (omit !== "outcome" && filters.outcome && lite.effectiveOutcome !== filters.outcome) return false;
  if (omit !== "tool" && filters.tool && lite.tool !== filters.tool) return false;
  return true;
}

async function oracleCalls(
  database: Database.Database,
  filters: any,
  watermark: any,
  omit?: string
): Promise<any[]> {
  const core = await import("../admin/audit-inquiry-trace-query-core");
  const rows = database
    .prepare("SELECT * FROM access_log WHERE id <= ? ORDER BY ts DESC, id DESC")
    .all(watermark.maxCallId) as any[];
  const inferredLinks = new Map<number, string>();
  const linkRows = database
    .prepare("SELECT access_log_id, inferred_turn_id FROM inferred_turn_access_logs")
    .all() as Array<{ access_log_id: number; inferred_turn_id: string }>;
  for (const link of linkRows) {
    if (!inferredLinks.has(Number(link.access_log_id))) {
      inferredLinks.set(Number(link.access_log_id), String(link.inferred_turn_id));
    }
  }
  const serialByKey = new Map<string, string>();
  const serialRows = database
    .prepare("SELECT correlation_key, inquiry_no FROM inquiry_correlation_serial")
    .all() as Array<{ correlation_key: string; inquiry_no: number }>;
  for (const row of serialRows) {
    serialByKey.set(String(row.correlation_key), String(row.correlation_key));
    serialByKey.set(`#num:${Number(row.inquiry_no)}`, String(row.correlation_key));
  }
  const turnIds = new Set<string>();
  for (const row of rows) {
    if (typeof row.lucy_turn_id === "string" && row.lucy_turn_id) turnIds.add(row.lucy_turn_id);
  }
  const states = new Map<string, string>();
  if (turnIds.size > 0 && core.tableExists(database, "conversation_turns")) {
    const ctRows = database
      .prepare(
        `SELECT turn_id, capture_path, question_text, question_text_suppressed, question_truncated, question_original_length
           FROM conversation_turns WHERE turn_id IN (SELECT value FROM json_each(?))`
      )
      .all(JSON.stringify([...turnIds])) as any[];
    for (const row of ctRows) states.set(String(row.turn_id), core.effectiveQuestionStateOfRow(row) as string);
  }
  if (turnIds.size > 0 && core.tableExists(database, "inferred_turns")) {
    const itRows = database
      .prepare("SELECT inferred_turn_id, question_summary FROM inferred_turns WHERE inferred_turn_id IN (SELECT value FROM json_each(?))")
      .all(JSON.stringify([...turnIds])) as any[];
    for (const row of itRows) {
      if (!states.has(String(row.inferred_turn_id))) {
        states.set(String(row.inferred_turn_id), core.inferredQuestionState(row));
      }
    }
  }
  const evaluator = core.preparedDeliveryEvaluator({
    database,
    reader: null,
    operationIds: rows.map((row) => row.operation_id).filter((id): id is string => typeof id === "string" && id.length > 0),
    watermark,
    asOfMs: Date.parse(watermark.asOfNow),
    liveOperationIds: new Set<string>()
  });
  const lites: any[] = [];
  for (const row of rows) {
    const inferred = typeof row.lucy_turn_id === "string" && row.lucy_turn_id ? undefined : inferredLinks.get(Number(row.id));
    const turnId = typeof row.lucy_turn_id === "string" && row.lucy_turn_id ? row.lucy_turn_id : "";
    const questionState = states.get(turnId) ?? (oracleIsLegacyCall(row) ? "legacy" : "unreported");
    const lite = core.buildCallLite(row, evaluator, questionState as any);
    if (lite.delivery.futureOnly) continue;
    if (!oracleCallPassesBase(row, filters, inferred, serialByKey, omit)) continue;
    if (!oracleCallPassesEnhanced(lite, filters, omit)) continue;
    lites.push(lite);
  }
  return lites;
}

function callMatchesFiltersForFacet(call: any, set: any, omit?: string): boolean {
  if (omit !== "tool" && set.tool && call.tool !== set.tool) return false;
  if (omit !== "outcome" && set.outcome && call.effectiveOutcome !== set.outcome) return false;
  if (omit !== "truncated" && set.truncated && call.truncated !== set.truncated) return false;
  if (omit !== "sqlSent" && set.sqlSent && call.sqlSentEffective !== set.sqlSent) return false;
  if (omit !== "sqlExec" && set.sqlExec && call.sqlExecEffective !== set.sqlExec) return false;
  if (omit !== "deliveryState" && set.deliveryState && call.deliveryState !== set.deliveryState) return false;
  return true;
}

function facetDomainOf(facet: string): readonly string[] | null {
  switch (facet) {
    case "accessClass": return TRACE_ACCESS_CLASS_VALUES;
    case "questionState": return TRACE_QUESTION_STATE_VALUES;
    case "truncated": return TRACE_TRUNCATED_VALUES;
    case "sqlSent": return TRACE_SQL_SENT_VALUES;
    case "sqlExec": return TRACE_SQL_EXEC_VALUES;
    case "deliveryState": return TRACE_DELIVERY_STATE_VALUES;
    case "outcome": return TRACE_OUTCOME_VALUES;
    default: return null;
  }
}

/** REQ-0378 F05 — tool facets group MCP rows under the canonical capability name. */
function oracleDisplayToolName(call: any): string {
  return projectAuditToolDisplay({
    tool: call.tool ?? null,
    mcp_requested_name: call.mcpRequestedName ?? call.row?.mcp_requested_name ?? null,
    mcp_capability_id: call.mcpCapabilityId ?? call.row?.mcp_capability_id ?? null,
    mcp_mapping_version: call.mcpMappingVersion ?? call.row?.mcp_mapping_version ?? null,
    mcp_execution_name: call.mcpExecutionName ?? call.row?.mcp_execution_name ?? null,
    endpoint_id: call.endpointId ?? call.row?.endpoint_id ?? null,
    channel: call.channel ?? call.row?.channel ?? null
  }).displayName;
}

function callFacetValue(lite: any, facet: string): string {
  if (facet === "accessClass") return lite.accessClass;
  if (facet === "questionState") return lite.questionState;
  if (facet === "outcome") return lite.effectiveOutcome;
  if (facet === "truncated") return lite.truncated;
  if (facet === "sqlSent") return lite.sqlSentEffective;
  if (facet === "sqlExec") return lite.sqlExecEffective;
  if (facet === "deliveryState") return lite.deliveryState;
  return oracleDisplayToolName(lite);
}

function oracleCallsFacetCounts(lites: any[], facet: string): Map<string, number> {
  const domain = facetDomainOf(facet);
  const counts = new Map<string, number>();
  for (const value of domain ?? []) counts.set(value, 0);
  for (const lite of lites) {
    const value = callFacetValue(lite, facet);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

async function oracleTurns(
  database: Database.Database,
  filters: any,
  watermark: any
): Promise<{ turns: any[]; tablesMap: Map<string, Set<string>>; allTurns: any[] }> {
  const core = await import("../admin/audit-inquiry-trace-query-core");
  const opIds = (database
    .prepare("SELECT operation_id FROM access_log WHERE id <= ? AND operation_id IS NOT NULL")
    .all(watermark.maxCallId) as Array<{ operation_id: string }>).map((row) => String(row.operation_id));
  const evaluator = core.preparedDeliveryEvaluator({
    database,
    reader: null,
    operationIds: opIds,
    watermark,
    asOfMs: Date.parse(watermark.asOfNow),
    liveOperationIds: new Set<string>()
  });
  const { turns, tablesMap } = core.loadTurnsBase(database, filters, watermark, evaluator) as any;
  const callSet = core.turnCallFilterSet(filters);
  const legacyPass = (turn: any, omit?: string) => core.turnLegacyFiltersPass(turn, filters, { tablesMap, ...(omit ? { omit } : {}) });
  const matched = turns.filter((turn: any) => legacyPass(turn) && core.turnMatchesTraceFilters(turn, filters, callSet));
  matched.sort((a: any, b: any) => {
    if (a.startedAt < b.startedAt) return 1;
    if (a.startedAt > b.startedAt) return -1;
    if (a.id < b.id) return 1;
    if (a.id > b.id) return -1;
    return 0;
  });
  return { turns: matched, tablesMap, allTurns: turns };
}

async function oracleTurnsFacetCounts(
  database: Database.Database,
  filters: any,
  watermark: any,
  facet: string
): Promise<Map<string, number>> {
  const core = await import("../admin/audit-inquiry-trace-query-core");
  const opIds = (database
    .prepare("SELECT operation_id FROM access_log WHERE id <= ? AND operation_id IS NOT NULL")
    .all(watermark.maxCallId) as Array<{ operation_id: string }>).map((row) => String(row.operation_id));
  const evaluator = core.preparedDeliveryEvaluator({
    database,
    reader: null,
    operationIds: opIds,
    watermark,
    asOfMs: Date.parse(watermark.asOfNow),
    liveOperationIds: new Set<string>()
  });
  const { turns, tablesMap } = core.loadTurnsBase(database, filters, watermark, evaluator) as any;
  const callSet = core.turnCallFilterSet(filters);
  const legacyPass = (turn: any) => core.turnLegacyFiltersPass(turn, filters, { tablesMap, omit: facet });
  const base = turns.filter(
    (turn: any) => legacyPass(turn) && core.turnMatchesTraceFilters(turn, filters, callSet, facet)
  );
  const domain = facetDomainOf(facet);
  const counts = new Map<string, number>();
  for (const value of domain ?? []) counts.set(value, 0);
  for (const turn of base) {
    if (facet === "accessClass") {
      counts.set(turn.accessClass, (counts.get(turn.accessClass) ?? 0) + 1);
      continue;
    }
    if (facet === "questionState") {
      counts.set(turn.questionState, (counts.get(turn.questionState) ?? 0) + 1);
      continue;
    }
    const seen = new Set<string>();
    for (const call of turn.calls) {
      if (!callMatchesFiltersForFacet(call, callSet, facet)) continue;
      const value = facet === "outcome" ? call.effectiveOutcome
        : facet === "truncated" ? call.truncated
          : facet === "sqlSent" ? call.sqlSentEffective
            : facet === "sqlExec" ? call.sqlExecEffective
              : facet === "deliveryState" ? call.deliveryState
                : oracleDisplayToolName(call);
      seen.add(value);
    }
    for (const value of seen) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

function facetValuesMap(body: any): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of body.data.values ?? []) out[String(item.value)] = Number(item.count);
  return out;
}

function mapToRecord(map: Map<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) out[key] = value;
  return out;
}

function sortedRecord(record: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of Object.keys(record).sort()) out[key] = record[key]!;
  return out;
}

// ─── Golden fixture ─────────────────────────────────────────────────────────

type GoldenFixture = {
  since: string;
  until: string;
  now: number;
  ids: Record<string, number>;
};

async function seedGoldenFixture(): Promise<GoldenFixture> {
  const now = Date.now();
  const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
  const since = iso(-3_600_000);
  const until = iso(60_000);

  await withProxyDb((db) => {
    const tx = db.transaction(() => {
      const insertSerial = db.prepare("INSERT INTO inquiry_correlation_serial (correlation_key, inquiry_no) VALUES (?, ?)");
      const serials: Array<[string, number]> = [
        ["lucy_turn_a", 1],
        ["lucy_turn_b", 2],
        ["lucy_turn_c", 3],
        ["lucy_turn_d", 4],
        ["inf_turn_x", 5],
        ["lucy_turn_probe", 6],
        ["inf_turn_session", 7]
      ];
      for (const [key, no] of serials) insertSerial.run(key, no);

      const insertTurn = db.prepare(
        `INSERT INTO conversation_turns (
          turn_id, session_id, user_id, client, question_preview, question_summary, question_source,
          created_at, inquiry_no, capture_path, question_text, question_text_suppressed,
          question_truncated, question_original_length, inquiry_base_access_class
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      insertTurn.run("lucy_turn_a", "s1", "u1", "claude-code", "sales preview", "华东 sales today", "reported_tool", iso(-305_000), 1, "begin", "问?", 0, 0, 3, "interactive");
      insertTurn.run("lucy_turn_b", "s2", "u2", "codex", null, "会话建立：web", "reported_tool", iso(-255_000), 2, null, null, null, null, null, null);
      insertTurn.run("lucy_turn_c", "s3", "u1", "codex", null, "suppressed question", "reported_tool", iso(-205_000), 3, "param", null, 1, 0, null, "integration");
      insertTurn.run("lucy_turn_d", "s4", "u2", "claude-code", null, "unreported text", "reported_tool", iso(-155_000), 4, null, null, 0, null, null, "interactive");
      insertTurn.run("lucy_turn_probe", "s5", "u1", "codex", null, "probe question", "reported_tool", iso(-175_000), 6, "begin", "probe?", 0, 0, null, "interactive");

      const insertInferred = db.prepare(
        `INSERT INTO inferred_turns (
          inferred_turn_id, user_id, client, session_id, started_at, ended_at, call_count, business_call_count,
          tool_summary, source_summary, question_summary, confidence, evidence_json, created_at, updated_at,
          inquiry_no
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      insertInferred.run(
        "inf_turn_x", "u1", "claude-code", "s6", iso(-230_000), iso(-230_000), 1, 1,
        "[\"lucy_query\"]", JSON.stringify([{ connectionId: "c", schema: "s", sourceName: "o", physicalTable: "inf.orders" }]),
        "inferred sales q", "high", "{}", iso(-230_000), iso(-230_000), 5
      );
      insertInferred.run(
        "inf_turn_session", "u2", "codex", "s7", iso(-100_000), iso(-100_000), 1, 1,
        "[\"lucy_query\"]", "[]",
        "会话建立：client", "high", "{}", iso(-100_000), iso(-100_000), 7
      );

      const insertCall = db.prepare(
        `INSERT INTO access_log (
          id, ts, user_id, tool, tables, outcome, duration_ms, request_id, lucy_turn_id, lucy_session_id,
          client, lucy_platform, call_access_class, sql_sent, sql_exec, response_truncated, operation_id,
          args_exec, attempts, decision_reason, primary_status, response_row_count, response_bytes
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      const calls: any[][] = [
        [1, iso(-300_000), "u1", "lucy_query", "[\"dataforai.superstore_orders\"]", "ok", 40, "r1", "lucy_turn_a", "s1", "claude-code", null, "interactive", "yes", "ok", 1, null, "{\"a\":1}", "[{\"target\":\"KTX\"}]", null, null, 1, 100],
        [2, iso(-295_000), "u1", "lucy_query", "[\"x\"]", "error", 80, "r2", "lucy_turn_a", "s1", "claude-code", null, "interactive", "no", "failed", 0, null, "{\"a\":2}", "[]", null, null, null, null],
        [3, iso(-290_000), "u1", "lucy_query", "[\"dataforai.superstore_orders\"]", "ok", 200, "r3", "lucy_turn_a", "s1", "claude-code", null, "interactive", "unknown", null, null, null, "{\"a\":3}", "[]", null, null, 2, 200],
        [4, iso(-285_000), "u1", "lucy_catalog", null, "ok", 10, "r4", "lucy_turn_a", "s1", "claude-code", null, "interactive", "not_applicable", "not_executed", null, null, "{}", "[]", null, null, null, null],
        [5, iso(-250_000), "u2", "lucy_query", null, "denied", 5, "r5", "lucy_turn_b", "s2", "codex", null, null, "bogus", "not_executed", "1", null, null, null, "table_forbidden:secret.table;x", null, null, null],
        [6, iso(-240_000), "u2", "lucy_query", null, "ok", 15, "r6", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null],
        [7, iso(-230_000), "u1", "lucy_query", null, "ok", 25, "r7", null, "s6", "claude-code", null, "probe", "not_applicable", "not_applicable", 0, null, "{}", "[]", null, null, null, null],
        [8, iso(-200_000), "u1", "lucy_query", "[\"dataforai.orders\"]", "budget_stop", 60, "r8", "lucy_turn_c", "s3", "codex", null, "integration", "yes", "failed", 0, null, "{}", "[]", null, "budget_stopped", null, null],
        [9, iso(-190_000), "u2", "lucy_query", null, "weird", 90, "r9", "lucy_turn_d", "s4", "claude-code", null, "unclassified", "unknown", "ok", "0", null, "{}", "[]", null, "budget_stopped", null, null],
        [10, iso(-185_000), "u2", "lucy_explain_query", null, "", 30, "r10", "lucy_turn_d", "s4", "claude-code", null, null, null, null, 0, null, null, null, null, null, null, null],
        [11, iso(-245_000), "u2", "initialize", null, "ok", 3, "r11", "lucy_turn_b", "s2", "codex", "mcp-playground", "interactive", null, null, null, null, "{}", "[]", null, null, null, null],
        [12, iso(-175_000), "u1", "lucy_query", "[\"dataforai.probe_orders\"]", "ok", 20, "r12", "lucy_turn_probe", "s5", "codex", null, "probe", "yes", "ok", 1, null, "{}", "[]", null, null, null, null],
        [13, iso(-100_000), "u2", "lucy_query", null, "error", 35, "r13", null, "s7", "codex", null, "integration", null, null, null, null, "{}", "[]", null, null, null, null]
      ];
      for (const call of calls) insertCall.run(...call);

      db.prepare("INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)").run("inf_turn_x", 7);
      db.prepare("INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)").run("inf_turn_session", 13);

      const insertSource = db.prepare(
        `INSERT INTO access_log_sources (
          access_log_id, ts, user_id, tool, connection_id, schema_name, source_name, physical_table,
          extraction_method, confidence, created_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      );
      insertSource.run(1, iso(-300_000), "u1", "lucy_query", "superstore", "public", "orders", "dataforai.superstore_orders", "args", "high", iso(-300_000));
      insertSource.run(8, iso(-200_000), "u1", "lucy_query", "extra", "public", "orders", "dataforai.orders", "args", "high", iso(-200_000));

      const insertAuth = db.prepare(
        "INSERT INTO auth_failure_log (ts, reason, client_ip, user_id, token_hash_prefix, request_id) VALUES (?,?,?,?,?,?)"
      );
      insertAuth.run(iso(-265_000), "token_unrecognized", "1.2.3.4", "u1", "tok1", "auth-r1");
      insertAuth.run(iso(-215_000), "token_unrecognized", "5.6.7.8", "u2", "tok2", "auth-r2");
    });
    tx();
  });

  return {
    since,
    until,
    now,
    ids: { call1: 1, call12: 12, auth1: 1, auth2: 2 }
  };
}

// ─── Test lifecycle ─────────────────────────────────────────────────────────

beforeEach(async () => {
  vi.resetModules();
  savedEnv = {};
  for (const key of TRACKED_ENV) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  await setupEnvironment();
});

afterEach(async () => {
  const client = await import("../admin/audit-trace-read-worker-client").catch(() => null);
  await client?.resetAuditTraceReadWorkerForTests();
  if (app) {
    await app.close().catch(() => undefined);
    app = undefined;
  }
  const admin = await import("../admin/audit").catch(() => null);
  admin?.resetAuditDbForTests();
  const proxy = await import("../proxy/audit").catch(() => null);
  proxy?.closeAuditDb();
  const security = await import("../security/instance").catch(() => null);
  security?.closeSecurityStore();
  for (const key of TRACKED_ENV) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

// ─── Golden equivalence (SQL pushdown vs JS oracle) ─────────────────────────

describe("REQ-0314 T1/T2/T4 — golden equivalence of SQL-pushed reads", () => {
  it("matches the JS oracle for calls, turns, and facets across filter combinations", async () => {
    const fixture = await seedGoldenFixture();
    const built = await startApp();
    const db = new Database(auditDbPath);

    try {
      const seedCalls = await injectJson(
        built,
        buildTraceListUrl("calls", fixture.since, fixture.until, {})
      );
      expect(seedCalls.status).toBe(200);
      const watermark = seedCalls.body.data.traceRead.watermark;

      const callCases: Array<Record<string, string>> = [
        {},
        { accessClass: "interactive" },
        { accessClass: "probe" },
        { accessClass: "unclassified" },
        { outcome: "budget_stop" },
        { outcome: "unknown" },
        { tool: "lucy_query" },
        { questionState: "legacy" },
        { questionState: "reported" },
        { truncated: "true" },
        { sqlSent: "unknown" },
        { sqlExec: "not_executed" },
        { tableSearch: "orders" },
        { includeProtocol: "true", accessGrade: "all" },
        { accessGrade: "all", includeProtocol: "true", user: "u1" },
        { turnId: "lucy_turn_a" },
        { eventId: "1" },
        { includeAuthFailures: "1", user: "u1" },
        { deliveryState: "unknown" }
      ];

      for (const params of callCases) {
        const res = await injectJson(built, buildTraceListUrl("calls", fixture.since, fixture.until, params));
        expect(res.status, JSON.stringify(params)).toBe(200);
        const filters = canonicalFromParams("calls", fixture.since, fixture.until, params);
        const expectedLites = await oracleCalls(db, filters, watermark);
        const data = res.body.data;
        expect(data.total, `total ${JSON.stringify(params)}`).toBe(expectedLites.length);
        const callEntries = data.entries.filter((entry: any) => entry.eventType !== "auth_failure");
        expect(callEntries.map((entry: any) => entry.id), `ids ${JSON.stringify(params)}`).toEqual(
          expectedLites.map((lite: any) => lite.id)
        );
        for (let index = 0; index < expectedLites.length; index += 1) {
          const lite = expectedLites[index];
          const trace = callEntries[index].trace;
          expect({
            accessClass: trace.accessClass,
            questionState: trace.questionState,
            sqlSent: trace.sqlSent,
            sqlExec: trace.sqlExec,
            outcome: callEntries[index].outcome,
            truncated: callEntries[index].responseTruncated
          }).toEqual({
            accessClass: lite.accessClass,
            questionState: lite.questionState,
            sqlSent: lite.sqlSentRaw,
            sqlExec: lite.sqlExecRaw,
            outcome: lite.outcomeRaw === "" ? "" : lite.outcomeRaw,
            truncated: lite.responseTruncatedBoolean === null ? undefined : lite.responseTruncatedBoolean
          });
          expect(trace.deliveryOutcome.state, "delivery state").toBe(lite.deliveryOutcome.state);
          expect(trace.deliveryOutcome.reason, "delivery reason").toBe(lite.deliveryOutcome.reason);
        }
        const expectedSummary = (await import("../admin/audit-inquiry-trace-query-core")).summarizeCalls(expectedLites);
        expect(data.summary.protocolCalls).toBe(expectedSummary.protocolCalls);
        expect(data.summary.businessCalls).toBe(expectedSummary.businessCalls);
        expect(data.summary.deniedCalls).toBe(expectedSummary.deniedCalls);
        expect(data.summary.dataBearingCalls).toBe(expectedSummary.dataBearingCalls);
        expect(data.summary.primaryStatus).toEqual(expectedSummary.primaryStatus);
        expect(data.summary.primaryStatusClosed).toBe(expectedSummary.primaryStatusClosed);
        expect(data.summary.legacyOutcome).toEqual(expectedSummary.legacyOutcome);

        if (params.includeAuthFailures === "1") {
          expect(data.authFailureCount).toBe(1);
          expect(data.entries.filter((entry: any) => entry.eventType === "auth_failure")).toHaveLength(1);
        } else if (params.includeAuthFailures === "0" || params.includeAuthFailures === undefined) {
          // buildTraceListUrl defaults includeAuthFailures=0 unless overridden.
          expect(data.authFailureCount).toBe(0);
        }
      }

      const stepRes = await injectJson(
        built,
        `/api/admin/audit?eventId=1&includeAuthFailures=0&limit=1&traceSchema=1&traceDetail=step&accessClass=all&since=${encodeURIComponent(fixture.since)}&until=${encodeURIComponent(fixture.until)}`
      );
      expect(stepRes.status).toBe(200);
      expect(stepRes.body.data.total).toBe(1);
      expect(stepRes.body.data.entries[0].id).toBe(1);
      expect(stepRes.body.data.entries[0].trace.step.accessLogId).toBe(1);
      const stepFilteredOut = await injectJson(
        built,
        `/api/admin/audit?eventId=1&includeAuthFailures=0&limit=1&traceSchema=1&traceDetail=step&accessClass=probe&since=${encodeURIComponent(fixture.since)}&until=${encodeURIComponent(fixture.until)}`
      );
      expect(stepFilteredOut.status).toBe(404);

      const turnCases: Array<Record<string, string>> = [
        {},
        { accessClass: "all" },
        { accessClass: "interactive" },
        { accessClass: "probe" },
        { accessClass: "integration" },
        { accessClass: "all", outcome: "budget_stop" },
        { accessClass: "all", tool: "lucy_catalog" },
        { accessClass: "all", questionState: "legacy" },
        { accessClass: "all", questionState: "reported" },
        { accessClass: "all", truncated: "true" },
        { accessClass: "all", sqlSent: "unknown" },
        { accessClass: "all", sqlExec: "failed" },
        { accessClass: "all", tableSearch: "orders" },
        { accessClass: "all", tableSearch: "secret" },
        { accessClass: "all", q: "sales" },
        { accessClass: "all", inquiryKind: "management" },
        { accessClass: "all", inquiryKind: "all" },
        { accessClass: "all", inquiryKind: "real" },
        { accessClass: "all", inquiryKind: "unreported_query" },
        { accessClass: "all", inquiryKind: "session_visit" },
        { accessClass: "all", source: "reported" },
        { accessClass: "all", source: "inferred" },
        { accessClass: "all", turnId: "lucy_turn_a" },
        { accessClass: "all", turnId: "2" },
        { accessClass: "all", deliveryState: "unknown" },
        { accessClass: "all", shape: "all_failed" },
        { accessClass: "interactive", shape: "all_failed" },
        { accessClass: "interactive", deliveryState: "unknown" }
      ];

      const core = await import("../admin/audit-inquiry-trace-query-core");
      for (const params of turnCases) {
        const res = await injectJson(built, buildTraceListUrl("turns", fixture.since, fixture.until, params));
        expect(res.status, JSON.stringify(params)).toBe(200);
        const filters = canonicalFromParams("turns", fixture.since, fixture.until, params);
        const oracle = await oracleTurns(db, filters, watermark);
        const data = res.body.data;
        expect(data.total, `turns total ${JSON.stringify(params)}`).toBe(oracle.turns.length);
        expect(data.entries.map((entry: any) => entry.id), `turns ids ${JSON.stringify(params)}`).toEqual(
          oracle.turns.map((turn: any) => turn.id)
        );
        // Hidden counts remove only accessClass.
        const callSet = core.turnCallFilterSet(filters);
        const hidden = { interactive: 0, integration: 0, probe: 0, unclassified: 0 } as Record<string, number>;
        for (const turn of oracle.allTurns as any[]) {
          if (!core.turnLegacyFiltersPass(turn, filters, { tablesMap: oracle.tablesMap })) continue;
          if (!core.turnMatchesTraceFilters(turn, filters, callSet, "accessClass")) continue;
          hidden[turn.accessClass] = (hidden[turn.accessClass] ?? 0) + 1;
        }
        expect(data.traceRead.hiddenCounts, `hidden ${JSON.stringify(params)}`).toEqual(hidden);
        const kindCounts = { real: 0, unreportedQuery: 0, sessionVisit: 0 };
        let reportedCount = 0;
        let inferredCount = 0;
        for (const turn of oracle.turns as any[]) {
          if (turn.kind === "real") kindCounts.real += 1;
          else if (turn.kind === "unreported_query") kindCounts.unreportedQuery += 1;
          else kindCounts.sessionVisit += 1;
          if (turn.source === "reported") reportedCount += 1;
          else inferredCount += 1;
        }
        expect(data.kindCounts, `kindCounts ${JSON.stringify(params)}`).toEqual(kindCounts);
        if (params.shape !== "all_failed" && params.deliveryState === undefined) {
          expect(data.summary).toEqual({
            reportedCount,
            inferredCount,
            reportedShare: oracle.turns.length > 0 ? reportedCount / oracle.turns.length : 0
          });
        }
      }

      // Facet equivalence (7 native SQL GROUP BY dims + derived deliveryState).
      const allFacets = [
        "accessClass",
        "outcome",
        "tool",
        "questionState",
        "truncated",
        "sqlSent",
        "sqlExec",
        "deliveryState"
      ] as const;
      const callsFacetCases: Array<Record<string, string>> = [
        {},
        { accessClass: "interactive" },
        { outcome: "budget_stop" },
        { includeProtocol: "true", accessGrade: "all" },
        { tableSearch: "orders" },
        { questionState: "reported" }
      ];
      for (const params of callsFacetCases) {
        const list = await injectJson(built, buildTraceListUrl("calls", fixture.since, fixture.until, params));
        expect(list.status).toBe(200);
        const filters = canonicalFromParams("calls", fixture.since, fixture.until, params);
        const traceRead = list.body.data.traceRead;
        for (const facet of allFacets) {
          const facetRes = await injectJson(
            built,
            `/api/admin/audit/facets?${echoTraceFiltersQuery(traceRead, { view: "calls", facet }).toString()}`
          );
          expect(facetRes.status, `calls facet ${facet} ${JSON.stringify(params)}`).toBe(200);
          expect(facetRes.body.data.status).toBe("ready");
          const expectedLites = await oracleCalls(db, filters, watermark, facet);
          const expected = oracleCallsFacetCounts(expectedLites, facet);
          expect(sortedRecord(facetValuesMap(facetRes.body)), `calls facet ${facet} ${JSON.stringify(params)}`).toEqual(
            sortedRecord(mapToRecord(expected))
          );
        }
      }

      const turnsFacetCases: Array<Record<string, string>> = [
        { accessClass: "all" },
        { accessClass: "interactive" },
        { accessClass: "all", outcome: "budget_stop" },
        { accessClass: "all", tableSearch: "orders" },
        { accessClass: "all", shape: "all_failed" }
      ];
      for (const params of turnsFacetCases) {
        const list = await injectJson(built, buildTraceListUrl("turns", fixture.since, fixture.until, params));
        expect(list.status).toBe(200);
        const filters = canonicalFromParams("turns", fixture.since, fixture.until, params);
        const traceRead = list.body.data.traceRead;
        for (const facet of allFacets) {
          const facetRes = await injectJson(
            built,
            `/api/admin/audit/facets?${echoTraceFiltersQuery(traceRead, { view: "turns", facet }).toString()}`
          );
          expect(facetRes.status, `turns facet ${facet} ${JSON.stringify(params)}`).toBe(200);
          expect(facetRes.body.data.status).toBe("ready");
          const expected = await oracleTurnsFacetCounts(db, filters, watermark, facet);
          expect(sortedRecord(facetValuesMap(facetRes.body)), `turns facet ${facet} ${JSON.stringify(params)}`).toEqual(
            sortedRecord(mapToRecord(expected))
          );
        }
      }
    } finally {
      db.close();
    }
  }, 60_000);
});

// ─── Large window (>50k), index plan, readToken pagination ──────────────────

async function seedBulkCallsAndTurns(callCount: number, turnCount: number): Promise<void> {
  const now = Date.now();
  await withProxyDb((db) => {
    const tx = db.transaction(() => {
      const insertTurn = db.prepare(
        `INSERT INTO conversation_turns (
          turn_id, user_id, client, question_preview, question_summary, question_source, created_at,
          inquiry_no, capture_path, question_text, question_text_suppressed, question_truncated,
          question_original_length, inquiry_base_access_class
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      for (let i = 0; i < turnCount; i += 1) {
        const created = new Date(now - 20 * 3_600_000 + i * 60_000).toISOString();
        insertTurn.run(`lucy_bulk_${i}`, "bulk-user", "claude-code", null, `bulk question ${i}`, "reported_tool", created, null, "begin", `q${i}`, 0, 0, 2, "interactive");
      }
      const insertCall = db.prepare(
        `INSERT INTO access_log (
          ts, user_id, tool, tables, outcome, duration_ms, request_id, lucy_turn_id,
          call_access_class, sql_sent, sql_exec, response_truncated, primary_status
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      for (let i = 0; i < callCount; i += 1) {
        const turnIndex = i % turnCount;
        const ts = new Date(now - 20 * 3_600_000 + i * 1000).toISOString();
        insertCall.run(
          ts,
          "bulk-user",
          i % 3 === 0 ? "lucy_catalog" : "lucy_query",
          "[\"dataforai.orders\"]",
          i % 5 === 0 ? "error" : i % 7 === 0 ? "denied" : "ok",
          10 + (i % 50),
          `bulk-req-${i}`,
          `lucy_bulk_${turnIndex}`,
          i % 4 === 0 ? "integration" : "interactive",
          i % 2 === 0 ? "yes" : "no",
          i % 6 === 0 ? "failed" : "ok",
          i % 3 === 0 ? 1 : 0,
          i % 5 === 0 ? "failed" : "succeeded"
        );
      }
    });
    tx();
  });
}

describe("REQ-0314 T3 — trace-read index maintenance", () => {
  it("creates all five trace-read indexes synchronously on small databases", async () => {
    await withProxyDb((db) => {
      for (const name of [
        "idx_al_access_class_ts",
        "idx_al_ts_duration",
        "idx_al_probe_turn",
        "idx_al_probe_id",
        "idx_al_trace_cover"
      ]) {
        db.exec(`DROP INDEX IF EXISTS ${name}`);
      }
    });
    const { AUDIT_TRACE_INDEX_NAMES, ensureAuditTraceIndexes } = await import(
      "../admin/audit-index-maintenance"
    );
    const database = new Database(auditDbPath);
    try {
      ensureAuditTraceIndexes(database, auditDbPath);
      // Idempotent: a second call finds every index present and does nothing.
      ensureAuditTraceIndexes(database, auditDbPath);
      const rows = database
        .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'access_log'")
        .all() as Array<{ name: string; sql: string }>;
      const byName = new Map(rows.map((row) => [row.name, row.sql]));
      for (const name of AUDIT_TRACE_INDEX_NAMES) {
        expect(byName.has(name), name).toBe(true);
      }
      expect(byName.get("idx_al_access_class_ts")).toContain("access_log(call_access_class, ts)");
      expect(byName.get("idx_al_ts_duration")).toContain("access_log(ts, duration_ms)");
      expect(byName.get("idx_al_probe_turn")).toContain(
        "access_log(lucy_turn_id, id) WHERE call_access_class = 'probe'"
      );
      expect(byName.get("idx_al_probe_id")).toContain(
        "access_log(id) WHERE call_access_class = 'probe'"
      );
      expect(byName.get("idx_al_trace_cover")).toContain(
        "access_log(ts, id, tool, outcome, primary_status, call_access_class, sql_sent, sql_exec, response_truncated, lucy_platform, (tables IS NOT NULL))"
      );
    } finally {
      database.close();
    }
  });
});

describe("REQ-0314 PR1 — covering index plans after ANALYZE on skewed scale data", () => {
  it("keeps window counts and calls summary/facets on covering indexes, never idx_al_duration or heap lookups", async () => {
    await withProxyDb(() => undefined);
    const db = new Database(auditDbPath);
    try {
      const now = Date.now();
      const since = new Date(now - 22 * 3_600_000).toISOString();
      const until = new Date(now + 60_000).toISOString();
      const totalSince = new Date(now - 21 * 3_600_000).toISOString();
      const rowCount = 20_000;
      const insert = db.prepare(
        `INSERT INTO access_log (
          ts, user_id, tool, tables, outcome, duration_ms, request_id, lucy_turn_id,
          call_access_class, sql_sent, sql_exec, response_truncated, primary_status, lucy_platform
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      db.transaction(() => {
        for (let i = 0; i < rowCount; i += 1) {
          insert.run(
            new Date(now - 20 * 3_600_000 + i * 1000).toISOString(),
            `u-${i % 4}`,
            i % 3 === 0 ? "lucy_catalog" : "lucy_query",
            i % 4 === 0 ? null : "[\"dataforai.orders\"]",
            i % 5 === 0 ? "error" : i % 7 === 0 ? "denied" : "ok",
            i % 20 === 0 ? 5000 : 10,
            `skew-req-${i}`,
            `skew_turn_${i % 50}`,
            i % 4 === 0 ? "integration" : "interactive",
            i % 2 === 0 ? "yes" : "no",
            i % 6 === 0 ? "failed" : "ok",
            i % 3 === 0 ? 1 : 0,
            i % 5 === 0 ? "failed" : "succeeded",
            i % 10 === 0 ? "mcp-playground" : null
          );
        }
      })();
      db.exec("ANALYZE");

      const details = (sql: string, params: Record<string, unknown>): string =>
        (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(params) as Array<{ detail: string }>)
          .map((row) => row.detail)
          .join("\n");

      // Fix 1: explicit-`since` window counts must stay on covering indexes.
      const core = await import("../admin/audit-inquiry-trace-query-core");
      expect(core.loadWindowCallCountsFor(db, totalSince, since, 100, null)).toEqual({
        totalCallsInWindow: rowCount,
        slowCallsInFilter: 1000
      });
      expect(core.loadWindowCallCountsFor(db, since, since, 100, null)).toEqual({
        totalCallsInWindow: rowCount,
        slowCallsInFilter: 1000
      });
      expect(core.loadWindowCallCountsFor(db, totalSince, since, 100, "u-0")).toEqual({
        totalCallsInWindow: rowCount,
        slowCallsInFilter: 1000
      });

      const slowSumPlan = details(
        `SELECT COALESCE(SUM(CASE WHEN duration_ms > @p95 THEN 1 ELSE 0 END), 0) AS cnt
           FROM access_log WHERE ts >= @since`,
        { p95: 100, since }
      );
      expect(slowSumPlan).toContain("COVERING INDEX idx_al_ts_duration");
      expect(slowSumPlan).not.toContain("idx_al_duration");

      const combinedPlan = details(
        `SELECT COUNT(*) AS total_cnt,
                COALESCE(SUM(CASE WHEN duration_ms > @p95 THEN 1 ELSE 0 END), 0) AS slow_cnt
           FROM access_log WHERE ts >= @since`,
        { p95: 100, since }
      );
      expect(combinedPlan).toContain("COVERING INDEX idx_al_ts_duration");
      expect(combinedPlan).not.toContain("idx_al_duration");

      const totalPlan = details(
        `SELECT COUNT(*) AS cnt FROM access_log WHERE ts >= @since`,
        { since: totalSince }
      );
      expect(totalPlan).toMatch(/COVERING INDEX idx_al_ts/);
      expect(totalPlan).not.toContain("idx_al_duration");

      const slowUserPlan = details(
        `SELECT COUNT(*) AS cnt FROM access_log
          WHERE user_id = @user AND ts >= @since AND +duration_ms > @p95`,
        { user: "u-0", since, p95: 100 }
      );
      expect(slowUserPlan).toContain("idx_al_user_ts");
      expect(slowUserPlan).not.toContain("idx_al_duration");

      // Fix 3: summarizeCallsSql + all six direct calls facets are covering.
      const proto = protocolConditionSql("access_log").sql;
      const grade = accessGradeSql("access_log").sql;
      const where = [
        "+access_log.id <= @maxCallId",
        "access_log.ts >= @since",
        "access_log.ts <= @until",
        `NOT ${proto}`,
        `(${grade}) <> 'connect'`
      ].join(" AND ");
      const params = { maxCallId: rowCount, since, until };
      const protoCoalesced = `COALESCE((${proto}), 0)`;
      const summarizeSql = `SELECT
          CASE WHEN typeof(access_log.primary_status) = 'text' THEN access_log.primary_status ELSE NULL END AS primary_status,
          CASE WHEN typeof(access_log.outcome) = 'text' THEN access_log.outcome ELSE NULL END AS outcome,
          COUNT(*) AS cnt,
          COALESCE(SUM(CASE WHEN ${protoCoalesced} THEN 1 ELSE 0 END), 0) AS protocol_calls,
          COALESCE(SUM(CASE WHEN ${protoCoalesced} THEN 0 ELSE 1 END), 0) AS business_calls,
          COALESCE(SUM(CASE WHEN typeof(access_log.outcome) = 'text' AND access_log.outcome = 'denied' THEN 1 ELSE 0 END), 0) AS denied_calls,
          COALESCE(SUM(CASE WHEN NOT ${protoCoalesced} AND access_log.tables IS NOT NULL THEN 1 ELSE 0 END), 0) AS data_bearing_calls
        FROM access_log WHERE ${where} GROUP BY 1, 2`;
      const summarizePlan = details(summarizeSql, params);
      expect(summarizePlan).toContain("COVERING INDEX idx_al_trace_cover");
      expect(summarizePlan).not.toContain("idx_al_duration");

      const sqlLiterals = (values: readonly string[]) =>
        values.map((value) => `'${value.replaceAll("'", "''")}'`).join(", ");
      const facetExpressions: Record<string, string> = {
        accessClass: `CASE WHEN (typeof(access_log.call_access_class) = 'text' AND access_log.call_access_class IN (${sqlLiterals(TRACE_ACCESS_CLASS_VALUES)})) THEN access_log.call_access_class ELSE 'unclassified' END`,
        outcome: `CASE WHEN (typeof(access_log.outcome) = 'text' AND access_log.outcome IN ('ok', 'error', 'denied', 'budget_stop')) THEN access_log.outcome WHEN access_log.primary_status = 'budget_stopped' THEN 'budget_stop' ELSE 'unknown' END`,
        truncated: `CASE WHEN access_log.response_truncated IN (1, '1') THEN 'true' WHEN access_log.response_truncated IN (0, '0') THEN 'false' ELSE 'unknown' END`,
        sqlSent: `CASE WHEN (typeof(access_log.sql_sent) = 'text' AND access_log.sql_sent IN (${sqlLiterals(TRACE_SQL_SENT_VALUES)})) THEN access_log.sql_sent ELSE 'unknown' END`,
        sqlExec: `CASE WHEN (typeof(access_log.sql_exec) = 'text' AND access_log.sql_exec IN (${sqlLiterals(TRACE_SQL_EXEC_VALUES)})) THEN access_log.sql_exec ELSE 'unknown' END`,
        tool: `COALESCE(access_log.tool, '')`
      };
      for (const [facet, expr] of Object.entries(facetExpressions)) {
        const facetPlan = details(
          `SELECT ${expr} AS value, COUNT(*) AS cnt FROM access_log WHERE ${where} GROUP BY 1`,
          params
        );
        expect(facetPlan, facet).toContain("COVERING INDEX idx_al_trace_cover");
        expect(facetPlan, facet).not.toContain("idx_al_duration");
        expect(facetPlan, facet).not.toContain("INTEGER PRIMARY KEY");
      }
    } finally {
      db.close();
    }
  });
});

describe("REQ-0314 T1/T2/T4 — >50k row window, index plans, readToken paging", () => {
  it("serves calls/turns pages and native facets on 60k rows without the legacy cap", async () => {
    const now = Date.now();
    const since = new Date(now - 22 * 3_600_000).toISOString();
    const until = new Date(now + 60_000).toISOString();
    await seedBulkCallsAndTurns(60_000, 300);
    const built = await startApp();

    const page1 = await injectJson(
      built,
      buildTraceListUrl("calls", since, until, { accessClass: "all", includeProtocol: "true", accessGrade: "all" })
    );
    expect(page1.status).toBe(200);
    expect(page1.body.data.total).toBe(60_000);
    expect(page1.body.data.totalExact).toBe(true);
    expect(page1.body.data.partialScan).toBe(false);
    expect(page1.body.data.entries).toHaveLength(50);
    const token = page1.body.data.traceRead.readToken as string;
    expect(token).toEqual(expect.any(String));

    const page2Params = echoTraceFiltersQuery(page1.body.data.traceRead, { limit: "50", offset: "50" });
    const page2 = await injectJson(built, `/api/admin/audit?${page2Params.toString()}`);
    expect(page2.status).toBe(200);
    expect(page2.body.data.total).toBe(60_000);
    expect(page2.body.data.entries).toHaveLength(50);
    const page1Ids = new Set(page1.body.data.entries.map((entry: any) => entry.id));
    for (const entry of page2.body.data.entries) expect(page1Ids.has(entry.id)).toBe(false);

    const turnsPage1 = await injectJson(
      built,
      buildTraceListUrl("turns", since, until, { accessClass: "all", source: "reported" })
    );
    expect(turnsPage1.status).toBe(200);
    expect(turnsPage1.body.data.total).toBe(300);
    expect(turnsPage1.body.data.totalExact).toBe(true);
    expect(turnsPage1.body.data.entries).toHaveLength(50);
    const turnsToken = turnsPage1.body.data.traceRead.readToken as string;
    const turnsPage2Params = echoTraceFiltersQuery(turnsPage1.body.data.traceRead, { limit: "50", offset: "50" });
    const turnsPage2 = await injectJson(built, `/api/admin/audit/turns?${turnsPage2Params.toString()}`);
    expect(turnsPage2.status).toBe(200);
    expect(turnsPage2.body.data.total).toBe(300);
    expect(turnsPage2.body.data.entries).toHaveLength(50);
    const turnsPage1Ids = new Set(turnsPage1.body.data.entries.map((entry: any) => entry.id));
    for (const entry of turnsPage2.body.data.entries) expect(turnsPage1Ids.has(entry.id)).toBe(false);
    expect(turnsToken).toEqual(expect.any(String));

    for (const facet of ["accessClass", "outcome", "tool", "questionState", "truncated", "sqlSent", "sqlExec"]) {
      const facetRes = await injectJson(
        built,
        `/api/admin/audit/facets?${echoTraceFiltersQuery(page1.body.data.traceRead, { view: "calls", facet }).toString()}`
      );
      expect(facetRes.status, facet).toBe(200);
      expect(facetRes.body.data.status, facet).toBe("ready");
    }
    for (const facet of ["accessClass", "outcome", "tool"]) {
      const facetRes = await injectJson(
        built,
        `/api/admin/audit/facets?${echoTraceFiltersQuery(turnsPage1.body.data.traceRead, { view: "turns", facet }).toString()}`
      );
      expect(facetRes.status, `turns ${facet}`).toBe(200);
      expect(facetRes.body.data.status, `turns ${facet}`).toBe("ready");
    }

    const planDb = new Database(auditDbPath, { readonly: true });
    try {
      const callPlan = planDb
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT * FROM access_log
            WHERE access_log.ts >= ? AND access_log.ts <= ? AND access_log.id <= ?
            ORDER BY access_log.ts DESC, access_log.id DESC LIMIT 50 OFFSET 0`
        )
        .all(since, until, 60_000) as Array<{ detail: string }>;
      expect(callPlan.some((row) => row.detail.includes("idx_al_ts") || row.detail.includes("USING INDEX"))).toBe(true);

      const turnPlan = planDb
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT * FROM conversation_turns
            WHERE (inquiry_no IS NULL OR inquiry_no <= ?) AND created_at >= ? AND created_at <= ?
            ORDER BY created_at DESC, turn_id DESC LIMIT 50 OFFSET 0`
        )
        .all(0, since, until) as Array<{ detail: string }>;
      expect(turnPlan.some((row) => row.detail.includes("idx_ct_created"))).toBe(true);

      const inferredPlan = planDb
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT * FROM inferred_turns
            WHERE (inquiry_no IS NULL OR inquiry_no <= ?) AND started_at >= ? AND started_at <= ?
            ORDER BY started_at DESC, inferred_turn_id DESC LIMIT 50 OFFSET 0`
        )
        .all(0, since, until) as Array<{ detail: string }>;
      expect(inferredPlan.some((row) => row.detail.includes("idx_it_started"))).toBe(true);

      // REQ-0314 PR1: p95 + slow-call counts use the covering index.
      const p95Plan = planDb
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT duration_ms FROM access_log WHERE ts >= ? ORDER BY duration_ms ASC LIMIT 1 OFFSET ?`
        )
        .all(since, 5) as Array<{ detail: string }>;
      expect(p95Plan.some((row) => row.detail.includes("COVERING INDEX idx_al_ts_duration"))).toBe(true);

      const slowCountPlan = planDb
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT COUNT(*) AS total_cnt,
                  COALESCE(SUM(CASE WHEN duration_ms > ? THEN 1 ELSE 0 END), 0) AS slow_cnt
             FROM access_log WHERE ts >= ?`
        )
        .all(30, since) as Array<{ detail: string }>;
      expect(slowCountPlan.some((row) => row.detail.includes("COVERING INDEX idx_al_ts_duration"))).toBe(true);

      // REQ-0314 PR1: correlated probeExists uses the partial covering indexes.
      // SQLite labels idx_al_probe_turn "USING INDEX" (not "COVERING") because
      // its partial-index predicate column `call_access_class` sits past column
      // ordinal 64 on the wide access_log table; EXPLAIN still shows no column
      // read from the access_log table cursor (index-only, inert DeferredSeek).
      const probeTurnSql = `SELECT ct.turn_id FROM conversation_turns ct
            WHERE EXISTS (SELECT 1 FROM access_log al
                           WHERE al.lucy_turn_id = ct.turn_id
                             AND al.id <= ?
                             AND al.call_access_class = 'probe')`;
      const probeTurnPlan = planDb
        .prepare(`EXPLAIN QUERY PLAN ${probeTurnSql}`)
        .all(60_000) as Array<{ detail: string }>;
      expect(probeTurnPlan.some((row) => row.detail.includes("INDEX idx_al_probe_turn"))).toBe(true);
      expect(probeTurnPlan.some((row) => row.detail.includes("SCAN al"))).toBe(false);
      const probeTurnOps = planDb.prepare(`EXPLAIN ${probeTurnSql}`).all(60_000) as Array<{
        opcode: string;
        p1: number;
        p4: unknown;
      }>;
      // Table cursors are opened with a numeric column-count p4; index cursors
      // carry a "k(...)" key descriptor.
      const probeTurnTableCursors = new Set(
        probeTurnOps
          .filter(
            (op) =>
              op.opcode === "OpenRead" &&
              typeof op.p4 === "string" &&
              /^\d+$/.test(op.p4)
          )
          .map((op) => op.p1)
      );
      expect(
        probeTurnOps.some((op) => op.opcode === "Column" && probeTurnTableCursors.has(op.p1))
      ).toBe(false);
    } finally {
      planDb.close();
    }
  }, 60_000);

  it("creates all five trace-read indexes off-thread for large existing DBs without blocking readyz", async () => {
    const expectedIndexes = [
      "idx_al_access_class_ts",
      "idx_al_ts_duration",
      "idx_al_probe_turn",
      "idx_al_probe_id",
      "idx_al_trace_cover"
    ];
    const now = Date.now();
    const since = new Date(now - 22 * 3_600_000).toISOString();
    const until = new Date(now + 60_000).toISOString();
    await seedBulkCallsAndTurns(60_000, 10);
    await withProxyDb((db) => {
      for (const name of expectedIndexes) db.exec(`DROP INDEX IF EXISTS ${name}`);
    });
    const built = await startApp();
    const livez = await injectJson(built, "/api/livez");
    expect(livez.status).toBe(200);
    const readyzStartedAt = Date.now();
    const readyz = await injectJson(built, "/api/readyz");
    // The MCP port is not bound in this harness so readyz may report 503, but
    // it must answer immediately instead of blocking on index creation.
    expect([200, 503]).toContain(readyz.status);
    expect(Date.now() - readyzStartedAt).toBeLessThan(2_000);

    const startedAt = Date.now();
    const list = await injectJson(
      built,
      buildTraceListUrl("calls", since, until, { accessClass: "all", includeProtocol: "true", accessGrade: "all" })
    );
    expect(list.status).toBe(200);
    expect(list.body.data.total).toBe(60_000);
    expect(Date.now() - startedAt).toBeLessThan(10_000);

    let missing: string[] = [...expectedIndexes];
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const probe = new Database(auditDbPath, { readonly: true });
      try {
        const rows = probe
          .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'access_log'")
          .all() as Array<{ name: string }>;
        const names = new Set(rows.map((row) => row.name));
        missing = expectedIndexes.filter((name) => !names.has(name));
      } finally {
        probe.close();
      }
      if (missing.length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(missing).toEqual([]);
  }, 60_000);
});

// ─── operation_id > 20,000 bug fix ──────────────────────────────────────────

describe("REQ-0314 T2 — operation_id beyond 20,000", () => {
  it("keeps newest call/turn delivery outcomes accurate with >20,500 distinct operation_ids", async () => {
    const now = Date.now();
    const since = new Date(now - 22 * 86_400_000).toISOString();
    const until = new Date(now + 60_000).toISOString();

    const { openSecurityStore } = await import("../security/store");
    const opened = openSecurityStore(projectRoot, { now: () => Date.now() });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const store = opened.value;
    const received = store.appendEvent({
      eventId: "ev-req0314-rec",
      operationId: "op-newest-req0314",
      phase: "received",
      actor: "audit-user",
      actorType: "mcp"
    });
    const delivered = store.appendEvent({
      eventId: "ev-req0314-del",
      operationId: "op-newest-req0314",
      phase: "response_delivered",
      actor: "audit-user",
      actorType: "mcp"
    });
    expect(received.ok && delivered.ok).toBe(true);
    const maxSeqResult = store.maxEventSeq();
    expect(maxSeqResult.ok).toBe(true);
    const maxSeq = maxSeqResult.ok ? maxSeqResult.value : 0;
    store.close();

    await withProxyDb((db) => {
      const tx = db.transaction(() => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS security_projection_cursor (
            projector TEXT PRIMARY KEY,
            last_seq INTEGER NOT NULL,
            updated_at TEXT NOT NULL DEFAULT ''
          );
          CREATE TABLE IF NOT EXISTS security_operation_projection (
            operation_id TEXT PRIMARY KEY,
            state TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT '',
            last_seq INTEGER NOT NULL
          );
        `);
        const insertCall = db.prepare(
          `INSERT INTO access_log (
            ts, user_id, tool, tables, outcome, duration_ms, request_id, lucy_turn_id,
            call_access_class, sql_sent, sql_exec, response_truncated, operation_id, primary_status
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        );
        for (let i = 0; i < 20_500; i += 1) {
          insertCall.run(
            new Date(now - 20 * 86_400_000 + i * 1000).toISOString(),
            "old-user",
            "lucy_query",
            "[\"dataforai.orders\"]",
            "ok",
            5,
            `old-req-${i}`,
            null,
            "interactive",
            "yes",
            "ok",
            0,
            `op-old-${i}`,
            "succeeded"
          );
        }
        db.prepare(
          `INSERT INTO conversation_turns (
            turn_id, user_id, client, question_summary, question_source, created_at, inquiry_no,
            capture_path, question_text, question_text_suppressed, question_truncated,
            question_original_length, inquiry_base_access_class
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).run(
          "lucy_newest_turn",
          "audit-user",
          "claude-code",
          "newest question",
          "reported_tool",
          new Date(now - 30_000).toISOString(),
          null,
          "begin",
          "newest?",
          0,
          0,
          4,
          "interactive"
        );
        insertCall.run(
          new Date(now - 20_000).toISOString(),
          "audit-user",
          "lucy_query",
          "[\"dataforai.orders\"]",
          "ok",
          12,
          "newest-req",
          "lucy_newest_turn",
          "interactive",
          "yes",
          "ok",
          1,
          "op-newest-req0314",
          "succeeded"
        );
        db.prepare(
          "INSERT INTO security_projection_cursor (projector, last_seq, updated_at) VALUES (?,?,?)"
        ).run("audit.operations", maxSeq, new Date().toISOString());
        db.prepare(
          "INSERT INTO security_operation_projection (operation_id, state, detail, last_seq) VALUES (?,?,?,?)"
        ).run("op-newest-req0314", "delivered", "", maxSeq);
      });
      tx();
    });

    const built = await startApp();
    const calls = await injectJson(
      built,
      buildTraceListUrl("calls", since, until, { accessClass: "all", includeProtocol: "true", accessGrade: "all" })
    );
    expect(calls.status).toBe(200);
    const newestCall = calls.body.data.entries.find((entry: any) => entry.requestId === "newest-req");
    expect(newestCall).toBeTruthy();
    expect(newestCall.trace.deliveryOutcome.state).toBe("delivered");
    expect(newestCall.trace.deliveryOutcome.reason).not.toBe("legacy");

    const turns = await injectJson(
      built,
      buildTraceListUrl("turns", since, until, { accessClass: "all", source: "reported", limit: "10" })
    );
    expect(turns.status).toBe(200);
    const newestTurn = turns.body.data.entries.find((entry: any) => entry.id === "lucy_newest_turn");
    expect(newestTurn).toBeTruthy();
    expect(newestTurn.trace.resultShapes).toContain("truncated_delivery");
  }, 60_000);
});

// ─── Concurrent write + readToken pagination stability ──────────────────────

describe("REQ-0314 T4 — readToken paging stability under concurrent writes", () => {
  it("keeps calls and turns pages duplicate-free and complete when rows append mid-pagination", async () => {
    const now = Date.now();
    const since = new Date(now - 3_600_000).toISOString();
    const until = new Date(now).toISOString();
    await withProxyDb((db) => {
      const tx = db.transaction(() => {
        const insertTurn = db.prepare(
          `INSERT INTO conversation_turns (
            turn_id, user_id, client, question_summary, question_source, created_at, inquiry_no,
            capture_path, question_text, question_text_suppressed, question_truncated,
            question_original_length, inquiry_base_access_class
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
        );
        const insertCall = db.prepare(
          `INSERT INTO access_log (ts, user_id, tool, tables, outcome, duration_ms, request_id, lucy_turn_id, call_access_class)
           VALUES (?,?,?,?,?,?,?,?,?)`
        );
        for (let i = 0; i < 25; i += 1) {
          insertTurn.run(`lucy_page_${i}`, "page-user", "claude-code", `question ${i}`, "reported_tool", new Date(now - 120_000 + i * 1000).toISOString(), null, "begin", `q${i}`, 0, 0, 2, "interactive");
        }
        for (let i = 0; i < 120; i += 1) {
          insertCall.run(
            new Date(now - 115_000 + i * 500).toISOString(),
            "page-user",
            "lucy_query",
            "[\"dataforai.orders\"]",
            "ok",
            10,
            `page-req-${i}`,
            `lucy_page_${i % 25}`,
            "interactive"
          );
        }
      });
      tx();
    });
    const built = await startApp();

    const callsPage0 = await injectJson(
      built,
      buildTraceListUrl("calls", since, until, { accessClass: "all", limit: "10" })
    );
    expect(callsPage0.status).toBe(200);
    const callsTotal = callsPage0.body.data.total;
    expect(callsTotal).toBe(120);
    const callsTraceRead = callsPage0.body.data.traceRead;
    const initialCallIds = new Set<number>(callsPage0.body.data.entries.map((entry: any) => entry.id));

    const turnsPage0 = await injectJson(
      built,
      buildTraceListUrl("turns", since, until, { accessClass: "all", source: "reported", limit: "10" })
    );
    expect(turnsPage0.status).toBe(200);
    const turnsTraceRead = turnsPage0.body.data.traceRead;
    const initialTurnIds = turnsPage0.body.data.entries.map((entry: any) => entry.id);

    // Concurrent append after the page-0 watermark was captured.
    const writer = new Database(auditDbPath);
    try {
      writer.pragma("busy_timeout = 4000");
      const insertTurn = writer.prepare(
        `INSERT INTO conversation_turns (
          turn_id, user_id, client, question_summary, question_source, created_at, inquiry_no,
          capture_path, question_text, question_text_suppressed, question_truncated,
          question_original_length, inquiry_base_access_class
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      const insertCall = writer.prepare(
        `INSERT INTO access_log (ts, user_id, tool, tables, outcome, duration_ms, request_id, lucy_turn_id, call_access_class)
         VALUES (?,?,?,?,?,?,?,?,?)`
      );
      for (let i = 0; i < 5; i += 1) {
        insertTurn.run(`lucy_late_${i}`, "page-user", "claude-code", `late ${i}`, "reported_tool", new Date(now + 60_000 + i * 1000).toISOString(), null, "begin", `late${i}`, 0, 0, 4, "interactive");
        insertCall.run(new Date(now + 70_000 + i * 1000).toISOString(), "page-user", "lucy_query", "[\"dataforai.orders\"]", "ok", 9, `late-req-${i}`, `lucy_late_${i}`, "interactive");
      }
    } finally {
      writer.close();
    }

    const seenCallIds = new Set<number>();
    for (const id of initialCallIds) seenCallIds.add(id);
    for (let offset = 10; offset < callsTotal; offset += 10) {
      const params = echoTraceFiltersQuery(callsTraceRead, { limit: "10", offset: String(offset) });
      const page = await injectJson(built, `/api/admin/audit?${params.toString()}`);
      expect(page.status).toBe(200);
      expect(page.body.data.total).toBe(120);
      expect(page.body.data.entries).toHaveLength(10);
      for (const entry of page.body.data.entries) {
        expect(entry.requestId.startsWith("page-req-"), `no late row ${entry.requestId}`).toBe(true);
        expect(seenCallIds.has(entry.id), `no duplicate ${entry.id}`).toBe(false);
        seenCallIds.add(entry.id);
      }
    }
    expect(seenCallIds.size).toBe(120);

    const seenTurnIds = new Set<string>(initialTurnIds);
    for (let offset = 10; offset < 25; offset += 10) {
      const params = echoTraceFiltersQuery(turnsTraceRead, { limit: "10", offset: String(offset) });
      const page = await injectJson(built, `/api/admin/audit/turns?${params.toString()}`);
      expect(page.status).toBe(200);
      expect(page.body.data.total).toBe(25);
      for (const entry of page.body.data.entries) {
        expect(entry.id.startsWith("lucy_page_"), `no late turn ${entry.id}`).toBe(true);
        expect(seenTurnIds.has(entry.id), `no duplicate turn ${entry.id}`).toBe(false);
        seenTurnIds.add(entry.id);
      }
    }
    expect(seenTurnIds.size).toBe(25);
  }, 60_000);
});

// ─── 31-day window guard on both endpoints ──────────────────────────────────

describe("REQ-0314 T2 — 31-day guard parity on /api/admin/audit and /api/admin/audit/turns", () => {
  it("rejects 32-day windows on both endpoints and exempts readToken/deep-link requests", async () => {
    const built = await startApp();
    const until = new Date();
    const since = new Date(until.getTime() - 32 * 86_400_000);
    const sinceParam = encodeURIComponent(since.toISOString());
    const untilParam = encodeURIComponent(until.toISOString());

    for (const url of [
      `/api/admin/audit?traceSchema=1&since=${sinceParam}&until=${untilParam}&limit=1`,
      `/api/admin/audit/turns?traceSchema=1&since=${sinceParam}&until=${untilParam}&limit=1`,
      `/api/admin/audit/turns?since=${sinceParam}&until=${untilParam}&limit=1`
    ]) {
      const res = await injectJson(built, url);
      expect(res.status, url).toBe(400);
      expect(res.body.error.code, url).toBe("AUDIT_TIME_RANGE_EXCEEDED");
      expect(res.body.error.detail.maxDays, url).toBe(31);
      expect(res.body.error.detail.requestedDays, url).toBeGreaterThan(31);
    }

    for (const url of [
      `/api/admin/audit?traceSchema=1&since=not-a-date&limit=1`,
      `/api/admin/audit/turns?traceSchema=1&since=not-a-date&limit=1`
    ]) {
      const res = await injectJson(built, url);
      expect(res.status, url).toBe(400);
      expect(res.body.error.code, url).toBe("AUDIT_INVALID_TIMESTAMP");
      expect(res.body.error.detail.param, url).toBe("since");
    }

    // readToken pagination skips the window guard (the token carries its own window).
    const tokenSkip = await injectJson(
      built,
      `/api/admin/audit/turns?traceSchema=1&readToken=bogus-token&since=${sinceParam}&until=${untilParam}&limit=1`
    );
    expect(tokenSkip.status).toBe(400);
    expect(tokenSkip.body.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

    // Exact turnId/key deep-links without since/until are not rejected by the window guard.
    const deepLink = await injectJson(
      built,
      "/api/admin/audit/turns?turnId=lucy_missing_deep_link&limit=1"
    );
    expect(deepLink.status).not.toBe(400);
    expect(deepLink.body?.error?.code ?? "").not.toBe("AUDIT_TIME_RANGE_EXCEEDED");
  }, 30_000);
});

// ─── Bounded stream scan (partialScan) & facet budget ───────────────────────

describe("REQ-0314 T1/T2/T4 — bounded streaming degradation", () => {
  it("returns 200 partialScan/hasMore/totalExact=false when deliveryState or shape exceeds the row budget", async () => {
    process.env.LUCY_AUDIT_TRACE_STREAM_MAX_ROWS = "5";
    process.env.LUCY_AUDIT_TRACE_STREAM_MAX_MS = "60000";
    const now = Date.now();
    const since = new Date(now - 21 * 3_600_000).toISOString();
    const until = new Date(now + 60_000).toISOString();
    await seedBulkCallsAndTurns(30, 12);
    const built = await startApp();

    const callsStream = await injectJson(
      built,
      buildTraceListUrl("calls", since, until, {
        accessClass: "all",
        includeProtocol: "true",
        accessGrade: "all",
        deliveryState: "delivered"
      })
    );
    expect(callsStream.status).toBe(200);
    expect(callsStream.body.data.partialScan).toBe(true);
    expect(callsStream.body.data.hasMore).toBe(true);
    expect(callsStream.body.data.totalExact).toBe(false);
    expect(callsStream.body.data.scannedRows).toBe(5);

    const turnsStream = await injectJson(
      built,
      buildTraceListUrl("turns", since, until, { accessClass: "all", shape: "budget_stop" })
    );
    expect(turnsStream.status).toBe(200);
    expect(turnsStream.body.data.partialScan).toBe(true);
    expect(turnsStream.body.data.hasMore).toBe(true);
    expect(turnsStream.body.data.totalExact).toBe(false);
    expect(turnsStream.body.data.scannedRows).toBe(5);

    const noCapRefusal = await injectJson(
      built,
      buildTraceListUrl("calls", since, until, {
        accessClass: "all",
        includeProtocol: "true",
        accessGrade: "all",
        deliveryState: "delivered"
      })
    );
    expect(noCapRefusal.status).toBe(200);
  }, 30_000);

  it("degrades only the deliveryState facet on budget while the 7 native facets stay ready", async () => {
    process.env.LUCY_AUDIT_TRACE_FACET_MAX_ROWS = "3";
    const now = Date.now();
    const since = new Date(now - 21 * 3_600_000).toISOString();
    const until = new Date(now + 60_000).toISOString();
    await seedBulkCallsAndTurns(20, 4);
    const built = await startApp();

    const list = await injectJson(
      built,
      buildTraceListUrl("calls", since, until, { accessClass: "all", includeProtocol: "true", accessGrade: "all" })
    );
    expect(list.status).toBe(200);
    const traceRead = list.body.data.traceRead;

    for (const facet of ["accessClass", "outcome", "tool", "questionState", "truncated", "sqlSent", "sqlExec"]) {
      const res = await injectJson(
        built,
        `/api/admin/audit/facets?${echoTraceFiltersQuery(traceRead, { view: "calls", facet }).toString()}`
      );
      expect(res.status, facet).toBe(200);
      expect(res.body.data.status, facet).toBe("ready");
    }
    const wrapped = await injectJson(
      built,
      `/api/admin/audit/facets?${echoTraceFiltersQuery(traceRead, { view: "calls", facet: "deliveryState" }).toString()}`
    );
    expect(wrapped.status).toBe(200);
    expect(wrapped.body.data.status).toBe("unavailable");
    expect(["budget_exceeded", "timeout"]).toContain(wrapped.body.data.reason);
    expect(wrapped.body.data.values).toBeNull();
  }, 30_000);
});

// ─── Security boundary ──────────────────────────────────────────────────────

describe("REQ-0314 — read-only worker security boundary", () => {
  it("keeps readonly DB handles and excludes HMAC keys / SecurityStore handles from worker and core", async () => {
    const workerSrc = await readFile(new URL("../admin/audit-trace-read-worker.mjs", import.meta.url), "utf8");
    const coreSrc = await readFile(new URL("../admin/audit-inquiry-trace-query-core.ts", import.meta.url), "utf8");
    expect(workerSrc).toContain("readonly: true");
    expect(workerSrc).toContain("fileMustExist: true");
    expect(workerSrc).toContain("busy_timeout = 4000");
    expect(workerSrc).not.toMatch(/createHmac\s*\(|getSecurityStore\s*\(|openSecurityStore\s*\(/);
    expect(coreSrc).not.toMatch(/audit-write-health|inferred-turn-maintainer|security\/instance|request-actor|createHmac/);
  });
});

// Tencent saw repeated /turns 503s even for a small time window. Assert actual
// ledger fan-out rather than relying on CPU-dependent elapsed time thresholds.
describe("REQ-0314 — turns ledger scope", () => {
  it("reads operations only for visible page keys, with the captured ledger watermark", async () => {
    const { now } = await seedGoldenFixture();
    const core = await import("../admin/audit-inquiry-trace-query-core");
    await withProxyDb((database) => {
      database.exec("UPDATE access_log SET operation_id = 'op-' || id");
      const asOfIso = new Date(now).toISOString();
      const freshSeed = {
        maxLedgerSeq: 91, bootId: "test", liveReadSeq: 1, asOfIso, issuedAt: asOfIso,
        expiresAt: new Date(now + 60_000).toISOString()
      };
      const watermark = core.buildWatermarkFromFresh({
        ...freshSeed, maxCallId: 13, maxInquiryNo: 7, maxAuthFailureId: 2,
        sopCursor: 0, membershipGeneration: 0
      });
      for (const [accessClass, turnId, expected] of [
        ["all", "inf_turn_session", ["op-13"]],
        ["interactive", "lucy_turn_d", ["op-9", "op-10"]]
      ] as const) {
        const first = vi.fn((_ids: readonly string[]) => ({}));
        const events = vi.fn((_ids: readonly string[], _maxSeq: number) => ({}));
        const result = core.runTraceTurnsQueryCore({
          database, asOfMs: now, asOfIso, fresh: true, freshSeed, watermark,
          filters: {
            since: new Date(now - 240_000).toISOString(), until: null,
            hours: "24", source: "all", accessClass, inquiryKind: "all"
          },
          reader: {
            firstSeqByOperations: first,
            listEventsByOperationsAt: events,
            projectionStatus: () => ({ complete: true, cursor: 91, latestSeq: 91, lag: 0, delayMs: 0 })
          },
          liveOperationIds: new Set(), writeHealthFailures: 0, inferredRebuild: null,
          limit: 1, offset: 0, token: ""
        });
        expect(result).toMatchObject({ kind: "ok", data: { entries: [{ id: turnId }] } });
        expect(first.mock.calls.flatMap(([ids]) => ids).sort()).toEqual([...expected].sort());
        expect(events.mock.calls.flatMap(([ids]) => ids).sort()).toEqual([...expected].sort());
        expect(events.mock.calls.every(([, seq]) => seq === freshSeed.maxLedgerSeq)).toBe(true);
      }
    });
  });
});
