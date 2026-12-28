// Opt-in profiling for the isolated /turns fixture only. Diagnostics omit SQL,
// IDs and row data. A separate counter buffer survives termination, so the
// parent can identify an unfinished statement even on the default 8s timeout.
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import threads, { Worker, isMainThread, workerData } from "node:worker_threads";
import Database from "better-sqlite3";

const entry = new URL("../../admin/audit-trace-read-worker.mjs", import.meta.url);
const phases = ["priorOperations", "firstSeq", "events", "projection", "summary", "page", "windowTotal", "slowCount", "other"];
const slot = i => 4 + i * 3;
function category(sql) {
  if (/SELECT DISTINCT operation_id FROM access_log/i.test(sql)) return 0;
  if (/FROM security_events/i.test(sql)) {
    if (/MIN\(seq\)/i.test(sql)) return 1;
    if (/SELECT \*/i.test(sql)) return 2;
  }
  if (/FROM security_operation_projection/i.test(sql)) return 3;
  if (/SELECT k.source AS source, k.kind AS kind/i.test(sql)) return 4;
  if (/SELECT k.id AS id, k.source AS source/i.test(sql)) return 5;
  if (/SELECT COUNT\(\*\) AS (?:cnt|total_cnt)/i.test(sql) && /FROM access_log/i.test(sql)) return 6;
  if (/SELECT COALESCE\(SUM\(CASE WHEN duration_ms >/i.test(sql)) return 7;
  return 8;
}

if (!isMainThread && workerData?.probe === "req0314-timing") {
  const counters = new Int32Array(workerData.shared);
  const prepare = Database.prototype.prepare;
  const delay = new Int32Array(new SharedArrayBuffer(4));
  Database.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    const i = category(sql);
    // Restricted to this CLI worker's first synthetic read-only databases
    // (the fixture ledger and the synthetic audit.sqlite).
    // 180ms per read keeps the negative control above the 8s Worker deadline
    // even after the event path was optimized down to a single batch.
    const inject = workerData.inject && this.readonly &&
      (this.name === workerData.ledger || this.name === workerData.auditDb);
    for (const key of ["all", "get"]) {
      const read = statement[key];
      statement[key] = function (...args) {
        const start = performance.now();
        Atomics.store(counters, 0, Math.round(start));
        Atomics.store(counters, 1, i + 1);
        try {
          if (inject && Atomics.load(counters, 3) === 1) {
            Atomics.add(counters, 2, 1);
            Atomics.wait(delay, 0, 0, 180);
          }
          const result = read.apply(this, args);
          Atomics.add(counters, slot(i), 1);
          Atomics.add(counters, slot(i) + 1, Array.isArray(result) ? result.length : Number(result !== undefined));
          return result;
        } finally {
          Atomics.add(counters, slot(i) + 2, Math.round((performance.now() - start) * 1000));
          Atomics.store(counters, 1, 0);
        }
      };
    }
    return statement;
  };
  await import(entry.href);
}

// Installed once in the disposable CLI process before loading server modules.
// Keep the original worker execArgv, resource limits and production timer.
export function profileTurns(root, injectLag) {
  if (!isMainThread || threads.Worker !== Worker) throw new Error("expected a fresh main thread");
  const jobs = [];
  // Do not add a parentPort message listener in the worker. A listener
  // installed before the application module loads can consume its first job.
  const ledger = join(root, ".ktx-ui", "security.sqlite");
  const auditDb = join(root, "audit.sqlite");
  let firstWorker = true;
  threads.Worker = class extends Worker {
    constructor(url, options) {
      if (url?.href !== entry.href) return new Worker(url, options);
      const counters = new Int32Array(new SharedArrayBuffer(slot(phases.length) * 4));
      const flags = { probe: "req0314-timing", shared: counters.buffer, ledger, auditDb, inject: firstWorker && injectLag };
      super(new URL(import.meta.url), { ...options, workerData: flags });
      firstWorker = false;
      let active;
      let ready = false;
      const finish = (terminal) => {
        if (!active) return;
        const now = performance.now();
        const current = Atomics.load(counters, 1);
        const totals = {};
        for (const [i, name] of phases.entries()) {
          const calls = Atomics.load(counters, slot(i));
          const rows = Atomics.load(counters, slot(i) + 1);
          const ms = Atomics.load(counters, slot(i) + 2) / 1000;
          totals[name] = { calls, rows, ms };
        }
        jobs.push({ terminal, injectedWaits: Atomics.load(counters, 2), elapsedMs: Math.round(now - active.start), readyMs: active.readyMs,
          running: current ? phases[current - 1] : null,
          runningMs: current ? Math.max(0, Math.round(now) - Atomics.load(counters, 0)) : 0, totals });
        active = undefined;
      };
      this.on("message", msg => {
        if (msg.type === "ready") {
          ready = true;
          if (active) active.readyMs = Math.round(performance.now() - active.start);
        } else if (msg.type === "outcome" || msg.type === "error") finish(msg.type);
      });
      this.once("exit", () => finish("exit"));
      let sequence = 0;
      this.postMessage = (...args) => {
        counters.fill(0);
        Atomics.store(counters, 3, ++sequence);
        active = { start: performance.now(), readyMs: ready ? 0 : null };
        return super.postMessage(...args);
      };
      this.terminate = () => {
        finish("terminate");
        return super.terminate();
      };
    }
  };
  syncBuiltinESMExports();
  return () => jobs.splice(0);
}
