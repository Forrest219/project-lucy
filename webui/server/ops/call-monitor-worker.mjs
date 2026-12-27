// One job, one private WAL reader. Do not import write or migration modules.
import { register } from "tsx/esm/api";
import Database from "better-sqlite3";

process.once("disconnect", () => process.exit(1));
process.once("message", async ({ job, parentPid }) => {
  if (process.ppid !== parentPid) process.exit(1);
  register();
  const { aggregateCalls, MonitorLimitError } = await import("./call-monitor-aggregate.ts");
  let result;
  try {
    const db = new Database(job.dbPath, { readonly: true, fileMustExist: true, timeout: 1000 });
    try {
      db.pragma("query_only = ON");
      result = { ok: true, data: aggregateCalls(db, job, parentPid) };
    } finally {
      db.close();
    }
  } catch (error) {
    result = { ok: false, limit: error instanceof MonitorLimitError };
  }
  if (process.connected) process.send(result, error => process.exit(error ? 1 : 0));
});
