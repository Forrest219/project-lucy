// REQ-0289 v0.6 R2 — single-page reconciliation read worker (cold start, exit after one job).
//
// Read-only private SQLite connection with zero busy timeout; explicit transaction
// is taken by the core via db.transaction (BEGIN). No HMAC/cursor key, no shared
// connections, no main-thread state.
import { register } from "tsx/esm/api";
register();

import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

const core = await import("./reconciliation-execution-core.ts");

parentPort.on("message", async (message) => {
  const jobId = message?.jobId;
  let db;
  try {
    db = new Database(message.dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 0
    });
    db.pragma("busy_timeout = 0");
    db.pragma("query_only = ON");
    const outcome = core.executeReconciliationWorkerJob(db, message.job);
    parentPort.postMessage({ type: "outcome", jobId, outcome });
  } catch (error) {
    parentPort.postMessage({
      type: "error",
      jobId,
      error: {
        message: error instanceof Error ? error.message : String(error),
        ...(error && typeof error === "object" && "code" in error && error.code
          ? { code: String(error.code) }
          : {})
      }
    });
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
});
