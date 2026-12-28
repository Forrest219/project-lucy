import Database from "better-sqlite3";
import { parentPort, workerData } from "node:worker_threads";
import { register } from "tsx/esm/api";

register();
const { purgeTraceEvidence } = await import("../trace/evidence.ts");
const { dailyAdmissionOpen } = await import("./daily-writer.ts");
if (!(await dailyAdmissionOpen("background"))) {
  parentPort.postMessage({ ok: true, hasMore: false });
} else {
  let db;
  try {
    db = new Database(workerData.auditPath, { fileMustExist: true, timeout: 75 });
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.pragma("temp_store = FILE");
    db.pragma("cache_size = -8192");
    const result = await purgeTraceEvidence(db, { chunkSize: 10, maxRowsPerChunk: 100, incrementalVacuumPages: 0 });
    parentPort.postMessage({ ok: true, hasMore: result.hasMore });
  } catch {
    parentPort.postMessage({ ok: false });
  } finally {
    db?.close();
  }
}
