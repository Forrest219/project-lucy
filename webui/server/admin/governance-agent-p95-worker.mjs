// REQ-0314 T9 — one-shot read-only governance per-Agent P95 worker.
// Opens audit.db strictly read-only (fileMustExist, busy_timeout=4000), runs
// the pure P95 core, closes the DB, and posts the result. No writes, HMAC keys
// or SecurityStore handles.
import { register } from "tsx/esm/api";
register();

import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";

const core = await import("./governance-agent-p95-core.ts");

let database;
try {
  database = new Database(workerData.dbPath, {
    readonly: true,
    fileMustExist: true,
    timeout: 4000
  });
  database.pragma("busy_timeout = 4000");
  const result = core.runGovernanceAgentP95Core(workerData.input, database);
  parentPort.postMessage({ result });
} catch (error) {
  parentPort.postMessage({
    error: error instanceof Error ? error.message : String(error)
  });
} finally {
  try {
    database?.close();
  } catch {
    /* ignore */
  }
}
