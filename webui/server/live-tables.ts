/**
 * Spec 190 §6 — Schema-level live table list (库内表清单).
 *
 * Read-only. The production provider runs one table-granularity aggregate query
 * against the physical database (path B of Spec 190 §6.2), so the returned row
 * count equals the table count and never collides with the 10 000 column-row
 * ceiling of the column-level query.
 *
 * Failure classification is conservative by construction: a database that does
 * not distinguish "schema missing" from "schema not visible" is always reported
 * as `SCHEMA_NOT_VISIBLE`, so the UI never claims a table was deleted.
 */
import { catalogTablesSql, CATALOG_SCAN_TIMEOUT_MS, CATALOG_TABLE_NAME_LIMIT, splitCatalogDatabase } from "./catalog-database";
import { runCatalogShow } from "./catalog-show";
import { readConnections } from "./project";
import { KtxCliError, runSql, type SqlResult } from "./ktx";
import { assertSchemaIdent, sqlStringLiteral } from "./schema-structure";
import {
  TABLE_LIST_PAGE_DEFAULT_LIMIT,
  TABLE_LIST_PAGE_MAX_LIMIT,
  buildTableListPagination,
  escapeLikePattern,
  normalizeTableListPagination,
  pageTableEntriesInMemory,
  type NormalizedTableListPagination,
  type TableListPagination,
  type TableListPaginationInput
} from "./table-list-pagination";

export {
  TABLE_LIST_PAGE_DEFAULT_LIMIT,
  TABLE_LIST_PAGE_MAX_LIMIT,
  type TableListPagination,
  type TableListPaginationInput
};
import { resolveWireProtocol, type CatalogProtocol } from "./live-catalog";
import { openMetadataChannel, type MetadataChannel } from "./metadata-channel";
import { loadSuccessfulSnapshot, type LiveTableSnapshot } from "./live-table-discovery";
import type { ProbePurpose } from "./background-probes";
import type { ConnectionInfo } from "./model";
import { openSqliteReadonly, readSqliteTables } from "./sqlite-metadata";
import {
  buildObjectTypeEvidence,
  normalizeObjectType,
  objectTypeWhitelist,
  type ObjectType,
  type ObjectTypeEvidence
} from "./object-types";
import { recordObjectTypes, recordCompileEvidenceSnapshot } from "./object-types-sidecar";
import { computeCompileMappingFingerprint } from "./compile/evidence.js";
import { readOrCreateSemanticInstanceId } from "./semantic-release-snapshots.js";

/** Closed vocabulary — Spec 190 §7.1. Every failure maps to exactly one member. */
export const LIVE_TABLE_FAILURE_REASONS = [
  "PROTOCOL_UNSUPPORTED",
  "TABLE_LIST_UNSUPPORTED",
  "CONNECTION_FAILED",
  "AUTH_FAILED",
  "SCHEMA_NOT_FOUND",
  "SCHEMA_NOT_VISIBLE",
  "TABLE_LIST_TOO_LARGE",
  "QUERY_FAILED",
  "PROBE_QUEUE_FULL",
  "PROBE_QUEUE_TIMEOUT",
  "GENERATION_INVALIDATED",
  "PROVIDER_UNAVAILABLE",
  "SNAPSHOT_WRITE_FAILED"
] as const;

export type LiveTableFailureReason = (typeof LIVE_TABLE_FAILURE_REASONS)[number];

export type LiveTableWireProtocol = "mysql" | "postgres" | "sqlserver" | "clickhouse" | "duckdb" | "unknown";

export type LiveTableEntry = {
  /** Physical table name, without the Schema prefix. */
  table: string;
  tableType: ObjectType;
  columnCount: number;
  tableComment?: string;
  objectTypeEvidence?: ObjectTypeEvidence;
};

export type LiveTablesResponse = {
  status: "ok" | "error";
  connectionId: string;
  schema: string;
  tables: LiveTableEntry[];
  fetchedAt: string;
  cached: boolean;
  latencyMs?: number;
  reason?: LiveTableFailureReason;
  wireProtocol: LiveTableWireProtocol;
  /** Where the answer came from (REQ-0166). Machine-readable only; never user copy. */
  servedFrom?: LiveTablesServedFrom;
  /** Non-user-visible evidence of the live read channel (REQ-0166); only on `servedFrom=live`. */
  readChannel?: LiveTablesReadChannel;
  channelReason?: LiveTablesChannelReason;
  /** REQ-0314 PR3 / T10 — present only on paginated reads. */
  hasMore?: boolean;
  nextCursor?: string | null;
  pageLimit?: number;
  totalKnown?: false;
  pagination?: TableListPagination;
};

export type LiveTablesPageFields = {
  hasMore: boolean;
  nextCursor: string | null;
  pageLimit: number;
  totalKnown: false;
  pagination: TableListPagination;
};

export type LiveTablesPageResponse = LiveTablesResponse & LiveTablesPageFields;

export type LiveTablesServedFrom = "snapshot" | "memory_cache" | "live";

/**
 * Row ceiling for one table-list answer. A full page means the answer may be
 * truncated, so it fails instead of returning a partial list (Spec 190 §8.1).
 */
export const TABLE_LIST_MAX_ROWS = 10_000;

/** Manual reads are cached for 10 minutes (Spec 190 §6.4). */
export const LIVE_TABLES_MANUAL_TTL_MS = 10 * 60 * 1000;

/** Automatic reads are cached for one polling interval (Spec 190 §6.4). */
export const LIVE_TABLES_AUTOMATIC_TTL_MS = 60 * 60 * 1000;

/** Names only. Column rows are read later, and only for tables the user checks. */
const MYSQL_TABLE_NAME_SQL = `
SELECT table_name, table_type, COALESCE(table_comment, '')
FROM information_schema.tables
WHERE table_schema = '__SCHEMA__' AND table_type IN ${objectTypeWhitelist("mysql").sqlTableTypeIn}
ORDER BY table_name
`.trim().replace(/\s+/g, " ");

const POSTGRES_TABLE_LIST_SQL = `
SELECT c.relname, CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'r' THEN 'BASE TABLE' WHEN 'p' THEN 'BASE TABLE' ELSE 'UNKNOWN' END, COALESCE(obj_description(c.oid, 'pg_class'), ''), COUNT(a.attname) AS column_count
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_attribute a
  ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
WHERE n.nspname = '__SCHEMA__' AND c.relkind IN ${objectTypeWhitelist("postgres").pgRelkindIn}
GROUP BY c.relname, c.oid, c.relkind
ORDER BY c.relname
`.trim().replace(/\s+/g, " ");

const SQLSERVER_SYSTEM_SCHEMAS = new Set(["sys", "information_schema", "guest"]);

const SQLSERVER_TABLE_NAME_SQL = `
SELECT TABLE_NAME, TABLE_TYPE, CAST('' AS NVARCHAR(1)) AS table_comment
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = '__SCHEMA__' AND TABLE_TYPE IN ('BASE TABLE', 'VIEW')
`.trim().replace(/\s+/g, " ");

const SQLSERVER_SCHEMA_EXISTS_SQL = `
SELECT 1 AS schema_exists FROM sys.schemas WHERE name = '__SCHEMA__'
`.trim().replace(/\s+/g, " ");

const CLICKHOUSE_SYSTEM_SCHEMAS = new Set(["system", "information_schema"]);

const CLICKHOUSE_TABLE_NAME_SQL = `
SELECT name, if(engine LIKE '%View%', 'VIEW', 'BASE TABLE') AS table_type, comment
FROM system.tables
WHERE database = '__SCHEMA__' AND is_temporary = 0 AND name NOT LIKE '.inner%'
ORDER BY name
`.trim().replace(/\s+/g, " ");

const CLICKHOUSE_SCHEMA_EXISTS_SQL = `
SELECT 1 FROM system.databases WHERE name = '__SCHEMA__'
`.trim().replace(/\s+/g, " ");

const DUCKDB_SYSTEM_SCHEMAS = new Set(["pg_catalog", "information_schema", "temp"]);

const DUCKDB_TABLE_LIST_SQL = `
SELECT t.table_name, t.table_type, '' AS table_comment, COUNT(c.column_name) AS column_count
FROM information_schema.tables t
LEFT JOIN information_schema.columns c
  ON t.table_catalog = c.table_catalog
  AND t.table_schema = c.table_schema
  AND t.table_name = c.table_name
WHERE t.table_catalog = current_database()
  AND t.table_schema = '__SCHEMA__'
  AND t.table_type IN ('BASE TABLE', 'VIEW')
GROUP BY t.table_name, t.table_type
ORDER BY t.table_name
`.trim().replace(/\s+/g, " ");

const DUCKDB_SCHEMA_EXISTS_SQL = `
SELECT 1 FROM information_schema.schemata WHERE catalog_name = current_database() AND schema_name = '__SCHEMA__'
`.trim().replace(/\s+/g, " ");

/** Spec 190 §6.1 + REQ-0196 D2 + REQ-0115 D4 — supports mysql / postgres / sqlserver / clickhouse / duckdb. */
export function supportsTableList(protocol: CatalogProtocol | "unknown"): boolean {
  return (
    protocol === "mysql" ||
    protocol === "postgres" ||
    protocol === "sqlserver" ||
    protocol === "clickhouse" ||
    protocol === "duckdb"
  );
}

function tableListSql(
  protocol: "mysql" | "postgres" | "sqlserver" | "clickhouse" | "duckdb",
  schema: string
): string {
  const template =
    protocol === "postgres"
      ? POSTGRES_TABLE_LIST_SQL
      : protocol === "sqlserver"
        ? SQLSERVER_TABLE_NAME_SQL
        : protocol === "clickhouse"
          ? CLICKHOUSE_TABLE_NAME_SQL
          : protocol === "duckdb"
            ? DUCKDB_TABLE_LIST_SQL
            : MYSQL_TABLE_NAME_SQL;
  // `schema` already passed `assertSchemaIdent` (identifier whitelist), so the
  // literal below can never carry a quote, comment or statement separator.
  return template.replace("__SCHEMA__", schema);
}

/**
 * REQ-0314 PR3 / T10 — bounded keyset page of table names.
 *
 * `afterTable` is the last table name of the previous page and `prefix` narrows
 * by table-name prefix. Tokens were validated by the shared pagination helper
 * (bounded length, no control characters) and are emitted through
 * `sqlStringLiteral` (with MySQL/ClickHouse backslash escaping where needed).
 * `LIMIT limit + 1` lets the caller detect a further page without counting the
 * whole Schema, so >10,000-table warehouses never hit `TABLE_LIST_TOO_LARGE`.
 */
function pagedTableListSql(
  protocol: "mysql" | "postgres" | "sqlserver" | "clickhouse" | "duckdb",
  schema: string,
  pagination: NormalizedTableListPagination
): string {
  const fetchLimit = pagination.limit + 1;
  const escapeBackslash = protocol === "mysql" || protocol === "clickhouse";
  const cursorLit =
    pagination.afterTable !== undefined
      ? sqlStringLiteral(pagination.afterTable, escapeBackslash)
      : null;
  const prefixLit =
    pagination.prefix !== undefined
      ? sqlStringLiteral(pagination.prefix, escapeBackslash)
      : null;
  const likePattern =
    pagination.prefix !== undefined
      ? sqlStringLiteral(`${escapeLikePattern(pagination.prefix)}%`, escapeBackslash)
      : null;
  const likeEscape = `ESCAPE ${sqlStringLiteral("\\", false)}`;
  const where = (clauses: Array<string | null>) => clauses.filter((clause): clause is string => Boolean(clause));

  if (protocol === "mysql") {
    return where([
      "SELECT table_name, table_type, COALESCE(table_comment, '')",
      "FROM information_schema.tables",
      `WHERE table_schema = '${schema}' AND table_type IN ${objectTypeWhitelist("mysql").sqlTableTypeIn}`,
      cursorLit ? `AND table_name > ${cursorLit}` : null,
      likePattern ? `AND table_name LIKE ${likePattern}` : null,
      "ORDER BY table_name",
      `LIMIT ${fetchLimit}`
    ]).join(" ");
  }
  if (protocol === "postgres") {
    return where([
      "SELECT c.relname, CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'r' THEN 'BASE TABLE' WHEN 'p' THEN 'BASE TABLE' ELSE 'UNKNOWN' END, COALESCE(obj_description(c.oid, 'pg_class'), ''), COUNT(a.attname) AS column_count",
      "FROM pg_catalog.pg_class c",
      "JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace",
      "LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped",
      `WHERE n.nspname = '${schema}' AND c.relkind IN ${objectTypeWhitelist("postgres").pgRelkindIn}`,
      cursorLit ? `AND c.relname > ${cursorLit}` : null,
      likePattern ? `AND c.relname LIKE ${likePattern} ${likeEscape}` : null,
      "GROUP BY c.relname, c.oid, c.relkind",
      "ORDER BY c.relname",
      `LIMIT ${fetchLimit}`
    ]).join(" ");
  }
  if (protocol === "sqlserver") {
    return where([
      `SELECT TOP (${fetchLimit}) TABLE_NAME, TABLE_TYPE, CAST('' AS NVARCHAR(1)) AS table_comment`,
      "FROM INFORMATION_SCHEMA.TABLES",
      `WHERE TABLE_SCHEMA = '${schema}' AND TABLE_TYPE IN ('BASE TABLE', 'VIEW')`,
      cursorLit ? `AND TABLE_NAME > ${cursorLit}` : null,
      likePattern ? `AND TABLE_NAME LIKE ${likePattern} ${likeEscape}` : null,
      "ORDER BY TABLE_NAME"
    ]).join(" ");
  }
  if (protocol === "clickhouse") {
    return where([
      "SELECT name, if(engine LIKE '%View%', 'VIEW', 'BASE TABLE') AS table_type, comment",
      "FROM system.tables",
      `WHERE database = '${schema}' AND is_temporary = 0 AND name NOT LIKE '.inner%'`,
      cursorLit ? `AND name > ${cursorLit}` : null,
      prefixLit ? `AND startsWith(name, ${prefixLit})` : null,
      "ORDER BY name",
      `LIMIT ${fetchLimit}`
    ]).join(" ");
  }
  return where([
    "SELECT t.table_name, t.table_type, '' AS table_comment, COUNT(c.column_name) AS column_count",
    "FROM information_schema.tables t",
    "LEFT JOIN information_schema.columns c ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name",
    `WHERE t.table_catalog = current_database() AND t.table_schema = '${schema}' AND t.table_type IN ('BASE TABLE', 'VIEW')`,
    cursorLit ? `AND t.table_name > ${cursorLit}` : null,
    likePattern ? `AND t.table_name LIKE ${likePattern} ${likeEscape}` : null,
    "GROUP BY t.table_name, t.table_type",
    "ORDER BY t.table_name",
    `LIMIT ${fetchLimit}`
  ]).join(" ");
}

// ─── failure classification (Spec 190 §7.1) ───────────────────────────────────

const AUTH_PATTERNS = [
  /authentication failed/i,
  /password authentication failed/i,
  /access denied for user .*\(using password/i,
  /invalid credentials/i,
  /invalid password/i,
  /login failed/i,
  /unauthorized/i,
  /authentication required/i
];

const CONNECTION_PATTERNS = [
  /can'?t connect/i,
  /failed to connect/i,
  /connection refused/i,
  /econnrefused/i,
  /connection reset/i,
  /connection timed out/i,
  /connect timed out/i,
  /timed out/i,
  /etimedout/i,
  /unknown host/i,
  /no such host/i,
  /enotfound/i,
  /could not connect/i,
  /server has gone away/i,
  /broken pipe/i,
  /lost connection/i,
  /unexpected eof/i,
  /\beof\b/i,
  /network is unreachable/i,
  /self-signed certificate|self signed certificate|unable to verify|ERR_TLS_|TLS handshake/i
];

const PROVIDER_PATTERNS = [
  /ktx cli was not found/i,
  /unknown command/i,
  /command not found/i,
  /enoent/i
];

/** Explicit "the object does not exist" wording only — never inferred. */
const NOT_FOUND_PATTERNS = [
  /unknown database/i,
  /unknown schema/i,
  /database .* does not exist/i,
  /schema .* does not exist/i,
  /does not exist/i,
  /doesn't exist/i
];

const NOT_VISIBLE_PATTERNS = [
  /permission denied/i,
  /access denied/i,
  /not authorized/i,
  /must be owner of/i,
  /insufficient privilege/i,
  /privilege/i,
  /has been revoked/i
];

/**
 * MySQL 1045 (`Access denied for user ... (using password: ...)`) is a
 * credential failure, while 1044 (`Access denied for user ... to database
 * 'x'`) is a privilege problem on one schema. The two must not be conflated:
 * 1044 means the schema may well exist.
 */
const PRIVILEGE_ON_DATABASE = /access denied for user .* to database/i;

/**
 * Map a failed `ktx sql` invocation onto the closed reason vocabulary.
 *
 * Conservative rules (Spec 190 §7.1):
 *  - authentication wording ⇒ `AUTH_FAILED`;
 *  - connectivity wording ⇒ `CONNECTION_FAILED`;
 *  - explicit "does not exist" ⇒ `SCHEMA_NOT_FOUND`;
 *  - any other permission wording ⇒ `SCHEMA_NOT_VISIBLE`;
 *  - everything else ⇒ `QUERY_FAILED`.
 */
export function classifyLiveTableFailure(input: {
  exitCode: number;
  stdout?: string;
  stderr?: string;
}): LiveTableFailureReason {
  const text = `${input.stderr ?? ""}\n${input.stdout ?? ""}`;
  if (PROVIDER_PATTERNS.some((pattern) => pattern.test(text))) return "PROVIDER_UNAVAILABLE";
  // A privilege error on one database is a visibility problem, not a
  // credential problem — it is checked before the authentication patterns.
  if (PRIVILEGE_ON_DATABASE.test(text)) return "SCHEMA_NOT_VISIBLE";
  if (AUTH_PATTERNS.some((pattern) => pattern.test(text))) return "AUTH_FAILED";
  if (CONNECTION_PATTERNS.some((pattern) => pattern.test(text))) return "CONNECTION_FAILED";
  if (NOT_FOUND_PATTERNS.some((pattern) => pattern.test(text))) return "SCHEMA_NOT_FOUND";
  if (NOT_VISIBLE_PATTERNS.some((pattern) => pattern.test(text))) return "SCHEMA_NOT_VISIBLE";
  return "QUERY_FAILED";
}

// ─── provider (Spec 190 §6.2) ────────────────────────────────────────────────

export type LiveTableProvider = {
  /** Returns the Schema's table list. Business failures come back as `reason`, never as a throw. */
  listTables(input: {
    projectRoot: string;
    connectionId: string;
    schema: string;
    generation: number;
    purpose?: ProbePurpose;
    /** REQ-0314 PR3 / T10 — bounded keyset page of table names. */
    pagination?: NormalizedTableListPagination;
  }): Promise<{
    status: "ok" | "error";
    tables: LiveTableEntry[];
    fetchedAt: string;
    reason?: LiveTableFailureReason;
    latencyMs?: number;
    wireProtocol: LiveTableWireProtocol;
    readChannel?: LiveTablesReadChannel;
    channelReason?: LiveTablesChannelReason;
    hasMore?: boolean;
    nextCursor?: string | null;
    pageLimit?: number;
    totalKnown?: false;
  }>;
};

export type SqlLiveTableProviderDeps = {
  readConnectionsImpl?: typeof readConnections;
  runSqlImpl?: typeof runSql;
  runCatalogShowImpl?: typeof runCatalogShow;
  openMetadataChannelImpl?: typeof openMetadataChannel;
  now?: () => number;
  /** Total deadline of one table read. Defaults to the catalog scan timeout. */
  scanTimeoutMs?: number;
};

export type LiveTablesReadChannel = "metadata" | "ktx" | "ktx_fallback";
export type LiveTablesChannelReason = "unavailable" | "query_failed" | "timeout";

type ChannelAttempt =
  | { outcome: "ok"; result: SqlResult; truncated: boolean }
  | { outcome: "fallback"; reason: "unavailable" | "query_failed" }
  | { outcome: "timeout" };

/**
 * One name-list statement over the direct metadata channel, bounded by one
 * shared deadline (`budgetMs`) that covers open + connect + query. A failure
 * other than timeout lets the caller fall back to `ktx sql`; a timeout means
 * the budget is spent, so no fallback runs. The channel is always released.
 */
async function tryMetadataChannel(
  open: typeof openMetadataChannel,
  projectRoot: string,
  connectionId: string,
  sql: string,
  now: () => number,
  budgetMs: number
): Promise<ChannelAttempt> {
  const started = now();
  let channel: MetadataChannel | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), Math.max(budgetMs, 0));
  });
  try {
    const opened = await Promise.race([open(projectRoot, connectionId), expired]);
    if (opened === "timeout") return { outcome: "timeout" };
    channel = opened;
    const remaining = Math.max(budgetMs - (now() - started), 1);
    let answer: Awaited<ReturnType<MetadataChannel["run"]>> | "timeout";
    try {
      answer = await Promise.race([
        channel.run(sql, { maxRows: CATALOG_TABLE_NAME_LIMIT, timeoutMs: remaining }),
        expired
      ]);
    } catch {
      return { outcome: "fallback", reason: "query_failed" };
    }
    if (answer === "timeout") return { outcome: "timeout" };
    return {
      outcome: "ok",
      truncated: answer.truncated,
      result: {
        ok: true,
        exitCode: 0,
        stdout: "",
        stderr: "",
        latencyMs: now() - started,
        command: "metadata-channel",
        args: [],
        json: { rows: answer.rows }
      }
    };
  } catch {
    return { outcome: "fallback", reason: "unavailable" };
  } finally {
    clearTimeout(timer);
    channel?.close();
  }
}

/**
 * The raw row count of one answer — the number of rows the database actually
 * returned, before any row is dropped as malformed.
 *
 * The ceiling check has to use this number and not the parsed one: a full page
 * whose answer was cut off by `--max-rows` must fail even when some of its
 * rows are malformed (Spec 190 SC-5, "不返回部分表"). Counting the parsed rows
 * would let a truncated page through as long as one row was dropped.
 */
function rawRowCount(json: unknown): number {
  if (!json || typeof json !== "object") return 0;
  const rows = (json as { rows?: unknown }).rows;
  return Array.isArray(rows) ? rows.length : 0;
}

function parseShowTableNames(json: unknown): string[] {
  if (!json || typeof json !== "object") return [];
  const rows = (json as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  const names: string[] = [];
  for (const row of rows) {
    const table = Array.isArray(row) ? String(row[0] ?? "").trim() : "";
    if (table) names.push(table);
  }
  return names;
}

function parseShowFullTableRows(json: unknown, observedAt: string): LiveTableEntry[] {
  if (!json || typeof json !== "object") return [];
  const rows = (json as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  const out: LiveTableEntry[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const table = String(row[0] ?? "").trim();
    if (!table) continue;
    const hasTypeCol = row.length >= 2 && String(row[1] ?? "").trim() !== "";
    const tableType: ObjectType = hasTypeCol ? normalizeObjectType(String(row[1])) : "UNKNOWN";
    const known = tableType !== "UNKNOWN";
    out.push({
      table,
      tableType,
      columnCount: 0,
      ...(!known
        ? {
            objectTypeEvidence: buildObjectTypeEvidence(
              "unknown",
              "low",
              observedAt,
              hasTypeCol ? `external_catalog:${String(row[1]).trim()}` : "external_catalog:type_unavailable"
            )
          }
        : {})
    });
  }
  return out;
}

function parseTableRows(json: unknown, protocol?: string, observedAt?: string): LiveTableEntry[] {
  if (!json || typeof json !== "object") return [];
  const rows = (json as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  const out: LiveTableEntry[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const table = String(row[0] ?? "").trim();
    if (!table) continue;
    const rawType = String(row[1] ?? "").trim();
    const tableType: LiveTableEntry["tableType"] = normalizeObjectType(rawType, protocol);
    const columnCount = Number(row[3]);
    if (!Number.isFinite(columnCount)) continue;
    const comment = String(row[2] ?? "").trim();
    out.push({
      table,
      tableType,
      columnCount: Math.max(0, Math.floor(columnCount)),
      ...(comment ? { tableComment: comment } : {}),
      ...(observedAt && tableType === "UNKNOWN"
        ? {
            objectTypeEvidence: buildObjectTypeEvidence("unknown", "low", observedAt)
          }
        : {})
    });
  }
  return out;
}

function parseMysqlNameRows(json: unknown, protocol?: string, observedAt?: string): LiveTableEntry[] {
  if (!json || typeof json !== "object") return [];
  const rows = (json as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  const out: LiveTableEntry[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const table = String(row[0] ?? "").trim();
    if (!table) continue;
    const rawType = String(row[1] ?? "").trim();
    const tableType = normalizeObjectType(rawType, protocol);
    const comment = String(row[2] ?? "").trim();
    out.push({
      table,
      tableType,
      columnCount: 0,
      ...(comment ? { tableComment: comment } : {}),
      ...(observedAt && tableType === "UNKNOWN"
        ? {
            objectTypeEvidence: buildObjectTypeEvidence("unknown", "low", observedAt)
          }
        : {})
    });
  }
  return out;
}

/**
 * Production provider — path B of Spec 190 §6.2: one read-only aggregate query
 * per Schema, executed through the KTX credential channel. No AI, no enrichment.
 */
export function createSqlLiveTableProvider(
  deps: SqlLiveTableProviderDeps = {}
): LiveTableProvider {
  const readConnectionsImpl = deps.readConnectionsImpl ?? readConnections;
  const runSqlImpl = deps.runSqlImpl ?? runSql;
  const runCatalogShowImpl = deps.runCatalogShowImpl ?? runCatalogShow;
  const now = deps.now ?? Date.now;
  const openChannelImpl = deps.openMetadataChannelImpl ?? openMetadataChannel;
  const scanTimeoutMs = deps.scanTimeoutMs ?? CATALOG_SCAN_TIMEOUT_MS;

  return {
    async listTables({ projectRoot, connectionId, schema, purpose, pagination }) {
      const startedAt = now();
      const fetchedAt = new Date(startedAt).toISOString();
      const connections = await readConnectionsImpl(projectRoot);
      const conn = connections.find((item) => item.id === connectionId);
      if (!conn) {
        return {
          status: "error",
          tables: [],
          fetchedAt,
          reason: "CONNECTION_FAILED",
          wireProtocol: "unknown"
        };
      }
      const wireProtocol = resolveWireProtocol(conn);
      if (wireProtocol === "unknown") {
        return {
          status: "error",
          tables: [],
          fetchedAt,
          reason: "PROTOCOL_UNSUPPORTED",
          wireProtocol: "unknown"
        };
      }
      if (!supportsTableList(wireProtocol)) {
        return {
          status: "error",
          tables: [],
          fetchedAt,
          reason: "TABLE_LIST_UNSUPPORTED",
          wireProtocol: "unknown"
        };
      }
      const protocol = wireProtocol as "mysql" | "postgres" | "sqlserver" | "clickhouse" | "duckdb";
      let safeSchema: string;
      try {
        safeSchema = assertSchemaIdent(schema);
      } catch {
        return {
          status: "error",
          tables: [],
          fetchedAt,
          reason: "QUERY_FAILED",
          wireProtocol: protocol
        };
      }
      if (
        (protocol === "sqlserver" && SQLSERVER_SYSTEM_SCHEMAS.has(safeSchema.toLowerCase())) ||
        (protocol === "clickhouse" && CLICKHOUSE_SYSTEM_SCHEMAS.has(safeSchema.toLowerCase())) ||
        (protocol === "duckdb" && DUCKDB_SYSTEM_SCHEMAS.has(safeSchema.toLowerCase()))
      ) {
        return {
          status: "error",
          tables: [],
          fetchedAt,
          reason: "SCHEMA_NOT_FOUND",
          wireProtocol: protocol
        };
      }
      const catalog = protocol === "mysql" ? splitCatalogDatabase(conn.database) : null;
      // External catalogs list names with SHOW on the direct adapter. KTX 0.16.0
      // rejects SHOW, and this cluster has no catalog information_schema.
      // Column counts stay 0: one name query must not turn into a column scan.
      let listSql: string;
      try {
        listSql = catalog
          ? catalogTablesSql(catalog.catalog, safeSchema)
          : pagination
            ? pagedTableListSql(protocol, safeSchema, pagination)
            : tableListSql(protocol, safeSchema);
      } catch {
        return {
          status: "error",
          tables: [],
          fetchedAt,
          reason: "QUERY_FAILED",
          wireProtocol: protocol
        };
      }
      let result: SqlResult;
      let attempt: ChannelAttempt | null = null;
      let readChannel: LiveTablesReadChannel = "ktx";
      let channelReason: LiveTablesChannelReason | undefined;
      const channelTag = () => ({ readChannel, ...(channelReason ? { channelReason } : {}) });
      try {
        // Ordinary MySQL manual reads try the direct metadata channel first and
        // fall back to `ktx sql` inside the same probe task (REQ-0166). Automatic
        // reads, external catalogs, and REQ-0314 paged reads keep the ktx channel.
        if (purpose === "manual" && protocol === "mysql" && !catalog && !pagination) {
          attempt = await tryMetadataChannel(
            openChannelImpl,
            projectRoot,
            connectionId,
            listSql,
            now,
            scanTimeoutMs
          );
          if (attempt.outcome === "ok") readChannel = "metadata";
          else {
            channelReason = attempt.outcome === "timeout" ? "timeout" : attempt.reason;
            readChannel = "ktx_fallback";
          }
        }
        const remainingMs = scanTimeoutMs - (now() - startedAt);
        if (attempt?.outcome === "timeout" || (attempt && attempt.outcome !== "ok" && remainingMs <= 0)) {
          return {
            status: "error",
            tables: [],
            fetchedAt,
            reason: "CONNECTION_FAILED",
            latencyMs: now() - startedAt,
            wireProtocol: protocol,
            readChannel: "ktx_fallback",
            channelReason: "timeout"
          };
        }
        result =
          attempt?.outcome === "ok"
            ? attempt.result
            : await (catalog ? runCatalogShowImpl : runSqlImpl)(projectRoot, connectionId, listSql, {
                maxRows: catalog
                  ? CATALOG_TABLE_NAME_LIMIT
                  : pagination
                    ? pagination.limit + 1
                    : TABLE_LIST_MAX_ROWS,
                timeoutMs: Math.max(remainingMs, 1)
              });
      } catch (err) {
        if (err instanceof KtxCliError) {
          return {
            status: "error",
            tables: [],
            fetchedAt,
            reason: classifyLiveTableFailure({
              exitCode: 1,
              stdout: "",
              stderr: err.message
            }),
            wireProtocol: protocol,
          ...channelTag()
          };
        }
        throw err;
      }
      if (!result.ok) {
        return {
          status: "error",
          tables: [],
          fetchedAt,
          reason: classifyLiveTableFailure({
            exitCode: result.exitCode,
            stdout: result.stdout,
            stderr: result.stderr
          }),
          latencyMs: result.latencyMs,
          wireProtocol: protocol,
          ...channelTag()
        };
      }
      if (result.json == null || typeof result.json !== "object") {
        return {
          status: "error",
          tables: [],
          fetchedAt,
          reason: "QUERY_FAILED",
          latencyMs: result.latencyMs,
          wireProtocol: protocol,
          ...channelTag()
        };
      }
      let tables = catalog
        ? parseShowFullTableRows(result.json, fetchedAt)
        : protocol === "mysql" || protocol === "sqlserver" || protocol === "clickhouse"
          ? parseMysqlNameRows(result.json, protocol, fetchedAt)
          : parseTableRows(result.json, protocol, fetchedAt);
      if (protocol === "sqlserver" && !pagination) {
        tables.sort((a, b) => a.table.localeCompare(b.table));
      }
      let hasMore: boolean | undefined;
      let nextCursor: string | null | undefined;
      if (pagination) {
        if (catalog) {
          // External catalogs answer SHOW TABLES as one full list; the raw
          // ceiling still protects a truncated catalog answer.
          if (rawRowCount(result.json) >= CATALOG_TABLE_NAME_LIMIT) {
            return {
              status: "error",
              tables: [],
              fetchedAt,
              reason: "TABLE_LIST_TOO_LARGE",
              latencyMs: result.latencyMs,
              wireProtocol: protocol,
              ...channelTag()
            };
          }
          const paged = pageTableEntriesInMemory(tables, pagination);
          tables = paged.tables;
          hasMore = paged.hasMore;
          nextCursor = paged.nextCursor;
        } else {
          // The SQL is ordered by table_name with LIMIT limit + 1 (and ktx
          // maxRows = limit + 1), so this is always at most one page plus the
          // look-ahead row. Keep only the page itself.
          hasMore = tables.length > pagination.limit;
          tables = hasMore ? tables.slice(0, pagination.limit) : tables;
          nextCursor = hasMore ? tables[tables.length - 1]?.table ?? null : null;
        }
      } else {
        // A full page may be truncated — fail loudly instead of returning a partial
        // list. The ceiling is measured on the raw row count, so a truncated page
        // is caught even when some of its rows are malformed.
        const directChannel = attempt?.outcome === "ok";
        const nameLimit = catalog || directChannel ? CATALOG_TABLE_NAME_LIMIT : TABLE_LIST_MAX_ROWS;
        const channelTruncated = attempt?.outcome === "ok" && attempt.truncated;
        if (channelTruncated || rawRowCount(result.json) >= nameLimit) {
          return {
            status: "error",
            tables: [],
            fetchedAt,
            reason: "TABLE_LIST_TOO_LARGE",
            latencyMs: result.latencyMs,
            wireProtocol: protocol,
            ...channelTag()
          };
        }
      }
      if ((protocol === "sqlserver" || protocol === "clickhouse" || protocol === "duckdb") && tables.length === 0) {
        const remainingForExists = scanTimeoutMs - (now() - startedAt);
        if (remainingForExists <= 0) {
          return {
            status: "error",
            tables: [],
            fetchedAt,
            reason: "CONNECTION_FAILED",
            latencyMs: now() - startedAt,
            wireProtocol: protocol,
            ...channelTag()
          };
        }
        const schemaExistsSql =
          protocol === "sqlserver"
            ? SQLSERVER_SCHEMA_EXISTS_SQL
            : protocol === "clickhouse"
              ? CLICKHOUSE_SCHEMA_EXISTS_SQL
              : DUCKDB_SCHEMA_EXISTS_SQL;
        let existsResult: SqlResult;
        try {
          existsResult = await runSqlImpl(
            projectRoot,
            connectionId,
            schemaExistsSql.replace("__SCHEMA__", safeSchema),
            { maxRows: 1, timeoutMs: Math.max(remainingForExists, 1) }
          );
        } catch (err) {
          if (err instanceof KtxCliError) {
            return {
              status: "error",
              tables: [],
              fetchedAt,
              reason: classifyLiveTableFailure({
                exitCode: 1,
                stdout: "",
                stderr: err.message
              }),
              wireProtocol: protocol,
              ...channelTag()
            };
          }
          throw err;
        }
        if (!existsResult.ok) {
          return {
            status: "error",
            tables: [],
            fetchedAt,
            reason: classifyLiveTableFailure({
              exitCode: existsResult.exitCode,
              stdout: existsResult.stdout,
              stderr: existsResult.stderr
            }),
            latencyMs: (result.latencyMs ?? 0) + (existsResult.latencyMs ?? 0),
            wireProtocol: protocol,
            ...channelTag()
          };
        }
        if (existsResult.json == null || typeof existsResult.json !== "object") {
          return {
            status: "error",
            tables: [],
            fetchedAt,
            reason: "QUERY_FAILED",
            latencyMs: (result.latencyMs ?? 0) + (existsResult.latencyMs ?? 0),
            wireProtocol: protocol,
            ...channelTag()
          };
        }
        if (rawRowCount(existsResult.json) === 0) {
          return {
            status: "error",
            tables: [],
            fetchedAt,
            reason: "SCHEMA_NOT_FOUND",
            latencyMs: (result.latencyMs ?? 0) + (existsResult.latencyMs ?? 0),
            wireProtocol: protocol,
            ...channelTag()
          };
        }
      }
      // REQ-0293 D5 — best-effort awaited sidecar recording (never fails the live-tables response).
      // Use probe start timestamp (`startedAt`) as monotonic generation so late responses are discarded.
      // A paged read holds only one page, so it must not overwrite the Schema-wide sidecar.
      if (tables.length > 0 && !pagination) {
        await recordObjectTypes(
          projectRoot,
          connectionId,
          schema,
          tables.map((entry) => ({
            table: entry.table,
            objectType: entry.tableType,
            evidence:
              entry.objectTypeEvidence ??
              buildObjectTypeEvidence(
                entry.tableType === "UNKNOWN" ? "unknown" : "catalog",
                entry.tableType === "UNKNOWN" ? "low" : "high",
                fetchedAt
              )
          })),
          startedAt
        ).catch(() => {});
      }
      // REQ-0377 — a complete, successful, non-paginated sync may establish
      // compile evidence for MySQL / Doris internal tables (an empty complete
      // sync blocks old evidence for the scope). External Hive catalogs require
      // HMS table kind + FE catalog consistency, which a FE SHOW TABLES listing
      // alone cannot prove, so this path never writes them as verified compile
      // evidence.
      if (!pagination) {
        try {
          const engine = (conn.engine ?? "").trim().toLowerCase();
          const split = splitCatalogDatabase(conn.database);
          const compileCatalog = engine === "doris" || engine === "apache-doris"
            ? (conn.catalog?.trim() || split?.catalog || "internal")
            : "";
          const evidenceKind =
            engine === "mysql"
              ? "mysql_information_schema" as const
              : (engine === "doris" || engine === "apache-doris")
                ? (compileCatalog === "internal" ? "doris_fe_internal" as const : "doris_fe_hms_external" as const)
                : null;
          if (evidenceKind === "mysql_information_schema" || evidenceKind === "doris_fe_internal") {
            const instanceId = await readOrCreateSemanticInstanceId(projectRoot);
            const evidence = tables.map((entry) => ({
              instanceId,
              connectionId,
              catalog: compileCatalog,
              schema: safeSchema,
              table: entry.table,
              mappingFingerprint: computeCompileMappingFingerprint({
                instanceId,
                connectionId,
                catalog: compileCatalog,
                schema: safeSchema,
                table: entry.table,
                evidenceKind
              }),
              tableType: entry.tableType,
              evidenceKind,
              partitionKeys: [],
              observedAt: fetchedAt,
              syncSeq: startedAt,
              syncStatus: "complete" as const
            }));
            await recordCompileEvidenceSnapshot(projectRoot, {
              scope: {
                instanceId,
                connectionId,
                catalog: compileCatalog,
                schema: safeSchema
              },
              entries: evidence,
              syncSeq: startedAt,
              syncStatus: "complete",
              now
            }).catch(() => {});
          }
        } catch {
          // Best-effort evidence snapshot; never fails the live-tables response.
        }
      }
      return {
        status: "ok",
        tables,
        fetchedAt,
        latencyMs: result.latencyMs,
        wireProtocol: protocol,
        ...channelTag(),
        ...(pagination
          ? {
              hasMore: hasMore ?? false,
              nextCursor: nextCursor ?? null,
              pageLimit: pagination.limit,
              totalKnown: false as const
            }
          : {})
      };
    }
  };
}

// ─── cache (Spec 190 §6.4) ───────────────────────────────────────────────────

type CacheEntry = {
  expiresAt: number;
  payload: LiveTablesResponse;
  generation: number;
};

const cache = new Map<string, CacheEntry>();

function cacheKey(
  projectRoot: string,
  connectionId: string,
  schema: string,
  generation: number,
  purpose: ProbePurpose
): string {
  return `${projectRoot}\u0000${connectionId}\u0000${schema}\u0000${generation}\u0000${purpose}`;
}

export function clearLiveTablesCache(): void {
  cache.clear();
}

/** Completed-result lookup without starting a probe. Manual and automatic never share an entry. */
export function peekLiveTablesCache(
  projectRoot: string,
  connectionId: string,
  schema: string,
  generation: number,
  purpose: ProbePurpose,
  now: () => number = Date.now
): LiveTablesResponse | null {
  const hit = cache.get(cacheKey(projectRoot, connectionId, schema, generation, purpose));
  if (!hit || hit.expiresAt <= now() || hit.generation !== generation) return null;
  const { readChannel: _c, channelReason: _r, ...rest } = hit.payload;
  return { ...rest, cached: true, servedFrom: "memory_cache" };
}

export type LoadSuccessSnapshot = typeof loadSuccessfulSnapshot;

/**
 * Manual warm path (REQ-0166): memory cache first, then a successful snapshot
 * no older than the manual TTL. Never touches the database or the probe queue.
 * Automatic reads never use it.
 */
export async function readLiveTablesWarm(
  projectRoot: string,
  connectionId: string,
  schema: string,
  generation: number,
  wireProtocol: LiveTableWireProtocol,
  deps: { now?: () => number; loadSnapshot?: LoadSuccessSnapshot } = {}
): Promise<LiveTablesResponse | null> {
  const now = deps.now ?? Date.now;
  const mem = peekLiveTablesCache(projectRoot, connectionId, schema, generation, "manual", now);
  if (mem) return mem;
  const snapshot = await (deps.loadSnapshot ?? loadSuccessfulSnapshot)(
    projectRoot,
    connectionId,
    schema,
    generation
  );
  return snapshot ? snapshotPayload(snapshot, wireProtocol, now) : null;
}

function snapshotPayload(
  snapshot: LiveTableSnapshot,
  wireProtocol: LiveTableWireProtocol,
  now: () => number
): LiveTablesResponse | null {
  const fetchedMs = Date.parse(snapshot.fetchedAt);
  if (!Number.isFinite(fetchedMs)) return null;
  const age = now() - fetchedMs;
  if (age < 0 || age > LIVE_TABLES_MANUAL_TTL_MS) return null;
  return {
    status: "ok",
    connectionId: snapshot.connectionId,
    schema: snapshot.schema,
    tables: snapshot.tables,
    fetchedAt: snapshot.fetchedAt,
    cached: true,
    wireProtocol,
    servedFrom: "snapshot"
  };
}

export function liveTablesTtlMs(purpose: ProbePurpose, intervalMs?: number): number {
  if (purpose === "automatic") {
    return intervalMs && intervalMs > 0 ? intervalMs : LIVE_TABLES_AUTOMATIC_TTL_MS;
  }
  return LIVE_TABLES_MANUAL_TTL_MS;
}

// ─── read entry point (Spec 190 §8.1) ────────────────────────────────────────

export class LiveTablesConnectionNotFoundError extends Error {
  code = "CONNECTION_NOT_FOUND";
  statusCode = 404;

  constructor(connectionId: string) {
    super(`Connection '${connectionId}' not found in ktx.yaml`);
    this.name = "LiveTablesConnectionNotFoundError";
  }
}

export type ReadLiveTablesDeps = {
  readConnectionsImpl?: typeof readConnections;
  provider?: LiveTableProvider;
  now?: () => number;
  currentGeneration?: () => number;
  loadSnapshot?: LoadSuccessSnapshot;
  openMetadataChannelImpl?: typeof openMetadataChannel;
};

function errorPayload(
  connectionId: string,
  schema: string,
  reason: LiveTableFailureReason,
  fetchedAt: string,
  wireProtocol: LiveTableWireProtocol = "unknown"
): LiveTablesResponse {
  return {
    status: "error",
    connectionId,
    schema,
    tables: [],
    fetchedAt,
    cached: false,
    reason,
    wireProtocol
  };
}

function pageFields(
  pagination: NormalizedTableListPagination,
  page: { hasMore: boolean; nextCursor: string | null }
): LiveTablesPageFields {
  return {
    hasMore: page.hasMore,
    nextCursor: page.nextCursor,
    pageLimit: pagination.limit,
    totalKnown: false,
    pagination: buildTableListPagination(pagination, page)
  };
}

/**
 * Read one Schema's live table list.
 *
 * `purpose` decides the cache entry: manual reads and background polling keep
 * separate entries so a 5-minute poll never rides on a 10-minute manual cache
 * (Spec 190 §6.4). REQ-0314 PR3 / T10: when `pagination` is given the read is a
 * bounded keyset page and never reads from or writes to the unpaged cache.
 */
export async function readLiveTables(
  projectRoot: string,
  connectionId: string,
  schema: string,
  options: {
    refresh?: boolean;
    purpose?: ProbePurpose;
    intervalMs?: number;
    pagination?: TableListPaginationInput;
  } = {},
  deps: ReadLiveTablesDeps = {}
): Promise<LiveTablesResponse> {
  const purpose: ProbePurpose = options.purpose ?? "manual";
  const now = deps.now ?? Date.now;
  const readConnectionsImpl = deps.readConnectionsImpl ?? readConnections;
  // The identifier whitelist runs before anything touches the database.
  const safeSchema = assertSchemaIdent(schema);
  const fetchedAt = new Date(now()).toISOString();
  const pagination = options.pagination
    ? normalizeTableListPagination(options.pagination)
    : null;
  const failed = (
    reason: LiveTableFailureReason,
    proto: LiveTableWireProtocol = "unknown",
    failedAt = fetchedAt
  ): LiveTablesResponse => {
    const base = errorPayload(connectionId, safeSchema, reason, failedAt, proto);
    return pagination
      ? { ...base, ...pageFields(pagination, { hasMore: false, nextCursor: null }) }
      : base;
  };

  const connections = await readConnectionsImpl(projectRoot);
  const conn = connections.find((item) => item.id === connectionId);
  if (!conn) {
    throw new LiveTablesConnectionNotFoundError(connectionId);
  }

  // REQ-0191 D4 — SQLite file direct read of `sqlite_master`; the MySQL/PG
  // table-list SQL below must never receive a SQLite connection. Views are
  // listed but the caller decides enablement (they are never auto-enabled).
  if ((conn.driver ?? "").toLowerCase() === "sqlite") {
    if (safeSchema !== "main") {
      return failed("SCHEMA_NOT_FOUND");
    }
    const startedAt = now();
    try {
      const db = await openSqliteReadonly(projectRoot, conn);
      let tables: LiveTableEntry[];
      let page: { hasMore: boolean; nextCursor: string | null } | null = null;
      try {
        tables = readSqliteTables(db).map((row) => ({ ...row, columnCount: 0 }));
      } finally {
        db.close();
      }
      if (pagination) {
        const paged = pageTableEntriesInMemory(tables, pagination);
        tables = paged.tables;
        page = { hasMore: paged.hasMore, nextCursor: paged.nextCursor };
      }
      const payload: LiveTablesResponse = {
        status: "ok",
        connectionId,
        schema: safeSchema,
        tables,
        fetchedAt,
        cached: false,
        latencyMs: now() - startedAt,
        wireProtocol: "unknown",
        ...(pagination && page ? pageFields(pagination, page) : {})
      };
      if (!pagination) {
        const generation = deps.currentGeneration ? deps.currentGeneration() : 0;
        if (!deps.currentGeneration || deps.currentGeneration() === generation) {
          cache.set(
            cacheKey(projectRoot, connectionId, safeSchema, generation, purpose),
            {
              expiresAt: now() + liveTablesTtlMs(purpose, options.intervalMs),
              payload,
              generation
            }
          );
        }
      }
      return payload;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/SQLITE_CANTOPEN|unable to open|no such file/i.test(message)) {
        return failed("CONNECTION_FAILED");
      }
      return failed("QUERY_FAILED");
    }
  }

  const wireProtocol = resolveWireProtocol(conn);
  if (wireProtocol === "unknown") {
    return failed("PROTOCOL_UNSUPPORTED");
  }
  if (!supportsTableList(wireProtocol)) {
    return failed("TABLE_LIST_UNSUPPORTED");
  }

  const generation = deps.currentGeneration ? deps.currentGeneration() : 0;
  // Manual warm path: memory cache, then a successful snapshot. Automatic reads
  // and `refresh` always go to the database. Paginated reads never use the
  // unpaged cache (a page is not the full Schema list).
  if (!pagination) {
    if (!options.refresh && purpose === "manual") {
      const warm = await readLiveTablesWarm(projectRoot, connectionId, safeSchema, generation, wireProtocol as LiveTableWireProtocol, {
        now,
        loadSnapshot: deps.loadSnapshot
      });
      if (warm) return warm;
    } else if (!options.refresh) {
      const hit = peekLiveTablesCache(projectRoot, connectionId, safeSchema, generation, purpose, now);
      if (hit) return hit;
    }
  }

  const provider =
    deps.provider ??
    createSqlLiveTableProvider({
      readConnectionsImpl,
      openMetadataChannelImpl: deps.openMetadataChannelImpl
    });
  const result = await provider.listTables({
    projectRoot,
    connectionId,
    schema: safeSchema,
    generation,
    purpose,
    ...(pagination ? { pagination } : {})
  });

  if (result.status === "error") {
    return {
      status: "error",
      connectionId,
      schema: safeSchema,
      tables: [],
      fetchedAt: result.fetchedAt ?? fetchedAt,
      cached: false,
      reason: result.reason ?? "QUERY_FAILED",
      ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
      wireProtocol: result.wireProtocol,
      ...(result.readChannel ? { readChannel: result.readChannel } : {}),
      ...(result.channelReason ? { channelReason: result.channelReason } : {}),
      servedFrom: "live",
      ...(pagination ? pageFields(pagination, { hasMore: false, nextCursor: null }) : {})
    };
  }

  if (pagination) {
    let tables = result.tables;
    let page: { hasMore: boolean; nextCursor: string | null };
    if (typeof result.hasMore === "boolean") {
      page = { hasMore: result.hasMore, nextCursor: result.nextCursor ?? null };
    } else {
      // A custom provider that ignored the pagination hint: page its answer
      // deterministically so callers still get cursor semantics.
      const paged = pageTableEntriesInMemory(tables, pagination);
      tables = paged.tables;
      page = { hasMore: paged.hasMore, nextCursor: paged.nextCursor };
    }
    return {
      status: "ok",
      connectionId,
      schema: safeSchema,
      tables,
      fetchedAt: result.fetchedAt,
      cached: false,
      ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
      wireProtocol: result.wireProtocol,
      ...(result.readChannel ? { readChannel: result.readChannel } : {}),
      ...(result.channelReason ? { channelReason: result.channelReason } : {}),
      servedFrom: "live",
      ...pageFields(pagination, page)
    };
  }

  const payload: LiveTablesResponse = {
    status: "ok",
    connectionId,
    schema: safeSchema,
    tables: result.tables,
    fetchedAt: result.fetchedAt,
    cached: false,
    ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
    wireProtocol: result.wireProtocol,
    ...(result.readChannel ? { readChannel: result.readChannel } : {}),
    ...(result.channelReason ? { channelReason: result.channelReason } : {}),
    servedFrom: "live"
  };
  // A result produced under an older connection config never enters the cache.
  if (!deps.currentGeneration || deps.currentGeneration() === generation) {
    cache.set(
      cacheKey(projectRoot, connectionId, safeSchema, generation, purpose),
      {
        expiresAt: now() + liveTablesTtlMs(purpose, options.intervalMs),
        payload,
        generation
      }
    );
  }
  return payload;
}

/**
 * REQ-0314 PR3 / T10 — read one bounded keyset page of a Schema's table names.
 * Always a live read; never shares the unpaged cache/snapshot.
 */
export async function listLiveTablesPage(
  projectRoot: string,
  connectionId: string,
  schema: string,
  pagination: TableListPaginationInput = {},
  deps: ReadLiveTablesDeps = {}
): Promise<LiveTablesPageResponse> {
  const page = await readLiveTables(
    projectRoot,
    connectionId,
    schema,
    { refresh: true, pagination },
    deps
  );
  return page as LiveTablesPageResponse;
}
