// Readonly audit summary worker.
// Receives a single job via workerData, runs the aggregate queries on a
// readonly better-sqlite3 connection, and posts the result back.
// No schema migration, writes, or runtime policy here.
import { register } from "tsx/esm/api";
register();

import { workerData, parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

const { dbPath, sumSql, groupBySql, countSql, params, busyTimeoutMs } = workerData;

try {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true, timeout: busyTimeoutMs ?? 4000 });
  db.pragma(`busy_timeout = ${busyTimeoutMs ?? 4000}`);

  const summaryRow = db.prepare(sumSql).get(params);
  const primaryStatusGroups = db.prepare(groupBySql).all(params);
  const total = countSql ? db.prepare(countSql).get(params).cnt : undefined;
  db.close();

  parentPort.postMessage({ result: { summaryRow, primaryStatusGroups, total } });
} catch (error) {
  parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) });
}
