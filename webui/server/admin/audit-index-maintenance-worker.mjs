// REQ-0314 T3 — one-shot background index maintenance for large audit DBs.
//
// Large `access_log` tables build `idx_al_access_class_ts` off the main
// thread so cold start / `readyz` are never blocked on a 1M-row CREATE INDEX.
// Queries transparently fall back to `idx_al_ts` until this worker finishes.
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";

const startedAt = Date.now();
const dbPath = workerData?.dbPath;
const indexName = typeof workerData?.indexName === "string"
  ? workerData.indexName
  : "idx_al_access_class_ts";

let database;
try {
  console.log(`[audit-index-maintenance] start ${indexName} on ${dbPath}`);
  database = new Database(dbPath, { timeout: 10000 });
  database.pragma("busy_timeout = 10000");
  database.exec(`CREATE INDEX IF NOT EXISTS ${indexName} ON access_log(call_access_class, ts)`);
  const durationMs = Date.now() - startedAt;
  console.log(`[audit-index-maintenance] complete ${indexName} in ${durationMs}ms`);
  parentPort?.postMessage({ type: "result", ok: true, indexName, durationMs });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.warn(`[audit-index-maintenance] failed ${indexName}: ${message}`);
  parentPort?.postMessage({ type: "result", ok: false, indexName, error: message });
  process.exitCode = 1;
} finally {
  try {
    database?.close();
  } catch {
    /* ignore */
  }
}
