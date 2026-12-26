// REQ-0314 T7 — read-only audit sources worker.
//
// Message-driven warm worker: each job opens audit.db strictly read-only
// (fileMustExist, busy_timeout=4000), runs the pure SQL GROUP BY sources core,
// closes the handle, then posts the serializable result. No writes, no HMAC
// keys, no SecurityStore handles.
import { register } from "tsx/esm/api";
register();

import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

const core = await import("./audit-sources-core.ts");

function runJob(job) {
  let db;
  try {
    db = new Database(job.dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 4000
    });
    db.pragma("busy_timeout = 4000");
    return core.runAuditSourcesCore(job.input, db);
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
      error: { message: error instanceof Error ? error.message : String(error) }
    });
  }
});

parentPort.postMessage({ type: "ready" });
