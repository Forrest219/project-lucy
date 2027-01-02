// REQ-0301 — read-only audit trace read worker.
//
// Message-driven so a single warm worker (capacity 1, 3 minute idle reclaim in
// the client) can serve consecutive jobs. Each job opens audit.db (and optional
// security.db) strictly read-only, runs the pure core, closes both DBs, and
// only then posts the outcome. No HMAC key, no SecurityStore write handle, no
// schema migrations.
import { register } from "tsx/esm/api";
register();

import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

const core = await import("./audit-inquiry-trace-query-core.ts");

async function runJob(job, requireClosed) {
  let auditDb;
  let securityDb;
  try {
    auditDb = new Database(job.auditDbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 4000
    });
    auditDb.pragma("busy_timeout = 4000");
    if (job.securityDbPath) {
      securityDb = new Database(job.securityDbPath, {
        readonly: true,
        fileMustExist: true,
        timeout: 4000
      });
      securityDb.pragma("busy_timeout = 4000");
    }
    const reader = core.createReadonlySecurityReader(securityDb);
    const liveOperationIds = new Set(Array.isArray(job.liveOperationIds) ? job.liveOperationIds : []);

    if (job.kind === "turns") {
      return core.runTraceTurnsQueryCore({
        database: auditDb,
        reader,
        filters: job.filters,
        watermark: job.watermark,
        fresh: job.fresh,
        freshSeed: job.freshSeed,
        liveOperationIds,
        asOfMs: job.asOfMs,
        asOfIso: job.asOfIso,
        writeHealthFailures: job.writeHealthFailures,
        inferredRebuild: job.inferredRebuild,
        limit: job.limit,
        offset: job.offset,
        token: job.token,
        maxRows: job.maxRows
      });
    }
    if (job.kind === "calls") {
      return core.runTraceCallsQueryCore({
        database: auditDb,
        reader,
        filters: job.filters,
        watermark: job.watermark,
        fresh: job.fresh,
        freshSeed: job.freshSeed,
        liveOperationIds,
        asOfMs: job.asOfMs,
        asOfIso: job.asOfIso,
        writeHealthFailures: job.writeHealthFailures,
        inferredRebuild: job.inferredRebuild,
        limit: job.limit,
        offset: job.offset,
        token: job.token,
        wantsStep: job.wantsStep === true,
        stepEventId: job.stepEventId ?? null,
        maxRows: job.maxRows,
        monitorSnapshot: job.monitorSnapshot
      });
    }
    if (job.kind === "facets") {
      return core.runTraceFacetsQueryCore({
        database: auditDb,
        reader,
        view: job.view,
        facet: job.facet,
        filters: job.filters,
        watermark: job.watermark,
        liveOperationIds,
        asOfMs: job.asOfMs,
        asOfIso: job.asOfIso,
        maxRows: job.maxRows
      });
    }
    throw new Error(`unknown audit trace read kind: ${String(job.kind)}`);
  } finally {
    let closeFailed = false;
    try { securityDb?.close(); } catch { closeFailed = true; }
    try { auditDb?.close(); } catch { closeFailed = true; }
    // On an uncertain close the client destroys the thread and keeps its
    // online recovery ticket until exit instead of reusing the thread.
    if (closeFailed && requireClosed) throw new Error("audit trace handle close failed");
  }
}

parentPort.on("message", async (message) => {
  const jobId = message?.jobId;
  try {
    const outcome = await runJob(message?.job, message?.requireClosed);
    parentPort.postMessage({ type: "outcome", jobId, outcome });
  } catch (error) {
    parentPort.postMessage({
      type: "error",
      jobId,
      error: {
        message: error instanceof Error ? error.message : String(error),
        ...(error && typeof error === "object" && "code" in error && error.code
          ? { code: String(error.code) }
          : {})
      }
    });
  }
});

parentPort.postMessage({ type: "ready" });
