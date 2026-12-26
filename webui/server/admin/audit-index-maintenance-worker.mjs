// REQ-0314 T3 — one-shot background index maintenance for large audit DBs.
//
// Large `access_log` tables build the trace-read performance indexes off the
// main thread so cold start / `readyz` are never blocked on a 1M-row
// CREATE INDEX. Queries transparently fall back to existing indexes until this
// worker finishes.
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";

const INDEX_DEFINITIONS = {
  idx_als_ts: `CREATE INDEX IF NOT EXISTS idx_als_ts ON access_log_sources(ts)`,
  idx_al_access_class_ts: `CREATE INDEX IF NOT EXISTS idx_al_access_class_ts ON access_log(call_access_class, ts)`,
  idx_al_ts_duration: `CREATE INDEX IF NOT EXISTS idx_al_ts_duration ON access_log(ts, duration_ms)`,
  idx_al_probe_turn: `CREATE INDEX IF NOT EXISTS idx_al_probe_turn ON access_log(lucy_turn_id, id) WHERE call_access_class = 'probe'`,
  idx_al_probe_id: `CREATE INDEX IF NOT EXISTS idx_al_probe_id ON access_log(id) WHERE call_access_class = 'probe'`,
  idx_al_trace_cover: `CREATE INDEX IF NOT EXISTS idx_al_trace_cover ON access_log(ts, id, tool, outcome, primary_status, call_access_class, sql_sent, sql_exec, response_truncated, lucy_platform, (tables IS NOT NULL))`,
  idx_al_assoc_ts: `CREATE INDEX IF NOT EXISTS idx_al_assoc_ts ON access_log(association_status, ts, id)`,
  idx_al_ledger_seq: `CREATE INDEX IF NOT EXISTS idx_al_ledger_seq ON access_log(ledger_seq)`,
  idx_al_monitor_field: `CREATE INDEX IF NOT EXISTS idx_al_monitor_field ON access_log(ts, role_ids, user_agent, outcome, tool, eval_mark) WHERE role_ids IS NOT NULL AND role_ids <> ''`
};

const startedAt = Date.now();
const dbPath = workerData?.dbPath;
const requestedIndexes = Array.isArray(workerData?.indexNames) && workerData.indexNames.length > 0
  ? workerData.indexNames
  : typeof workerData?.indexName === "string"
    ? [workerData.indexName]
    : Object.keys(INDEX_DEFINITIONS);

let database;
try {
  database = new Database(dbPath, { timeout: 10000 });
  database.pragma("busy_timeout = 10000");
  const created = [];
  const skipped = [];
  const failed = [];
  for (const indexName of requestedIndexes) {
    const sql = INDEX_DEFINITIONS[indexName];
    if (!sql) {
      failed.push({ name: indexName, error: "unknown index name" });
      continue;
    }
    const exists = database
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?")
      .get(indexName) !== undefined;
    if (exists) {
      skipped.push(indexName);
      continue;
    }
    try {
      console.log(`[audit-index-maintenance] start ${indexName} on ${dbPath}`);
      database.exec(sql);
      // Planner stats for the new index (bounded to this index, not the whole DB).
      try {
        database.exec(`ANALYZE ${indexName}`);
      } catch {
        /* optional */
      }
      created.push(indexName);
      console.log(`[audit-index-maintenance] complete ${indexName} in ${Date.now() - startedAt}ms`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[audit-index-maintenance] failed ${indexName}: ${message}`);
      failed.push({ name: indexName, error: message });
    }
  }
  const durationMs = Date.now() - startedAt;
  if (failed.length === 0) {
    parentPort?.postMessage({
      type: "result",
      ok: true,
      indexName: created[0] ?? skipped[0] ?? requestedIndexes[0],
      created,
      skipped,
      durationMs
    });
  } else {
    parentPort?.postMessage({
      type: "result",
      ok: false,
      indexName: created[0] ?? requestedIndexes[0],
      created,
      skipped,
      failed,
      durationMs,
      error: failed.map((entry) => `${entry.name}: ${entry.error}`).join("; ")
    });
    process.exitCode = 1;
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.warn(`[audit-index-maintenance] failed on ${dbPath}: ${message}`);
  parentPort?.postMessage({
    type: "result",
    ok: false,
    error: message,
    durationMs: Date.now() - startedAt
  });
  process.exitCode = 1;
} finally {
  try {
    database?.close();
  } catch {
    /* ignore */
  }
}
