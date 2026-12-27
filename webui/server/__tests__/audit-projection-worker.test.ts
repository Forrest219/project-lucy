import Database from "better-sqlite3";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closeAuditDb, writeLog, type AccessLogEntry } from "../proxy/audit.js";
import { closeRebuildWriteWorker } from "../proxy/audit-rebuild-write.js";

let root: string;
let observer: Database.Database;
const entry = (operationId: string): AccessLogEntry => ({
  operationId, ts: new Date().toISOString(), userId: "test", tool: "data_query_run",
  requestId: operationId, durationMs: 1, outcome: "ok", ledgerSeq: 0,
  spans: [{
    spanId: operationId, traceId: operationId, parentSpanId: null, seq: 1,
    stage: "admission", status: "ok", startedAtMs: 0, durationMs: 1,
    reasonCode: null, reasonParam: null, errorCategory: null, attrsJson: null,
    derivationVersion: "v2p5-2"
  }]
});

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "projection-"));
  const file = path.join(root, "audit.sqlite");
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_AUDIT_DB", file);
  await writeLog(entry("seed"));
  observer = new Database(file);
});
afterEach(async () => {
  observer?.close();
  await closeRebuildWriteWorker();
  await closeAuditDb();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("does not block the event loop on a contended writer and acknowledges only committed spans", async () => {
  observer.exec("BEGIN IMMEDIATE");
  const read = observer.prepare("SELECT id FROM access_log WHERE operation_id='pending'");
  let released = false;
  const timer = setTimeout(() => {
    observer.exec("ROLLBACK");
    released = true;
  }, 100);
  try {
    const pending = writeLog(entry("pending"));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(read.get()).toBeUndefined();
    const id = await pending;
    expect(released).toBe(true);
    expect(read.get()).toEqual({ id });
    expect(observer.prepare("SELECT access_log_id FROM access_trace_span WHERE trace_id='pending'").all())
      .toEqual([{ access_log_id: id }]);
  } finally {
    clearTimeout(timer);
    if (observer.inTransaction) observer.exec("ROLLBACK");
  }
});

it("deduplicates raced ingress rows and spans and rolls back a rejected span", async () => {
  const ids = await Promise.all([writeLog(entry("same")), writeLog(entry("same"))]);
  expect(ids[0]).toBe(ids[1]);
  expect(observer.prepare("SELECT access_log_id FROM access_trace_span WHERE trace_id='same'").all())
    .toEqual([{ access_log_id: ids[0] }]);
  await expect(writeLog({ ...entry("bad"), spans: entry("same").spans })).rejects.toMatchObject({
    code: expect.stringContaining("SQLITE_CONSTRAINT")
  });
  expect(observer.prepare("SELECT id FROM access_log WHERE operation_id='bad'").get()).toBeUndefined();
  expect(await writeLog(entry("bad"))).toBeGreaterThan(ids[0]!);
});

it.each([false, true])("refuses an online file replacement, including replay (reopen worker %s)", async (reopen) => {
  const file = path.join(root, "audit.sqlite");
  if (reopen) {
    await closeRebuildWriteWorker();
    // Rebuild teardown closes the shared audit writer. Reattach to the live
    // file first so replacement is still observed on an open handle.
    expect(await writeLog(entry("reattach"))).toBe(2);
  }
  await rename(file, file + ".saved");
  try {
    await writeFile(file, "");
    await expect(writeLog(entry("seed"))).rejects.toMatchObject({ code: "audit_replaced_before_replay" });
    await expect(writeLog(entry("other"))).rejects.toMatchObject({ code: "audit_replaced_before_write" });
    expect(observer.prepare("SELECT COUNT(*) AS n FROM access_log").get()).toEqual({ n: reopen ? 2 : 1 });
  } finally {
    await rename(file + ".saved", file);
  }
  expect(await writeLog(entry("other"))).toBe(reopen ? 3 : 2);
});
