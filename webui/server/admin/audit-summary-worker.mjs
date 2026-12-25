// Resident readonly audit summary worker (REQ-0321 D3).
//
// Pure ESM: no tsx/esm registration. The parent keeps one long-lived worker
// and reuses a single readonly better-sqlite3 connection per dbPath.
// Messages:
//   { taskId, dbPath, sql, params, busyTimeoutMs }  → { taskId, rows } | { taskId, error }
//   { type: "close" }                               → closes the readonly connection
// No schema migration, writes, or runtime policy here.
import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

let openDbPath = null;
let openDb = null;

function closeConnection() {
  if (openDb) {
    try {
      openDb.close();
    } catch {
      /* ignore close errors on teardown */
    }
  }
  openDb = null;
  openDbPath = null;
}

function ensureConnection(dbPath, busyTimeoutMs) {
  const timeout = Number.isFinite(busyTimeoutMs) ? busyTimeoutMs : 4000;
  if (openDb && openDbPath === dbPath) {
    openDb.pragma(`busy_timeout = ${timeout}`);
    return openDb;
  }
  closeConnection();
  openDb = new Database(dbPath, {
    readonly: true,
    fileMustExist: true,
    timeout
  });
  openDb.pragma(`busy_timeout = ${timeout}`);
  openDbPath = dbPath;
  return openDb;
}

if (parentPort) {
  parentPort.on("message", (message) => {
    if (!message || typeof message !== "object") return;

    if (message.type === "close") {
      closeConnection();
      return;
    }

    const { taskId, dbPath, sql, params, busyTimeoutMs } = message;
    try {
      const db = ensureConnection(dbPath, busyTimeoutMs);
      const rows = db.prepare(sql).all(params ?? {});
      parentPort.postMessage({ taskId, rows });
    } catch (error) {
      parentPort.postMessage({
        taskId,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });
}
