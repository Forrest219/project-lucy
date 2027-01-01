import { CONTROL_PLANE_TOOL_NAMES } from "../ops/control-plane.js";
import {
  CANONICAL_OPS_CONTROL_PLANE_TOOLS,
  canonicalToolsByAccessGrade
} from "../mcp/tool-registry.js";

/**
 * Spec 189 — the single usage classification fact source.
 *
 * Every default-usage surface (Agent API, Governance API, call monitor,
 * audit default view, eval field panel, access map, governance evidence) must
 * classify `access_log` rows through THIS module. There is no second
 * protocol list, no second eval-probe rule and no per-page `NOT IN`.
 *
 * Three record layers (Spec 189 §4.1):
 *   - Raw Audit Record  → every row, nothing is deleted
 *   - Raw Business Tool Call → non-protocol rows (incl. eval probes)
 *   - Default Usage Call → Raw Business minus default-view-excluded probes
 *
 * The protocol set and the admission set are **different domains**
 * (Spec 189 §4.2): admission lists the JSON-RPC methods the gateway lets
 * through; protocol lists the methods that carry no business meaning. They
 * must never be asserted equal — `tools/call`, `resources/read` and
 * `prompts/get` are admitted *and* business.
 */

/** Methods that establish a session (Spec 189 §4.2). */
export const MCP_HANDSHAKE_METHODS = [
  "initialize",
  "notifications/initialized",
  "tools/list"
] as const;

/**
 * Methods that discover or probe — not a handshake, and not business usage.
 * `prompts/list` belongs here: listing prompts is pure discovery.
 *
 * `server/*` methods are NOT in this set: they carry their own transport
 * sub-type (`unknown_method`) and are covered by the prefix rule instead.
 */
export const MCP_PROBE_METHODS = [
  "ping",
  "resources/list",
  "resources/templates/list",
  "prompts/list",
  "notifications/cancelled"
] as const;

/** Named service protocol methods (the `server/*` prefix rule covers the rest). */
export const MCP_SERVER_METHODS = ["server/discover"] as const;

/**
 * The full protocol event set: handshake + probe + named server methods. Any
 * `server/`-prefixed method is a protocol event too (Spec 189 §4.2).
 */
export const MCP_PROTOCOL_METHODS = [
  ...MCP_HANDSHAKE_METHODS,
  ...MCP_PROBE_METHODS,
  ...MCP_SERVER_METHODS
] as const;

export const MCP_HANDSHAKE_METHOD_SET: ReadonlySet<string> = new Set(MCP_HANDSHAKE_METHODS);
export const MCP_PROBE_METHOD_SET: ReadonlySet<string> = new Set(MCP_PROBE_METHODS);
export const MCP_SERVER_METHOD_SET: ReadonlySet<string> = new Set(MCP_SERVER_METHODS);
export const MCP_PROTOCOL_METHOD_SET: ReadonlySet<string> = new Set(MCP_PROTOCOL_METHODS);

/** Any method whose name starts with `server/` is a service protocol method. */
export const MCP_SERVER_METHOD_PREFIX = "server/";

/** Spec 162 §7.6 — probe name markers (lower-case; matched case-insensitively). */
export const PROBE_NAME_MARKERS = ["probe-", "rds-test", "demo-mysql"] as const;

/** Argument keys that may carry a probe-ish connection / table name. */
const PROBE_NAME_KEY_PATTERN = /connection|source|table|database|schema/i;

export function isMcpHandshakeMethod(tool: string | null | undefined): boolean {
  return typeof tool === "string" && MCP_HANDSHAKE_METHOD_SET.has(tool);
}

export function isMcpProbeMethod(tool: string | null | undefined): boolean {
  return typeof tool === "string" && MCP_PROBE_METHOD_SET.has(tool);
}

/**
 * True for every protocol event: the named set plus any `server/*` method.
 * The `server/` check mirrors TypeScript `startsWith` semantics exactly
 * (case-sensitive, not SQLite's case-insensitive `LIKE`).
 */
export function isMcpProtocolMethod(tool: string | null | undefined): boolean {
  if (typeof tool !== "string" || tool.length === 0) return false;
  if (MCP_PROTOCOL_METHOD_SET.has(tool)) return true;
  return tool.startsWith(MCP_SERVER_METHOD_PREFIX);
}

/** Lower-case "contains" semantics shared by the TS and SQLite paths. */
export function hasProbeName(value: string | null | undefined): boolean {
  if (typeof value !== "string" || value.length === 0) return false;
  const lowered = value.toLowerCase();
  return PROBE_NAME_MARKERS.some((marker) => lowered.includes(marker));
}

/**
 * Spec 162 §7.6 — a probe call leaves the default usage view only when BOTH
 * hold: the args or connection name looks like a probe, AND the Token carries
 * an explicit `eval_mark`. Name-only matches stay in the default view.
 *
 * `eval_mark` is never inferred from User-Agent, `token_label` or
 * `actor_kind` (Spec 189 §4.3).
 */
export function isEvalProbeCall(input: {
  evalMark?: boolean | null;
  connectionName?: string | null;
  args?: Record<string, unknown> | null;
}): boolean {
  if (!input.evalMark) return false;
  if (hasProbeName(input.connectionName)) return true;
  const args = input.args;
  if (!args || typeof args !== "object") return false;
  for (const [key, value] of Object.entries(args)) {
    if (!PROBE_NAME_KEY_PATTERN.test(key)) continue;
    if (typeof value === "string" && hasProbeName(value)) return true;
  }
  return false;
}

/** REQ-0218 D15 — exclusive access class of one call or inquiry. */
export type AccessClass = "interactive" | "integration" | "probe";

/**
 * REQ-0218 D15 — the single call-level access-class fact source.
 *
 * The probe rule is the existing eval-probe rule (`isEvalProbeCall`): the
 * Token must carry an explicit eval mark AND a resolved source / argument
 * must look like a probe. A name-only match is not a probe. Without that
 * rule the class follows the identity's `workloadClass`; a missing or
 * unknown class is interactive, exactly as `resolveWorkloadClass`.
 *
 * Protocol calls, begin calls, denied calls and early-exit calls all reach
 * this function with no resolved sources. Client self-reported names never
 * participate.
 */
export function classifyAccessClass(input: {
  evalMark?: boolean | null;
  workloadClass?: "interactive" | "integration" | null;
  args?: Record<string, unknown> | null;
  sourceNames?: readonly (string | null | undefined)[] | null;
}): AccessClass {
  if (input.evalMark) {
    for (const sourceName of input.sourceNames ?? []) {
      if (isEvalProbeCall({ evalMark: true, connectionName: sourceName })) return "probe";
    }
    if (isEvalProbeCall({ evalMark: true, args: input.args })) return "probe";
  }
  return input.workloadClass === "integration" ? "integration" : "interactive";
}

/** The exclusive usage class of one record (Spec 189 §4). */
export type UsageClass = "protocol" | "eval_probe" | "compile" | "default_usage";

/** REQ-0377 — canonical compile tool; usage is tracked in dedicated compile counters only. */
export const COMPILE_USAGE_TOOL_NAME = "data_query_compile";

/**
 * REQ-0218 D15 — the small probe-shaped feature set derived from canonical
 * execution arguments. Only string values under connection/source/table-ish
 * keys participate; the result is never persisted.
 */
export function probeArgsFeature(
  args: Record<string, unknown> | null | undefined
): Record<string, string> | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const feature: Record<string, string> = {};
  for (const [key, value] of Object.entries(args)) {
    if (!PROBE_NAME_KEY_PATTERN.test(key)) continue;
    if (typeof value === "string" && value.length > 0) feature[key] = value;
  }
  return Object.keys(feature).length > 0 ? feature : undefined;
}

/**
 * Classify one row.
 *
 * Order matters (Spec 189 §7): protocol first, then the eval-probe split.
 * The tool name is authoritative so historical rows with an empty or stale
 * `event_type` are still classified correctly.
 */
export function isMcpGet404Probe(row: {
  tool?: string | null;
  httpMethod?: string | null;
  ingressKind?: string | null;
  outcome?: string | null;
  errorDetail?: string | null;
  statusCode?: number | null;
}): boolean {
  // REQ-0316 G-06: HTTP GET on /mcp is transport only — either an unauthenticated
  // 404 probe or an SSE stream subscription; it is never a business tool RPC.
  // Keep this predicate column-light so the SQL form can stay index-covered.
  const method = (row.httpMethod ?? row.tool ?? "").toUpperCase();
  return method === "GET";
}

export function classifyUsage(row: {
  tool?: string | null;
  evalMark?: boolean | null;
  connectionName?: string | null;
  args?: Record<string, unknown> | null;
  httpMethod?: string | null;
  ingressKind?: string | null;
  outcome?: string | null;
  errorDetail?: string | null;
  statusCode?: number | null;
}): UsageClass {
  if (isMcpGet404Probe(row)) return "protocol";
  if (isMcpProtocolMethod(row.tool)) return "protocol";
  if (row.tool === COMPILE_USAGE_TOOL_NAME) return "compile";
  if (isEvalProbeCall(row)) return "eval_probe";
  return "default_usage";
}

/**
 * Spec 189 §4.1 / §4.3 — does this row leave the default usage view?
 * Protocol rows and default-view-excluded eval probes both do; every other
 * row is a Default Usage Call.
 */
export function defaultUsageExcluded(row: {
  tool?: string | null;
  evalMark?: boolean | null;
  connectionName?: string | null;
  args?: Record<string, unknown> | null;
  httpMethod?: string | null;
  ingressKind?: string | null;
  outcome?: string | null;
  errorDetail?: string | null;
  statusCode?: number | null;
}): boolean {
  return classifyUsage(row) !== "default_usage";
}

/**
 * Raw Business Tool Call — every non-protocol row, eval probes included.
 */
export function isRawBusinessCall(row: {
  tool?: string | null;
  evalMark?: boolean | null;
  connectionName?: string | null;
  args?: Record<string, unknown> | null;
  httpMethod?: string | null;
  ingressKind?: string | null;
  outcome?: string | null;
  errorDetail?: string | null;
  statusCode?: number | null;
}): boolean {
  const usage = classifyUsage(row);
  return usage !== "protocol" && usage !== "compile";
}

/** SQL predicate excluding `data_query_compile` from ordinary usage surfaces. */
export function compileToolExclusionSql(alias?: string): SqlCondition {
  const q = qualifier(alias);
  return { sql: `COALESCE(${q}tool, '') <> '${COMPILE_USAGE_TOOL_NAME}'` };
}

// ---------------------------------------------------------------------------
// SQL condition generation
// ---------------------------------------------------------------------------

/** Safe SQL literal list: every value is a source-controlled constant. */
export function protocolMethodSqlList(): string {
  return MCP_PROTOCOL_METHODS.map((method) => `'${method.replaceAll("'", "''")}'`).join(", ");
}

/** Safe SQL literal list for the handshake subset. */
export function handshakeMethodSqlList(): string {
  return MCP_HANDSHAKE_METHODS.map((method) => `'${method.replaceAll("'", "''")}'`).join(", ");
}

/** Safe SQL literal list for the probe subset. */
export function probeMethodSqlList(): string {
  return MCP_PROBE_METHODS.map((method) => `'${method.replaceAll("'", "''")}'`).join(", ");
}

export interface SqlCondition {
  /** SQL fragment, `?`-free (all inputs are source-controlled literals). */
  sql: string;
}

function qualifier(alias: string | undefined): string {
  return alias ? `${alias}.` : "";
}

/**
 * SQL predicate matching the protocol set.
 *
 * `substr(tool, 1, 7) = 'server/'` mirrors TypeScript's `startsWith`
 * exactly — SQLite's `LIKE` would be case-insensitive and therefore
 * disagree with the TS path.
 */
export function mcpGet404ConditionSql(alias?: string): SqlCondition {
  // Only `tool` is referenced so the predicate is covered by
  // idx_al_trace_cover and works on minimal historical/test schemas.
  const q = qualifier(alias);
  return { sql: `(${q}tool = 'GET')` };
}

export function protocolConditionSql(alias?: string): SqlCondition {
  const q = qualifier(alias);
  return {
    sql: `(${q}tool IN (${protocolMethodSqlList()}) OR substr(${q}tool, 1, ${MCP_SERVER_METHOD_PREFIX.length}) = '${MCP_SERVER_METHOD_PREFIX}' OR ${mcpGet404ConditionSql(alias).sql})`
  };
}

/**
 * SQL predicate matching the eval-probe rule.
 *
 * `json_valid()` guards malformed / empty `args_summary` so an invalid row
 * degrades to "not a probe" instead of failing the whole aggregation. The
 * key filter mirrors `PROBE_NAME_KEY_PATTERN` and the value filter mirrors
 * `hasProbeName` (lower-case contains, via `instr(lower(...), marker)`).
 */
export function evalProbeConditionSql(alias?: string): SqlCondition {
  const q = qualifier(alias);
  const keyFilters = ["connection", "source", "table", "database", "schema"]
    .map((needle) => `lower(key) LIKE '%${needle}%'`)
    .join(" OR ");
  const valueFilters = PROBE_NAME_MARKERS.map(
    (marker) => `instr(lower(CAST(value AS TEXT)), '${marker}') > 0`
  ).join(" OR ");
  return {
    // COALESCE matters: `eval_mark = 1` is NULL for unmarked rows, and
    // `NOT NULL` is NULL — which would silently drop every unmarked row from
    // the default usage set.
    sql: `(COALESCE(${q}eval_mark, 0) = 1 AND EXISTS (
      SELECT 1 FROM json_each(CASE WHEN json_valid(COALESCE(${q}args_summary, '')) THEN ${q}args_summary ELSE '{}' END)
      WHERE (${keyFilters}) AND (${valueFilters})
    ))`
  };
}

/**
 * The single Default Usage SQL condition: not a protocol event AND not a
 * default-view-excluded eval probe. Raw Business drops only the protocol
 * part.
 */
export function defaultUsageConditionSql(alias?: string): SqlCondition {
  return {
    sql: `NOT ${protocolConditionSql(alias).sql} AND NOT ${evalProbeConditionSql(alias).sql} AND ${compileToolExclusionSql(alias).sql}`
  };
}

/** The single Raw Business SQL condition: not a protocol event and not compile. */
export function rawBusinessConditionSql(alias?: string): SqlCondition {
  return { sql: `NOT ${protocolConditionSql(alias).sql} AND ${compileToolExclusionSql(alias).sql}` };
}

// ---------------------------------------------------------------------------
// Access grade (daily real-question KPI). Orthogonal to classifyUsage.
// ---------------------------------------------------------------------------

function uniqueToolList(values: readonly string[]): readonly string[] {
  return [...new Set(values)];
}

/** Browse: opened the catalog or a list, and has not asked or queried. */
export const ACCESS_BROWSE_TOOLS = uniqueToolList([
  "connection_list",
  "lucy_catalog",
  "kx_catalog",
  "dictionary_search",
  "discover_data",
  "lucy_skill_search",
  "metric_search",
  "lucy_metric_search",
  ...canonicalToolsByAccessGrade("browse")
]);

/** Prepare: read context or a source, still not a question and not a query. */
export const ACCESS_PREPARE_TOOLS = uniqueToolList([
  "wiki_search",
  "wiki_read",
  "lucy_skill_read",
  "metric_get",
  "lucy_metric_read",
  "lucy_read_source",
  "lucy_freshness",
  "entity_details",
  "sl_validate",
  "resources/read",
  "prompts/get",
  ...canonicalToolsByAccessGrade("prepare")
]);

/** The begin-question call. A row of this grade is not itself a real question. */
export const ACCESS_ASK_TOOLS = uniqueToolList([
  "lucy_begin_question",
  ...canonicalToolsByAccessGrade("ask")
]);

/**
 * Fact queries. Narrower than question-experience DATA_TOOLS: wiki and
 * read-source stay in prepare, because those calls are not a user question
 * and are not a completed data query.
 */
export const ACCESS_QUERY_TOOLS = uniqueToolList([
  "lucy_query",
  "lucy_explain_query",
  "lucy_certified_route",
  "lucy_report_template",
  ...canonicalToolsByAccessGrade("query")
]);

/** Control-plane tools (legacy lucy_ops_* + canonical gov_* / obs_*). */
export const ACCESS_CONTROL_TOOLS = uniqueToolList([
  ...CONTROL_PLANE_TOOL_NAMES,
  ...CANONICAL_OPS_CONTROL_PLANE_TOOLS
]);

export type AccessGrade =
  | "connect"
  | "browse"
  | "prepare"
  | "ask"
  | "query"
  | "control"
  | "unclassified";

const ACCESS_BROWSE_SET: ReadonlySet<string> = new Set(ACCESS_BROWSE_TOOLS);
const ACCESS_PREPARE_SET: ReadonlySet<string> = new Set(ACCESS_PREPARE_TOOLS);
const ACCESS_ASK_SET: ReadonlySet<string> = new Set(ACCESS_ASK_TOOLS);
const ACCESS_QUERY_SET: ReadonlySet<string> = new Set(ACCESS_QUERY_TOOLS);
const ACCESS_CONTROL_SET: ReadonlySet<string> = new Set(ACCESS_CONTROL_TOOLS);

/**
 * Exclusive access grade of one tool name.
 *
 * Protocol methods are connect, including `server/*`. An empty or unknown
 * name is unclassified and must not fall through into query or ask.
 */
export function accessGrade(tool: string | null | undefined): AccessGrade {
  if (isMcpProtocolMethod(tool)) return "connect";
  if (typeof tool !== "string" || tool.length === 0) return "unclassified";
  if (ACCESS_BROWSE_SET.has(tool)) return "browse";
  if (ACCESS_PREPARE_SET.has(tool)) return "prepare";
  if (ACCESS_ASK_SET.has(tool)) return "ask";
  if (ACCESS_QUERY_SET.has(tool)) return "query";
  if (ACCESS_CONTROL_SET.has(tool)) return "control";
  return "unclassified";
}

function sqlStringList(values: readonly string[]): string {
  return values.map((value) => `'${value.replaceAll("'", "''")}'`).join(", ");
}

function toolInList(toolExpr: string, values: readonly string[]): string {
  if (values.length === 0) return "0";
  return `${toolExpr} IN (${sqlStringList(values)})`;
}

/**
 * SQL CASE whose result matches `accessGrade` for the same tool string.
 * `server/` uses the same case-sensitive prefix as `protocolConditionSql`.
 */
export function accessGradeSql(alias?: string): SqlCondition {
  const tool = `${qualifier(alias)}tool`;
  return {
    sql: `CASE
      WHEN ${protocolConditionSql(alias).sql} THEN 'connect'
      WHEN ${toolInList(tool, ACCESS_BROWSE_TOOLS)} THEN 'browse'
      WHEN ${toolInList(tool, ACCESS_PREPARE_TOOLS)} THEN 'prepare'
      WHEN ${toolInList(tool, ACCESS_ASK_TOOLS)} THEN 'ask'
      WHEN ${toolInList(tool, ACCESS_QUERY_TOOLS)} THEN 'query'
      WHEN ${toolInList(tool, ACCESS_CONTROL_TOOLS)} THEN 'control'
      ELSE 'unclassified'
    END`
  };
}
