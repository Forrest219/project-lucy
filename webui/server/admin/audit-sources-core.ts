/**
 * REQ-0314 T7 — pure read core for `GET /api/admin/audit/sources`.
 *
 * Replaces the old unbounded `access_log LEFT JOIN access_log_sources` full
 * scan with a bounded window + SQL GROUP BY:
 *  1. recorded sources: GROUP BY on `access_log_sources` using `idx_als_ts`
 *     (plus PK lookup into `access_log`).
 *  2. legacy rows without a recorded physical_table: in-window
 *     `access_log.tables` rows aggregated by tables JSON string in SQL so JS
 *     parses each distinct JSON string at most once.
 *
 * Read-only and serializable so both the read-only Worker and the in-process
 * `:memory:` fallback execute this exact function.
 */
import { protocolConditionSql } from "../proxy/usage-classification.js";

const PROTOCOL_CONDITION_AL = protocolConditionSql("al").sql;

type ReadDb = {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  };
};

export type AuditSourceTableStat = { table: string; calls: number; denied: number };

export type AuditSourcesCoreResult = {
  connections: Array<{ connection: string; calls: number }>;
  schemas: Array<{ schema: string; calls: number }>;
  topTables: AuditSourceTableStat[];
  deniedTables: AuditSourceTableStat[];
};

export type AuditSourcesCoreInput = {
  since: string;
  until: string;
};

/** Query 1: recorded source rows — SQL GROUP BY, indexed by idx_als_ts(ts). */
export const AUDIT_SOURCES_RECORDED_SQL = `SELECT COALESCE(als.connection_id, 'unknown') AS connection_id,
       COALESCE(als.schema_name, 'unknown') AS schema_name,
       COALESCE(als.source_name, als.physical_table) AS table_name,
       COUNT(*) AS calls,
       SUM(CASE WHEN al.outcome = 'denied' THEN 1 ELSE 0 END) AS denied
  FROM access_log_sources als
  JOIN access_log al ON al.id = als.access_log_id
 WHERE als.ts >= ? AND als.ts <= ?
   AND NOT ${PROTOCOL_CONDITION_AL}
   AND al.tables IS NOT NULL AND al.tables <> ''
   AND als.physical_table IS NOT NULL AND als.physical_table <> ''
 GROUP BY 1, 2, 3`;

/** Query 2: in-window legacy rows without recorded physical_table, grouped in SQL. */
export const AUDIT_SOURCES_LEGACY_SQL = `SELECT al.tables AS tables,
       COUNT(*) AS calls,
       SUM(CASE WHEN al.outcome = 'denied' THEN 1 ELSE 0 END) AS denied
  FROM access_log al
 WHERE al.ts >= ? AND al.ts <= ?
   AND NOT ${PROTOCOL_CONDITION_AL}
   AND al.tables IS NOT NULL AND al.tables <> ''
   AND NOT EXISTS (
     SELECT 1 FROM access_log_sources als
      WHERE als.access_log_id = al.id
        AND als.physical_table IS NOT NULL AND als.physical_table <> ''
   )
 GROUP BY al.tables, al.outcome`;

export function runAuditSourcesCore(
  input: AuditSourcesCoreInput,
  db: ReadDb
): AuditSourcesCoreResult {
  const connections = new Map<string, number>();
  const schemas = new Map<string, number>();
  const tables = new Map<string, { table: string; calls: number; denied: number }>();

  // 1. Recorded source rows — SQL GROUP BY, indexed by idx_als_ts(ts).
  const recorded = db
    .prepare(AUDIT_SOURCES_RECORDED_SQL)
    .all(input.since, input.until) as Array<{
    connection_id: string;
    schema_name: string;
    table_name: string;
    calls: number;
    denied: number;
  }>;

  for (const row of recorded) {
    const connection = String(row.connection_id ?? "unknown");
    const schema = String(row.schema_name ?? "unknown");
    const tableName = String(row.table_name ?? "");
    if (!tableName) continue;
    const calls = Number(row.calls ?? 0);
    const denied = Number(row.denied ?? 0);
    if (calls <= 0) continue;
    connections.set(connection, (connections.get(connection) ?? 0) + calls);
    schemas.set(schema, (schemas.get(schema) ?? 0) + calls);
    const key = `${connection}.${schema}.${tableName}`;
    const existing = tables.get(key) ?? { table: key, calls: 0, denied: 0 };
    existing.calls += calls;
    existing.denied += denied;
    tables.set(key, existing);
  }

  // 2. Legacy in-window rows with no recorded physical_table — aggregate by
  //    `al.tables` in SQL and parse each distinct JSON string once.
  const legacy = db
    .prepare(AUDIT_SOURCES_LEGACY_SQL)
    .all(input.since, input.until) as Array<{
    tables: string;
    calls: number;
    denied: number;
  }>;

  const parsedCache = new Map<string, Array<{ schema: string; table: string }>>();
  for (const row of legacy) {
    const raw = typeof row.tables === "string" ? row.tables : "";
    if (!raw) continue;
    const calls = Number(row.calls ?? 0);
    const denied = Number(row.denied ?? 0);
    if (calls <= 0) continue;
    let parsed = parsedCache.get(raw);
    if (parsed === undefined) {
      parsed = [];
      try {
        const value: unknown = JSON.parse(raw);
        if (Array.isArray(value)) {
          for (const item of value) {
            if (typeof item !== "string" || !item) continue;
            const parts = item.split(".");
            const schema = parts.length >= 2 ? parts[0]! : "unknown";
            const table = parts.length >= 2 ? parts.slice(1).join(".") : item;
            parsed.push({ schema, table });
          }
        }
      } catch {
        parsed = [];
      }
      parsedCache.set(raw, parsed);
    }
    for (const item of parsed) {
      connections.set("unknown", (connections.get("unknown") ?? 0) + calls);
      schemas.set(item.schema, (schemas.get(item.schema) ?? 0) + calls);
      const key = `unknown.${item.schema}.${item.table}`;
      const existing = tables.get(key) ?? { table: key, calls: 0, denied: 0 };
      existing.calls += calls;
      existing.denied += denied;
      tables.set(key, existing);
    }
  }

  const topTables = [...tables.values()]
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 50);
  const deniedTables = [...tables.values()]
    .filter((item) => item.denied > 0)
    .sort((a, b) => b.denied - a.denied)
    .slice(0, 50);

  return {
    connections: [...connections.entries()].map(([connection, calls]) => ({ connection, calls })),
    schemas: [...schemas.entries()]
      .map(([schema, calls]) => ({ schema, calls }))
      .sort((a, b) => b.calls - a.calls),
    topTables,
    deniedTables
  };
}
