// REQ-0314 PR2 ASPG-11 — read-only governance audit aggregate worker.
//
// Message-driven warm worker (capacity 1, idle reclaim in the client). Each
// job opens audit.db strictly read-only (fileMustExist, busy_timeout=4000),
// runs one or more pure governance query kinds, closes the DB, and posts the
// serializable result. No writes, HMAC keys or SecurityStore handles.
import { register } from "tsx/esm/api";
register();

import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

const core = await import("./governance-audit-core.ts");

function runJob(job) {
  let db;
  try {
    db = new Database(job.dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 4000
    });
    db.pragma("busy_timeout = 4000");
    return core.runGovernanceAuditQueries(job.input, db);
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
}

parentPort.on("message", (message) => {
  const jobId = message?.jobId;
  try {
    const result = runJob(message?.job);
    parentPort.postMessage({ type: "result", jobId, result });
  } catch (error) {
    parentPort.postMessage({
      type: "error",
      jobId,
      error: {
        message: error instanceof Error ? error.message : String(error)
      }
    });
  }
});

parentPort.postMessage({ type: "ready" });
