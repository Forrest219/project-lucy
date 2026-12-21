/**
 * REQ-0293 D3 & §3.1 — Bounded read-only three-state object existence probe.
 *
 * Core invariant: ONLY `{ state: "missing" }` is sufficient evidence of deletion.
 * Permission denials, timeouts, truncated lists, missing control objects, and
 * unexpanded MySQL 8.0 role grants MUST return `{ state: "unknown", reason }`.
 */
import type { ConnectionInfo } from "./model";
import { KtxCliError, runSql, type SqlResult } from "./ktx";
import { resolveWireProtocol, type CatalogProtocol } from "./live-catalog";
import { externalCatalogName, splitCatalogDatabase } from "./catalog-database";
import { openSqliteReadonly } from "./sqlite-metadata";

export type ExistenceUnknownReason =
  | "permission_denied"
  | "timeout"
  | "truncated"
  | "unsupported_protocol"
  | "probe_error";

export type ObjectExistenceResult =
  | { state: "exists" }
  | { state: "missing" }
  | { state: "unknown"; reason: ExistenceUnknownReason; detail?: string };

export type ObjectStateEntry = {
  table: string;
  state: "present" | "missing" | "unknown";
  reason?: ExistenceUnknownReason;
};

export type UnknownObjectEntry = {
  table: string;
  reason: ExistenceUnknownReason;
};

export const PROBE_BATCH_MAX_OBJECTS = 50;
export const PROBE_BATCH_BUDGET_MS = 10_000;
export const PROBE_STATEMENT_TIMEOUT_MS = 8_000;
export const PROBE_SQLITE_TIMEOUT_MS = 3_000;

/**
 * KTX 0.16.0 canonical read-query deadline error (`query exceeded Ns`; see
 * `@kaelio/ktx` `context/connections/query-deadline.js`). Every KTX connector maps
 * its driver timeout (PostgreSQL SQLSTATE 57014, MySQL errno 3024, SQL Server
 * `ETIMEOUT`) to this driver-independent message before it reaches `ktx sql`
 * stderr, so the raw vendor text (e.g. `statement timeout`) never survives the
 * CLI hop. Probes MUST classify this message as `timeout` — never downgrade it
 * to `probe_error` or `missing`.
 */
export const KTX_QUERY_DEADLINE_RE = /query exceeded\s+\d+s\b/i;

export type ProbeExistenceDeps = {
  runSqlImpl?: typeof runSql;
  openSqliteReadonlyImpl?: typeof openSqliteReadonly;
  now?: () => number;
  /** Known-present control object in the same schema (required for MySQL 1146 confirmation). */
  controlTable?: string;
  /** Pre-fetched non-truncated schema table set for external catalog reuse (D3 budget). */
  externalCatalogKnownTables?: ReadonlySet<string>;
  externalCatalogTruncated?: boolean;
};

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function quoteBacktick(ident: string): string {
  return `\`${ident.replace(/`/g, "``")}\``;
}

/**
 * Classify raw driver error text with REQ-0293 §3.1 / schema-structure-batch.ts:102-106
 * strict priority: timeout -> permission -> unsupported_protocol -> missing -> probe_error.
 */
export function classifyMysqlError(
  message: string,
  errno?: number
): "missing" | ExistenceUnknownReason {
  if (
    /timed out|max_execution_time|maximum statement execution time|query execution was interrupted/i.test(message) ||
    KTX_QUERY_DEADLINE_RE.test(message)
  ) {
    return "timeout";
  }
  if (errno === 1044 || errno === 1142 || /\b(1044|1142)\b/.test(message)) {
    return "permission_denied";
  }
  if (/access denied|command denied|permission denied|\bprivilege\b/i.test(message)) {
    return "permission_denied";
  }
  if (errno === 1049 || /\b1049\b/.test(message) || /unknown database/i.test(message)) {
    return "unsupported_protocol";
  }
  if (errno === 1146 || /\b1146\b/.test(message) || /doesn't exist|does not exist|unknown table/i.test(message)) {
    return "missing";
  }
  return "probe_error";
}

/**
 * Evaluate `SHOW GRANTS` lines per REQ-0293 §3.1 (G-04):
 * - Matches global `ON *.*` or schema-level `ON schema.*` / ``ON `schema`.*``
 * - Rejects object-only grants (`ON schema.table`) and unexpanded MySQL 8.0 role grants.
 */
export function hasMysqlSchemaOrGlobalGrant(grantLines: string[], schema: string): boolean {
  const escapedSchema = schema.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const usageOnlyRe = /^\s*GRANT\s+USAGE\s+ON\s+/i;
  const readPrivRe = /\b(ALL\s+PRIVILEGES|SELECT|SHOW\s+VIEW)\b/i;
  const globalRe = /\bON\s+\*\.\*/i;
  const schemaRe = new RegExp(`\\bON\\s+\`?${escapedSchema}\`?\\.\\*`, "i");
  for (const line of grantLines) {
    if (usageOnlyRe.test(line)) continue;
    if (!readPrivRe.test(line)) continue;
    if (globalRe.test(line) || schemaRe.test(line)) {
      return true;
    }
  }
  return false;
}

function extractErrorText(result: SqlResult | unknown): { text: string; errno?: number } {
  if (result && typeof result === "object" && "ok" in result) {
    const r = result as SqlResult;
    return { text: `${r.stderr ?? ""}\n${r.stdout ?? ""}`.trim() };
  }
  if (result instanceof KtxCliError) {
    return { text: result.message };
  }
  if (result && typeof result === "object") {
    const err = result as { message?: unknown; errno?: unknown };
    return {
      text: typeof err.message === "string" ? err.message : String(result),
      errno: typeof err.errno === "number" ? err.errno : undefined
    };
  }
  return { text: String(result ?? "") };
}

function extractRows(json: unknown): unknown[][] {
  if (!json || typeof json !== "object") return [];
  const rows = (json as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is unknown[] => Array.isArray(row));
}

function toBool(value: unknown): boolean | null {
  if (value === true || value === 1 || value === "t" || value === "true" || value === "1") return true;
  if (value === false || value === 0 || value === "f" || value === "false" || value === "0") return false;
  return null;
}

async function safeRunSql(
  runSqlImpl: typeof runSql,
  projectRoot: string,
  connectionId: string,
  sql: string,
  timeoutMs: number
): Promise<{ ok: true; rows: unknown[][] } | { ok: false; text: string; errno?: number }> {
  try {
    const res = await runSqlImpl(projectRoot, connectionId, sql, {
      timeoutMs,
      maxRows: 50
    });
    if (!res.ok) {
      return { ok: false, ...extractErrorText(res) };
    }
    return { ok: true, rows: extractRows(res.json) };
  } catch (err) {
    return { ok: false, ...extractErrorText(err) };
  }
}

async function probeMysqlExistence(
  projectRoot: string,
  connectionId: string,
  schema: string,
  table: string,
  deps: ProbeExistenceDeps,
  timeoutMs: number
): Promise<ObjectExistenceResult> {
  const runSqlImpl = deps.runSqlImpl ?? runSql;
  const targetSql = `SHOW CREATE TABLE ${quoteBacktick(schema)}.${quoteBacktick(table)}`;
  const primary = await safeRunSql(runSqlImpl, projectRoot, connectionId, targetSql, timeoutMs);
  if (primary.ok) {
    return { state: "exists" };
  }

  const primaryClass = classifyMysqlError(primary.text, primary.errno);
  if (primaryClass !== "missing") {
    return { state: "unknown", reason: primaryClass };
  }

  // REQ-0293 §3.1: 1146 requires a control object in the same schema.
  const controlTable = deps.controlTable?.trim();
  if (!controlTable || controlTable.toLowerCase() === table.toLowerCase()) {
    return { state: "unknown", reason: "probe_error", detail: "mysql:no_control_object" };
  }

  const controlSql = `SHOW CREATE TABLE ${quoteBacktick(schema)}.${quoteBacktick(controlTable)}`;
  const controlRes = await safeRunSql(runSqlImpl, projectRoot, connectionId, controlSql, timeoutMs);
  if (!controlRes.ok) {
    const controlClass = classifyMysqlError(controlRes.text, controlRes.errno);
    if (controlClass === "missing" || controlClass === "permission_denied") {
      return { state: "unknown", reason: "permission_denied", detail: "mysql:control_probe_failed" };
    }
    return { state: "unknown", reason: controlClass };
  }

  // Narrow sufficient condition: SHOW GRANTS proves global (*.*) or schema-level (schema.*) grant.
  const grantsRes = await safeRunSql(runSqlImpl, projectRoot, connectionId, "SHOW GRANTS", timeoutMs);
  if (!grantsRes.ok) {
    const grantClass = classifyMysqlError(grantsRes.text, grantsRes.errno);
    return { state: "unknown", reason: grantClass === "missing" ? "permission_denied" : grantClass };
  }
  const grantLines = grantsRes.rows.map((row) => String(row[0] ?? "")).filter(Boolean);
  if (!hasMysqlSchemaOrGlobalGrant(grantLines, schema)) {
    return { state: "unknown", reason: "permission_denied", detail: "mysql:object_or_role_grant_only" };
  }

  // Confirm information_schema.tables also has 0 rows for this object.
  const infoSql =
    `SELECT 1 FROM information_schema.tables WHERE table_schema = ${sqlLiteral(schema)} ` +
    `AND table_name = ${sqlLiteral(table)} LIMIT 1`;
  const infoRes = await safeRunSql(runSqlImpl, projectRoot, connectionId, infoSql, timeoutMs);
  if (!infoRes.ok) {
    const infoClass = classifyMysqlError(infoRes.text, infoRes.errno);
    return { state: "unknown", reason: infoClass === "missing" ? "probe_error" : infoClass };
  }
  if (infoRes.rows.length > 0) {
    return { state: "exists" };
  }
  return { state: "missing" };
}

async function probePostgresExistence(
  projectRoot: string,
  connectionId: string,
  schema: string,
  table: string,
  deps: ProbeExistenceDeps,
  timeoutMs: number
): Promise<ObjectExistenceResult> {
  const runSqlImpl = deps.runSqlImpl ?? runSql;
  const sql = `
SELECT
  n.oid IS NOT NULL AS schema_found,
  CASE WHEN n.oid IS NOT NULL THEN pg_catalog.has_schema_privilege(n.oid, 'USAGE') ELSE FALSE END AS schema_usage,
  c.oid IS NOT NULL AS object_found,
  CASE WHEN c.oid IS NOT NULL THEN pg_catalog.has_table_privilege(c.oid, 'SELECT') ELSE FALSE END AS table_select
FROM (SELECT ${sqlLiteral(schema)} AS s, ${sqlLiteral(table)} AS t) q
LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = q.s
LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = q.t
LIMIT 1
`.trim().replace(/\s+/g, " ");

  const res = await safeRunSql(runSqlImpl, projectRoot, connectionId, sql, timeoutMs);
  if (!res.ok) {
    if (/timed out|statement timeout/i.test(res.text) || KTX_QUERY_DEADLINE_RE.test(res.text)) {
      return { state: "unknown", reason: "timeout" };
    }
    if (/insufficient_privilege|permission denied/i.test(res.text)) {
      return { state: "unknown", reason: "permission_denied" };
    }
    return { state: "unknown", reason: "probe_error" };
  }
  const row = res.rows[0];
  if (!row || row.length < 4) {
    return { state: "unknown", reason: "probe_error" };
  }
  const schemaFound = toBool(row[0]);
  const schemaUsage = toBool(row[1]);
  const objectFound = toBool(row[2]);
  const tableSelect = toBool(row[3]);

  if (schemaFound !== true || schemaUsage !== true) {
    return { state: "unknown", reason: "permission_denied" };
  }
  if (objectFound === true) {
    return tableSelect === true
      ? { state: "exists" }
      : { state: "unknown", reason: "permission_denied", detail: "pg:no_select_privilege" };
  }
  if (objectFound === false) {
    return { state: "missing" };
  }
  return { state: "unknown", reason: "probe_error" };
}

async function probeSqlServerExistence(
  projectRoot: string,
  connectionId: string,
  schema: string,
  table: string,
  deps: ProbeExistenceDeps,
  timeoutMs: number
): Promise<ObjectExistenceResult> {
  const runSqlImpl = deps.runSqlImpl ?? runSql;
  // REQ-0293 §3.1 (G-02): OBJECT_ID + Schema-level VIEW DEFINITION permission.
  // Object-level HAS_PERMS_BY_NAME returns NULL when OBJECT_ID is NULL and must NOT be used.
  const sql = `
SELECT
  OBJECT_ID(QUOTENAME(${sqlLiteral(schema)}) + N'.' + QUOTENAME(${sqlLiteral(table)})) AS obj_id,
  HAS_PERMS_BY_NAME(QUOTENAME(${sqlLiteral(schema)}), N'SCHEMA', N'VIEW DEFINITION') AS schema_view_def
`.trim().replace(/\s+/g, " ");

  const res = await safeRunSql(runSqlImpl, projectRoot, connectionId, sql, timeoutMs);
  if (!res.ok) {
    if (/timed out|timeout/i.test(res.text) || KTX_QUERY_DEADLINE_RE.test(res.text)) {
      return { state: "unknown", reason: "timeout" };
    }
    if (/permission was denied|denied/i.test(res.text)) {
      return { state: "unknown", reason: "permission_denied" };
    }
    return { state: "unknown", reason: "probe_error" };
  }
  const row = res.rows[0];
  if (!row || row.length < 2) {
    return { state: "unknown", reason: "probe_error" };
  }
  const objId = row[0];
  const schemaPerm = row[1];

  if (objId !== null && objId !== undefined && String(objId).trim() !== "" && String(objId).toUpperCase() !== "NULL") {
    return { state: "exists" };
  }
  const permNum = Number(schemaPerm);
  if (schemaPerm !== null && schemaPerm !== undefined && Number.isFinite(permNum) && permNum === 1) {
    return { state: "missing" };
  }
  if (schemaPerm === null || schemaPerm === undefined || permNum === 0) {
    return { state: "unknown", reason: "permission_denied" };
  }
  return { state: "unknown", reason: "probe_error" };
}

async function probeSqliteExistence(
  projectRoot: string,
  connection: ConnectionInfo,
  table: string,
  deps: ProbeExistenceDeps
): Promise<ObjectExistenceResult> {
  const openImpl = deps.openSqliteReadonlyImpl ?? openSqliteReadonly;
  let db: Awaited<ReturnType<typeof openSqliteReadonly>> | null = null;
  try {
    db = await openImpl(projectRoot, connection);
    const row = db
      .prepare("SELECT 1 AS hit FROM sqlite_master WHERE type IN ('table', 'view') AND name = ? LIMIT 1")
      .get(table) as { hit: number } | undefined;
    return row ? { state: "exists" } : { state: "missing" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/permission|eacces|eperm/i.test(msg)) {
      return { state: "unknown", reason: "permission_denied" };
    }
    return { state: "unknown", reason: "probe_error" };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
}

async function probeExternalCatalogExistence(
  projectRoot: string,
  connectionId: string,
  schema: string,
  table: string,
  deps: ProbeExistenceDeps,
  timeoutMs: number
): Promise<ObjectExistenceResult> {
  if (deps.externalCatalogTruncated) {
    return { state: "unknown", reason: "truncated" };
  }
  if (deps.externalCatalogKnownTables) {
    const lower = table.toLowerCase();
    for (const candidate of deps.externalCatalogKnownTables) {
      if (candidate.toLowerCase() === lower) {
        return { state: "exists" };
      }
    }
  }
  const parsed = splitCatalogDatabase(schema);
  if (!parsed) {
    return { state: "unknown", reason: "unsupported_protocol" };
  }
  const runSqlImpl = deps.runSqlImpl ?? runSql;
  const sql = `SHOW CREATE TABLE ${quoteBacktick(parsed.catalog)}.${quoteBacktick(parsed.database)}.${quoteBacktick(table)}`;
  const res = await safeRunSql(runSqlImpl, projectRoot, connectionId, sql, timeoutMs);
  if (res.ok) {
    return { state: "exists" };
  }
  const classified = classifyMysqlError(res.text, res.errno);
  if (classified === "missing") {
    return { state: "missing" };
  }
  return { state: "unknown", reason: classified };
}

/**
 * Probe whether a single object exists in the source database.
 * Strictly read-only, bounded by `PROBE_STATEMENT_TIMEOUT_MS` (3s for SQLite).
 */
export async function probeObjectExistence(
  projectRoot: string,
  connection: ConnectionInfo,
  schema: string,
  table: string,
  deps: ProbeExistenceDeps = {}
): Promise<ObjectExistenceResult> {
  const driver = (connection.driver ?? "").trim().toLowerCase();
  if (driver === "sqlite" || driver === "sqlite3") {
    return probeSqliteExistence(projectRoot, connection, table, deps);
  }
  if (externalCatalogName(connection.database) || splitCatalogDatabase(schema)) {
    return probeExternalCatalogExistence(
      projectRoot,
      connection.id,
      schema,
      table,
      deps,
      PROBE_STATEMENT_TIMEOUT_MS
    );
  }
  const protocol: CatalogProtocol | "unknown" = resolveWireProtocol(connection);
  if (protocol === "mysql") {
    return probeMysqlExistence(projectRoot, connection.id, schema, table, deps, PROBE_STATEMENT_TIMEOUT_MS);
  }
  if (protocol === "postgres") {
    return probePostgresExistence(projectRoot, connection.id, schema, table, deps, PROBE_STATEMENT_TIMEOUT_MS);
  }
  if (protocol === "sqlserver") {
    return probeSqlServerExistence(projectRoot, connection.id, schema, table, deps, PROBE_STATEMENT_TIMEOUT_MS);
  }
  return { state: "unknown", reason: "unsupported_protocol" };
}

/**
 * Bounded sequential batch probe (REQ-0293 D3):
 * max 50 objects, concurrency 1, 10s total budget. Excess objects return `unknown(truncated)`.
 */
export async function probeObjectsExistenceBatch(
  projectRoot: string,
  connection: ConnectionInfo,
  schema: string,
  tables: string[],
  deps: ProbeExistenceDeps & { maxObjects?: number; budgetMs?: number } = {}
): Promise<Map<string, ObjectExistenceResult>> {
  const now = deps.now ?? Date.now;
  const maxObjects = deps.maxObjects ?? PROBE_BATCH_MAX_OBJECTS;
  const budgetMs = deps.budgetMs ?? PROBE_BATCH_BUDGET_MS;
  const startedAt = now();
  const results = new Map<string, ObjectExistenceResult>();

  for (let i = 0; i < tables.length; i += 1) {
    const table = tables[i]!;
    if (results.has(table)) continue;
    if (i >= maxObjects || now() - startedAt >= budgetMs) {
      results.set(table, { state: "unknown", reason: "truncated" });
      continue;
    }
    const result = await probeObjectExistence(projectRoot, connection, schema, table, deps);
    results.set(table, result);
  }
  return results;
}
