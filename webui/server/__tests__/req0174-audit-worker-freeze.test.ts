import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beginRecoveryWrite, FREEZE_DATABASE } from "../recovery/write-freeze.js";
import { runAuditSummaryInWorker } from "../admin/audit-summary-worker-client.js";
import { resetAuditTraceReadWorkerForTests, spawnAuditTraceReadWorker } from "../admin/audit-trace-read-worker-client.js";
import { closeAgentStatisticsWorkers, readAgentStatisticsInWorker } from "../admin/agent-statistics-display.js";
import { ensureAuditTraceIndexes } from "../admin/audit-index-maintenance.js";

// Keep SQLite coordination real. Deliberately separate a termination request,
// the caller's timeout and the actual exit event.
class ControlledWorker extends EventEmitter {
  posted: Array<{ id?: number; jobId?: string; closeAfterRead?: boolean }> = [];
  requested = false;
  constructor(readonly filename: URL) { super(); workers.push(this); }
  unref() {}
  postMessage(data: ControlledWorker["posted"][number]) { this.posted.push(data); }
  terminate() {
    this.requested = true;
    return this.exited ? Promise.resolve(0) : new Promise<number>(resolve => this.once("exit", resolve));
  }
  exited = false;
  stop() {
    if (!this.exited) {
      this.exited = true;
      this.emit("exit", 0);
    }
  }
}
const workers: ControlledWorker[] = [];
vi.mock("node:worker_threads", async (load) => ({
  ...await load<typeof import("node:worker_threads")>(),
  get Worker() { return ControlledWorker; }
}));

let root: string;
let db: Database.Database;
let audit: Database.Database;
function tickets() {
  return db.prepare("SELECT role FROM recovery_writes ORDER BY role").pluck().all();
}
function freeze() {
  db.prepare("INSERT INTO freeze VALUES (1, 'capture', ?)").run(Date.now() + 30000);
}
const summary = () => ({ dbPath: audit.name, sumSql: "SELECT 1", groupBySql: "SELECT 1", params: {} });
const stats = () => ({ projectRoot: root, dbPath: audit.name, key: "a", users: [], range: "7d" as const, refresh: true });
const trace = () => ({
  auditDbPath: audit.name, securityDbPath: null, kind: "calls" as const, view: "calls" as const,
  filters: { since: null, until: null, accessClass: "all" as const },
  watermark: {
    maxCallId: 0, maxInquiryNo: 0, maxAuthFailureId: 0, maxLedgerSeq: 0, sopCursor: 0,
    asOfNow: "now", liveReadSeq: 1, membershipGeneration: 0, bootId: "b", issuedAt: "now", expiresAt: "later"
  },
  fresh: false, liveOperationIds: [], asOfMs: Date.now(), asOfIso: "now", writeHealthFailures: 0,
  inferredRebuild: null, token: ""
});

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-audit-worker-freeze-"));
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_RECOVERY_ONLINE", "1");
  vi.stubEnv("LUCY_SPLIT_READONLY_TEST", "1"); // no speculative stats reads
  const init = await beginRecoveryWrite(root, "audit-read");
  init!();
  db = new Database(path.join(root, FREEZE_DATABASE));
  audit = new Database(path.join(root, "audit.sqlite"));
});
afterEach(async () => {
  for (const worker of workers) worker.stop();
  await closeAgentStatisticsWorkers();
  await resetAuditTraceReadWorkerForTests();
  workers.length = 0;
  audit.close();
  db.close();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("rejects frozen reads before posting and retries stats on the existing warm slot", async () => {
  freeze();
  await expect(runAuditSummaryInWorker(summary(), 1000)).rejects.toMatchObject({ code: "WORKLOAD_CAPACITY_BUSY" });
  const blocked = spawnAuditTraceReadWorker(trace());
  await expect(blocked.result).rejects.toMatchObject({ code: "AUDIT_TRACE_READ_OVERLOADED" });
  await blocked.settled();
  expect(workers).toHaveLength(0);
  await expect(readAgentStatisticsInWorker(stats())).rejects.toThrow("unavailable");
  expect(workers[0]!.posted).toHaveLength(0);
  expect(tickets()).toEqual([]);
  db.exec("DELETE FROM freeze");
  const read = readAgentStatisticsInWorker(stats());
  await vi.waitFor(() => expect(workers[0]!.posted).toHaveLength(1));
  expect(tickets()).toEqual(["audit-read"]);
  const { id, closeAfterRead } = workers[0]!.posted[0]!;
  expect(closeAfterRead).toBe(true);
  workers[0]!.emit("message", { id, result: { asOf: "expired", stats: [] } });
  await read;
  expect(tickets()).toEqual([]);
});

it("holds the summary ticket after caller timeout until the worker exits", async () => {
  const result = runAuditSummaryInWorker(summary(), 5);
  await expect(result).rejects.toMatchObject({ code: "AUDIT_SUMMARY_TIMEOUT" });
  expect(workers[0]!.requested).toBe(true);
  expect(tickets()).toEqual(["audit-read"]);
  workers[0]!.stop();
  expect(tickets()).toEqual([]);
});

it("releases warm trace only after a reply and an aborted trace only after exit", async () => {
  const first = spawnAuditTraceReadWorker(trace());
  await vi.waitFor(() => expect(workers[0]?.posted).toHaveLength(1));
  const worker = workers[0]!;
  expect(tickets()).toEqual(["audit-read"]);
  worker.emit("message", { type: "outcome", jobId: worker.posted[0]!.jobId, outcome: { kind: "ok" } });
  await first.result;
  expect(tickets()).toEqual([]);
  const abort = new AbortController();
  const next = spawnAuditTraceReadWorker(trace(), { signal: abort.signal });
  await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
  abort.abort();
  await expect(next.result).rejects.toMatchObject({ code: "HEAVY_WORK_ABORTED" });
  expect(tickets()).toEqual(["audit-read"]);
  worker.stop();
  await next.settled();
  expect(tickets()).toEqual([]);
});

it("keeps the audit ticket when the trace thread cannot confirm handle closure", async () => {
  const handle = spawnAuditTraceReadWorker(trace());
  await vi.waitFor(() => expect(workers[0]?.posted).toHaveLength(1));
  const worker = workers[0]!;
  expect(worker.posted[0]).toMatchObject({ requireClosed: true });
  worker.emit("message", { type: "error", jobId: worker.posted[0]!.jobId, error: { message: "close failed" } });
  await expect(handle.result).rejects.toThrow("close failed");
  expect(tickets()).toEqual(["audit-read"]);
  worker.stop();
  await handle.settled();
  expect(tickets()).toEqual([]);
});

it("does not retire a running stats read at shutdown until exit", async () => {
  const read = readAgentStatisticsInWorker(stats());
  await vi.waitFor(() => expect(workers[0]?.posted).toHaveLength(1));
  const closed = closeAgentStatisticsWorkers();
  await expect(read).rejects.toThrow("closed");
  expect(tickets()).toEqual(["audit-read"]);
  workers[0]!.stop();
  await closed;
  expect(tickets()).toEqual([]);
});

it("defers and deduplicates large index builds, then holds past the result message", async () => {
  audit.exec(`CREATE TABLE access_log (id INTEGER PRIMARY KEY);
    WITH RECURSIVE r(i) AS (VALUES (1) UNION ALL SELECT i+1 FROM r WHERE i<50001)
    INSERT INTO access_log SELECT i FROM r;`);
  freeze();
  ensureAuditTraceIndexes(audit);
  ensureAuditTraceIndexes(audit);
  await new Promise(resolve => setTimeout(resolve, 120));
  expect(workers).toHaveLength(0);
  expect(tickets()).toEqual([]);
  db.exec("DELETE FROM freeze");
  await vi.waitFor(() => expect(workers).toHaveLength(1), { timeout: 4000 });
  const worker = workers[0]!;
  expect(worker.filename.pathname).toContain("audit-index-maintenance-worker");
  worker.emit("message", { ok: true });
  expect(tickets()).toEqual(["audit-index"]);
  worker.stop();
  expect(tickets()).toEqual([]);
});

it("does not consult the coordinator when online recovery is disabled", async () => {
  freeze();
  vi.stubEnv("LUCY_RECOVERY_ONLINE", "0");
  const result = runAuditSummaryInWorker(summary(), 1000);
  expect(workers).toHaveLength(1);
  expect(tickets()).toEqual([]);
  workers[0]!.emit("message", { result: { total: 2 } });
  await expect(result).resolves.toEqual({ total: 2 });
});
