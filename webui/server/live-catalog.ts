import { catalogSchemataSql, catalogTablesSql, CATALOG_SCAN_TIMEOUT_MS, CATALOG_TABLE_NAME_LIMIT, externalCatalogName, splitCatalogDatabase } from "./catalog-database";
import {
  CatalogProbeTimeoutError,
  createExternalProbeClock,
  EXTERNAL_CATALOG_PROBE_BUDGET_MS,
  openExternalCatalogSession,
  type ExternalCatalogSession,
  type OpenExternalCatalogSessionOptions
} from "./catalog-show";
import { readConnections } from "./project";
import { KtxCliError, runSql, type SqlResult } from "./ktx";
import type { ConnectionInfo, LiveSchemaSummary, LiveSchemasResponse } from "./model";
import { countSqliteUserTables, openSqliteReadonly } from "./sqlite-metadata";
import { objectTypeWhitelist } from "./object-types";

export const LIVE_CATALOG_TTL_MS = 10 * 60 * 1000;

const MYSQL_SYSTEM_SCHEMAS = new Set([
  "information_schema",
  "mysql",
  "performance_schema",
  "sys"
]);

const MYSQL_LIVE_SQL = `
SELECT table_schema AS schema_name, COUNT(*) AS table_count
FROM information_schema.tables
WHERE table_type IN ${objectTypeWhitelist("mysql").sqlTableTypeIn}
GROUP BY table_schema
ORDER BY table_schema
`.trim().replace(/\s+/g, " ");

const POSTGRES_LIVE_SQL = `
SELECT n.nspname AS schema_name, COUNT(c.oid) AS table_count
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ${objectTypeWhitelist("postgres").pgRelkindIn}
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND n.nspname NOT LIKE 'pg_temp_%'
GROUP BY n.nspname
ORDER BY n.nspname
`.trim().replace(/\s+/g, " ");

const SQLSERVER_LIVE_SQL = `
SELECT TABLE_SCHEMA AS schema_name, COUNT(*) AS table_count
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_TYPE IN ('BASE TABLE', 'VIEW')
  AND TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest')
GROUP BY TABLE_SCHEMA
`.trim().replace(/\s+/g, " ");

const CLICKHOUSE_LIVE_SQL = `
SELECT d.name AS schema_name, countIf(t.name != '' AND t.is_temporary = 0 AND t.name NOT LIKE '.inner%') AS table_count
FROM system.databases d
LEFT JOIN system.tables t ON d.name = t.database
WHERE lower(d.name) NOT IN ('system', 'information_schema')
GROUP BY d.name
ORDER BY d.name
`.trim().replace(/\s+/g, " ");

const DUCKDB_LIVE_SQL = `
SELECT s.schema_name AS schema_name, COUNT(t.table_name) AS table_count
FROM information_schema.schemata s
LEFT JOIN information_schema.tables t
  ON s.catalog_name = t.table_catalog
  AND s.schema_name = t.table_schema
  AND t.table_type IN ('BASE TABLE', 'VIEW')
WHERE s.catalog_name = current_database()
  AND s.schema_name NOT IN ('pg_catalog', 'information_schema')
GROUP BY s.schema_name
ORDER BY s.schema_name
`.trim().replace(/\s+/g, " ");

const ORACLE_LIVE_SQL = `
SELECT owner AS schema_name, COUNT(*) AS table_count
FROM all_tables
WHERE owner NOT IN ('SYS', 'SYSTEM')
GROUP BY owner
ORDER BY owner
`.trim().replace(/\s+/g, " ");

export type CatalogProtocol = "mysql" | "postgres" | "sqlserver" | "oracle" | "clickhouse" | "duckdb";

type CacheEntry = {
  expiresAt: number;
  payload: LiveSchemasResponse;
  /** Spec 174 §5 — connection config generation the result was produced under. */
  generation?: number;
};

const cache = new Map<string, CacheEntry>();

export type ListLiveSchemasDeps = {
  readConnectionsImpl?: typeof readConnections;
  runSqlImpl?: typeof runSql;
  /**
   * REQ-0173 T05 — factory of the single-connection external catalog probe;
   * injected by tests, default probe opens exactly one direct connection.
   */
  openExternalCatalogSessionImpl?: (
    projectRoot: string,
    connectionId: string,
    options: OpenExternalCatalogSessionOptions
  ) => Promise<ExternalCatalogSession>;
  /**
   * REQ-0173 T05 — test seam for the monotonic probe clock (absolute budget,
   * in milliseconds). `now` stays the wall/TTL clock.
   */
  monotonicNow?: () => number;
  now?: () => number;
  ttlMs?: number;
  /** Spec 174 §5 — only reuse / store results of this config generation. */
  generation?: number;
  currentGeneration?: () => number;
};

function cacheKey(projectRoot: string, connId: string): string {
  return `${projectRoot}::${connId}`;
}

export function clearLiveCatalogCache(): void {
  cache.clear();
}

/** Spec 174 §5 — completed-result cache lookup without starting a probe. */
export function peekLiveSchemasCache(
  projectRoot: string,
  connId: string,
  generation: number,
  now: () => number = Date.now
): LiveSchemasResponse | null {
  const hit = cache.get(cacheKey(projectRoot, connId));
  if (!hit || hit.expiresAt <= now() || hit.generation !== generation) return null;
  return { ...hit.payload, cached: true };
}

/**
 * Spec 107 — protocol judgement for a connection. Spec 190 reuses it so the
 * table-level list and the Schema-level catalog never disagree on the wire
 * protocol of the same connection.
 */
export function resolveWireProtocol(conn: ConnectionInfo): CatalogProtocol | "unknown" {
  if (
    conn.wireProtocol === "mysql" ||
    conn.wireProtocol === "postgres" ||
    conn.wireProtocol === "sqlserver" ||
    conn.wireProtocol === "oracle" ||
    conn.wireProtocol === "clickhouse" ||
    conn.wireProtocol === "duckdb"
  ) {
    return conn.wireProtocol;
  }
  const engine = (conn.engine ?? "").toLowerCase();
  if (engine === "starrocks" || engine === "doris" || engine.includes("mysql")) return "mysql";
  if (engine.includes("postgres")) return "postgres";
  if (engine.includes("sqlserver") || engine.includes("mssql")) return "sqlserver";
  if (engine.includes("oracle")) return "oracle";
  if (engine.includes("clickhouse")) return "clickhouse";
  if (engine.includes("duckdb")) return "duckdb";
  const driver = (conn.driver ?? "").toLowerCase();
  if (driver.includes("postgres")) return "postgres";
  if (driver.includes("mysql")) return "mysql";
  if (driver.includes("sqlserver") || driver.includes("mssql")) return "sqlserver";
  if (driver.includes("oracle")) return "oracle";
  if (driver.includes("clickhouse")) return "clickhouse";
  if (driver.includes("duckdb")) return "duckdb";
  return "unknown";
}

function sqlForProtocol(protocol: CatalogProtocol): string {
  if (protocol === "postgres") return POSTGRES_LIVE_SQL;
  if (protocol === "sqlserver") return SQLSERVER_LIVE_SQL;
  if (protocol === "oracle") return ORACLE_LIVE_SQL;
  if (protocol === "clickhouse") return CLICKHOUSE_LIVE_SQL;
  if (protocol === "duckdb") return DUCKDB_LIVE_SQL;
  return MYSQL_LIVE_SQL;
}

function sqlForConnection(conn: ConnectionInfo, protocol: CatalogProtocol): string {
  if (protocol === "mysql") {
    const catalog = splitCatalogDatabase(conn.database);
    if (catalog) return catalogSchemataSql(catalog.catalog);
  }
  return sqlForProtocol(protocol);
}

function rowCount(json: unknown): number {
  if (!json || typeof json !== "object") return 0;
  const rows = (json as { rows?: unknown }).rows;
  return Array.isArray(rows) ? rows.length : 0;
}

/**
 * Each external schema's table count is the row count of one direct SHOW TABLES.
 * A failed count fails the whole catalog read. It is not published as zero.
 * REQ-0173 T05 — every statement runs on the probe's single connection.
 */
async function countExternalCatalogTables(
  conn: ConnectionInfo,
  schemas: LiveSchemaSummary[],
  runShow: (sql: string, options?: { maxRows?: number; timeoutMs?: number }) => Promise<SqlResult>
): Promise<{ ok: true; schemas: LiveSchemaSummary[] } | { ok: false; reason: string }> {
  const catalog = splitCatalogDatabase(conn.database);
  if (!catalog) return { ok: true, schemas };
  const counted: LiveSchemaSummary[] = [];
  for (const item of schemas) {
    let sql: string;
    try {
      sql = catalogTablesSql(catalog.catalog, item.schema);
    } catch {
      return { ok: false, reason: `无法读取目录 ${catalog.catalog}.${item.schema} 的表。` };
    }
    const result = await runShow(sql, {
      maxRows: CATALOG_TABLE_NAME_LIMIT,
      timeoutMs: CATALOG_SCAN_TIMEOUT_MS
    });
    if (!result.ok || result.json == null || typeof result.json !== "object") {
      const reason =
        (result.stderr || result.stdout).trim() ||
        "读取库内目录失败。";
      return { ok: false, reason };
    }
    const count = rowCount(result.json);
    if (count >= CATALOG_TABLE_NAME_LIMIT) {
      return { ok: false, reason: "读取结果超过一次可读取的上限。" };
    }
    counted.push({ schema: item.schema, tableCount: count });
  }
  return { ok: true, schemas: counted };
}

function parseRows(json: unknown): LiveSchemaSummary[] {
  if (!json || typeof json !== "object") return [];
  const rows = (json as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  const out: LiveSchemaSummary[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 1) continue;
    const schema = String(row[0] ?? "").trim();
    const tableCount = row.length < 2 ? 0 : Number(row[1]);
    if (!schema || !Number.isFinite(tableCount)) continue;
    out.push({ schema, tableCount: Math.max(0, Math.floor(tableCount)) });
  }
  return out;
}

function filterSystemSchemas(
  schemas: LiveSchemaSummary[],
  protocol: CatalogProtocol
): LiveSchemaSummary[] {
  if (protocol === "postgres") {
    return schemas.filter(
      (s) =>
        s.schema !== "pg_catalog" &&
        s.schema !== "information_schema" &&
        !s.schema.startsWith("pg_toast") &&
        !s.schema.startsWith("pg_temp_")
    );
  }
  if (protocol === "sqlserver") {
    return schemas.filter(
      (s) => !["sys", "information_schema", "guest"].includes(s.schema.toLowerCase())
    );
  }
  if (protocol === "clickhouse") {
    return schemas.filter(
      (s) => !["system", "information_schema"].includes(s.schema.toLowerCase())
    );
  }
  if (protocol === "duckdb") {
    return schemas.filter(
      (s) => !["pg_catalog", "information_schema", "temp"].includes(s.schema.toLowerCase())
    );
  }
  if (protocol === "oracle") {
    return schemas.filter((s) => !["SYS", "SYSTEM"].includes(s.schema.toUpperCase()));
  }
  return schemas.filter((s) => !MYSQL_SYSTEM_SCHEMAS.has(s.schema.toLowerCase()));
}

function errorPayload(
  connectionId: string,
  reason: string,
  wireProtocol: LiveSchemasResponse["wireProtocol"],
  fetchedAt: string
): LiveSchemasResponse {
  return {
    status: "error",
    connectionId,
    schemas: [],
    fetchedAt,
    cached: false,
    reason,
    wireProtocol
  };
}

export class LiveCatalogConnectionNotFoundError extends Error {
  code = "CONNECTION_NOT_FOUND";
  statusCode = 404;

  constructor(connId: string) {
    super(`Connection '${connId}' not found in ktx.yaml`);
    this.name = "LiveCatalogConnectionNotFoundError";
  }
}

export async function listLiveSchemas(
  projectRoot: string,
  connId: string,
  options: { refresh?: boolean } = {},
  deps: ListLiveSchemasDeps = {}
): Promise<LiveSchemasResponse> {
  const readConnectionsImpl = deps.readConnectionsImpl ?? readConnections;
  const runSqlImpl = deps.runSqlImpl ?? runSql;
  const now = deps.now ?? Date.now;
  const ttlMs = deps.ttlMs ?? LIVE_CATALOG_TTL_MS;
  const key = cacheKey(projectRoot, connId);
  const fetchedAt = new Date(now()).toISOString();

  if (!options.refresh) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now() && (deps.generation === undefined || hit.generation === deps.generation)) {
      return { ...hit.payload, cached: true };
    }
  }

  // REQ-0173 T05 — one monotonic absolute deadline for the whole external
  // discovery starts here, before the connection list read; config reads are
  // bound to it even when their promise never settles. The non-external flow
  // below is unchanged apart from sharing this already-started clock.
  const probeClock = createExternalProbeClock(EXTERNAL_CATALOG_PROBE_BUDGET_MS, deps.monotonicNow);
  let session: ExternalCatalogSession | undefined;
  try {
    let connections: ConnectionInfo[];
    try {
      connections = await probeClock.bound(readConnectionsImpl(projectRoot));
    } catch (readError) {
      if (readError instanceof CatalogProbeTimeoutError) {
        return errorPayload(connId, readError.message, "unknown", fetchedAt);
      }
      throw readError;
    }
    const conn = connections.find((c) => c.id === connId);
    if (!conn) {
      throw new LiveCatalogConnectionNotFoundError(connId);
    }

  // REQ-0191 D4 — SQLite reads `sqlite_master` directly from the file; the
  // MySQL/PG catalog SQL below must never receive a SQLite connection.
  if ((conn.driver ?? "").toLowerCase() === "sqlite") {
    const startedAt = Date.now();
    let tableCount: number;
    try {
      const db = await openSqliteReadonly(projectRoot, conn);
      try {
        tableCount = countSqliteUserTables(db);
      } finally {
        db.close();
      }
    } catch (error) {
      return errorPayload(
        connId,
        error instanceof Error && error.message ? error.message : "读取 SQLite 库内目录失败。",
        "unknown",
        fetchedAt
      );
    }
    const payload: LiveSchemasResponse = {
      status: "ok",
      connectionId: connId,
      schemas: [{ schema: "main", tableCount }],
      fetchedAt,
      cached: false,
      latencyMs: Date.now() - startedAt,
      wireProtocol: "unknown"
    };
    if (deps.currentGeneration === undefined || deps.currentGeneration() === deps.generation) {
      cache.set(key, { expiresAt: now() + ttlMs, payload: { ...payload, cached: false }, generation: deps.generation });
    }
    return payload;
  }

    const wireProtocol = resolveWireProtocol(conn);
    if (wireProtocol === "unknown") {
      return errorPayload(
        connId,
        "当前连接的 wire protocol 无法识别，无法查询库内目录。",
        "unknown",
        fetchedAt
      );
    }

    const external = wireProtocol === "mysql" && splitCatalogDatabase(conn.database) !== null;
    // REQ-0173 T05 — one external probe opens exactly one already authorized
    // readonly direct connection for `SHOW DATABASES` and all `SHOW TABLES`.
    if (external) {
      // The list read consumed part of the absolute budget: never open a driver past it.
      try {
        probeClock.check();
      } catch (checkError) {
        return errorPayload(connId, checkError instanceof Error ? checkError.message : "Catalog connection/query timed out", wireProtocol, fetchedAt);
      }
      const openSession = deps.openExternalCatalogSessionImpl ?? openExternalCatalogSession;
      try {
        session = await openSession(projectRoot, connId, {
          clock: probeClock,
          expected: {
            host: conn.host,
            port: conn.port,
            database: conn.database,
            externalCatalogName: externalCatalogName(conn.database)
          }
        });
      } catch (error) {
        return errorPayload(
          connId,
          error instanceof Error && error.message ? error.message : "读取库内目录失败。",
          wireProtocol,
          fetchedAt
        );
      }
    }
    let sqlResult: SqlResult;
    if (session) {
      sqlResult = await session.run(sqlForConnection(conn, wireProtocol), {
        maxRows: 2000,
        timeoutMs: CATALOG_SCAN_TIMEOUT_MS
      });
    } else {
      try {
        sqlResult = await runSqlImpl(projectRoot, connId, sqlForConnection(conn, wireProtocol), {
          maxRows: 2000,
          timeoutMs: CATALOG_SCAN_TIMEOUT_MS
        });
      } catch (err) {
        if (err instanceof KtxCliError) {
          return errorPayload(connId, err.message, wireProtocol, fetchedAt);
        }
        throw err;
      }
    }

    if (!sqlResult.ok) {
      const reason =
        (sqlResult.stderr || sqlResult.stdout).trim() ||
        `ktx sql failed (exit ${sqlResult.exitCode})`;
      return errorPayload(connId, reason, wireProtocol, fetchedAt);
    }

    if (sqlResult.json == null || typeof sqlResult.json !== "object") {
      return errorPayload(
        connId,
        "ktx sql 返回无法解析为 JSON，库内目录不可用。",
        wireProtocol,
        fetchedAt
      );
    }

    let schemas = filterSystemSchemas(parseRows(sqlResult.json), wireProtocol);
    if (wireProtocol === "sqlserver") {
      schemas.sort((a, b) => a.schema.localeCompare(b.schema));
    }
    if (session) {
      const probe = session;
      const counted = await countExternalCatalogTables(conn, schemas, (sql, options) => probe.run(sql, options));
      if (!counted.ok) {
        return errorPayload(connId, counted.reason, wireProtocol, fetchedAt);
      }
      schemas = counted.schemas;
    }
    const payload: LiveSchemasResponse = {
      status: "ok",
      connectionId: connId,
      schemas,
      fetchedAt,
      cached: false,
      latencyMs: sqlResult.latencyMs,
      wireProtocol
    };
    // REQ-0173 T05 — final monotonic check immediately before publishing: a
    // result that completed past the absolute deadline is late and neither
    // enters the cache nor returns ok.
    if (session) {
      try {
        probeClock.check();
      } catch (lateError) {
        return errorPayload(
          connId,
          lateError instanceof Error ? lateError.message : "Catalog connection/query timed out",
          wireProtocol,
          fetchedAt
        );
      }
    }
    // A result produced under an older connection config never enters the new cache.
    if (deps.currentGeneration === undefined || deps.currentGeneration() === deps.generation) {
      cache.set(key, { expiresAt: now() + ttlMs, payload: { ...payload, cached: false }, generation: deps.generation });
    }
    return payload;
  } finally {
    // Cleanup exactly once; partial results above were never published.
    session?.close();
    probeClock.dispose();
  }
}
