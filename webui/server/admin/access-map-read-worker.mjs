// REQ-0314 T6 — read-only access-map read worker.
//
// Message-driven so a single warm worker (capacity 1, idle reclaim in the
// client) can serve consecutive reads. Each job opens audit.db strictly
// read-only (fileMustExist, busy_timeout=4000), runs the pure read core,
// closes the DB, then posts the serializable result. No HMAC key, no
// SecurityStore handle, no schema migrations or writes.
import { register } from "tsx/esm/api";
register();

import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

const core = await import("./access-map-read-worker-core.ts");

function runJob(job) {
  let db;
  try {
    db = new Database(job.dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 4000
    });
    db.pragma("busy_timeout = 4000");
    return core.runAccessMapReadCore(job.input, db);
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
