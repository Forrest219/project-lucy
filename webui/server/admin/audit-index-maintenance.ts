/**
 * REQ-0314 T3 — idempotent SQLite index guard for the audit database.
 *
 * - Small audit DBs (<= 50,000 access_log rows / `:memory:`) create
 *   `idx_al_access_class_ts` synchronously.
 * - Large existing DBs defer creation to a one-shot, unref'd worker thread
 *   with `busy_timeout = 10000`; cold start and `/api/readyz` stay responsive
 *   and queries keep using the existing `idx_al_ts` until the index lands.
 */
import { Worker } from "node:worker_threads";
import type Database from "better-sqlite3";

export const ACCESS_CLASS_INDEX_NAME = "idx_al_access_class_ts";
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

function createIndexSynchronously(database: Database.Database): void {
  try {
    database.exec(
      `CREATE INDEX IF NOT EXISTS ${ACCESS_CLASS_INDEX_NAME} ON access_log(call_access_class, ts)`
    );
  } catch (error) {
    console.warn(
      `[audit-index-maintenance] sync create failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

export function ensureAuditTraceIndexes(
  database: Database.Database,
  explicitPath?: string
): void {
  if (!tableExists(database, "access_log")) return;
  if (indexExists(database, ACCESS_CLASS_INDEX_NAME)) return;
  const dbPath = explicitPath ?? (database as unknown as { name?: string }).name ?? "";
  const isMemory = !dbPath || dbPath === ":memory:" || Boolean((database as unknown as { memory?: boolean }).memory);
  if (isMemory || !exceedsSmallThreshold(database)) {
    createIndexSynchronously(database);
    return;
  }
  if (scheduledPaths.has(dbPath)) return;
  scheduledPaths.add(dbPath);
  const startedAt = Date.now();
  console.log(
    `[audit-index-maintenance] scheduling background ${ACCESS_CLASS_INDEX_NAME} for large access_log (${dbPath})`
  );
  try {
    const worker = new Worker(new URL("./audit-index-maintenance-worker.mjs", import.meta.url), {
      workerData: { dbPath, indexName: ACCESS_CLASS_INDEX_NAME },
      execArgv: []
    });
    worker.unref();
    worker.once("message", (message: { ok?: boolean; durationMs?: number; error?: string }) => {
      const durationMs = message?.durationMs ?? Date.now() - startedAt;
      if (message?.ok) {
        console.log(
          `[audit-index-maintenance] background ${ACCESS_CLASS_INDEX_NAME} ready in ${durationMs}ms`
        );
      } else {
        console.warn(
          `[audit-index-maintenance] background ${ACCESS_CLASS_INDEX_NAME} failed: ${message?.error ?? "unknown"}`
        );
      }
    });
    worker.once("error", (error) => {
      scheduledPaths.delete(dbPath);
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
    scheduledPaths.delete(dbPath);
    console.warn(
      `[audit-index-maintenance] spawn failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
