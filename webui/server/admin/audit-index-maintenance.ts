/**
 * REQ-0314 T3 — idempotent SQLite index guard for the audit database.
 *
 * Manages the five trace-read performance indexes idempotently:
 * - `idx_al_access_class_ts` — access-class filtered time scans
 * - `idx_al_ts_duration` — covering index for p95 + slow-call counts
 * - `idx_al_probe_turn` — partial covering index for reported turn probe checks
 * - `idx_al_probe_id` — partial covering index for inferred turn probe checks
 * - `idx_al_trace_cover` — covering index for calls summary + native facets
 * - `idx_al_assoc_ts` — association-status + window scans for the access map
 *   (REQ-0314 PR2 ASPG-08: avoids 4× full-heap scans over `association_status`
 *   + `ts` windows)
 * - `idx_al_ledger_seq` — covering index for as-of-S `COUNT(*) WHERE ledger_seq <= ?`
 *   (REQ-0314 PR2 ASPG-11: avoids a 1M-row full scan on reconciliation open)
 * - `idx_al_monitor_field` — partial covering index for the eval field panel
 *   (REQ-0314 PR2 ASPG-11: only rows bound to a role participate)
 *
 * Small audit DBs (<= 50,000 access_log rows / `:memory:`) create missing
 * indexes synchronously. Large existing DBs defer creation to a single
 * one-shot, unref'd worker thread with `busy_timeout = 10000`; cold start and
 * `/api/readyz` stay responsive and queries keep using existing indexes until
 * the new ones land.
 */
import { Worker } from "node:worker_threads";
import type Database from "better-sqlite3";
import { admitAuditTask } from "./audit-worker-recovery.js";

export const ACCESS_CLASS_INDEX_NAME = "idx_al_access_class_ts";
export const TS_DURATION_INDEX_NAME = "idx_al_ts_duration";
export const PROBE_TURN_INDEX_NAME = "idx_al_probe_turn";
export const PROBE_ID_INDEX_NAME = "idx_al_probe_id";
export const TRACE_COVER_INDEX_NAME = "idx_al_trace_cover";
/** REQ-0314 PR2 ASPG-08: access-map window scans by association_status + ts. */
export const ASSOC_TS_INDEX_NAME = "idx_al_assoc_ts";
/** REQ-0314 PR2 ASPG-11: covering index for `ledger_seq <= S` reconciliation counts. */
export const LEDGER_SEQ_INDEX_NAME = "idx_al_ledger_seq";
/** REQ-0314 PR2 ASPG-11: partial covering index for `/api/eval/monitor/field`. */
export const MONITOR_FIELD_INDEX_NAME = "idx_al_monitor_field";
/** REQ-0314 T7: bounded-window `/api/admin/audit/sources` GROUP BY index. */
export const SOURCES_TS_INDEX_NAME = "idx_als_ts";

export type AuditTraceIndexDefinition = {
  name: string;
  sql: string;
  /** Additive columns that must exist before this index can be created. */
  requires?: readonly string[];
};

export const AUDIT_TRACE_INDEX_DEFINITIONS: readonly AuditTraceIndexDefinition[] = [
  {
    name: ACCESS_CLASS_INDEX_NAME,
    sql: `CREATE INDEX IF NOT EXISTS ${ACCESS_CLASS_INDEX_NAME} ON access_log(call_access_class, ts)`
  },
  {
    name: TS_DURATION_INDEX_NAME,
    sql: `CREATE INDEX IF NOT EXISTS ${TS_DURATION_INDEX_NAME} ON access_log(ts, duration_ms)`
  },
  {
    name: PROBE_TURN_INDEX_NAME,
    sql: `CREATE INDEX IF NOT EXISTS ${PROBE_TURN_INDEX_NAME} ON access_log(lucy_turn_id, id) WHERE call_access_class = 'probe'`
  },
  {
    name: PROBE_ID_INDEX_NAME,
    sql: `CREATE INDEX IF NOT EXISTS ${PROBE_ID_INDEX_NAME} ON access_log(id) WHERE call_access_class = 'probe'`
  },
  {
    name: TRACE_COVER_INDEX_NAME,
    sql: `CREATE INDEX IF NOT EXISTS ${TRACE_COVER_INDEX_NAME} ON access_log(ts, id, tool, outcome, primary_status, call_access_class, sql_sent, sql_exec, response_truncated, lucy_platform, (tables IS NOT NULL))`
  },
  {
    name: ASSOC_TS_INDEX_NAME,
    sql: `CREATE INDEX IF NOT EXISTS ${ASSOC_TS_INDEX_NAME} ON access_log(association_status, ts, id)`
  },
  {
    name: LEDGER_SEQ_INDEX_NAME,
    sql: `CREATE INDEX IF NOT EXISTS ${LEDGER_SEQ_INDEX_NAME} ON access_log(ledger_seq)`,
    requires: ["ledger_seq"]
  },
  {
    name: MONITOR_FIELD_INDEX_NAME,
    sql: `CREATE INDEX IF NOT EXISTS ${MONITOR_FIELD_INDEX_NAME} ON access_log(ts, role_ids, user_agent, outcome, tool, eval_mark) WHERE role_ids IS NOT NULL AND role_ids <> ''`,
    requires: ["ts", "role_ids", "user_agent", "outcome", "tool", "eval_mark"]
  }
];

export const AUDIT_TRACE_INDEX_NAMES: readonly string[] = AUDIT_TRACE_INDEX_DEFINITIONS.map(
  (definition) => definition.name
);

/** REQ-0314 T7: separate sources-table index list (kept out of trace index names for compat). */
export const AUDIT_SOURCES_INDEX_DEFINITIONS: readonly AuditTraceIndexDefinition[] = [
  {
    name: SOURCES_TS_INDEX_NAME,
    sql: `CREATE INDEX IF NOT EXISTS ${SOURCES_TS_INDEX_NAME} ON access_log_sources(ts)`
  }
];

const SMALL_DB_ROW_THRESHOLD = 50_000;
const scheduledPaths = new Set<string>();

function tableExists(database: Database.Database, table: string): boolean {
  try {
    return database
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table) !== undefined;
  } catch {
    return false;
  }
}

function indexExists(database: Database.Database, name: string): boolean {
  try {
    return database
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?")
      .get(name) !== undefined;
  } catch {
    return false;
  }
}

export function columnExists(database: Database.Database, table: string, column: string): boolean {
  try {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
    return columns.some((row) => row.name === column);
  } catch {
    return false;
  }
}

function requiredColumnsPresent(
  database: Database.Database,
  definition: AuditTraceIndexDefinition
): boolean {
  if (!definition.requires || definition.requires.length === 0) return true;
  return definition.requires.every((column) => columnExists(database, "access_log", column));
}

function missingTraceIndexes(database: Database.Database): AuditTraceIndexDefinition[] {
  const traceMissing = AUDIT_TRACE_INDEX_DEFINITIONS.filter(
    (definition) => requiredColumnsPresent(database, definition) && !indexExists(database, definition.name)
  );
  if (!tableExists(database, "access_log_sources")) return traceMissing;
  const sourcesMissing = AUDIT_SOURCES_INDEX_DEFINITIONS.filter(
    (definition) => !indexExists(database, definition.name)
  );
  return [...traceMissing, ...sourcesMissing];
}

function exceedsSmallThreshold(database: Database.Database): boolean {
  try {
    const row = database
      .prepare("SELECT COUNT(*) AS cnt FROM (SELECT 1 FROM access_log LIMIT 50001)")
      .get() as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0) > SMALL_DB_ROW_THRESHOLD;
  } catch {
    return false;
  }
}

function createIndexesSynchronously(
  database: Database.Database,
  definitions: readonly AuditTraceIndexDefinition[]
): void {
  for (const definition of definitions) {
    try {
      database.exec(definition.sql);
      // Give the planner stats for the newly created index so it can pick it
      // over a full heap scan on the very next query.
      try {
        database.exec(`ANALYZE ${definition.name}`);
      } catch {
        /* ANALYZE is optional; index remains usable without stats */
      }
    } catch (error) {
      console.warn(
        `[audit-index-maintenance] sync create failed for ${definition.name}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}

export function ensureAuditTraceIndexes(
  database: Database.Database,
  explicitPath?: string
): void {
  const dbPath = explicitPath ?? (database as unknown as { name?: string }).name ?? "";
  const isMemory = !dbPath || dbPath === ":memory:" || Boolean((database as unknown as { memory?: boolean }).memory);
  if (!isMemory && process.env.LUCY_RECOVERY_ONLINE === "1") {
    if (scheduledPaths.has(dbPath)) return;
    scheduledPaths.add(dbPath);
    void admitIndexes(database, dbPath);
    return;
  }
  if (!tableExists(database, "access_log")) return;
  const missing = missingTraceIndexes(database);
  if (missing.length === 0) return;
  if (isMemory || !exceedsSmallThreshold(database)) {
    createIndexesSynchronously(database, missing);
    return;
  }
  if (scheduledPaths.has(dbPath)) return;
  scheduledPaths.add(dbPath);
  startIndexWorker(dbPath, missing);
}

async function admitIndexes(database: Database.Database, dbPath: string): Promise<void> {
  if (!database.open) {
    scheduledPaths.delete(dbPath);
    return;
  }
  const release = await admitAuditTask("audit-index");
  if (!release) {
    // Keep a single pending path. Do not re-open a replaced/closed database.
    setTimeout(() => void admitIndexes(database, dbPath), 1000).unref();
    return;
  }
  let delegated = false;
  try {
    if (!database.open || !tableExists(database, "access_log")) return;
    const missing = missingTraceIndexes(database);
    if (!missing.length) return;
    if (!exceedsSmallThreshold(database)) {
      createIndexesSynchronously(database, missing);
      return;
    }
    startIndexWorker(dbPath, missing, release);
    delegated = true;
  } catch {
    console.warn("[audit-index-maintenance] cannot prepare background indexes");
  } finally {
    if (!delegated) {
      scheduledPaths.delete(dbPath);
      release();
    }
  }
}

function startIndexWorker(dbPath: string, missing: AuditTraceIndexDefinition[], release?: () => void) {
  const indexNames = missing.map((definition) => definition.name);
  const startedAt = Date.now();
  console.log(
    `[audit-index-maintenance] scheduling background indexes [${indexNames.join(", ")}] for large access_log (${dbPath})`
  );
  try {
    const worker = new Worker(new URL("./audit-index-maintenance-worker.mjs", import.meta.url), {
      workerData: { dbPath, indexNames },
      execArgv: []
    });
    if (release) worker.once("exit", release);
    worker.unref();
    worker.once(
      "message",
      (message: {
        ok?: boolean;
        durationMs?: number;
        created?: string[];
        failed?: Array<{ name?: string; error?: string }>;
        error?: string;
      }) => {
        const durationMs = message?.durationMs ?? Date.now() - startedAt;
        if (message?.ok) {
          const created = message.created ?? [];
          console.log(
            `[audit-index-maintenance] background indexes ready in ${durationMs}ms: ${created.join(", ") || indexNames.join(", ")}`
          );
        } else {
          const failedDetail = (message?.failed ?? [])
            .map((entry) => `${entry.name ?? "unknown"}: ${entry.error ?? "unknown"}`)
            .join("; ");
          console.warn(
            `[audit-index-maintenance] background indexes failed: ${message?.error ?? (failedDetail || "unknown")}`
          );
        }
      }
    );
    worker.once("error", (error) => {
      console.warn(
        `[audit-index-maintenance] worker error: ${error instanceof Error ? error.message : String(error)}`
      );
    });
    worker.once("exit", (code) => {
      scheduledPaths.delete(dbPath);
      if (code !== 0) {
        console.warn(`[audit-index-maintenance] worker exited with code ${code}`);
      }
    });
  } catch (error) {
    release?.();
    scheduledPaths.delete(dbPath);
    console.warn(
      `[audit-index-maintenance] spawn failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
