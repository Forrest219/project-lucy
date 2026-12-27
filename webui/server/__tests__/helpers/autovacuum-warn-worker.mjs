import { parentPort, workerData } from "node:worker_threads";
import { register } from "tsx/esm/api";
import Database from "better-sqlite3";

register();

const warnings = [];
const original = console.warn;
console.warn = (...args) => {
  warnings.push(args.map(String).join(" "));
};

try {
  const mod = await import("../../trace/evidence.ts");
  const db = new Database(workerData.dbPath);
  await mod.purgeTraceEvidence(db, { incrementalVacuumPages: 8, maxRows: 0 });
  db.close();
  parentPort.postMessage({ ok: true, warnings });
} catch (error) {
  parentPort.postMessage({ ok: false, error: String(error) });
} finally {
  console.warn = original;
}
