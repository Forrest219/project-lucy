// One job, one private WAL reader. Like the audit-sources worker, register the
// deployed tsx loader locally and never load the write/migration module.
import { parentPort, workerData } from "node:worker_threads";
import { register } from "tsx/esm/api";
import Database from "better-sqlite3";

register();
const { aggregateCalls, MonitorLimitError } = await import("./call-monitor-aggregate.ts");

function run() {
  const db = new Database(workerData.dbPath, { readonly: true, fileMustExist: true, timeout: 1000 });
  try {
    db.pragma("query_only = ON");
    return aggregateCalls(db, workerData);
  } finally {
    db.close();
  }
}

try {
  parentPort.postMessage({ ok: true, data: run() });
} catch (error) {
  parentPort.postMessage({ ok: false, limit: error instanceof MonitorLimitError });
}
