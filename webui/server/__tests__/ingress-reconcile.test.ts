import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import {
  INGRESS_RECONCILE_WINDOW_MS,
  INGRESS_SETTLE_GRACE_MS,
  ensureIngressReconcileSchema,
  ingressReconcileWindowStart,
  insertReconstructedIngressRow,
  readIngressLedgerWindow,
  readIngressReconcileWindow,
  reconcileIngressWindow,
  resolveIngressDeliveryTerminal,
  runIngressReconcileWindow,
  type IngressAccessProjectionRow,
  type IngressLedgerRecord,
  type SecurityOperationProjectionRow
} from "../proxy/ingress-reconcile.js";
import { AUDIT_PROJECTOR_NAME } from "../security/projector.js";
import { openSecurityStore } from "../security/store.js";
import type { SecurityEvent } from "../security/types.js";
import {
  configureAuditTestFaultsForTests,
  consumeProjectionWriteFailure,
  consumeTerminalWriteFailure,
  hitAuditTestStopPoint,
  projectionSchedulerPaused,
  resetAuditTestFaultsForTests
} from "../proxy/audit-test-faults.js";
import {
  failAuditWrite,
  noteAuditWriteFailure,
  readAuditWriteHealth,
  resetAuditWriteHealthForTests
} from "../proxy/audit-write-health.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const BASE = Date.UTC(2026, 0, 1, 0, 0, 0);
const WINDOW_START = ingressReconcileWindowStart(BASE + 5 * 60_000);
const WINDOW_END = WINDOW_START + INGRESS_RECONCILE_WINDOW_MS;
const SETTLED_NOW = WINDOW_END + INGRESS_SETTLE_GRACE_MS + 60_000;

function accessRow(
  operationId: string,
  overrides: Partial<IngressAccessProjectionRow> = {}
): IngressAccessProjectionRow {
  return {
    operationId,
    directWrite: false,
    reconstructedFromLedger: false,
    ...overrides
  };
}

function ledgerEntry(
  operationId: string,
  receivedAt = WINDOW_START + 60_000
): IngressLedgerRecord {
  return { operationId, receivedAt, lastLedgerSeq: 10 };
}

function sopRow(
  operationId: string,
  state: string,
  detail = ""
): SecurityOperationProjectionRow {
  return { operationId, state, lastSeq: 10, detail };
}

function createAuditDb(): Database.Database {
  const database = new Database(":memory:");
  database.exec(`
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      outcome TEXT NOT NULL,
      duration_ms INTEGER NOT NULL,
      request_id TEXT NOT NULL,
      operation_id TEXT,
      ingress_event_id TEXT,
      endpoint_id TEXT,
      attempt_id TEXT,
      ingress_kind TEXT,
      direct_write INTEGER,
      reconstructed_from_ledger INTEGER
    );
    CREATE UNIQUE INDEX uq_al_operation_id ON access_log(operation_id);
    CREATE TABLE security_operation_projection (
      operation_id TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      last_seq INTEGER NOT NULL,
      detail TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE security_projection_cursor (
      projector TEXT PRIMARY KEY,
      last_seq INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  database
    .prepare("INSERT INTO security_projection_cursor (projector, last_seq, updated_at) VALUES (?, ?, ?)")
    .run(AUDIT_PROJECTOR_NAME, 1000, "2026-01-01T00:00:00.000Z");
  ensureIngressReconcileSchema(database);
  return database;
}

function insertAccess(
  database: Database.Database,
  operationId: string,
  options: { directWrite?: boolean; reconstructed?: boolean } = {}
): void {
  database
    .prepare(
      `INSERT INTO access_log
         (ts, user_id, tool, outcome, duration_ms, request_id, operation_id,
          direct_write, reconstructed_from_ledger)
       VALUES ('2026-01-01T00:01:00.000Z', 'u1', 'lucy_query', 'ok', 10, ?, ?, ?, ?)`
    )
    .run(operationId, operationId, options.directWrite ? 1 : 0, options.reconstructed ? 1 : 0);
}

function insertSop(
  database: Database.Database,
  operationId: string,
  state: string,
  detail = ""
): void {
  database
    .prepare(
      "INSERT INTO security_operation_projection (operation_id, state, last_seq, detail) VALUES (?, ?, 10, ?)"
    )
    .run(operationId, state, detail);
}

function receivedEvent(seq: number, endpointId: string | null = "mcp-http"): SecurityEvent {
  return {
    seq,
    eventId: `op-${seq}:received`,
    operationId: `op-${seq}`,
    phase: "received",
    actor: "u1",
    actorType: "agent",
    networkInfo: "",
    sessionFingerprint: "",
    traceId: "",
    policyVersion: "",
    contextVersion: "",
    objectHash: "",
    verdict: "received",
    resultSummary: JSON.stringify({ endpoint_id: endpointId }),
    auditEventKind: null,
    endpointId,
    createdAt: WINDOW_START + seq * 1_000
  };
}

function fakeLedgerStore(events: readonly SecurityEvent[]) {
  return {
    maxEventSeq: () => ({ ok: true as const, value: events[events.length - 1]?.seq ?? 0 }),
    eventCreatedAtAtSeq: (seq: number) => ({
      ok: true as const,
      value: events[seq - 1]?.createdAt
    }),
    listReceivedEventsBySeqRange: (afterSeq: number, maxSeq: number, limit: number) => ({
      ok: true as const,
      value: events.slice(afterSeq, maxSeq).filter((event) => event.seq > afterSeq).slice(0, limit)
    }),
    lastEventSeqByOperations: (operationIds: readonly string[]) => ({
      ok: true as const,
      value: Object.fromEntries(
        operationIds.map((operationId) => [operationId, Number(operationId.slice(3)) + 10])
      )
    })
  } as unknown as Parameters<typeof readIngressLedgerWindow>[0];
}

describe("REQ-0219 D3 current write health", () => {
  beforeEach(() => resetAuditWriteHealthForTests());

  it("counts projection and trace_events failures inside the latest 15 minutes", () => {
    const now = Date.now();
    noteAuditWriteFailure("projection", now - 20 * 60_000);
    noteAuditWriteFailure("projection", now - 5 * 60_000);
    noteAuditWriteFailure("trace_events", now - 2 * 60_000);
    failAuditWrite();
    const health = readAuditWriteHealth();
    expect(health.recentFailures.windowMs).toBe(15 * 60_000);
    expect(health.recentFailures.total).toBe(3);
    expect(health.recentFailures.byKind).toEqual({ projection: 2, trace_events: 1 });
    expect(health.recentFailures.lastFailureByKind.projection).toBeDefined();
    expect(health.recentFailures.lastFailureByKind.trace_events).toBeDefined();
    expect(health.state).toBe("partial");
  });

  it("drops failures older than the 15-minute window", () => {
    noteAuditWriteFailure("projection", Date.now() - 30 * 60_000);
    expect(readAuditWriteHealth().recentFailures.total).toBe(0);
  });
});

describe("REQ-0219 D4 test-only fault points", () => {
  beforeEach(() => resetAuditTestFaultsForTests());

  it("is inert without the test switch and never exposes HTTP", () => {
    expect(configureAuditTestFaultsForTests({ projectionWriteFailures: 1 }, { NODE_ENV: "production" })).toBe(false);
    expect(consumeProjectionWriteFailure()).toBe(false);
  });

  it("consumes bounded projection/terminal failures, pause, and stop points", () => {
    expect(
      configureAuditTestFaultsForTests(
        {
          projectionWriteFailures: 2,
          terminalWriteFailures: 1,
          pauseProjectionScheduler: true,
          stopAt: ["response_handed_to_transport_before_projection"]
        },
        { NODE_ENV: "test" }
      )
    ).toBe(true);
    expect(consumeProjectionWriteFailure()).toBe(true);
    expect(consumeProjectionWriteFailure()).toBe(true);
    expect(consumeProjectionWriteFailure()).toBe(false);
    expect(consumeTerminalWriteFailure()).toBe(true);
    expect(consumeTerminalWriteFailure()).toBe(false);
    expect(projectionSchedulerPaused()).toBe(true);
    expect(() => hitAuditTestStopPoint("response_handed_to_transport_before_projection")).toThrow(
      "audit_test_stop_point"
    );
  });
});

describe("REQ-0219 D4 reconciliation", () => {
  const baseInput = {
    windowStartMs: WINDOW_START,
    windowEndMs: WINDOW_END,
    nowMs: SETTLED_NOW,
    retentionCutoffMs: WINDOW_START - 365 * 24 * 60 * 60_000,
    windowMaxLedgerSeq: 10,
    sopCursor: 1000,
    liveOperationIds: new Set<string>()
  };

  it("reports missing, duplicate, and no-terminal gap keys in one settled window", () => {
    const summary = reconcileIngressWindow({
      ...baseInput,
      ledgerEntries: [ledgerEntry("op-1"), ledgerEntry("op-2"), ledgerEntry("op-3")],
      accessRows: [accessRow("op-1"), accessRow("op-2"), accessRow("op-2")],
      sopRows: [sopRow("op-1", "delivered"), sopRow("op-2", "delivered")]
    });
    expect(summary.state).toBe("settled");
    expect(summary.ingressCount).toBe(3);
    expect(summary.missingKeys).toEqual(["op-3"]);
    expect(summary.duplicateKeys).toEqual(["op-2"]);
    expect(summary.noTerminalKeys).toEqual(["op-3"]);
    expect(summary.lateCount).toBe(0);
  });

  it("keeps a window pending with in_flight and cursor_lag reasons plus oldest live time", () => {
    const summary = reconcileIngressWindow({
      ...baseInput,
      nowMs: WINDOW_END + 60_000,
      windowMaxLedgerSeq: 12,
      sopCursor: 10,
      liveOperationIds: new Set(["op-1"]),
      ledgerEntries: [ledgerEntry("op-1", WINDOW_START + 10_000), ledgerEntry("op-2", WINDOW_START + 20_000)],
      accessRows: [],
      sopRows: []
    });
    expect(summary.state).toBe("pending");
    expect(summary.pendingReasons).toEqual(["in_flight", "cursor_lag"]);
    expect(summary.oldestLiveAtMs).toBe(WINDOW_START + 10_000);
  });

  it("settles only after the grace window, cursor catch-up, and no live ingress", () => {
    const summary = reconcileIngressWindow({
      ...baseInput,
      nowMs: WINDOW_END + INGRESS_SETTLE_GRACE_MS - 1,
      ledgerEntries: [ledgerEntry("op-1")],
      accessRows: [accessRow("op-1")],
      sopRows: [sopRow("op-1", "delivered")]
    });
    expect(summary.state).toBe("pending");
    expect(summary.pendingReasons).toEqual([]);
  });

  it("recomputes a settled window idempotently and counts only late resolutions", () => {
    const first = reconcileIngressWindow({
      ...baseInput,
      ledgerEntries: [ledgerEntry("op-1"), ledgerEntry("op-2")],
      accessRows: [accessRow("op-1")],
      sopRows: [sopRow("op-1", "delivered")]
    });
    expect(first.missingKeys).toEqual(["op-2"]);
    expect(first.noTerminalKeys).toEqual(["op-2"]);

    const second = reconcileIngressWindow({
      ...baseInput,
      previous: first,
      ledgerEntries: [ledgerEntry("op-1"), ledgerEntry("op-2")],
      accessRows: [accessRow("op-1"), accessRow("op-2")],
      sopRows: [sopRow("op-1", "delivered"), sopRow("op-2", "delivered")]
    });
    expect(second.missingKeys).toEqual([]);
    expect(second.noTerminalKeys).toEqual([]);
    expect(second.lateCount).toBe(1);

    const third = reconcileIngressWindow({
      ...baseInput,
      previous: second,
      ledgerEntries: [ledgerEntry("op-1"), ledgerEntry("op-2")],
      accessRows: [accessRow("op-1"), accessRow("op-2")],
      sopRows: [sopRow("op-1", "delivered"), sopRow("op-2", "delivered")]
    });
    expect(third.lateCount).toBe(1);
  });

  it("keeps settled gap keys through a pending recompute and counts later resolutions", () => {
    const first = reconcileIngressWindow({
      ...baseInput,
      ledgerEntries: [ledgerEntry("op-1"), ledgerEntry("op-2")],
      accessRows: [accessRow("op-1")],
      sopRows: [sopRow("op-1", "delivered")]
    });
    expect(first.state).toBe("settled");
    expect(first.missingKeys).toEqual(["op-2"]);
    expect(first.noTerminalKeys).toEqual(["op-2"]);

    const pending = reconcileIngressWindow({
      ...baseInput,
      nowMs: WINDOW_END + 60_000,
      previous: first,
      ledgerEntries: [ledgerEntry("op-1"), ledgerEntry("op-2")],
      accessRows: [accessRow("op-1")],
      sopRows: [sopRow("op-1", "delivered")],
      liveOperationIds: new Set(["op-1"])
    });
    expect(pending.state).toBe("pending");
    expect(pending.missingKeys).toEqual(["op-2"]);
    expect(pending.noTerminalKeys).toEqual(["op-2"]);
    expect(pending.lateCount).toBe(0);

    const late = reconcileIngressWindow({
      ...baseInput,
      previous: pending,
      ledgerEntries: [ledgerEntry("op-1"), ledgerEntry("op-2")],
      accessRows: [accessRow("op-1"), accessRow("op-2")],
      sopRows: [sopRow("op-1", "delivered"), sopRow("op-2", "delivered")]
    });
    expect(late.state).toBe("settled");
    expect(late.missingKeys).toEqual([]);
    expect(late.noTerminalKeys).toEqual([]);
    expect(late.lateCount).toBe(1);
  });

  it("applies the retention cutoff per ingress, not per window", () => {
    const cutoff = WINDOW_START + 100_000;
    const summary = reconcileIngressWindow({
      ...baseInput,
      retentionCutoffMs: cutoff,
      ledgerEntries: [
        ledgerEntry("op-expired", WINDOW_START + 50_000),
        ledgerEntry("op-current", WINDOW_START + 200_000)
      ],
      accessRows: [],
      sopRows: []
    });
    expect(summary.ingressCount).toBe(1);
    expect(summary.missingKeys).toEqual(["op-current"]);
    expect(summary.noTerminalKeys).toEqual(["op-current"]);
  });
});

describe("REQ-0219 D5 delivery terminal order", () => {
  const base = {
    operationId: "op",
    ledger: { lastLedgerSeq: 10 },
    sopCursor: 1000,
    liveOperationIds: new Set<string>(),
    windowSettled: true
  };

  it("reads delivered/failed before anything else", () => {
    expect(
      resolveIngressDeliveryTerminal({
        ...base,
        accessRows: [accessRow("op", { directWrite: true })],
        sopRow: sopRow("op", "delivered")
      })
    ).toEqual({ state: "delivered" });
    expect(
      resolveIngressDeliveryTerminal({
        ...base,
        sopRow: sopRow("op", "failed", "client_closed_before_send")
      })
    ).toEqual({ state: "failed", reason: "client_closed_before_send" });
  });

  it("keeps admission direct-write as unknown even after a later interrupted recovery", () => {
    expect(
      resolveIngressDeliveryTerminal({
        ...base,
        accessRows: [accessRow("op", { directWrite: true })],
        sopRow: sopRow("op", "interrupted")
      })
    ).toEqual({ state: "unknown", reason: "admission_direct_write" });
    expect(
      resolveIngressDeliveryTerminal({
        ...base,
        sopRow: sopRow("op", "interrupted")
      })
    ).toEqual({ state: "interrupted" });
  });

  it("reads pending for live ingress and cursor lag before no-terminal settlement", () => {
    expect(
      resolveIngressDeliveryTerminal({
        ...base,
        liveOperationIds: new Set(["op"]),
        sopRow: sopRow("op", "admitted")
      })
    ).toEqual({ state: "pending", reason: "in_flight" });
    expect(
      resolveIngressDeliveryTerminal({
        ...base,
        sopCursor: 5,
        sopRow: sopRow("op", "admitted")
      })
    ).toEqual({ state: "pending", reason: "cursor_lag" });
    expect(
      resolveIngressDeliveryTerminal({
        ...base,
        sopRow: sopRow("op", "admitted")
      })
    ).toEqual({ state: "unknown", reason: "no_terminal" });
  });

  it("reads legacy without a ledger record and pending while a window is open", () => {
    expect(resolveIngressDeliveryTerminal({ ...base, ledger: null })).toEqual({
      state: "unknown",
      reason: "legacy"
    });
    expect(
      resolveIngressDeliveryTerminal({
        ...base,
        windowSettled: false,
        sopRow: sopRow("op", "admitted")
      })
    ).toEqual({ state: "pending", reason: "window_not_settled" });
  });

  it("is order-independent for a late terminal vs late projection", () => {
    const terminalFirst = {
      ...base,
      accessRows: [accessRow("op")],
      sopRow: sopRow("op", "delivered")
    };
    expect(resolveIngressDeliveryTerminal(terminalFirst)).toEqual({ state: "delivered" });
    expect(resolveIngressDeliveryTerminal(terminalFirst)).toEqual({ state: "delivered" });
  });
});

describe("REQ-0219 D4 persistence and manual backfill", () => {
  it("persists pending then settled windows and counts metadata-only backfill", async () => {
    const database = createAuditDb();
    try {
      const entry = ledgerEntry("op-1");
      const pending = await runIngressReconcileWindow(database, {
        windowStartMs: WINDOW_START,
        windowEndMs: WINDOW_END,
        nowMs: WINDOW_END + 60_000,
        retentionCutoffMs: WINDOW_START,
        ledgerEntries: [entry],
        windowMaxLedgerSeq: 10,
        liveOperationIds: new Set(["op-1"])
      });
      expect(pending.state).toBe("pending");
      expect(readIngressReconcileWindow(database, WINDOW_START)).toMatchObject({
        state: "pending",
        pendingReasons: ["in_flight"],
        oldestLiveAtMs: entry.receivedAt
      });

      const settled = await runIngressReconcileWindow(database, {
        windowStartMs: WINDOW_START,
        windowEndMs: WINDOW_END,
        nowMs: SETTLED_NOW,
        retentionCutoffMs: WINDOW_START,
        ledgerEntries: [entry],
        windowMaxLedgerSeq: 10,
        liveOperationIds: new Set()
      });
      expect(settled.missingKeys).toEqual(["op-1"]);
      expect(settled.noTerminalKeys).toEqual(["op-1"]);

      expect(
        await insertReconstructedIngressRow(database, {
          operationId: "op-1",
          receivedAt: entry.receivedAt,
          actor: "u1"
        })
      ).toBe(true);
      expect(
        await insertReconstructedIngressRow(database, {
          operationId: "op-1",
          receivedAt: entry.receivedAt,
          actor: "u1"
        })
      ).toBe(false);

      const afterBackfill = await runIngressReconcileWindow(database, {
        windowStartMs: WINDOW_START,
        windowEndMs: WINDOW_END,
        nowMs: SETTLED_NOW + 60_000,
        retentionCutoffMs: WINDOW_START,
        ledgerEntries: [entry],
        windowMaxLedgerSeq: 10,
        liveOperationIds: new Set()
      });
      expect(afterBackfill.missingKeys).toEqual([]);
      expect(afterBackfill.metadataOnlyCount).toBe(1);
      expect(afterBackfill.lateCount).toBe(1);

      const terminal = resolveIngressDeliveryTerminal({
        operationId: "op-1",
        ledger: { lastLedgerSeq: 10 },
        accessRows: [accessRow("op-1", { reconstructedFromLedger: true })],
        sopRow: null,
        sopCursor: 1000,
        liveOperationIds: new Set(),
        windowSettled: true
      });
      expect(terminal).toEqual({ state: "unknown", reason: "no_terminal" });
    } finally {
      database.close();
    }
  });

  it("does not persist a window whose ingress is entirely before the retention cutoff", async () => {
    const database = createAuditDb();
    try {
      await runIngressReconcileWindow(database, {
        windowStartMs: WINDOW_START,
        windowEndMs: WINDOW_END,
        nowMs: SETTLED_NOW,
        retentionCutoffMs: WINDOW_END,
        ledgerEntries: [ledgerEntry("op-expired")],
        windowMaxLedgerSeq: 10,
        liveOperationIds: new Set()
      });
      expect(readIngressReconcileWindow(database, WINDOW_START)).toBeUndefined();
    } finally {
      database.close();
    }
  });
});

describe("REQ-0219 D4 canonical ledger window (read-only)", () => {
  it("reads received entries, last sequence, and max ledger sequence without writing", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-ingress-reconcile-"));
    const opened = openSecurityStore(root, { now: () => WINDOW_START + 10_000 });
    if (!opened.ok) throw new Error(opened.reason);
    try {
      const received = opened.value.appendEvent({
        eventId: "op-1:received",
        operationId: "op-1",
        phase: "received",
        actor: "u1",
        actorType: "mcp",
        endpointId: "mcp-http",
        resultSummary: JSON.stringify({ endpoint_id: "mcp-http", attempt_id: "a1", method: "tools/call" })
      });
      expect(received.ok).toBe(true);
      const admitted = opened.value.appendEvent({
        eventId: "op-1:request_admitted",
        operationId: "op-1",
        phase: "request_admitted",
        actor: "u1",
        actorType: "mcp"
      });
      expect(admitted.ok).toBe(true);
      const before = opened.value.maxEventSeq();
      const window = await readIngressLedgerWindow(opened.value, WINDOW_START, WINDOW_END);
      expect(window.ok).toBe(true);
      if (!window.ok) throw new Error(window.reason);
      expect(window.value.maxLedgerSeq).toBe(2);
      expect(window.value.entries).toHaveLength(1);
      expect(window.value.entries[0]).toMatchObject({
        operationId: "op-1",
        endpointId: "mcp-http",
        attemptId: "a1",
        method: "tools/call",
        lastLedgerSeq: 2
      });
      expect(opened.value.maxEventSeq()).toEqual(before);
    } finally {
      opened.value.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reads the same entries in batches and yields between batches", async () => {
    const events = Array.from({ length: 7 }, (_, index) => receivedEvent(index + 1));
    const store = fakeLedgerStore(events);
    const whole = await readIngressLedgerWindow(store, WINDOW_START, WINDOW_END, {
      batchSize: 100,
      yield: async () => {}
    });
    let yields = 0;
    const batched = await readIngressLedgerWindow(store, WINDOW_START, WINDOW_END, {
      batchSize: 2,
      yield: async () => {
        yields += 1;
      }
    });
    expect(batched.ok).toBe(true);
    expect(whole.ok).toBe(true);
    if (!batched.ok || !whole.ok) throw new Error("expected reads to complete");
    expect(batched.value.entries).toEqual(whole.value.entries);
    expect(batched.value.maxLedgerSeq).toBe(7);
    expect(yields).toBeGreaterThan(0);
  });

  it("stops at the read budget, keeps the window pending, and resumes", async () => {
    const events = Array.from({ length: 7 }, (_, index) => receivedEvent(index + 1));
    const store = fakeLedgerStore(events);
    let clock = 0;
    const partial = await readIngressLedgerWindow(store, WINDOW_START, WINDOW_END, {
      batchSize: 2,
      budgetMs: 15,
      now: () => clock,
      yield: async () => {
        clock += 10;
      }
    });
    expect(partial.ok).toBe(false);
    if (partial.ok) throw new Error("expected budget stop");
    expect(partial.reason).toBe("read_budget_exceeded");
    expect(partial.resume?.afterSeq).toBe(4);

    const pending = reconcileIngressWindow({
      windowStartMs: WINDOW_START,
      windowEndMs: WINDOW_END,
      nowMs: SETTLED_NOW,
      retentionCutoffMs: WINDOW_START,
      ledgerEntries: [],
      windowMaxLedgerSeq: 7,
      sopCursor: 1000,
      accessRows: [],
      sopRows: [],
      liveOperationIds: new Set(),
      readBudgetExceeded: true
    });
    expect(pending.state).toBe("pending");
    expect(pending.pendingReasons).toEqual(["read_budget_exceeded"]);

    const resumed = await readIngressLedgerWindow(store, WINDOW_START, WINDOW_END, {
      budgetMs: 1_000,
      now: () => clock,
      resume: partial.resume
    });
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) throw new Error(resumed.reason);
    expect(resumed.value.entries).toHaveLength(7);
  });

  it("excludes stdio received rows but keeps legacy NULL-endpoint rows as unknown", async () => {
    const events = [receivedEvent(1), receivedEvent(2, null), receivedEvent(3, "stdio")];
    const window = await readIngressLedgerWindow(fakeLedgerStore(events), WINDOW_START, WINDOW_END);
    expect(window.ok).toBe(true);
    if (!window.ok) throw new Error(window.reason);
    expect(window.value.entries.map((entry) => entry.operationId)).toEqual(["op-1", "op-2"]);
    expect(window.value.entries[1]?.endpointId).toBe("unknown");
  });

  it("D3: reads rows on the order of the window, not the whole ledger", async () => {
    const DAY = 24 * 60 * 60_000;
    const old = 20_000;
    const inWindow = 50;
    const after = 5_000;
    const events: SecurityEvent[] = [];
    for (let i = 1; i <= old + inWindow + after; i += 1) {
      const base = receivedEvent(i);
      let createdAt: number;
      if (i <= old) createdAt = WINDOW_START - 10 * DAY + i * 1_000;
      else if (i <= old + inWindow) createdAt = WINDOW_START + (i - old) * 1_000;
      else createdAt = WINDOW_END + DAY + i * 1_000;
      events.push({ ...base, createdAt });
    }
    let rowsRead = 0;
    const window = await readIngressLedgerWindow(fakeLedgerStore(events), WINDOW_START, WINDOW_END, {
      batchSize: 100,
      yield: async () => {},
      onRowsRead: (rows) => {
        rowsRead += rows;
      }
    });
    expect(window.ok).toBe(true);
    if (!window.ok) throw new Error(window.reason);
    expect(window.value.entries).toHaveLength(inWindow);
    expect(rowsRead).toBeLessThan(1_500);
  });

  it("D3: a window over the row cap fails explicitly instead of looping on a truncating checkpoint", async () => {
    const events = Array.from({ length: 30 }, (_, index) => receivedEvent(index + 1));
    const result = await readIngressLedgerWindow(fakeLedgerStore(events), WINDOW_START, WINDOW_END, {
      batchSize: 10,
      maxReceived: 25,
      yield: async () => {}
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected window_too_large");
    expect(result.reason).toBe("window_too_large");
    expect(result.resume).toBeUndefined();
  });

  it("D3: a corrupt persisted resume payload is discarded whole, not read as an empty prefix", async () => {
    const database = createAuditDb();
    try {
      await runIngressReconcileWindow(database, {
        windowStartMs: WINDOW_START,
        windowEndMs: WINDOW_END,
        nowMs: SETTLED_NOW,
        retentionCutoffMs: WINDOW_START,
        ledgerEntries: [],
        windowMaxLedgerSeq: 7,
        liveOperationIds: new Set(),
        readBudgetExceeded: true,
        resume: { afterSeq: 4, maxLedgerSeq: 7, stage: "events", received: [receivedEvent(1)], lastSeq: {}, lastSeqOffset: 0 }
      });
      expect(readIngressReconcileWindow(database, WINDOW_START)?.resume?.afterSeq).toBe(4);
      database
        .prepare("UPDATE ingress_reconcile_window SET resume_received_json = '{not json'")
        .run();
      expect(readIngressReconcileWindow(database, WINDOW_START)?.resume).toBeUndefined();
    } finally {
      database.close();
    }
  });

  it("D3: persists a bounded resume cursor on the window row and clears it once settled", async () => {
    const events = Array.from({ length: 7 }, (_, index) => receivedEvent(index + 1));
    const store = fakeLedgerStore(events);
    let clock = 0;
    const partial = await readIngressLedgerWindow(store, WINDOW_START, WINDOW_END, {
      batchSize: 2,
      budgetMs: 15,
      now: () => clock,
      yield: async () => {
        clock += 10;
      }
    });
    if (partial.ok || !partial.resume) throw new Error("expected resumable budget stop");

    const database = createAuditDb();
    try {
      const base = {
        windowStartMs: WINDOW_START,
        windowEndMs: WINDOW_END,
        nowMs: SETTLED_NOW,
        retentionCutoffMs: WINDOW_START,
        windowMaxLedgerSeq: 7
      };
      const pending = await runIngressReconcileWindow(database, {
        ...base,
        ledgerEntries: [],
        liveOperationIds: new Set(),
        readBudgetExceeded: true,
        resume: partial.resume
      });
      expect(pending.state).toBe("pending");
      expect(pending.pendingReasons).toEqual(["read_budget_exceeded"]);
      const stored = readIngressReconcileWindow(database, WINDOW_START);
      expect(stored?.state).toBe("pending");
      expect(stored?.resume?.afterSeq).toBe(partial.resume.afterSeq);
      expect(stored?.resume?.received.length).toBe(partial.resume.received.length);

      const resumed = await readIngressLedgerWindow(store, WINDOW_START, WINDOW_END, {
        now: () => clock,
        resume: stored?.resume
      });
      if (!resumed.ok) throw new Error(resumed.reason);
      expect(resumed.value.entries).toHaveLength(7);
      const settled = await runIngressReconcileWindow(database, {
        ...base,
        ledgerEntries: resumed.value.entries,
        liveOperationIds: new Set()
      });
      expect(settled.state).toBe("settled");
      expect(readIngressReconcileWindow(database, WINDOW_START)?.resume).toBeUndefined();
    } finally {
      database.close();
    }
  });
});
