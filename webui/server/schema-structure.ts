import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse, stringify } from "yaml";
import {
  catalogTablesSql,
  CATALOG_SCAN_TIMEOUT_MS,
  CATALOG_TABLE_NAME_LIMIT,
  describeCatalogTableSql,
  describeTableSql,
  quoteMysqlIdent,
  showColumnsSql,
  splitCatalogDatabase
} from "./catalog-database";
import { runCatalogShow } from "./catalog-show";
import {
  CALL_BUDGET_MS,
  channelAsShow,
  COLUMN_READ_ROW_LIMIT,
  createChannelHolder,
  PER_TABLE_TIMEOUT_MS,
  probePartitionProfiles,
  readMysqlTablesBatch,
  type PartitionProbeResult
} from "./schema-structure-batch";
import { MetadataChannelUnavailable, openMetadataChannel, type MetadataChannel } from "./metadata-channel";
import { resolveContentPaths } from "./paths";
import { readConnections } from "./project";
import { runSql, type SqlResult } from "./ktx";
import type { ConnectionInfo } from "./model";
import { objectTypeWhitelist } from "./object-types";
import {
  assertSqliteSchema,
  openSqliteReadonly,
  readSqliteTableColumns,
  readSqliteTables
} from "./sqlite-metadata";
import { SqlitePathForbiddenError } from "./sqlite-path-guard";
import { SchemaReadDeadline, SchemaReadTimeout } from "./schema-read-deadline.js";
import { getOpsStepJournal, opsStepReasonFromError } from "./runtime/ops-step-journal.js";
import { readSchemaTableRejection } from "../shared/schema-table-rejection.js";
import {
  buildTableListPagination,
  escapeLikePattern,
  normalizeTableListPagination,
  pageTableEntriesInMemory,
  type NormalizedTableListPagination,
  type TableListPagination,
  type TableListPaginationInput
} from "./table-list-pagination";
import {
  allocateSourceNames,
  normalizeSourceRef,
  physicalTableBareName,
  readConnectionSourceManifests,
  type ConnectionSourceRegistry
} from "./source-name-registry";

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

const NUMBER_TYPES = new Set([
  "int",
  "integer",
  "bigint",
  "smallint",
  "tinyint",
  "mediumint",
  "int8",
  "int16",
  "int32",
  "int64",
  "int128",
  "int256",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "uint128",
  "uint256",
  "utinyint",
  "usmallint",
  "uinteger",
  "ubigint",
  "hugeint",
  "uhugeint",
  "varint",
  "decimal",
  "decimal32",
  "decimal64",
  "decimal128",
  "decimal256",
  "numeric",
  "float",
  "float32",
  "float64",
  "double",
  "double precision",
  "real",
  "number",
  "money",
  "smallmoney"
]);

const TIME_TYPES = new Set([
  "date",
  "date32",
  "datetime",
  "datetime2",
  "datetime32",
  "datetime64",
  "smalldatetime",
  "datetimeoffset",
  "timestamp",
  "timestamp_s",
  "timestamp_ms",
  "timestamp_ns",
  "time",
  "timestamptz",
  "timestamp without time zone",
  "timestamp with time zone"
]);

const STRING_TYPES = new Set([
  "char",
  "varchar",
  "nchar",
  "nvarchar",
  "ntext",
  "character",
  "character varying",
  "fixedstring",
  "text",
  "string",
  "enum",
  "boolean",
  "bool",
  "json",
  "jsonb",
  "uuid",
  "uniqueidentifier",
  "xml",
  "bit",
  "binary",
  "varbinary",
  "blob",
  "clob"
]);

export type SchemaStructureColumn = {
  table: string;
  column: string;
  rawType: string;
};

/** One physical column of a Schema, as the database reports it. */
export type SchemaColumnRow = {
  table: string;
  column: string;
  dataType: string;
  nullable: boolean;
  primaryKey: boolean;
  comment: string;
};

/**
 * Result of a column read. The three shapes let the caller map the outcome
 * onto its own vocabulary — Spec 190 needs `TABLE_LIST_TOO_LARGE` where Spec
 * 164 reports a plain read failure.
 */
export type SchemaColumnRejection = {
  table: string;
  reason:
    | "missing"
    | "ambiguous"
    | "unreadable"
    | "permission"
    | "timeout"
    | "too_large"
    | "too_wide"
    | "type_unsupported"
    | "unknown";
};

export type SchemaColumnsRead =
  | {
      status: "ok";
      columns: SchemaColumnRow[];
      tables?: string[];
      /** Requested tables that must not be written with an empty or mixed column list. */
      rejections?: SchemaColumnRejection[];
      /** Requested tables a call budget left unread; the caller asks again. */
      deferred?: string[];
      /** REQ-0222: `SHOW CREATE TABLE` outcome per read table (external catalogs, when probed). */
      partitionProbes?: Map<string, PartitionProbeResult>;
      /** REQ-0314 PR3 / T10 — present only on paginated table-name reads. */
      hasMore?: boolean;
      nextCursor?: string | null;
      pageLimit?: number;
      totalKnown?: false;
    }
  | { status: "too_large" }
  | {
      status: "error";
      message: string;
      detail?: {
        connectionId?: string | null;
        schema?: string | null;
        table?: string | null;
        phase?: string | null;
      };
    };

export type SchemaStructurePreview = {
  schema: string;
  readable: boolean;
  yaml: string;
  tableCount: number;
  columnCount: number;
  /** True when this response lists table names and has not read their columns. */
  namesOnly: boolean;
  mapped: { number: number; string: number; time: number };
  downgraded: SchemaStructureColumn[];
  /** Batch/schema-wide reads: tables that could not be read, with a sentence naming the table. */
  rejections?: Array<{ table: string; reason: SchemaColumnRejection["reason"]; message: string }>;
  /** Any request size (F03): tables left unread by the call budget; ask again. */
  deferred?: string[];
  /** REQ-0314 PR3 / T10 — present only on paginated table-name previews. */
  pagination?: TableListPagination;
  hasMore?: boolean;
  nextCursor?: string | null;
  pageLimit?: number;
  totalKnown?: false;
};

export type SchemaStructurePagePreview = SchemaStructurePreview & {
  pagination: TableListPagination;
  hasMore: boolean;
  nextCursor: string | null;
  pageLimit: number;
  totalKnown: false;
};

/** `ktx sql --max-rows` accepts 1–10000. A full page is treated as truncated / too_large. */
const SCHEMA_STRUCTURE_MAX_ROWS = 10_000;

export class SchemaStructureError extends Error {
  code: "CONNECTION_NOT_FOUND" | "SCHEMA_UNSUPPORTED" | "INVALID_SCHEMA" | "READ_FAILED";
  statusCode: number;
  detail?: unknown;

  constructor(
    code: SchemaStructureError["code"],
    message: string,
    statusCode = 400,
    detail?: unknown
  ) {
    super(message);
    this.name = "SchemaStructureError";
    this.code = code;
    this.statusCode = statusCode;
    if (detail !== undefined) this.detail = detail;
  }
}

export function assertSchemaIdent(schema: string): string {
  const trimmed = schema.trim();
  if (!IDENT.test(trimmed)) {
    throw new SchemaStructureError("INVALID_SCHEMA", "Schema 名只能包含字母、数字和下划线，且不能以数字开头");
  }
  return trimmed;
}

export function mapColumnType(raw: string): { type: "number" | "string" | "time"; downgraded: boolean } {
  // Iteratively unwrap ClickHouse outer wrappers (`LowCardinality(...)`, `Nullable(...)`)
  // before stripping inner parameters such as `Decimal64(2)` or `DateTime64(3, 'UTC')`.
  let inner = raw.trim();
  for (;;) {
    const unwrapped = inner.match(/^(?:lowcardinality|nullable)\s*\(([\s\S]*)\)$/i);
    if (!unwrapped) break;
    inner = unwrapped[1]!.trim();
  }
  const normalized = inner.toLowerCase().replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  if (NUMBER_TYPES.has(normalized)) return { type: "number", downgraded: false };
  if (TIME_TYPES.has(normalized)) return { type: "time", downgraded: false };
  if (STRING_TYPES.has(normalized)) return { type: "string", downgraded: false };
  return { type: "string", downgraded: true };
}

type ColumnInput = {
  table: string;
  /** Physical MySQL table name when `table` carries request/source identity casing. */
  physicalTable?: string;
  column: string;
  dataType: string;
  nullable: boolean;
  primaryKey: boolean;
  comment: string;
};

export type SchemaManifestAllocContext = {
  /** Connection-scoped registry; when omitted, bare physical names are used as sourceNames. */
  registry?: ConnectionSourceRegistry;
};

export function buildMinimalSchemaManifest(
  schema: string,
  columns: ColumnInput[],
  ensureTables: string[] = [],
  alloc?: SchemaManifestAllocContext,
  options?: {
    driver?: string;
    /** REQ-0222: physical table → `partition_keys` value; tables absent from the map get no field. */
    partitionKeys?: Map<string, unknown>;
  }
): SchemaStructurePreview {
  // REQ-0191 D5 (方案 A) / REQ-0115 D4 (分支 B) — SQLite & DuckDB Manifests
  // and enabled_tables carry bare table names only; every other driver keeps `schema.table`.
  const normalizedDriver = (options?.driver ?? "").toLowerCase();
  const bareTableNames = normalizedDriver === "sqlite" || normalizedDriver === "duckdb";
  // Allocation input is physical names only. `ensureTables` may still carry request identity
  // (allocated sourceName) after alias resolve — those must not enter allocation as fake physicals.
  const columnPhysicalNames = [
    ...new Set(columns.map((column) => column.table).filter(Boolean))
  ];
  const allocatedSourceNamesEarly = new Set<string>();
  // Probe-allocate column physicals first so we can recognize request-identity ensure names.
  const columnAssignments = alloc?.registry
    ? allocateSourceNames(schema, columnPhysicalNames, alloc.registry)
    : new Map(columnPhysicalNames.map((name) => [name, name]));
  for (const sourceName of columnAssignments.values()) {
    allocatedSourceNamesEarly.add(normalizeSourceRef(sourceName));
  }
  const ensurePhysicalNames = ensureTables.filter(
    (name) => Boolean(name) && !allocatedSourceNamesEarly.has(normalizeSourceRef(name))
  );
  const physicalNames = [...new Set([...columnPhysicalNames, ...ensurePhysicalNames])].sort((a, b) =>
    a.localeCompare(b)
  );
  const assignments = alloc?.registry
    ? allocateSourceNames(schema, physicalNames, alloc.registry)
    : new Map(physicalNames.map((name) => [name, name]));

  const tables: Record<string, { table: string; columns: Array<Record<string, unknown>>; partition_keys?: unknown }> = {};
  const newEntry = (physicalTable: string) => ({
    table: bareTableNames ? physicalTable : `${schema}.${physicalTable}`,
    columns: [] as Array<Record<string, unknown>>,
    ...(options?.partitionKeys?.has(physicalTable)
      ? { partition_keys: options.partitionKeys.get(physicalTable) }
      : {})
  });
  const mapped = { number: 0, string: 0, time: 0 };
  const downgraded: SchemaStructureColumn[] = [];
  for (const column of columns) {
    const mappedType = mapColumnType(column.dataType);
    mapped[mappedType.type] += 1;
    if (mappedType.downgraded) {
      downgraded.push({ table: column.table, column: column.column, rawType: column.dataType });
    }
    const sourceName = assignments.get(column.table) ?? column.table;
    const physicalTable = column.physicalTable ?? column.table;
    const entry = tables[sourceName] ?? newEntry(physicalTable);
    const spec: Record<string, unknown> = {
      name: column.column,
      type: mappedType.type,
      nullable: column.nullable
    };
    if (column.primaryKey) spec.pk = true;
    if (column.comment.trim()) spec.descriptions = { db: column.comment.trim() };
    entry.columns.push(spec);
    tables[sourceName] = entry;
  }
  // External catalogs may list tables while every column probe is rejected.
  // Keep those names in the manifest so "启用表范围" can still select them.
  for (const name of ensurePhysicalNames) {
    if (!name) continue;
    const sourceName = assignments.get(name) ?? name;
    if (tables[sourceName]) continue;
    tables[sourceName] = newEntry(name);
  }
  const yaml = stringify({ tables });
  return {
    schema,
    readable: true,
    yaml,
    tableCount: Object.keys(tables).length,
    columnCount: columns.length,
    namesOnly: false,
    mapped,
    downgraded
  };
}

function canRead(connection: ConnectionInfo): boolean {
  const protocol = (connection.wireProtocol ?? "").toLowerCase();
  if (
    protocol === "mysql"
    || protocol === "postgres"
    || protocol === "sqlserver"
    || protocol === "mssql"
    || protocol === "clickhouse"
    || protocol === "duckdb"
  ) {
    return true;
  }
  const engine = (connection.engine ?? "").toLowerCase();
  if (
    engine === "starrocks"
    || engine === "doris"
    || engine.includes("postgres")
    || engine.includes("sqlserver")
    || engine.includes("mssql")
    || engine.includes("clickhouse")
    || engine.includes("duckdb")
  ) {
    return true;
  }
  const driver = (connection.driver ?? "").toLowerCase();
  if (driver === "sqlite" || driver === "duckdb" || driver === "clickhouse") return true;
  return driver === "mysql" || driver === "postgres" || driver === "sqlserver" || driver === "mssql";
}

function protocolOf(connection: ConnectionInfo): "mysql" | "postgres" | "sqlserver" | "clickhouse" | "duckdb" {
  const protocol = (connection.wireProtocol ?? "").toLowerCase();
  const driver = (connection.driver ?? "").toLowerCase();
  const engine = (connection.engine ?? "").toLowerCase();
  if (
    protocol === "sqlserver"
    || protocol === "mssql"
    || driver === "sqlserver"
    || driver === "mssql"
    || engine.includes("sqlserver")
    || engine.includes("mssql")
  ) {
    return "sqlserver";
  }
  if (protocol === "clickhouse" || driver === "clickhouse" || engine.includes("clickhouse")) {
    return "clickhouse";
  }
  if (protocol === "duckdb" || driver === "duckdb" || engine.includes("duckdb")) {
    return "duckdb";
  }
  if (protocol === "postgres" || driver === "postgres") return "postgres";
  if (engine.includes("postgres")) return "postgres";
  return "mysql";
}

function sqlserverTableNamesSql(schema: string): string {
  return `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ${sqlStringLiteral(schema)} AND TABLE_TYPE IN ('BASE TABLE', 'VIEW')`;
}

function sqlserverColumnsSql(schema: string, lowerTables?: string[]): string {
  const tableFilter = lowerTables && lowerTables.length > 0
    ? ` AND LOWER(c.TABLE_NAME) IN (${lowerTables.map((name) => sqlStringLiteral(name)).join(", ")})`
    : "";
  return `SELECT TOP (${SCHEMA_STRUCTURE_MAX_ROWS}) c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE, c.IS_NULLABLE, CASE WHEN EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA AND tc.TABLE_NAME = kcu.TABLE_NAME WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY' AND tc.TABLE_SCHEMA = c.TABLE_SCHEMA AND tc.TABLE_NAME = c.TABLE_NAME AND kcu.COLUMN_NAME = c.COLUMN_NAME) THEN 'PRI' ELSE '' END AS column_key, '' AS column_comment FROM INFORMATION_SCHEMA.COLUMNS c JOIN INFORMATION_SCHEMA.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME WHERE c.TABLE_SCHEMA = ${sqlStringLiteral(schema)} AND t.TABLE_TYPE IN ('BASE TABLE', 'VIEW')${tableFilter} ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`;
}

function sqlserverExtendedPropertiesSql(schema: string, lowerTables?: string[]): string {
  const tableFilter = lowerTables && lowerTables.length > 0
    ? ` AND LOWER(o.name) IN (${lowerTables.map((name) => sqlStringLiteral(name)).join(", ")})`
    : "";
  return `SELECT o.name AS table_name, col.name AS column_name, CAST(ep.value AS NVARCHAR(4000)) AS column_comment FROM sys.extended_properties ep JOIN sys.objects o ON o.object_id = ep.major_id JOIN sys.schemas s ON s.schema_id = o.schema_id JOIN sys.columns col ON col.object_id = ep.major_id AND col.column_id = ep.minor_id WHERE ep.class = 1 AND ep.name = 'MS_Description' AND ep.minor_id > 0 AND s.name = ${sqlStringLiteral(schema)}${tableFilter}`;
}

async function enrichSqlServerColumnComments(
  projectRoot: string,
  connectionId: string,
  schema: string,
  columns: ColumnInput[],
  execute: typeof runSql,
  lowerTables?: string[],
  deadline?: SchemaReadDeadline
): Promise<void> {
  if (columns.length === 0) return;
  if (deadline && deadline.remaining() <= 100) return;
  try {
    const commentSql = sqlserverExtendedPropertiesSql(schema, lowerTables);
    const result = await execute(projectRoot, connectionId, commentSql, {
      maxRows: SCHEMA_STRUCTURE_MAX_ROWS,
      timeoutMs: CATALOG_SCAN_TIMEOUT_MS
    });
    const rows = resultRows(result);
    if (!rows || rows.length === 0) return;
    const commentMap = new Map<string, string>();
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 3) continue;
      const table = String(row[0] ?? "").trim().toLowerCase();
      const column = String(row[1] ?? "").trim().toLowerCase();
      const comment = String(row[2] ?? "").trim();
      if (!table || !column || !comment) continue;
      commentMap.set(`${table}\u0000${column}`, comment);
    }
    if (commentMap.size === 0) return;
    for (const col of columns) {
      const physical = (col.physicalTable ?? col.table).trim().toLowerCase();
      const hit = commentMap.get(`${physical}\u0000${col.column.trim().toLowerCase()}`);
      if (hit) col.comment = hit;
    }
  } catch {
    // sys.extended_properties requires VIEW DEFINITION on some SQL Server builds;
    // degrade silently to empty comments while preserving primary column metadata.
  }
}

function clickhouseTableNamesSql(schema: string): string {
  return `SELECT name FROM system.tables WHERE database = ${sqlStringLiteral(schema, true)} AND is_temporary = 0 AND name NOT LIKE '.inner%' ORDER BY name`;
}

function clickhouseColumnsSql(schema: string, lowerTables?: string[]): string {
  const tableFilter = lowerTables && lowerTables.length > 0
    ? ` AND LOWER(table) IN (${lowerTables.map((name) => sqlStringLiteral(name, true)).join(", ")})`
    : "";
  return `SELECT table, name, type, if(startsWith(type, 'Nullable(') OR startsWith(type, 'LowCardinality(Nullable('), 'YES', 'NO') AS is_nullable, if(is_in_primary_key = 1, 'PRI', '') AS column_key, comment FROM system.columns WHERE database = ${sqlStringLiteral(schema, true)} AND table NOT LIKE '.inner%'${tableFilter} ORDER BY table, position`;
}

function duckdbTableNamesSql(schema: string): string {
  return `SELECT table_name FROM information_schema.tables WHERE table_catalog = current_database() AND table_schema = ${sqlStringLiteral(schema)} AND table_type IN ('BASE TABLE', 'VIEW') ORDER BY table_name`;
}

function duckdbColumnsSql(schema: string, lowerTables?: string[]): string {
  const tableFilter = lowerTables && lowerTables.length > 0
    ? ` AND LOWER(c.table_name) IN (${lowerTables.map((name) => sqlStringLiteral(name)).join(", ")})`
    : "";
  return `SELECT c.table_name, c.column_name, c.data_type, c.is_nullable, CASE WHEN EXISTS (SELECT 1 FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema AND tc.table_name = kcu.table_name WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = c.table_schema AND tc.table_name = c.table_name AND kcu.column_name = c.column_name) THEN 'PRI' ELSE '' END AS column_key, '' AS column_comment FROM information_schema.columns c JOIN information_schema.tables t ON t.table_catalog = c.table_catalog AND t.table_schema = c.table_schema AND t.table_name = c.table_name WHERE c.table_catalog = current_database() AND c.table_schema = ${sqlStringLiteral(schema)} AND t.table_type IN ('BASE TABLE', 'VIEW')${tableFilter} ORDER BY c.table_name, c.ordinal_position`;
}

function sqlFor(protocol: "mysql" | "postgres" | "sqlserver" | "clickhouse" | "duckdb", schema: string): string {
  if (protocol === "sqlserver") {
    return sqlserverColumnsSql(schema);
  }
  if (protocol === "clickhouse") {
    return clickhouseColumnsSql(schema);
  }
  if (protocol === "duckdb") {
    return duckdbColumnsSql(schema);
  }
  if (protocol === "postgres") {
    return `
SELECT c.relname, a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod),
  CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END,
  CASE WHEN EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint pk
    WHERE pk.conrelid = c.oid AND pk.contype = 'p' AND a.attnum = ANY (pk.conkey)
  ) THEN 'PRI' ELSE '' END,
  COALESCE(col_description(a.attrelid, a.attnum), '')
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = '${schema}'
  AND c.relkind IN ${objectTypeWhitelist("postgres").pgRelkindIn}
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY c.relname, a.attnum
`.trim().replace(/\s+/g, " ");
  }
  return `
SELECT c.table_name, c.column_name, c.data_type, c.is_nullable, c.column_key, c.column_comment
FROM information_schema.columns c
JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema = '${schema}' AND t.table_type IN ${objectTypeWhitelist("mysql").sqlTableTypeIn}
ORDER BY c.table_name, c.ordinal_position
`.trim().replace(/\s+/g, " ");
}

/**
 * A schema-wide column scan that used up its deadline should be retried in
 * smaller pieces. Connection failures stay out of this bucket: "connect timed
 * out" is not a slow metadata scan.
 */
export function columnScanTimedOut(result: SqlResult, timeoutMs = CATALOG_SCAN_TIMEOUT_MS): boolean {
  const text = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  if (/can't connect|cannot connect|connection refused|connection timed out|connect timed out|unknown host|no such host/i.test(text)) {
    return false;
  }
  // Match probe/driver timeouts (incl. "Catalog connection/query timed out") against the
  // statement budget that was actually passed — not the 120s schema-wide default alone.
  if (/timed out|max_execution_time|maximum statement execution time|query execution was interrupted/i.test(text)) {
    return true;
  }
  return !result.ok && result.latencyMs >= Math.max(0, timeoutMs - 1_500);
}

/** Truncate noisy SQL / driver text for container logs (upgrade / field triage). */
function clipLogText(value: string | undefined | null, max = 500): string {
  const text = (value ?? "").trim().replace(/\s+/g, " ");
  if (!text) return "";
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

type SchemaStructureLogContext = {
  connectionId?: string;
  schema?: string;
  table?: string;
  phase?: string;
  sql?: string;
};

/**
 * Keep a short, readable sentence on the WebUI; put the rejected SQL and driver
 * text in container logs for upgrades when the customer build still fails.
 */
export function logSchemaStructureFailure(
  context: SchemaStructureLogContext,
  result?: Pick<SqlResult, "ok" | "exitCode" | "stderr" | "stdout" | "latencyMs">
): void {
  console.error("[schema-structure] read failed", {
    connectionId: context.connectionId ?? null,
    schema: context.schema ?? null,
    table: context.table ?? null,
    phase: context.phase ?? null,
    sql: clipLogText(context.sql, 300) || null,
    ok: result?.ok ?? null,
    exitCode: result?.exitCode ?? null,
    latencyMs: result?.latencyMs ?? null,
    stderr: clipLogText(result?.stderr, 500) || null,
    stdout: clipLogText(result?.stdout, 300) || null
  });
}

function describeSchemaStructurePhase(
  phase: string | undefined,
  schema?: string,
  table?: string
): string {
  const schemaLabel = schema ? `「${schema}」` : "";
  const tableLabel = table ? `「${table}」` : "";
  switch (phase) {
    case "catalog-list-tables":
    case "mysql-name-list":
      return `无法列出 Schema${schemaLabel}下的表`;
    case "catalog-columns":
      return `无法读取表${tableLabel}的字段`;
    case "schema-wide-columns":
      return `无法一次读取 Schema${schemaLabel}的字段`;
    case "table-columns":
      return `无法读取表${tableLabel}的字段`;
    case "mysql-wide-fallback-list-tables":
      return `无法列出 Schema${schemaLabel}下的表`;
    case "mysql-wide-fallback-columns":
      return `无法读取表${tableLabel}的字段`;
    default:
      return schemaLabel ? `读取 Schema${schemaLabel}时出错` : "读取时出错";
  }
}

/** User-visible READ_FAILED copy: phase only. SQL / driver text stay in logs. */
export function formatSchemaStructureUserMessage(context: SchemaStructureLogContext): string {
  const action = describeSchemaStructurePhase(context.phase, context.schema, context.table);
  return `读取表结构失败：${action}。`;
}

function safeStructureDetail(context: SchemaStructureLogContext): {
  connectionId: string | null;
  schema: string | null;
  table: string | null;
  phase: string | null;
} {
  return {
    connectionId: context.connectionId ?? null,
    schema: context.schema ?? null,
    table: context.table ?? null,
    phase: context.phase ?? null
  };
}

function structureRows(result: SqlResult, context: SchemaStructureLogContext = {}): unknown[] {
  const json = result.json;
  const rows =
    json && typeof json === "object" && Array.isArray((json as { rows?: unknown }).rows)
      ? (json as { rows: unknown[] }).rows
      : null;
  if (!result.ok || rows === null) {
    const meta = { ...context, sql: context.sql ?? result.command, phase: context.phase ?? "sql" };
    logSchemaStructureFailure(meta, result);
    throw new SchemaStructureError(
      "READ_FAILED",
      formatSchemaStructureUserMessage(meta),
      400,
      safeStructureDetail(meta)
    );
  }
  if (rows.length >= (
    context.phase === "table-columns"
      ? COLUMN_READ_ROW_LIMIT
      : context.phase === "catalog-list-tables"
        ? CATALOG_TABLE_NAME_LIMIT
        : SCHEMA_STRUCTURE_MAX_ROWS
  )) {
    const noun = context.phase === "catalog-list-tables" || context.phase === "mysql-name-list"
      ? "表数"
      : "字段数";
    throw new SchemaStructureError("READ_FAILED", `这个 Schema 的${noun}超过一次可读取的上限。`);
  }
  return rows;
}

function sqlFailureReason(result: SqlResult, timeoutMs?: number): SchemaColumnRejection["reason"] {
  if (columnScanTimedOut(result, timeoutMs)) return "timeout";
  const text = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  if (/超过一次可读取的上限/.test(text)) return "too_large";
  if (/access denied|command denied|permission denied|\bprivilege\b/i.test(text)) return "permission";
  if (/unknown table|doesn't exist|does not exist|table not found/i.test(text)) return "missing";
  return "unreadable";
}

function answeredRows(
  result: SqlResult,
  limit: number,
  timeoutMs?: number
): { rows: unknown[] } | { reason: SchemaColumnRejection["reason"] } {
  const rows = resultRows(result);
  if (!result.ok || rows === null) return { reason: sqlFailureReason(result, timeoutMs) };
  if (rows.length >= limit) return { reason: "too_large" };
  return { rows };
}

const CONNECTION_FAILURE =
  /can't connect|cannot connect|connection refused|connection timed out|connect timed out|unknown host|no such host|econnrefused|enotfound|etimedout/i;

/** A failure another statement cannot fix: stop probing instead of paying the deadline again. */
function isTerminalProbeFailure(result: SqlResult, reason: SchemaColumnRejection["reason"]): boolean {
  if (reason !== "unreadable") return true;
  return CONNECTION_FAILURE.test(`${result.stderr ?? ""}\n${result.stdout ?? ""}`);
}

/**
 * External-catalog probe classifier (P1-20 §8 C1–C5).
 * Unlike the global `columnScanTimedOut`, this NEVER uses latency as a timeout signal:
 * a slow server-side refusal (syntax error, auth denial) is "unreadable" (retriable), not "timeout".
 * C1: only explicit driver/text timeout signal → "timeout"
 * C5: budget-capped statement with explicit timeout → "deferred" (not terminal)
 * C2: all other failures (including slow latency) → "unreadable" (continue probing)
 */
function classifyProbeFailure(
  result: SqlResult,
  isBudgetCapped: boolean
): "deferred" | SchemaColumnRejection["reason"] {
  const text = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  // Connection failures are unreadable (terminal via isTerminalProbeFailure), not timeout.
  if (CONNECTION_FAILURE.test(text)) return "unreadable";
  // Explicit timeout signal in driver text (not latency-based inference).
  const hasExplicitTimeout =
    /timed out|max_execution_time|maximum statement execution time|query execution was interrupted/i.test(text);
  if (hasExplicitTimeout) {
    // C5: budget-capped statement timed out → deferred, not terminal.
    if (isBudgetCapped) return "deferred";
    // C4: full per-table timeout with explicit signal → terminal.
    return "timeout";
  }
  // No explicit timeout → classify by error content (slow refusal is "unreadable", not "timeout").
  if (/超过一次可读取的上限/.test(text)) return "too_large";
  if (/access denied|command denied|permission denied|\bprivilege\b/i.test(text)) return "permission";
  if (/unknown table|doesn't exist|does not exist|table not found/i.test(text)) return "missing";
  return "unreadable";
}

/**
 * External catalogs read one table over the same direct MySQL channel as `SHOW TABLES`.
 * `ktx sql` rejects `DESC`/`DESCRIBE`/`SHOW` (read/write operation), so no probe goes there.
 * Probes run in order; the next one is tried only after a server-side refusal or a 0-column mapping.
 */
async function readCatalogTableColumns(
  projectRoot: string,
  connectionId: string,
  catalog: string,
  schema: string,
  table: string,
  show: typeof runCatalogShow,
  limits: {
    rowLimit: number;
    timeoutMs: number;
    deadlineMs?: number;
    now?: () => number;
  } = { rowLimit: COLUMN_READ_ROW_LIMIT, timeoutMs: CATALOG_SCAN_TIMEOUT_MS }
): Promise<{ columns: ColumnInput[]; rejection?: SchemaColumnRejection; deferred?: true }> {
  const probes = [
    describeCatalogTableSql(catalog, schema, table),
    showColumnsSql(catalog, schema, table),
    describeTableSql(catalog, schema, table)
  ];
  const now = limits.now ?? Date.now;
  let reason: SchemaColumnRejection["reason"] = "unreadable";
  for (const sql of probes) {
    const remaining =
      limits.deadlineMs !== undefined ? limits.deadlineMs - now() : limits.timeoutMs;
    // F2: remaining budget too small to issue a statement — defer without sending anything.
    if (limits.deadlineMs !== undefined && remaining <= 50) {
      return { columns: [], deferred: true };
    }
    const timeoutMs =
      limits.deadlineMs !== undefined
        ? Math.min(limits.timeoutMs, Math.max(0, remaining))
        : limits.timeoutMs;
    // F1: detect when the statement timeout was capped by the remaining budget, not by the
    // per-table limit. A timeout on such a capped statement means the budget ran out, not that
    // the table is genuinely unreadable. Only a full per-table timeout is terminal.
    const isBudgetCapped = limits.deadlineMs !== undefined && timeoutMs < limits.timeoutMs;
    const result = await show(projectRoot, connectionId, sql, {
      maxRows: limits.rowLimit,
      timeoutMs
    });
    const answered = answeredRows(result, limits.rowLimit, timeoutMs);
    if ("reason" in answered) {
      // C1–C5: use dedicated probe classifier (P1-20 §8) that never uses latency as timeout signal.
      const probeClass = classifyProbeFailure(result, isBudgetCapped);
      if (probeClass === "deferred") return { columns: [], deferred: true };
      reason = probeClass;
      logSchemaStructureFailure({ connectionId, schema, table, phase: "table-columns", sql }, result);
      if (isTerminalProbeFailure(result, reason)) break;
      continue;
    }
    const columns = mapDescribeColumns(table, answered.rows);
    if (columns.length > 0) return { columns };
    reason = "unreadable";
    logSchemaStructureFailure(
      { connectionId, schema, table, phase: "table-columns", sql },
      { ok: true, exitCode: 0, stderr: "probe returned no mappable columns", stdout: "", latencyMs: result.latencyMs }
    );
  }
  return { columns: [], rejection: { table, reason } };
}

function resultRows(result: SqlResult): unknown[] | null {
  const json = result.json;
  if (!result.ok || !json || typeof json !== "object" || !Array.isArray((json as { rows?: unknown }).rows)) {
    return null;
  }
  return (json as { rows: unknown[] }).rows;
}

function mapDescribeColumn(table: string, row: unknown[]): ColumnInput | null {
  if (!Array.isArray(row) || row.length < 4) return null;
  const column = String(row[0] ?? "").trim();
  if (!column || column.length > 256 || /[\0\r\n]/.test(column)) return null;
  return {
    table,
    column,
    dataType: String(row[1] ?? ""),
    nullable: String(row[2] ?? "YES").toUpperCase() !== "NO",
    primaryKey: String(row[3] ?? "").toUpperCase() === "PRI",
    comment: ""
  };
}

function mapDescribeColumns(table: string, rows: unknown[] | null): ColumnInput[] {
  if (!rows) return [];
  const columns: ColumnInput[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const mapped = mapDescribeColumn(table, row);
    if (mapped) columns.push(mapped);
  }
  return columns;
}

function parseColumns(rows: unknown[]): ColumnInput[] {
  const columns: ColumnInput[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const table = String(row[0] ?? "").trim();
    const column = String(row[1] ?? "").trim();
    if (!table || !column) continue;
    columns.push({
      table,
      column,
      dataType: String(row[2] ?? ""),
      nullable: String(row[3] ?? "").toUpperCase() !== "NO",
      primaryKey: String(row[4] ?? "").toUpperCase() === "PRI",
      comment: String(row[5] ?? "")
    });
  }
  return columns;
}

export function sqlStringLiteral(value: string, escapeBackslash = false): string {
  if (!value || value.length > 256 || /[\0\r\n]/.test(value)) {
    throw new SchemaStructureError("READ_FAILED", "读取表结构失败。");
  }
  const escaped = escapeBackslash ? value.replace(/\\/g, "\\\\") : value;
  return `'${escaped.replace(/'/g, "''")}'`;
}

function mysqlTableNamesSql(schema: string): string {
  return `SELECT table_name FROM information_schema.tables WHERE table_schema = ${sqlStringLiteral(schema)} AND table_type IN ${objectTypeWhitelist("mysql").sqlTableTypeIn} ORDER BY table_name`;
}

function mysqlMatchingTablesSql(schema: string, table: string): string {
  return `SELECT table_name FROM information_schema.tables WHERE table_schema = ${sqlStringLiteral(schema)} AND table_type IN ${objectTypeWhitelist("mysql").sqlTableTypeIn} AND LOWER(table_name) = ${sqlStringLiteral(table.toLowerCase())}`;
}

function mysqlOneTableColumnsSql(schema: string, physicalTable: string): string {
  return `SELECT column_name, data_type, is_nullable, column_key, column_comment FROM information_schema.columns WHERE table_schema = ${sqlStringLiteral(schema)} AND table_name = ${sqlStringLiteral(physicalTable)} ORDER BY ordinal_position`;
}

// ─── REQ-0314 PR3 / T10 — bounded keyset table-name pages ───────────────────

function pagedNamesRead(
  names: string[],
  pagination: NormalizedTableListPagination
): SchemaColumnsRead {
  const hasMore = names.length > pagination.limit;
  const tables = hasMore ? names.slice(0, pagination.limit) : names;
  return {
    status: "ok",
    columns: [],
    tables,
    hasMore,
    nextCursor: hasMore ? tables[tables.length - 1] ?? null : null,
    pageLimit: pagination.limit,
    totalKnown: false
  };
}

function mysqlTableNamesPageSql(
  schema: string,
  pagination: NormalizedTableListPagination
): string {
  const fetchLimit = pagination.limit + 1;
  const filters = [
    `table_schema = ${sqlStringLiteral(schema)}`,
    `table_type IN ${objectTypeWhitelist("mysql").sqlTableTypeIn}`,
    pagination.afterTable !== undefined
      ? `table_name > ${sqlStringLiteral(pagination.afterTable, true)}`
      : null,
    pagination.prefix !== undefined
      ? `table_name LIKE ${sqlStringLiteral(`${escapeLikePattern(pagination.prefix)}%`, true)}`
      : null
  ].filter((clause): clause is string => Boolean(clause));
  return `SELECT table_name FROM information_schema.tables WHERE ${filters.join(" AND ")} ORDER BY table_name LIMIT ${fetchLimit}`;
}

function sqlserverTableNamesPageSql(
  schema: string,
  pagination: NormalizedTableListPagination
): string {
  const fetchLimit = pagination.limit + 1;
  const filters = [
    `TABLE_SCHEMA = ${sqlStringLiteral(schema)}`,
    "TABLE_TYPE IN ('BASE TABLE', 'VIEW')",
    pagination.afterTable !== undefined
      ? `TABLE_NAME > ${sqlStringLiteral(pagination.afterTable)}`
      : null,
    pagination.prefix !== undefined
      ? `TABLE_NAME LIKE ${sqlStringLiteral(`${escapeLikePattern(pagination.prefix)}%`)} ESCAPE ${sqlStringLiteral("\\")}`
      : null
  ].filter((clause): clause is string => Boolean(clause));
  return `SELECT TOP (${fetchLimit}) TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE ${filters.join(" AND ")} ORDER BY TABLE_NAME`;
}

function clickhouseTableNamesPageSql(
  schema: string,
  pagination: NormalizedTableListPagination
): string {
  const fetchLimit = pagination.limit + 1;
  const filters = [
    `database = ${sqlStringLiteral(schema, true)}`,
    "is_temporary = 0",
    "name NOT LIKE '.inner%'",
    pagination.afterTable !== undefined
      ? `name > ${sqlStringLiteral(pagination.afterTable, true)}`
      : null,
    pagination.prefix !== undefined
      ? `startsWith(name, ${sqlStringLiteral(pagination.prefix, true)})`
      : null
  ].filter((clause): clause is string => Boolean(clause));
  return `SELECT name FROM system.tables WHERE ${filters.join(" AND ")} ORDER BY name LIMIT ${fetchLimit}`;
}

function duckdbTableNamesPageSql(
  schema: string,
  pagination: NormalizedTableListPagination
): string {
  const fetchLimit = pagination.limit + 1;
  const filters = [
    "table_catalog = current_database()",
    `table_schema = ${sqlStringLiteral(schema)}`,
    "table_type IN ('BASE TABLE', 'VIEW')",
    pagination.afterTable !== undefined
      ? `table_name > ${sqlStringLiteral(pagination.afterTable)}`
      : null,
    pagination.prefix !== undefined
      ? `table_name LIKE ${sqlStringLiteral(`${escapeLikePattern(pagination.prefix)}%`)} ESCAPE ${sqlStringLiteral("\\")}`
      : null
  ].filter((clause): clause is string => Boolean(clause));
  return `SELECT table_name FROM information_schema.tables WHERE ${filters.join(" AND ")} ORDER BY table_name LIMIT ${fetchLimit}`;
}

function postgresTableNamesPageSql(
  schema: string,
  pagination: NormalizedTableListPagination
): string {
  const fetchLimit = pagination.limit + 1;
  const filters = [
    `n.nspname = ${sqlStringLiteral(schema)}`,
    `c.relkind IN ${objectTypeWhitelist("postgres").pgRelkindIn}`,
    pagination.afterTable !== undefined
      ? `c.relname > ${sqlStringLiteral(pagination.afterTable)}`
      : null,
    pagination.prefix !== undefined
      ? `c.relname LIKE ${sqlStringLiteral(`${escapeLikePattern(pagination.prefix)}%`)} ESCAPE ${sqlStringLiteral("\\")}`
      : null
  ].filter((clause): clause is string => Boolean(clause));
  return `SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE ${filters.join(" AND ")} ORDER BY c.relname LIMIT ${fetchLimit}`;
}

function namesFromRows(rows: unknown[]): string[] {
  const names: string[] = [];
  for (const row of rows) {
    const name = Array.isArray(row) ? String(row[0] ?? "").trim() : "";
    if (!name) continue;
    names.push(name);
  }
  return names;
}

function columnsForOneTable(table: string, rows: unknown[]): ColumnInput[] {
  const columns: ColumnInput[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const column = String(row[0] ?? "").trim();
    if (!column) continue;
    columns.push({
      table,
      column,
      dataType: String(row[1] ?? ""),
      nullable: String(row[2] ?? "").toUpperCase() !== "NO",
      primaryKey: String(row[3] ?? "").toUpperCase() === "PRI",
      comment: String(row[4] ?? "")
    });
  }
  return columns;
}

function distinctPhysicalNames(rows: unknown[]): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const name = Array.isArray(row) ? String(row[0] ?? "").trim() : "";
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

/**
 * Resolve one requested MySQL table to a single physical table, then read its columns.
 * Spec 190 structure-diff and single-table preview use this path so one table's
 * permission / missing / timeout failure does not blank the others.
 */
async function readMysqlTableColumns(
  projectRoot: string,
  connectionId: string,
  schema: string,
  table: string,
  execute: typeof runSql,
  registry?: ConnectionSourceRegistry
): Promise<{ columns: ColumnInput[]; rejection?: SchemaColumnRejection }> {
  try {
    const matchSql = mysqlMatchingTablesSql(schema, table);
    const matched = await execute(projectRoot, connectionId, matchSql, {
      maxRows: 10,
      timeoutMs: CATALOG_SCAN_TIMEOUT_MS
    });
    const matchedRows = answeredRows(matched, 11);
    if ("reason" in matchedRows) return { columns: [], rejection: { table, reason: matchedRows.reason } };
    let physical = distinctPhysicalNames(matchedRows.rows);
    if (physical.length > 1) return { columns: [], rejection: { table, reason: "ambiguous" } };
    if (physical.length === 0 && registry) {
      // Source-name aliases may differ from the MySQL bare name. Only adopt an
      // alias after re-matching it in the library — a Manifest-only hit must
      // stay `missing` (Spec 190 SC-33 not_in_library), not invent a physical.
      const manifest = registry.manifests.find(
        (item) => normalizeSourceRef(item.schema) === normalizeSourceRef(schema)
      );
      let alias: string | undefined;
      if (manifest) {
        for (const [sourceName, def] of Object.entries(manifest.tables)) {
          if (normalizeSourceRef(sourceName) !== normalizeSourceRef(table)) continue;
          const bare = physicalTableBareName(def.table);
          if (bare && normalizeSourceRef(bare) !== normalizeSourceRef(table)) alias = bare;
          break;
        }
      }
      if (alias) {
        const rematched = await execute(projectRoot, connectionId, mysqlMatchingTablesSql(schema, alias), {
          maxRows: 10,
          timeoutMs: CATALOG_SCAN_TIMEOUT_MS
        });
        const rematchRows = answeredRows(rematched, 11);
        if (!("reason" in rematchRows)) {
          physical = distinctPhysicalNames(rematchRows.rows);
          if (physical.length > 1) return { columns: [], rejection: { table, reason: "ambiguous" } };
        }
      }
    }
    if (physical.length === 0) {
      return { columns: [], rejection: { table, reason: "missing" } };
    }
    const physicalName = physical[0]!;
    const columnSql = mysqlOneTableColumnsSql(schema, physicalName);
    const result = await execute(projectRoot, connectionId, columnSql, {
      maxRows: COLUMN_READ_ROW_LIMIT,
      timeoutMs: CATALOG_SCAN_TIMEOUT_MS
    });
    const columnRows = answeredRows(result, COLUMN_READ_ROW_LIMIT);
    if ("reason" in columnRows) return { columns: [], rejection: { table, reason: columnRows.reason } };
    const columns = columnsForOneTable(table, columnRows.rows).map((column) => ({
      ...column,
      ...(physicalName !== table ? { physicalTable: physicalName } : {})
    }));
    if (columns.length === 0) return { columns: [], rejection: { table, reason: "unreadable" } };
    return { columns };
  } catch (error) {
    logSchemaStructureFailure(
      { connectionId, schema, table, phase: "table-columns" },
      { ok: false, exitCode: 1, stderr: error instanceof Error ? error.message : String(error), stdout: "", latencyMs: 0 }
    );
    return { columns: [], rejection: { table, reason: "unreadable" } };
  }
}

function rejectionMessage(rejection: SchemaColumnRejection): string {
  switch (rejection.reason) {
    case "ambiguous":
      return `表名「${rejection.table}」对应多张表，无法读取字段。`;
    case "too_large":
      return "这次读取超过一次可读取的上限。";
    case "too_wide":
      return `表「${rejection.table}」的字段数达到 ${COLUMN_READ_ROW_LIMIT} 个，超过一次可读取的上限。`;
    case "permission":
      return `没有权限读取表「${rejection.table}」的字段。`;
    case "timeout":
      return `读取表「${rejection.table}」的字段超时。`;
    case "type_unsupported":
      return `对象「${rejection.table}」的类型暂不支持接入。`;
    case "unknown":
      return `对象「${rejection.table}」的存在或权限状态暂无法确认，请稍后重试。`;
    default:
      return `表「${rejection.table}」没有读到字段。`;
  }
}

/** Explicit read strategies for shared `readSchemaColumns` consumers. */
export type SchemaReadMode = "list-names" | "schema-wide" | "per-table";

export type ReadSchemaColumnsDeps = {
  readConnectionsImpl?: typeof readConnections;
  runSqlImpl?: typeof runSql;
  runCatalogShowImpl?: typeof runCatalogShow;
  /**
   * Direct metadata channel for batch reads. When given it is used even if `runSqlImpl` /
   * `runCatalogShowImpl` are injected; without it, injecting either keeps the legacy per-table read.
   */
  openChannelImpl?: typeof openMetadataChannel;
  /** Batch reads stop starting new tables after this; the rest returns as `deferred`. */
  callBudgetMs?: number;
  /**
   * Hard HTTP/request envelope shared by connection setup and every metadata probe.
   * Exhaustion throws SchemaReadTimeout. Distinct from callBudgetMs, which still defers.
   */
  requestTimeoutMs?: number;
  now?: () => number;
  /** Column rows one statement may return (tests lower it). */
  columnRowLimit?: number;
  tables?: string[];
  /**
   * When omitted: no `tables` → `list-names`; with `tables` → `per-table`.
   * Pass `schema-wide` explicitly for catalog-scan SC-06/07 full-schema reads.
   */
  mode?: SchemaReadMode;
  /**
   * Test / direct-call override for connection-scoped sourceName registry.
   * Production `previewSchemaStructure` loads the real registry when this is omitted.
   */
  sourceNameRegistry?: ConnectionSourceRegistry;
  readConnectionSourceManifestsImpl?: typeof readConnectionSourceManifests;
  opsStepId?: string;
  /**
   * REQ-0222: after the column read of an external catalog, probe each read table with
   * `SHOW CREATE TABLE` under PARTITION_PROBE_BUDGET_MS. `previewSchemaStructure` turns it on.
   */
  probePartitions?: boolean;
  /** Client cancellation; stops starting new partition probes. */
  signal?: AbortSignal;
  /** Existing `_schema/<schema>.yaml` text, or null when absent (old partition evidence). */
  readSchemaManifestImpl?: (projectRoot: string, connectionId: string, schema: string) => Promise<string | null>;
  /**
   * REQ-0314 PR3 / T10 — bounded keyset page of table names (`list-names` only).
   * Default unpaged reads keep the `SCHEMA_STRUCTURE_MAX_ROWS` fail-closed ceiling.
   */
  pagination?: TableListPaginationInput;
  /** Shorthand aliases for `pagination` on table-name previews. */
  afterTable?: string;
  limit?: number;
  prefix?: string;
};

function depsPaginationInput(deps: ReadSchemaColumnsDeps): TableListPaginationInput | undefined {
  if (deps.pagination) return deps.pagination;
  if (deps.afterTable === undefined && deps.limit === undefined && deps.prefix === undefined) {
    return undefined;
  }
  return { afterTable: deps.afterTable, limit: deps.limit, prefix: deps.prefix };
}

type ResolvedSchemaRead =
  | { mode: "list-names" }
  | { mode: "schema-wide"; tables?: string[] }
  | { mode: "per-table"; tables: string[] };

function resolveSchemaReadMode(deps: ReadSchemaColumnsDeps): ResolvedSchemaRead {
  const tables = deps.tables?.map((table) => table.trim()).filter(Boolean);
  if (deps.mode === "list-names") {
    if (tables && tables.length > 0) {
      throw new SchemaStructureError("READ_FAILED", "list-names 读法不能带 tables。");
    }
    return { mode: "list-names" };
  }
  if (deps.mode === "schema-wide") {
    return { mode: "schema-wide", ...(tables && tables.length > 0 ? { tables } : {}) };
  }
  if (deps.mode === "per-table") {
    if (!tables || tables.length === 0) {
      throw new SchemaStructureError("READ_FAILED", "per-table 读法必须提供 tables。");
    }
    return { mode: "per-table", tables };
  }
  if (!tables || tables.length === 0) return { mode: "list-names" };
  return { mode: "per-table", tables };
}

type BatchChannel = ReturnType<typeof createChannelHolder>;

/** The direct channel for a batch read, or null when the legacy per-table read must run (LS-14). */
async function openBatchChannel(
  projectRoot: string,
  connectionId: string,
  deps: ReadSchemaColumnsDeps,
  injectedLegacyImpl: unknown,
  deadline?: SchemaReadDeadline
): Promise<BatchChannel | null> {
  if (process.env.LUCY_SCHEMA_READ_LEGACY === "1") return null;
  if (!deps.openChannelImpl && injectedLegacyImpl) return null;
  const open = deps.openChannelImpl ?? openMetadataChannel;
  const holder = createChannelHolder(async () => {
    const opening = () =>
      open(projectRoot, connectionId).then((channel) => {
        if (deadline && deadline.remaining() <= 0) {
          channel.close();
          throw new SchemaReadTimeout();
        }
        if (!deadline) return channel;
        return {
          run: (sql: string, options: { maxRows: number; timeoutMs: number }) =>
            deadline.run(
              () => channel.run(sql, { ...options, timeoutMs: deadline.timeout(options.timeoutMs) }),
              () => channel.close()
            ),
          close: () => channel.close()
        };
      });
    return deadline ? deadline.run(opening) : opening();
  });
  try {
    await holder.ensure();
  } catch (error) {
    if (error instanceof MetadataChannelUnavailable) return null;
    throw error;
  }
  return holder;
}

function uniqueInOrder(values: string[]): string[] {
  return [...new Set(values)];
}

type SchemaOpsStepReason = ReturnType<typeof opsStepReasonFromError>;

function classifySchemaReadReturn(
  read: SchemaColumnsRead,
  requested: string[] | undefined,
  errorReason: SchemaOpsStepReason | undefined
): { ok: true } | { ok: false; reasonCode: SchemaOpsStepReason } {
  if (read.status === "too_large") return { ok: false, reasonCode: "too_large" };
  if (read.status === "error") return { ok: false, reasonCode: errorReason ?? "unreadable" };
  const rejection = requested
    ?.map((table) => read.rejections?.find((item) => item.table === table))
    .find((item): item is SchemaColumnRejection => item !== undefined)
    ?? read.rejections?.[0];
  if (rejection) {
    const mappedReason: SchemaOpsStepReason =
      rejection.reason === "too_wide"
        ? "too_large"
        : rejection.reason === "type_unsupported" || rejection.reason === "unknown"
          ? "unreadable"
          : rejection.reason;
    return {
      ok: false,
      reasonCode: mappedReason
    };
  }
  if ((read.deferred?.length ?? 0) > 0) return { ok: false, reasonCode: "timeout" };
  return { ok: true };
}

/**
 * Read table names, or the columns of the requested tables.
 *
 * - `list-names`: table names only (准备表结构·列名).
 * - `schema-wide`: one Schema-wide `information_schema.columns` read (catalog-scan SC-06/07).
 * - `per-table`: bounded per-table reads with typed rejections (Spec 190 structure-diff /
 *   single-table preview). External catalogs probe one checked table at a time over the direct channel.
 */
export async function readSchemaColumns(
  projectRoot: string,
  connectionId: string,
  schema: string,
  deps: ReadSchemaColumnsDeps = {}
): Promise<SchemaColumnsRead> {
  const safeSchema = assertSchemaIdent(schema);
  const paginationInput = depsPaginationInput(deps);
  const pagination = paginationInput
    ? normalizeTableListPagination(paginationInput)
    : null;
  // Only the HTTP/request envelope creates SchemaReadDeadline. callBudgetMs still defers (784e7f7e).
  const deadline =
    deps.requestTimeoutMs !== undefined
      ? new SchemaReadDeadline(deps.requestTimeoutMs, deps.now)
      : undefined;
  const read = deps.readConnectionsImpl ?? readConnections;
  let connections: Awaited<ReturnType<typeof readConnections>>;
  try {
    connections = deadline ? await deadline.run(() => read(projectRoot)) : await read(projectRoot);
  } catch (error) {
    if (error instanceof SchemaReadTimeout) {
      return { status: "error", message: "读取表结构超时，请稍后重试。" };
    }
    throw error;
  }
  const connection = connections.find((item) => item.id === connectionId);
  if (!connection) {
    throw new SchemaStructureError("CONNECTION_NOT_FOUND", `未找到连接 ${connectionId}`, 404);
  }
  if (!canRead(connection)) {
    throw new SchemaStructureError("SCHEMA_UNSUPPORTED", "当前数据库类型请上传 Schema Manifest");
  }
  // REQ-0191 D5 — SQLite only exposes the single logical Schema `main`.
  if ((connection.driver ?? "").toLowerCase() === "sqlite") {
    assertSqliteSchema(safeSchema);
  }
  const sqlImpl = deps.runSqlImpl ?? runSql;
  const showImpl = deps.runCatalogShowImpl ?? runCatalogShow;
  const execute: typeof runSql = (root, id, sql, options) =>
    deadline
      ? deadline.run(() =>
          sqlImpl(root, id, sql, {
            ...options,
            timeoutMs: deadline.timeout(options?.timeoutMs ?? CATALOG_SCAN_TIMEOUT_MS)
          })
        )
      : sqlImpl(root, id, sql, options);
  const catalog = protocolOf(connection) === "mysql" ? splitCatalogDatabase(connection.database) : null;
  let resolved: ResolvedSchemaRead;
  try {
    resolved = resolveSchemaReadMode(deps);
  } catch (error) {
    if (error instanceof SchemaStructureError) {
      return { status: "error", message: error.message };
    }
    throw error;
  }
  if (pagination && resolved.mode !== "list-names") {
    return { status: "error", message: "分页预览仅支持表名列表读取。" };
  }
  const requested = resolved.mode === "list-names" ? undefined : resolved.tables;
  let returnedErrorReason: SchemaOpsStepReason | undefined;
  const body = async (): Promise<SchemaColumnsRead> => {
    try {
      if ((connection.driver ?? "").toLowerCase() === "sqlite") {
        const db = await openSqliteReadonly(projectRoot, connection);
        try {
          const tables = readSqliteTables(db);
          const byName = new Map(tables.map((row) => [row.table, row]));
          const supportedNames = tables.filter((row) => row.tableType !== "UNKNOWN").map((row) => row.table);
          if (resolved.mode === "list-names") {
            if (pagination) {
              const paged = pageTableEntriesInMemory(
                supportedNames.map((table) => ({ table })),
                pagination
              );
              return {
                status: "ok",
                columns: [],
                tables: paged.tables.map((entry) => entry.table),
                hasMore: paged.hasMore,
                nextCursor: paged.nextCursor,
                pageLimit: pagination.limit,
                totalKnown: false
              };
            }
            return { status: "ok", columns: [], tables: supportedNames };
          }
          const targetTables = requested ?? supportedNames;
          const columns: SchemaColumnRow[] = [];
          const rejections: SchemaColumnRejection[] = [];
          for (const table of targetTables) {
            const meta = byName.get(table);
            if (!meta) {
              rejections.push({ table, reason: "missing" });
              continue;
            }
            if (meta.tableType === "UNKNOWN") {
              rejections.push({ table, reason: "type_unsupported" });
              continue;
            }
            let tableRows: ReturnType<typeof readSqliteTableColumns>;
            try {
              tableRows = readSqliteTableColumns(db, table);
            } catch {
              rejections.push({ table, reason: "unreadable" });
              continue;
            }
            for (const row of tableRows) {
              columns.push({
                table,
                column: row.name,
                dataType: row.type || "text",
                nullable: row.notnull === 0,
                primaryKey: row.pk > 0,
                comment: ""
              });
            }
          }
          const rejected = new Set(rejections.map((item) => item.table));
          return {
            status: "ok",
            columns,
            tables: targetTables.filter((table) => !rejected.has(table)),
            ...(rejections.length > 0 ? { rejections } : {})
          };
        } finally {
          db.close();
        }
      }
      if (catalog) {
      if (resolved.mode === "list-names") {
        const tableSql = catalogTablesSql(catalog.catalog, safeSchema);
        const tablesResult = await (deadline
          ? deadline.run(() =>
              showImpl(projectRoot, connectionId, tableSql, {
                maxRows: CATALOG_TABLE_NAME_LIMIT,
                timeoutMs: deadline.timeout(CATALOG_SCAN_TIMEOUT_MS)
              })
            )
          : showImpl(projectRoot, connectionId, tableSql, {
              maxRows: CATALOG_TABLE_NAME_LIMIT,
              timeoutMs: CATALOG_SCAN_TIMEOUT_MS
            }));
        const tableNames = namesFromRows(structureRows(tablesResult, {
          connectionId,
          schema: safeSchema,
          phase: "catalog-list-tables",
          sql: tableSql
        })).filter((name) => {
          try {
            quoteMysqlIdent(name);
            return true;
          } catch {
            return false;
          }
        });
        if (tableNames.length >= CATALOG_TABLE_NAME_LIMIT) return { status: "too_large" };
        if (pagination) {
          const paged = pageTableEntriesInMemory(
            tableNames.map((table) => ({ table })),
            pagination
          );
          return {
            status: "ok",
            columns: [],
            tables: paged.tables.map((entry) => entry.table),
            hasMore: paged.hasMore,
            nextCursor: paged.nextCursor,
            pageLimit: pagination.limit,
            totalKnown: false
          };
        }
        return { status: "ok", columns: [], tables: tableNames };
      }
      // External catalogs have no schema-wide information_schema path; both
      // schema-wide (with tables) and per-table probe one table at a time over the direct channel.
      const targetTables = requested ?? [];
      if (targetTables.length === 0) {
        return { status: "error", message: "外部目录读字段必须指定 tables。" };
      }
      const holder = await openBatchChannel(projectRoot, connectionId, deps, deps.runCatalogShowImpl, deadline);
      const show = holder ? channelAsShow(holder.run) : showImpl;
      const now = deps.now ?? Date.now;
      const started = now();
      const deadlineMs =
        deps.callBudgetMs !== undefined ? started + deps.callBudgetMs : undefined;
      const limits = holder
        ? {
            rowLimit: deps.columnRowLimit ?? COLUMN_READ_ROW_LIMIT,
            timeoutMs: PER_TABLE_TIMEOUT_MS,
            ...(deadlineMs !== undefined ? { deadlineMs, now } : {})
          }
        : undefined;
      const wanted = holder ? uniqueInOrder(targetTables) : targetTables;
      const columns: ColumnInput[] = [];
      const rejections: SchemaColumnRejection[] = [];
      let deferred: string[] = [];
      let partitionProbes: Map<string, PartitionProbeResult> | undefined;
      try {
        for (const [index, table] of wanted.entries()) {
          if (index > 0 && deps.callBudgetMs !== undefined && now() - started >= deps.callBudgetMs) {
            deferred = wanted.slice(index);
            break;
          }
          const tableRead = await readCatalogTableColumns(
            projectRoot,
            connectionId,
            catalog.catalog,
            safeSchema,
            table,
            show,
            limits
          );
          // F1/F2: budget-induced deferral — this table and all remaining ones go to deferred.
          if (tableRead.deferred) {
            deferred = wanted.slice(index);
            break;
          }
          if (tableRead.rejection) {
            const { reason } = tableRead.rejection;
            rejections.push(holder && reason === "too_large" ? { table, reason: "too_wide" } : tableRead.rejection);
          }
          columns.push(...tableRead.columns);
        }
        if (deps.probePartitions) {
          const unread = new Set([...rejections.map((item) => item.table), ...deferred]);
          const readTables = wanted.filter((table) => !unread.has(table));
          if (readTables.length > 0) {
            partitionProbes = await probePartitionProfiles(
              {
                run: (sql, options) =>
                  show(projectRoot, connectionId, sql, { maxRows: 1, timeoutMs: options?.timeoutMs })
              },
              { catalog: catalog.catalog, db: safeSchema },
              readTables,
              {
                now,
                ...(deps.signal ? { signal: deps.signal } : {}),
                ...(deadline ? { envelopeRemainingMs: () => deadline.remaining() } : {})
              }
            );
          }
        }
      } finally {
        holder?.close();
      }
      const unread = new Set([...rejections.map((item) => item.table), ...deferred]);
      return {
        status: "ok",
        columns,
        tables: wanted.filter((table) => !unread.has(table)),
        ...(rejections.length > 0 ? { rejections } : {}),
        ...(deferred.length > 0 ? { deferred } : {}),
        ...(partitionProbes ? { partitionProbes } : {})
      };
    }
    const protocol = protocolOf(connection);
    if (
      resolved.mode === "list-names"
      && (protocol === "sqlserver" || protocol === "clickhouse" || protocol === "duckdb")
    ) {
      const listSql = pagination
        ? protocol === "sqlserver"
          ? sqlserverTableNamesPageSql(safeSchema, pagination)
          : protocol === "clickhouse"
            ? clickhouseTableNamesPageSql(safeSchema, pagination)
            : duckdbTableNamesPageSql(safeSchema, pagination)
        : protocol === "sqlserver"
          ? sqlserverTableNamesSql(safeSchema)
          : protocol === "clickhouse"
            ? clickhouseTableNamesSql(safeSchema)
            : duckdbTableNamesSql(safeSchema);
      const listed = await execute(projectRoot, connectionId, listSql, {
        maxRows: pagination ? pagination.limit + 1 : SCHEMA_STRUCTURE_MAX_ROWS,
        timeoutMs: CATALOG_SCAN_TIMEOUT_MS
      });
      const tableNames = namesFromRows(structureRows(listed, {
        connectionId,
        schema: safeSchema,
        phase: "catalog-list-tables",
        sql: listSql
      }));
      if (pagination) {
        // SQL already ordered the page; keep its ordering for cursor stability.
        return pagedNamesRead(tableNames, pagination);
      }
      if (protocol === "sqlserver") {
        tableNames.sort((a, b) => a.localeCompare(b));
      }
      if (tableNames.length >= SCHEMA_STRUCTURE_MAX_ROWS) return { status: "too_large" };
      return { status: "ok", columns: [], tables: tableNames };
    }
    if (
      resolved.mode === "per-table"
      && (protocol === "sqlserver" || protocol === "clickhouse" || protocol === "duckdb")
    ) {
      const wantedTables = uniqueInOrder(resolved.tables);
      const lowerTables = uniqueInOrder(wantedTables.map((table) => table.toLowerCase()));
      const tableSql =
        protocol === "sqlserver"
          ? sqlserverColumnsSql(safeSchema, lowerTables)
          : protocol === "clickhouse"
            ? clickhouseColumnsSql(safeSchema, lowerTables)
            : duckdbColumnsSql(safeSchema, lowerTables);
      const result = await execute(projectRoot, connectionId, tableSql, {
        maxRows: SCHEMA_STRUCTURE_MAX_ROWS,
        timeoutMs: CATALOG_SCAN_TIMEOUT_MS
      });
      const rows = structureRows(result, {
        connectionId,
        schema: safeSchema,
        phase: wantedTables.length === 1 ? "table-columns" : "schema-wide-columns",
        ...(wantedTables.length === 1 ? { table: wantedTables[0] } : {}),
        sql: tableSql
      });
      if (rows.length >= SCHEMA_STRUCTURE_MAX_ROWS) {
        return { status: "too_large" };
      }
      const parsed = parseColumns(rows);
      const physicalNamesByLower = new Map<string, Set<string>>();
      for (const col of parsed) {
        const lower = col.table.toLowerCase();
        const seen = physicalNamesByLower.get(lower) ?? new Set<string>();
        seen.add(col.table);
        physicalNamesByLower.set(lower, seen);
      }
      const ambiguousLowers = new Set<string>();
      const rejections: SchemaColumnRejection[] = [];
      for (const table of wantedTables) {
        const lower = table.toLowerCase();
        const matches = physicalNamesByLower.get(lower);
        if (matches && matches.size > 1) {
          ambiguousLowers.add(lower);
          rejections.push({ table, reason: "ambiguous" });
        } else if (!matches || matches.size === 0) {
          rejections.push({ table, reason: "missing" });
        }
      }
      const validColumns = parsed.filter((col) => !ambiguousLowers.has(col.table.toLowerCase()));
      if (protocol === "sqlserver") {
        await enrichSqlServerColumnComments(
          projectRoot,
          connectionId,
          safeSchema,
          validColumns,
          execute,
          lowerTables,
          deadline
        );
      }
      const unread = new Set(rejections.map((item) => item.table.toLowerCase()));
      return {
        status: "ok",
        columns: validColumns,
        tables: resolved.tables.filter((table) => !unread.has(table.toLowerCase())),
        ...(rejections.length > 0 ? { rejections } : {})
      };
    }
    if (resolved.mode === "list-names" && protocol === "mysql") {
      const listSql = pagination
        ? mysqlTableNamesPageSql(safeSchema, pagination)
        : mysqlTableNamesSql(safeSchema);
      // Paginated SQL has its own keyset/LIMIT grammar, so it goes straight to
      // `execute` rather than the metadata channel's fixed unpaged whitelist.
      const holder = pagination
        ? null
        : await openBatchChannel(projectRoot, connectionId, deps, deps.runSqlImpl, deadline);
      if (holder) {
        const context = { connectionId, schema: safeSchema, phase: "catalog-list-tables", sql: listSql };
        try {
          const answer = await holder.run(listSql, { maxRows: CATALOG_TABLE_NAME_LIMIT, timeoutMs: CATALOG_SCAN_TIMEOUT_MS });
          if (answer.truncated) return { status: "too_large" };
          return { status: "ok", columns: [], tables: namesFromRows(answer.rows) };
        } catch (error) {
          logSchemaStructureFailure(context, {
            ok: false, exitCode: 1, stderr: error instanceof Error ? error.message : String(error), stdout: "", latencyMs: 0
          });
          throw new SchemaStructureError("READ_FAILED", formatSchemaStructureUserMessage(context), 400, safeStructureDetail(context));
        } finally {
          holder.close();
        }
      }
      const listed = await execute(projectRoot, connectionId, listSql, {
        maxRows: pagination ? pagination.limit + 1 : SCHEMA_STRUCTURE_MAX_ROWS,
        timeoutMs: CATALOG_SCAN_TIMEOUT_MS
      });
      const tableNames = namesFromRows(structureRows(listed, {
        connectionId,
        schema: safeSchema,
        phase: "catalog-list-tables",
        sql: listSql
      }));
      if (pagination) return pagedNamesRead(tableNames, pagination);
      if (tableNames.length >= SCHEMA_STRUCTURE_MAX_ROWS) return { status: "too_large" };
      return { status: "ok", columns: [], tables: tableNames };
    }
    if (resolved.mode === "list-names" && protocol === "postgres" && pagination) {
      const listSql = postgresTableNamesPageSql(safeSchema, pagination);
      const listed = await execute(projectRoot, connectionId, listSql, {
        maxRows: pagination.limit + 1,
        timeoutMs: CATALOG_SCAN_TIMEOUT_MS
      });
      const tableNames = namesFromRows(structureRows(listed, {
        connectionId,
        schema: safeSchema,
        phase: "catalog-list-tables",
        sql: listSql
      }));
      return pagedNamesRead(tableNames, pagination);
    }
    // Postgres has no separate name-list SQL; unpaged list-names falls through to
    // schema-wide columns (pre-dual-mode behavior). MySQL per-table is handled above.
    if (resolved.mode === "per-table" && protocol === "mysql") {
      const readRegistry = deps.readConnectionSourceManifestsImpl ?? readConnectionSourceManifests;
      const mysqlRegistry =
        deps.sourceNameRegistry
        ?? await readRegistry(projectRoot, connectionId);
      const holder = await openBatchChannel(projectRoot, connectionId, deps, deps.runSqlImpl, deadline);
      if (holder) {
        try {
          const batch = await readMysqlTablesBatch(holder.run, safeSchema, resolved.tables, {
            rowLimit: deps.columnRowLimit ?? COLUMN_READ_ROW_LIMIT,
            nameLimit: CATALOG_TABLE_NAME_LIMIT,
            timeoutMs: PER_TABLE_TIMEOUT_MS,
            ...(deps.callBudgetMs !== undefined ? { budgetMs: deps.callBudgetMs } : {}),
            now: deps.now ?? Date.now,
            sourceNameRegistry: mysqlRegistry
          });
          const unread = new Set([...batch.rejections.map((item) => item.table), ...batch.deferred]);
          return {
            status: "ok",
            // columns[].table is physical (for Manifest table:); tables[] keeps request identity
            // for partition / deferred accounting (sourceName or physical as requested).
            columns: batch.columns,
            tables: uniqueInOrder(resolved.tables).filter((table) => !unread.has(table)),
            ...(batch.rejections.length > 0 ? { rejections: batch.rejections } : {}),
            ...(batch.deferred.length > 0 ? { deferred: batch.deferred } : {})
          };
        } finally {
          holder.close();
        }
      }
      if (process.env.LUCY_SCHEMA_READ_LEGACY !== "1" && !deps.runSqlImpl && deps.mode !== "per-table") {
        const ktxBatchRun: MetadataChannel["run"] = async (sql, opts) => {
          const maxRows = Math.min(opts.maxRows, SCHEMA_STRUCTURE_MAX_ROWS);
          const res = await execute(projectRoot, connectionId, sql, {
            maxRows,
            timeoutMs: opts.timeoutMs
          });
          if (!res.ok) {
            throw new Error(res.stderr || res.stdout || "读取表结构失败。");
          }
          const rows = Array.isArray((res.json as { rows?: unknown } | null)?.rows)
            ? ((res.json as { rows: unknown[][] }).rows)
            : [];
          return { rows, truncated: rows.length >= maxRows };
        };
        const batch = await readMysqlTablesBatch(ktxBatchRun, safeSchema, resolved.tables, {
          rowLimit: Math.min(deps.columnRowLimit ?? COLUMN_READ_ROW_LIMIT, SCHEMA_STRUCTURE_MAX_ROWS),
          nameLimit: SCHEMA_STRUCTURE_MAX_ROWS,
          timeoutMs: PER_TABLE_TIMEOUT_MS,
          ...(deps.callBudgetMs !== undefined ? { budgetMs: deps.callBudgetMs } : {}),
          now: deps.now ?? Date.now,
          sourceNameRegistry: mysqlRegistry
        });
        const unread = new Set([...batch.rejections.map((item) => item.table), ...batch.deferred]);
        return {
          status: "ok",
          columns: batch.columns,
          tables: uniqueInOrder(resolved.tables).filter((table) => !unread.has(table)),
          ...(batch.rejections.length > 0 ? { rejections: batch.rejections } : {}),
          ...(batch.deferred.length > 0 ? { deferred: batch.deferred } : {})
        };
      }
      const columns: ColumnInput[] = [];
      const rejections: SchemaColumnRejection[] = [];
      const now = deps.now ?? Date.now;
      const started = now();
      let deferred: string[] = [];
      for (const [index, table] of resolved.tables.entries()) {
        if (index > 0 && deps.callBudgetMs !== undefined && now() - started >= deps.callBudgetMs) {
          deferred = resolved.tables.slice(index);
          break;
        }
        const tableRead = await readMysqlTableColumns(
          projectRoot,
          connectionId,
          safeSchema,
          table,
          execute,
          mysqlRegistry
        );
        if (tableRead.rejection) rejections.push(tableRead.rejection);
        columns.push(...tableRead.columns);
      }
      const unread = new Set([...rejections.map((item) => item.table), ...deferred]);
      return {
        status: "ok",
        columns,
        tables: resolved.tables.filter((table) => !unread.has(table)),
        ...(rejections.length > 0 ? { rejections } : {}),
        ...(deferred.length > 0 ? { deferred } : {})
      };
    }
    // schema-wide (MySQL/Postgres), or per-table on Postgres (no per-table helper yet).
    const listSql = sqlFor(protocol, safeSchema);
    const result = await execute(projectRoot, connectionId, listSql, {
      maxRows: SCHEMA_STRUCTURE_MAX_ROWS,
      timeoutMs: CATALOG_SCAN_TIMEOUT_MS
    });
    const rows = structureRows(result, {
      connectionId,
      schema: safeSchema,
      phase: "schema-wide-columns",
      sql: listSql
    });
    if (rows.length >= SCHEMA_STRUCTURE_MAX_ROWS) {
      return { status: "too_large" };
    }
    const columns = parseColumns(rows);
    if (requested && requested.length > 0) {
      const wanted = new Set(requested.map((table) => table.toLowerCase()));
      const filtered = columns.filter((column) => wanted.has(column.table.toLowerCase()));
      if (protocol === "sqlserver") {
        await enrichSqlServerColumnComments(
          projectRoot,
          connectionId,
          safeSchema,
          filtered,
          execute,
          [...wanted],
          deadline
        );
      }
      const found = new Set(filtered.map((column) => column.table.toLowerCase()));
      const rejections = requested
        .filter((table) => !found.has(table.toLowerCase()))
        .map((table) => ({
          table,
          reason: (resolved.mode === "per-table" ? "missing" : "unreadable") as SchemaColumnRejection["reason"]
        }));
      return {
        status: "ok",
        columns: filtered,
        tables: requested.filter((table) => found.has(table.toLowerCase())),
        ...(rejections.length > 0 ? { rejections } : {})
      };
    }
    if (protocol === "sqlserver") {
      await enrichSqlServerColumnComments(
        projectRoot,
        connectionId,
        safeSchema,
        columns,
        execute,
        undefined,
        deadline
      );
    }
    return { status: "ok", columns };
    } catch (error) {
      if (error instanceof SqlitePathForbiddenError) {
        throw error;
      }
      if (error instanceof SchemaStructureError) {
        if (error.message.includes("超过一次可读取的上限")) {
          return { status: "too_large" };
        }
        returnedErrorReason = "unreadable";
        const detail =
          error.detail && typeof error.detail === "object"
            ? (error.detail as {
                connectionId?: string | null;
                schema?: string | null;
                table?: string | null;
                phase?: string | null;
              })
            : undefined;
        return { status: "error", message: error.message, ...(detail ? { detail } : {}) };
      }
      if (error instanceof SchemaReadTimeout) {
        returnedErrorReason = "timeout";
        return { status: "error", message: "读取表结构超时，请稍后重试。" };
      }
      returnedErrorReason = "unreadable";
      console.error("[schema-structure] unexpected read failure", {
        connectionId,
        schema: safeSchema,
        detail: error instanceof Error ? error.message : String(error)
      });
      return { status: "error", message: "读取表结构失败。" };
    }
  };
  if (!deps.opsStepId) return body();
  return getOpsStepJournal().runStep({
    op: "schema_structure_read",
    opId: deps.opsStepId,
    step: resolved.mode === "list-names" ? "list_tables" : "read_columns",
    body,
    classifyReturn: (read) => classifySchemaReadReturn(read, requested, returnedErrorReason)
  });
}

async function readSchemaManifest(projectRoot: string, connectionId: string, schema: string): Promise<string | null> {
  const paths = await resolveContentPaths(projectRoot);
  try {
    return await readFile(path.join(paths.semanticLayer, connectionId, "_schema", `${schema}.yaml`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Bare physical table → `partition_keys` of the existing Manifest, only where the field is present. */
function existingPartitionKeys(content: string | null): Map<string, unknown> {
  const existing = new Map<string, unknown>();
  const tables = content ? (parse(content) as { tables?: unknown } | null)?.tables : undefined;
  if (!tables || typeof tables !== "object" || Array.isArray(tables)) return existing;
  for (const def of Object.values(tables as Record<string, unknown>)) {
    if (!def || typeof def !== "object" || Array.isArray(def) || !Object.hasOwn(def, "partition_keys")) continue;
    const table = (def as { table?: unknown }).table;
    const bare = typeof table === "string" ? physicalTableBareName(table) : "";
    if (bare && !existing.has(bare)) existing.set(bare, (def as { partition_keys: unknown }).partition_keys);
  }
  return existing;
}

/**
 * REQ-0222 D4: a successful probe overwrites; unparseable DDL writes null (unknown); a failed,
 * timed-out, cancelled or unbudgeted probe keeps whatever the existing Manifest already says.
 */
function partitionKeysEvidence(
  probes: Map<string, PartitionProbeResult>,
  existing: Map<string, unknown>
): Map<string, unknown> {
  const evidence = new Map<string, unknown>();
  for (const [table, result] of probes) {
    if (result.ok) evidence.set(table, result.profile.keys);
    else if (result.reason === "ddl_unparseable") evidence.set(table, null);
    else if (existing.has(table)) evidence.set(table, existing.get(table));
  }
  return evidence;
}

export async function previewSchemaStructure(
  projectRoot: string,
  connectionId: string,
  schema: string,
  deps: ReadSchemaColumnsDeps = {}
): Promise<SchemaStructurePreview> {
  const safeSchema = assertSchemaIdent(schema);
  // REQ-0314 PR3 / T10 — a paginated preview may also read columns for a bounded
  // subset of tables; delegate to the page helper (which lists the page first).
  const previewPagination = depsPaginationInput(deps);
  if (previewPagination && (deps.tables?.map((table) => table.trim()).filter(Boolean).length ?? 0) > 0) {
    return previewSchemaStructurePage(projectRoot, connectionId, schema, previewPagination, {
      ...deps,
      pagination: undefined,
      afterTable: undefined,
      limit: undefined,
      prefix: undefined
    });
  }
  const detailWithOpsStep = (detail?: unknown) => deps.opsStepId
    ? {
        ...(detail && typeof detail === "object" ? detail : {}),
        opsStepId: deps.opsStepId
      }
    : detail;
  const read = await readSchemaColumns(projectRoot, connectionId, schema, {
    ...deps,
    probePartitions: deps.probePartitions ?? true
  });
  if (read.status === "too_large") {
    throw new SchemaStructureError(
      "READ_FAILED",
      "这次读取超过一次可读取的上限。",
      400,
      detailWithOpsStep()
    );
  }
  if (read.status === "error") {
    throw new SchemaStructureError("READ_FAILED", read.message, 400, detailWithOpsStep(read.detail));
  }
  const requested = deps.tables?.map((table) => table.trim()).filter(Boolean) ?? [];
  const batch = requested.length > 1;
  // F03: single-table deferred must be distinguished from single-table failure.
  // If the read returned deferred (budget exhausted), do NOT throw as rejection.
  const hasDeferred = (read.deferred?.length ?? 0) > 0;
  if (!batch && requested.length > 0 && (read.rejections?.length ?? 0) > 0 && !hasDeferred) {
    const rejection = read.rejections?.[0];
    const tableRejection = read.rejections?.length === 1 && rejection?.table === requested[0]
      ? readSchemaTableRejection({ scope: "table", ...rejection })
      : undefined;
    throw new SchemaStructureError(
      "READ_FAILED",
      rejection ? rejectionMessage(rejection) : `表「${requested[0]}」没有读到字段。`,
      400,
      detailWithOpsStep(tableRejection ? { tableRejection } : undefined)
    );
  }
  const readRegistry = deps.readConnectionSourceManifestsImpl ?? readConnectionSourceManifests;
  const registry =
    deps.sourceNameRegistry
    ?? await readRegistry(projectRoot, connectionId);
  const connectionsForDriver = await (deps.readConnectionsImpl ?? readConnections)(projectRoot);
  const driver = connectionsForDriver.find((item) => item.id === connectionId)?.driver;
  const partitionKeys = read.partitionProbes
    ? partitionKeysEvidence(
        read.partitionProbes,
        existingPartitionKeys(
          await (deps.readSchemaManifestImpl ?? readSchemaManifest)(projectRoot, connectionId, safeSchema)
        )
      )
    : undefined;
  const preview = buildMinimalSchemaManifest(safeSchema, read.columns, read.tables ?? [], {
    registry
  }, { driver, ...(partitionKeys ? { partitionKeys } : {}) });
  const namesOnly = requested.length === 0 && read.columns.length === 0 && (read.tables?.length ?? 0) > 0;
  const rejections = (read.rejections ?? []).map((item) => ({
    table: item.table,
    reason: item.reason,
    message: rejectionMessage(item)
  }));
  const pagination = previewPagination ? normalizeTableListPagination(previewPagination) : null;
  const paginated =
    pagination && read.pageLimit !== undefined
      ? {
          pagination: buildTableListPagination(pagination, {
            hasMore: read.hasMore ?? false,
            nextCursor: read.nextCursor ?? null
          }),
          hasMore: read.hasMore ?? false,
          nextCursor: read.nextCursor ?? null,
          pageLimit: read.pageLimit,
          totalKnown: false as const
        }
      : {};
  return {
    ...preview,
    namesOnly,
    // F03: pass rejections for batch / schema-wide requests; deferred for any request size (C4 of P1-34 §11).
    ...((batch || requested.length === 0) && rejections.length > 0 ? { rejections } : {}),
    ...(read.deferred && read.deferred.length > 0 ? { deferred: read.deferred } : {}),
    ...paginated
  };
}

/**
 * REQ-0314 PR3 / T10 — lazy-load one page of a Schema's table names so
 * >10,000-table Schemas can be browsed without hitting the unpaged ceiling.
 * When `deps.tables` names a bounded subset, their columns are read through
 * the normal per-table path (honouring `SCHEMA_STRUCTURE_MAX_ROWS` / `deferred`).
 */
export async function previewSchemaStructurePage(
  projectRoot: string,
  connectionId: string,
  schema: string,
  pagination: TableListPaginationInput = {},
  deps: ReadSchemaColumnsDeps = {}
): Promise<SchemaStructurePagePreview> {
  const safeSchema = assertSchemaIdent(schema);
  const normalized = normalizeTableListPagination(pagination);
  const requested = deps.tables?.map((table) => table.trim()).filter(Boolean) ?? [];
  if (requested.length === 0) {
    const preview = await previewSchemaStructure(projectRoot, connectionId, schema, {
      ...deps,
      mode: "list-names",
      tables: undefined,
      pagination: normalized
    });
    return preview as SchemaStructurePagePreview;
  }
  const detailWithOpsStep = (detail?: unknown) => deps.opsStepId
    ? {
        ...(detail && typeof detail === "object" ? detail : {}),
        opsStepId: deps.opsStepId
      }
    : detail;
  const pageRead = await readSchemaColumns(projectRoot, connectionId, schema, {
    ...deps,
    mode: "list-names",
    tables: undefined,
    pagination: normalized
  });
  if (pageRead.status === "too_large") {
    throw new SchemaStructureError(
      "READ_FAILED",
      "这次读取超过一次可读取的上限。",
      400,
      detailWithOpsStep()
    );
  }
  if (pageRead.status === "error") {
    throw new SchemaStructureError("READ_FAILED", pageRead.message, 400, detailWithOpsStep(pageRead.detail));
  }
  const columnsRead = await readSchemaColumns(projectRoot, connectionId, schema, {
    ...deps,
    mode: "per-table",
    tables: requested,
    pagination: undefined,
    afterTable: undefined,
    limit: undefined,
    prefix: undefined,
    probePartitions: deps.probePartitions ?? true
  });
  if (columnsRead.status === "too_large") {
    throw new SchemaStructureError(
      "READ_FAILED",
      "这次读取超过一次可读取的上限。",
      400,
      detailWithOpsStep()
    );
  }
  if (columnsRead.status === "error") {
    throw new SchemaStructureError(
      "READ_FAILED",
      columnsRead.message,
      400,
      detailWithOpsStep(columnsRead.detail)
    );
  }
  const batch = requested.length > 1;
  const hasDeferred = (columnsRead.deferred?.length ?? 0) > 0;
  if (!batch && (columnsRead.rejections?.length ?? 0) > 0 && !hasDeferred) {
    const rejection = columnsRead.rejections?.[0];
    const tableRejection = columnsRead.rejections?.length === 1 && rejection?.table === requested[0]
      ? readSchemaTableRejection({ scope: "table", ...rejection })
      : undefined;
    throw new SchemaStructureError(
      "READ_FAILED",
      rejection ? rejectionMessage(rejection) : `表「${requested[0]}」没有读到字段。`,
      400,
      detailWithOpsStep(tableRejection ? { tableRejection } : undefined)
    );
  }
  const pageNames = pageRead.tables ?? [];
  const readRegistry = deps.readConnectionSourceManifestsImpl ?? readConnectionSourceManifests;
  const registry =
    deps.sourceNameRegistry
    ?? await readRegistry(projectRoot, connectionId);
  const connectionsForDriver = await (deps.readConnectionsImpl ?? readConnections)(projectRoot);
  const driver = connectionsForDriver.find((item) => item.id === connectionId)?.driver;
  const partitionKeys = columnsRead.partitionProbes
    ? partitionKeysEvidence(
        columnsRead.partitionProbes,
        existingPartitionKeys(
          await (deps.readSchemaManifestImpl ?? readSchemaManifest)(projectRoot, connectionId, safeSchema)
        )
      )
    : undefined;
  const manifestTables = [...new Set([...pageNames, ...requested])];
  const preview = buildMinimalSchemaManifest(
    safeSchema,
    columnsRead.columns,
    manifestTables,
    { registry },
    { driver, ...(partitionKeys ? { partitionKeys } : {}) }
  );
  const namesOnly = columnsRead.columns.length === 0 && manifestTables.length > 0;
  const rejections = (columnsRead.rejections ?? []).map((item) => ({
    table: item.table,
    reason: item.reason,
    message: rejectionMessage(item)
  }));
  const page = {
    hasMore: pageRead.hasMore ?? false,
    nextCursor: pageRead.nextCursor ?? null
  };
  return {
    ...preview,
    namesOnly,
    ...(rejections.length > 0 ? { rejections } : {}),
    ...(columnsRead.deferred && columnsRead.deferred.length > 0
      ? { deferred: columnsRead.deferred }
      : {}),
    pagination: buildTableListPagination(normalized, page),
    hasMore: page.hasMore,
    nextCursor: page.nextCursor,
    pageLimit: pageRead.pageLimit ?? normalized.limit,
    totalKnown: false
  };
}
