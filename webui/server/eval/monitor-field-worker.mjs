// REQ-0314 PR2 ASPG-11 — read-only `/api/eval/monitor/field` worker.
//
// Message-driven warm worker (capacity 1, idle reclaim in the client). Each
// job opens audit.db strictly read-only (fileMustExist, busy_timeout=4000),
// runs the pure monitor-field core, closes the DB, and posts the result.
import { register } from "tsx/esm/api";
register();

import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

const core = await import("./monitor-field-core.ts");

function runJob(job) {
  let db;
  try {
    db = new Database(job.dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 4000
    });
    db.pragma("busy_timeout = 4000");
    return core.runMonitorFieldCore(job.input, db);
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
