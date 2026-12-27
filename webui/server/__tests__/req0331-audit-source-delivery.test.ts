import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditSourceDeliveryState, AuditSourceRecord } from "../proxy/audit-source-delivery";

let dir: string;
let dbPath: string;
let prevAuditDb: string | undefined;
let prevRoot: string | undefined;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function source(name: string, extra: Partial<AuditSourceRecord> = {}): AuditSourceRecord {
  return {
    connectionId: "mysql-aliyun",
    schemaName: "dataforai",
    sourceName: name,
    physicalTable: `dataforai.${name}`,
    extractionMethod: "field_ref",
    confidence: "high",
    ...extra
  };
}

function entry(overrides: Record<string, unknown> = {}) {
  return {
    ts: new Date().toISOString(),
    userId: "u-req0331",
    tool: "lucy_query",
    outcome: "ok" as const,
    durationMs: 1,
    requestId: "req",
    ...overrides
  };
}

async function waitForState(
  audit: typeof import("../proxy/audit"),
  accessLogId: number,
  predicate: (state: AuditSourceDeliveryState) => boolean,
  timeoutMs = 2500
): Promise<AuditSourceDeliveryState> {
  const startedAt = Date.now();
  let last: AuditSourceDeliveryState | null = null;
  while (Date.now() - startedAt < timeoutMs) {
    last = await audit.readAuditSourceDeliveryState(accessLogId);
    if (last && predicate(last)) return last;
    await sleep(10);
  }
  throw new Error(`source state wait timeout: id=${accessLogId} last=${JSON.stringify(last)}`);
}

async function readSources(accessLogId: number): Promise<Array<Record<string, unknown>>> {
  const audit = await import("../proxy/audit");
  const db = await audit.getAuditDatabase();
  return db
    .prepare("SELECT * FROM access_log_sources WHERE access_log_id = ? ORDER BY id ASC")
    .all(accessLogId) as Array<Record<string, unknown>>;
}

beforeEach(async () => {
  vi.resetModules();
  dir = await mkdtemp(path.join(os.tmpdir(), "lucy-req0331-sources-"));
  dbPath = path.join(dir, "audit.sqlite");
  prevAuditDb = process.env.LUCY_AUDIT_DB;
  prevRoot = process.env.KTX_PROJECT_ROOT;
  process.env.LUCY_AUDIT_DB = dbPath;
  process.env.KTX_PROJECT_ROOT = dir;
});

afterEach(async () => {
  try {
    const delivery = await import("../proxy/audit-source-delivery");
    delivery.setAuditSourceLedgerSeqResolverForTests(null);
  } catch { /* best effort */ }
  try {
    const reconcile = await import("../proxy/audit-reconcile");
    reconcile.setLedgerSeqResolver(null);
  } catch { /* best effort */ }
  try {
    const audit = await import("../proxy/audit");
    if (typeof audit.suspendAuditSourceDeliveryForTests === "function") {
      await audit.suspendAuditSourceDeliveryForTests();
    }
    if (typeof audit.closeAuditDb === "function") audit.closeAuditDb();
  } catch { /* best effort */ }
  if (prevAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = prevAuditDb;
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  await rm(dir, { recursive: true, force: true });
});

describe("REQ-0331 durable audit source delivery", () => {
  it("distinguishes pending, completed zero, parse failure, and legacy unknown states", async () => {
    const audit = await import("../proxy/audit");
    const delivery = await import("../proxy/audit-source-delivery");
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => {
      await sleep(150);
      return 21;
    });

    const pendingId = await audit.writeLog({
      ...entry({ requestId: "pending-1" }),
      sourceIntent: { kind: "resolved", sources: [source("orders")] }
    });
    const pendingState = await audit.readAuditSourceDeliveryState(pendingId);
    expect(pendingState).toMatchObject({
      status: "pending",
      expectedCount: 1,
      writtenCount: 0,
      hasExpectedPayload: true
    });
    expect(await readSources(pendingId)).toHaveLength(0);
    const completed = await waitForState(audit, pendingId, (state) => state.status === "completed");
    expect(completed).toMatchObject({
      status: "completed",
      expectedCount: 1,
      writtenCount: 1,
      errorCode: null,
      hasExpectedPayload: false
    });
    const rows = await readSources(pendingId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source_name: "orders", ledger_seq: 21 });

    const zeroId = await audit.writeLog({
      ...entry({ requestId: "zero-1" }),
      sourceIntent: { kind: "resolved", sources: [] }
    });
    expect(await audit.readAuditSourceDeliveryState(zeroId)).toMatchObject({
      status: "completed",
      expectedCount: 0,
      writtenCount: 0,
      errorCode: null,
      hasExpectedPayload: false
    });
    expect(await readSources(zeroId)).toHaveLength(0);

    const failedId = await audit.writeLog({
      ...entry({ requestId: "parse-failed-1" }),
      sourceIntent: { kind: "failed", errorCode: "source_parse_failed" }
    });
    expect(await audit.readAuditSourceDeliveryState(failedId)).toMatchObject({
      status: "failed",
      expectedCount: 0,
      writtenCount: 0,
      errorCode: "source_parse_failed",
      hasExpectedPayload: false
    });
    expect(await readSources(failedId)).toHaveLength(0);

    const legacyId = await audit.writeLog(entry({ requestId: "legacy-1" }));
    expect(await audit.readAuditSourceDeliveryState(legacyId)).toBeNull();
    const database = await audit.getAuditDatabase();
    const legacyRow = database
      .prepare("SELECT access_log_id FROM access_log_source_delivery WHERE access_log_id = ?")
      .get(legacyId);
    expect(legacyRow).toBeUndefined();
    const legacyMain = database
      .prepare("SELECT id FROM access_log WHERE id = ?")
      .get(legacyId);
    expect(legacyMain).toBeTruthy();
    const mainColumns = database
      .prepare("PRAGMA table_info(access_log)")
      .all() as Array<{ name: string }>;
    expect(mainColumns.map((column) => column.name)).not.toContain("source_state");
  });

  it("rolls back the main row when the same-transaction state write fails", async () => {
    const audit = await import("../proxy/audit");
    const database = await audit.getAuditDatabase();
    database.exec(`
      CREATE TRIGGER fail_source_state_insert
      BEFORE INSERT ON access_log_source_delivery
      WHEN NEW.source_state IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'injected_state_update_failure');
      END;
    `);
    try {
      await expect(audit.writeLog({
        ...entry({ requestId: "same-tx-abort" }),
        sourceIntent: { kind: "resolved", sources: [source("orders")] }
      })).rejects.toThrow(/injected_state_update_failure/);
      const row = database
        .prepare("SELECT id FROM access_log WHERE request_id = ?")
        .get("same-tx-abort");
      expect(row).toBeUndefined();
      const stateRow = database
        .prepare(
          `SELECT 1 AS found FROM access_log_source_delivery
            WHERE access_log_id IN (SELECT id FROM access_log WHERE request_id = ?)`
        )
        .get("same-tx-abort");
      expect(stateRow).toBeUndefined();
    } finally {
      database.exec("DROP TRIGGER fail_source_state_insert");
    }
  });

  it("commits main row and source intent together on the projection worker thread without blocking the event loop", async () => {
    const audit = await import("../proxy/audit");
    const delivery = await import("../proxy/audit-source-delivery");
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => {
      await sleep(200);
      return 41;
    });
    await audit.getAuditDatabase();
    const observer = new Database(dbPath);
    observer.exec("BEGIN IMMEDIATE");
    let released = false;
    const timer = setTimeout(() => {
      observer.exec("ROLLBACK");
      released = true;
    }, 120);
    try {
      const pending = audit.writeLog({
        ...entry({ requestId: "worker-thread-1", operationId: "op-worker-thread-1" }),
        sourceIntent: { kind: "resolved", sources: [source("orders")] }
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(released).toBe(false);
      expect(
        observer.prepare("SELECT id FROM access_log WHERE operation_id = ?").get("op-worker-thread-1")
      ).toBeUndefined();
      const id = await pending;
      expect(released).toBe(true);
      expect(
        observer.prepare("SELECT id FROM access_log WHERE operation_id = ?").get("op-worker-thread-1")
      ).toEqual({ id });
      expect(
        observer
          .prepare("SELECT source_state, source_expected_count FROM access_log_source_delivery WHERE access_log_id = ?")
          .get(id)
      ).toEqual({ source_state: "pending", source_expected_count: 1 });
      const completed = await waitForState(audit, id, (state) => state.status === "completed");
      expect(completed).toMatchObject({ status: "completed", expectedCount: 1, writtenCount: 1 });
      const rows = await readSources(id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ source_name: "orders", ledger_seq: 41 });
      expect(
        observer.prepare("SELECT COUNT(*) AS c FROM access_trace_span WHERE access_log_id = ?").get(id)
      ).toEqual({ c: 0 });
    } finally {
      clearTimeout(timer);
      try {
        if (observer.inTransaction) observer.exec("ROLLBACK");
      } catch { /* best effort */ }
      observer.close();
    }
  });

  it("bounds expected sources to 256 rows and 128 KiB without truncating", async () => {
    const audit = await import("../proxy/audit");
    const overCount = Array.from({ length: 257 }, (_, index) => source(`s${index}`));
    const overCountId = await audit.writeLog({
      ...entry({ requestId: "oversized-count" }),
      sourceIntent: { kind: "resolved", sources: overCount }
    });
    expect(await audit.readAuditSourceDeliveryState(overCountId)).toMatchObject({
      status: "failed",
      expectedCount: 0,
      writtenCount: 0,
      errorCode: "source_payload_oversized",
      hasExpectedPayload: false
    });
    expect(await readSources(overCountId)).toHaveLength(0);

    const overBytesId = await audit.writeLog({
      ...entry({ requestId: "oversized-bytes" }),
      sourceIntent: {
        kind: "resolved",
        sources: [source("huge", { physicalTable: "t".repeat(140 * 1024) })]
      }
    });
    expect(await audit.readAuditSourceDeliveryState(overBytesId)).toMatchObject({
      status: "failed",
      errorCode: "source_payload_oversized",
      hasExpectedPayload: false
    });

    const delivery = await import("../proxy/audit-source-delivery");
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => {
      await sleep(60);
      return 7;
    });
    const maxSources = Array.from({ length: 256 }, (_, index) => source(`bounded-${index}`));
    const boundedId = await audit.writeLog({
      ...entry({ requestId: "bounded-256" }),
      sourceIntent: { kind: "resolved", sources: maxSources }
    });
    expect(await audit.readAuditSourceDeliveryState(boundedId)).toMatchObject({
      status: "pending",
      expectedCount: 256,
      hasExpectedPayload: true
    });
    const done = await waitForState(audit, boundedId, (state) => state.status === "completed");
    expect(done).toMatchObject({ expectedCount: 256, writtenCount: 256, hasExpectedPayload: false });
    expect(await readSources(boundedId)).toHaveLength(256);
  });

  it("writes source rows with their own ledger_seq and keeps late sources out of earlier as-of snapshots", async () => {
    const audit = await import("../proxy/audit");
    const delivery = await import("../proxy/audit-source-delivery");
    const reconcile = await import("../proxy/audit-reconcile");
    reconcile.setLedgerSeqResolver(async () => 10);
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => {
      await sleep(420);
      return 20;
    });
    const startedAt = Date.now();
    const id = await audit.writeLog({
      ...entry({ requestId: "late-source-1" }),
      sourceIntent: { kind: "resolved", sources: [source("orders")] }
    });
    const database = await audit.getAuditDatabase();
    const main = database
      .prepare("SELECT ledger_seq FROM access_log WHERE id = ?")
      .get(id) as { ledger_seq: number | null };
    expect(main.ledger_seq).toBe(10);
    expect(await audit.readAuditSourceDeliveryState(id)).toMatchObject({
      status: "pending",
      expectedCount: 1,
      hasExpectedPayload: true
    });
    const completed = await waitForState(audit, id, (state) => state.status === "completed");
    expect(completed.status).toBe("completed");
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(300);
    const rows = await readSources(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ledger_seq).toBe(20);
    const countAt15 = database
      .prepare("SELECT COUNT(*) AS c FROM access_log_sources WHERE access_log_id = ? AND ledger_seq <= ?")
      .get(id, 15) as { c: number };
    const countAt20 = database
      .prepare("SELECT COUNT(*) AS c FROM access_log_sources WHERE access_log_id = ? AND ledger_seq <= ?")
      .get(id, 20) as { c: number };
    expect(countAt15.c).toBe(0);
    expect(countAt20.c).toBe(1);
  });

  it("injected source write failure keeps the main row, rolls back partial sets, and recovers after restart", async () => {
    const audit = await import("../proxy/audit");
    const database = await audit.getAuditDatabase();
    database.exec(`
      CREATE TRIGGER fail_source_insert
      BEFORE INSERT ON access_log_sources
      BEGIN
        SELECT RAISE(ABORT, 'injected_source_write_failure');
      END;
    `);
    const id = await audit.writeLog({
      ...entry({ requestId: "injected-1", operationId: "op-injected-1" }),
      sourceIntent: { kind: "resolved", sources: [source("orders"), source("people")] }
    });
    const failed = await waitForState(audit, id, (state) => state.status === "failed");
    expect(failed).toMatchObject({
      status: "failed",
      expectedCount: 2,
      writtenCount: 0,
      errorCode: "source_write_failed",
      hasExpectedPayload: true
    });
    expect(failed.attemptCount).toBeGreaterThanOrEqual(3);
    expect(await readSources(id)).toHaveLength(0);
    const main = database
      .prepare("SELECT outcome FROM access_log WHERE id = ?")
      .get(id) as { outcome: string };
    expect(main).toEqual({ outcome: "ok" });
    const deliveryRow = database
      .prepare("SELECT source_state FROM access_log_source_delivery WHERE access_log_id = ?")
      .get(id) as { source_state: string };
    expect(deliveryRow).toEqual({ source_state: "failed" });

    database.exec("DROP TRIGGER fail_source_insert");
    await audit.suspendAuditSourceDeliveryForTests();
    audit.closeAuditDb();
    await audit.openProxyAuditDb();
    const reopenedDb = await audit.getAuditDatabase();
    const recovered = await waitForState(audit, id, (state) => state.status === "completed");
    expect(recovered).toMatchObject({
      status: "completed",
      expectedCount: 2,
      writtenCount: 2,
      errorCode: null,
      hasExpectedPayload: false
    });
    const rows = await readSources(id);
    expect(rows.map((row) => row.source_name).sort()).toEqual(["orders", "people"]);

    const replayedId = await audit.writeLog({
      ...entry({ requestId: "injected-replay", operationId: "op-injected-1" }),
      sourceIntent: { kind: "resolved", sources: [] }
    });
    expect(replayedId).toBe(id);
    expect(await readSources(id)).toHaveLength(2);
    expect(await audit.readAuditSourceDeliveryState(id)).toMatchObject({
      status: "completed",
      expectedCount: 2,
      writtenCount: 2
    });
    const rowCount = reopenedDb
      .prepare("SELECT COUNT(*) AS c FROM access_log WHERE operation_id = ?")
      .get("op-injected-1") as { c: number };
    expect(rowCount.c).toBe(1);

    await audit.suspendAuditSourceDeliveryForTests();
    audit.closeAuditDb();
    await audit.openProxyAuditDb();
    await sleep(80);
    expect(await readSources(id)).toHaveLength(2);
  });

  it("recovers pending source delivery on restart without any new request", async () => {
    const audit = await import("../proxy/audit");
    const id = await audit.writeLog({
      ...entry({ requestId: "pending-restart-1" }),
      sourceIntent: { kind: "resolved", sources: [source("orders")] }
    });
    await audit.suspendAuditSourceDeliveryForTests();
    expect(await audit.readAuditSourceDeliveryState(id)).toMatchObject({
      status: "pending",
      expectedCount: 1,
      hasExpectedPayload: true
    });
    expect(await readSources(id)).toHaveLength(0);
    audit.closeAuditDb();

    const raw = new Database(dbPath, { readonly: true });
    try {
      const persisted = raw
        .prepare(
          "SELECT source_state, source_expected_count FROM access_log_source_delivery WHERE access_log_id = ?"
        )
        .get(id) as { source_state: string; source_expected_count: number };
      expect(persisted).toEqual({ source_state: "pending", source_expected_count: 1 });
    } finally {
      raw.close();
    }

    await audit.openProxyAuditDb();
    const completed = await waitForState(audit, id, (state) => state.status === "completed");
    expect(completed).toMatchObject({
      status: "completed",
      expectedCount: 1,
      writtenCount: 1,
      errorCode: null,
      hasExpectedPayload: false
    });
    expect(await readSources(id)).toHaveLength(1);
  });

  it("isolates an in-flight delivery when the database closes and is reopened on another file", async () => {
    const audit = await import("../proxy/audit");
    const delivery = await import("../proxy/audit-source-delivery");
    let resolverEntered = false;
    let releaseResolver!: () => void;
    const resolverGate = new Promise<void>((resolve) => { releaseResolver = resolve; });
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => {
      resolverEntered = true;
      await resolverGate;
      return 99;
    });
    const id = await audit.writeLog({
      ...entry({ requestId: "stale-1" }),
      sourceIntent: { kind: "resolved", sources: [source("orders")] }
    });
    const waitStarted = Date.now();
    while (!resolverEntered && Date.now() - waitStarted < 1000) await sleep(5);
    expect(resolverEntered).toBe(true);
    const oldPath = dbPath;
    audit.closeAuditDb();
    delivery.setAuditSourceLedgerSeqResolverForTests(null);
    process.env.LUCY_AUDIT_DB = path.join(dir, "second.sqlite");
    await audit.openProxyAuditDb();
    releaseResolver();
    await sleep(80);
    const oldDb = new Database(oldPath, { readonly: true });
    try {
      const oldState = oldDb
        .prepare("SELECT source_state FROM access_log_source_delivery WHERE access_log_id = ?")
        .get(id) as { source_state: string };
      const oldSources = oldDb
        .prepare("SELECT COUNT(*) AS c FROM access_log_sources WHERE access_log_id = ?")
        .get(id) as { c: number };
      expect(oldState.source_state).toBe("pending");
      expect(oldSources.c).toBe(0);
    } finally {
      oldDb.close();
    }
    const newDb = await audit.getAuditDatabase();
    const newRows = newDb.prepare("SELECT COUNT(*) AS c FROM access_log").get() as { c: number };
    expect(newRows.c).toBe(0);
  });

  it("prevents manual source writes from racing a managed row while legacy rows remain writable", async () => {
    const audit = await import("../proxy/audit");
    const managedId = await audit.writeLog({
      ...entry({ requestId: "managed-manual-1" }),
      sourceIntent: { kind: "resolved", sources: [] }
    });
    await audit.writeAccessLogSources(
      managedId,
      new Date().toISOString(),
      "u-req0331",
      "lucy_query",
      [source("manual")]
    );
    expect(await readSources(managedId)).toHaveLength(0);

    const legacyId = await audit.writeLog(entry({ requestId: "legacy-manual-1" }));
    await audit.writeAccessLogSources(
      legacyId,
      new Date().toISOString(),
      "u-req0331",
      "lucy_query",
      [source("manual")]
    );
    expect(await readSources(legacyId)).toHaveLength(1);
  });

  it("deduplicates identical expected sources before persisting state and rows", async () => {
    const audit = await import("../proxy/audit");
    const delivery = await import("../proxy/audit-source-delivery");
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => 33);
    const id = await audit.writeLog({
      ...entry({ requestId: "dedup-1" }),
      sourceIntent: { kind: "resolved", sources: [source("orders"), source("orders")] }
    });
    expect(await audit.readAuditSourceDeliveryState(id)).toMatchObject({
      status: "pending",
      expectedCount: 1,
      writtenCount: 0,
      hasExpectedPayload: true
    });
    const done = await waitForState(audit, id, (state) => state.status === "completed");
    expect(done).toMatchObject({
      status: "completed",
      expectedCount: 1,
      writtenCount: 1,
      errorCode: null,
      hasExpectedPayload: false
    });
    const rows = await readSources(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source_name: "orders", ledger_seq: 33 });
  });

  it("does not mis-complete when source INSERT is silently ignored by RAISE(IGNORE)", async () => {
    const audit = await import("../proxy/audit");
    const database = await audit.getAuditDatabase();
    database.exec(`
      CREATE TRIGGER ignore_source_insert
      BEFORE INSERT ON access_log_sources
      BEGIN
        SELECT RAISE(IGNORE);
      END;
    `);
    try {
      const id = await audit.writeLog({
        ...entry({ requestId: "ignore-1" }),
        sourceIntent: { kind: "resolved", sources: [source("orders")] }
      });
      const failed = await waitForState(audit, id, (state) => state.status === "failed");
      expect(failed).toMatchObject({
        status: "failed",
        expectedCount: 1,
        writtenCount: 0,
        errorCode: "source_write_failed",
        hasExpectedPayload: true
      });
      expect(await readSources(id)).toHaveLength(0);
      const deliveryRow = database
        .prepare(
          "SELECT source_state, source_written_count FROM access_log_source_delivery WHERE access_log_id = ?"
        )
        .get(id) as { source_state: string; source_written_count: number };
      expect(deliveryRow).toEqual({ source_state: "failed", source_written_count: 0 });
    } finally {
      database.exec("DROP TRIGGER ignore_source_insert");
    }
  });

  it("circuit-opens after 3 unpersisted failures without leaking raw error text, then recovers after restart", async () => {
    const audit = await import("../proxy/audit");
    const database = await audit.getAuditDatabase();
    const sensitiveMarker = "FAKE_SENSITIVE_MARKER_REQ0331_DO_NOT_LOG";
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      database.exec(`
        CREATE TRIGGER fail_sensitive_source_insert
        BEFORE INSERT ON access_log_sources
        BEGIN
          SELECT RAISE(ABORT, '${sensitiveMarker}');
        END;
        CREATE TRIGGER fail_sensitive_state_update
        BEFORE UPDATE ON access_log_source_delivery
        BEGIN
          SELECT RAISE(ABORT, '${sensitiveMarker}');
        END;
      `);
      const id = await audit.writeLog({
        ...entry({ requestId: "sensitive-failure-1" }),
        sourceIntent: { kind: "resolved", sources: [source("orders")] }
      });

      const startedAt = Date.now();
      const circuitLog = () =>
        errorSpy.mock.calls.find((call) => String(call[0]).includes("circuit opened"));
      while (!circuitLog() && Date.now() - startedAt < 2500) await sleep(10);
      expect(circuitLog()).toBeTruthy();
      expect(circuitLog()?.[1]).toMatchObject({
        errorCode: "source_delivery_circuit_open",
        consecutiveFailures: 3
      });

      const deliveryFailureLogs = errorSpy.mock.calls.filter(
        (call) => call[0] === "[lucy-proxy] audit source delivery failed"
      );
      const stateUpdateFailureLogs = errorSpy.mock.calls.filter(
        (call) => call[0] === "[lucy-proxy] failed to record audit source delivery failure"
      );
      expect(deliveryFailureLogs).toHaveLength(3);
      expect(stateUpdateFailureLogs).toHaveLength(3);
      const serializedLogs = errorSpy.mock.calls
        .map((call) => call.map((argument) => (typeof argument === "string" ? argument : JSON.stringify(argument))).join(" "))
        .join("\n");
      expect(serializedLogs).not.toContain(sensitiveMarker);

      // Circuit is open: no further attempts and the state row must stay pending (not mis-completed).
      await sleep(300);
      expect(
        errorSpy.mock.calls.filter((call) => call[0] === "[lucy-proxy] audit source delivery failed")
      ).toHaveLength(3);
      expect(await audit.readAuditSourceDeliveryState(id)).toMatchObject({
        status: "pending",
        expectedCount: 1,
        writtenCount: 0,
        errorCode: null,
        attemptCount: 0,
        hasExpectedPayload: true
      });
      expect(await readSources(id)).toHaveLength(0);

      database.exec("DROP TRIGGER fail_sensitive_source_insert; DROP TRIGGER fail_sensitive_state_update;");
      await audit.suspendAuditSourceDeliveryForTests();
      audit.closeAuditDb();
      await audit.openProxyAuditDb();
      const recovered = await waitForState(audit, id, (state) => state.status === "completed");
      expect(recovered).toMatchObject({
        status: "completed",
        expectedCount: 1,
        writtenCount: 1,
        errorCode: null,
        hasExpectedPayload: false
      });
      expect(await readSources(id)).toHaveLength(1);
    } finally {
      errorSpy.mockRestore();
      try {
        database.exec("DROP TRIGGER IF EXISTS fail_sensitive_source_insert; DROP TRIGGER IF EXISTS fail_sensitive_state_update;");
      } catch { /* database may already be closed/replaced */ }
    }
  });

  it("defers pending delivery under real write-lock contention without consuming attempts and recovers after release", async () => {
    const audit = await import("../proxy/audit");
    const delivery = await import("../proxy/audit-source-delivery");
    const database = await audit.getAuditDatabase();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let resolverEntered = false;
    let releaseResolver!: () => void;
    const resolverGate = new Promise<void>((resolve) => { releaseResolver = resolve; });
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => {
      resolverEntered = true;
      await resolverGate;
      return 61;
    });
    const id = await audit.writeLog({
      ...entry({ requestId: "busy-contention-1" }),
      sourceIntent: { kind: "resolved", sources: [source("orders")] }
    });
    const gateWaitStarted = Date.now();
    while (!resolverEntered && Date.now() - gateWaitStarted < 1500) await sleep(5);
    expect(resolverEntered).toBe(true);

    const observer = new Database(dbPath);
    let releasedAt = 0;
    let releaseTimer: NodeJS.Timeout | null = null;
    let midCheckTimer: NodeJS.Timeout | null = null;
    let midLockRow: {
      source_state: string;
      source_attempt_count: number;
      source_error_code: string | null;
      source_written_count: number;
    } | null = null;
    try {
      observer.exec("BEGIN IMMEDIATE");
      const resumeAt = Date.now();
      releaseResolver();
      midCheckTimer = setTimeout(() => {
        midLockRow = database
          .prepare(
            `SELECT source_state, source_attempt_count, source_error_code, source_written_count
               FROM access_log_source_delivery WHERE access_log_id = ?`
          )
          .get(id) as {
            source_state: string;
            source_attempt_count: number;
            source_error_code: string | null;
            source_written_count: number;
          };
      }, 120);
      releaseTimer = setTimeout(() => {
        observer.exec("ROLLBACK");
        releasedAt = Date.now();
      }, 320);
      const waitStarted = Date.now();
      while (releasedAt === 0 && Date.now() - waitStarted < 1500) await sleep(10);
      expect(releasedAt).toBeGreaterThan(0);
      // The lock-releasing timer must run while the write lock is held: the
      // delivery transaction fails fast on SQLITE_BUSY instead of blocking the
      // event loop for the global busy_timeout.
      expect(releasedAt - resumeAt).toBeLessThan(1300);
      expect(midLockRow).toEqual({
        source_state: "pending",
        source_attempt_count: 0,
        source_error_code: null,
        source_written_count: 0
      });
      const completed = await waitForState(audit, id, (state) => state.status === "completed", 4000);
      expect(completed).toMatchObject({
        status: "completed",
        expectedCount: 1,
        writtenCount: 1,
        errorCode: null,
        attemptCount: 0,
        hasExpectedPayload: false
      });
      const rows = await readSources(id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ source_name: "orders", ledger_seq: 61 });
      const serializedLogs = errorSpy.mock.calls
        .map((call) => call.map((argument) => (typeof argument === "string" ? argument : JSON.stringify(argument))).join(" "))
        .join("\n");
      expect(serializedLogs).not.toContain("audit source delivery failed");
      expect(serializedLogs).not.toContain("circuit opened");
    } finally {
      if (midCheckTimer) clearTimeout(midCheckTimer);
      if (releaseTimer) clearTimeout(releaseTimer);
      try {
        if (observer.inTransaction) observer.exec("ROLLBACK");
      } catch { /* best effort */ }
      observer.close();
      errorSpy.mockRestore();
    }
  });

  it("restores the connection busy_timeout after a fast-fail immediate transaction under lock contention", async () => {
    const audit = await import("../proxy/audit");
    const delivery = await import("../proxy/audit-source-delivery");
    const database = await audit.getAuditDatabase();
    const originalTimeout = Number(database.pragma("busy_timeout", { simple: true }));
    database.pragma("busy_timeout = 1234");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let resolverEntered = false;
    let releaseResolver!: () => void;
    const resolverGate = new Promise<void>((resolve) => { releaseResolver = resolve; });
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => {
      resolverEntered = true;
      await resolverGate;
      return 62;
    });
    const id = await audit.writeLog({
      ...entry({ requestId: "busy-timeout-restore-1" }),
      sourceIntent: { kind: "resolved", sources: [source("orders")] }
    });
    const gateWaitStarted = Date.now();
    while (!resolverEntered && Date.now() - gateWaitStarted < 1500) await sleep(5);
    expect(resolverEntered).toBe(true);

    const observer = new Database(dbPath);
    try {
      observer.exec("BEGIN IMMEDIATE");
      const resumeAt = Date.now();
      releaseResolver();
      await sleep(100);
      // Fast-fail under the held write lock: the configured timeout is restored
      // immediately after the synchronous immediate transaction throws.
      expect(Date.now() - resumeAt).toBeLessThan(900);
      expect(Number(database.pragma("busy_timeout", { simple: true }))).toBe(1234);
      const pending = database
        .prepare(
          "SELECT source_state, source_attempt_count, source_error_code FROM access_log_source_delivery WHERE access_log_id = ?"
        )
        .get(id) as {
          source_state: string;
          source_attempt_count: number;
          source_error_code: string | null;
        };
      expect(pending).toEqual({
        source_state: "pending",
        source_attempt_count: 0,
        source_error_code: null
      });
      observer.exec("ROLLBACK");
      const completed = await waitForState(audit, id, (state) => state.status === "completed", 3000);
      expect(completed).toMatchObject({ status: "completed", expectedCount: 1, writtenCount: 1 });
      expect(Number(database.pragma("busy_timeout", { simple: true }))).toBe(1234);
    } finally {
      try {
        if (observer.inTransaction) observer.exec("ROLLBACK");
      } catch { /* best effort */ }
      observer.close();
      database.pragma(`busy_timeout = ${originalTimeout}`);
      errorSpy.mockRestore();
    }
  });
});
