import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import {
  attachTraceReadOwnerAdapter,
  captureIngressLiveSnapshot,
  isIngressLive,
  isTraceReadOwnerAdapterReady,
  markIngressLive,
  markIngressSettled,
  readLiveOperationIdsAt,
  resetLiveIngressForTests
} from "../proxy/audit";
import {
  bumpMembershipGeneration,
  ensureMembershipGeneration,
  readMembershipGeneration,
  TRACE_READ_MEMBERSHIP_GENERATION_KEY
} from "../admin/audit-inquiry-serial";
import { traceSchemaMode } from "../admin/audit-inquiry-trace-read";

afterEach(() => {
  resetLiveIngressForTests();
});

describe("REQ-0220 DTO-2a — bounded shared live history", () => {
  it("replays the live set of a captured sequence across close and keeps closes idempotent", () => {
    resetLiveIngressForTests();
    markIngressLive("op-a", 1000);
    const captured = captureIngressLiveSnapshot();
    expect(captured.liveReadSeq).toBeGreaterThan(0);

    const atCapture = readLiveOperationIdsAt(captured.liveReadSeq);
    expect(atCapture.ok).toBe(true);
    if (atCapture.ok) {
      expect([...atCapture.operationIds]).toEqual(["op-a"]);
    }

    // Closing after capture must not rewrite what an earlier capture saw.
    markIngressSettled("op-a");
    const state = new Map<string, unknown>();
    void state;
    const afterClose = readLiveOperationIdsAt(captured.liveReadSeq);
    expect(afterClose.ok).toBe(true);
    if (afterClose.ok) {
      expect([...afterClose.operationIds]).toEqual(["op-a"]);
    }

    // A capture taken after close no longer sees the operation as live.
    const later = captureIngressLiveSnapshot();
    const atLater = readLiveOperationIdsAt(later.liveReadSeq);
    expect(atLater.ok).toBe(true);
    if (atLater.ok) {
      expect(atLater.operationIds.size).toBe(0);
    }

    // Second close is a no-op and does not allocate another sequence.
    const before = captureIngressLiveSnapshot().liveReadSeq;
    markIngressSettled("op-a");
    expect(captureIngressLiveSnapshot().liveReadSeq).toBe(before);
    expect(isIngressLive("op-a")).toBe(false);
  });

  it("keeps an active long-lived operation while bounded tombstones evict and raise the history floor", () => {
    resetLiveIngressForTests();
    markIngressLive("op-long-sse", 5000);
    const early = captureIngressLiveSnapshot();
    expect(early.historyFloorSeq).toBe(0);

    const total = 32_769;
    for (let index = 0; index < total; index += 1) {
      const id = `op-${index}`;
      markIngressLive(id, 6000 + index);
      markIngressSettled(id);
    }

    const after = captureIngressLiveSnapshot();
    expect(after.historyFloorSeq).toBeGreaterThan(0);
    // The old token below the floor is explicitly invalidated instead of reading empty live.
    const stale = readLiveOperationIdsAt(early.liveReadSeq);
    expect(stale).toEqual({ ok: false, reason: "history_floor" });
    // Recent tokens inside the bounded history still replay correctly, including the active SSE.
    const recent = readLiveOperationIdsAt(after.liveReadSeq);
    expect(recent.ok).toBe(true);
    if (recent.ok) {
      expect(recent.operationIds.has("op-long-sse")).toBe(true);
    }
    expect(isIngressLive("op-long-sse")).toBe(true);
  });

  it("marks the owner adapter only when attached (split deployment negative control)", () => {
    resetLiveIngressForTests();
    expect(isTraceReadOwnerAdapterReady()).toBe(false);
    attachTraceReadOwnerAdapter();
    expect(isTraceReadOwnerAdapterReady()).toBe(true);
    resetLiveIngressForTests();
    expect(isTraceReadOwnerAdapterReady()).toBe(false);
  });
});

describe("REQ-0220 membership generation scalar", () => {
  it("initializes in the existing inquiry_serial_meta table at 0 and increments only on real changes", () => {
    const db = new Database(":memory:");
    try {
      db.exec(`
        CREATE TABLE inquiry_serial_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )
      `);
      expect(readMembershipGeneration(db)).toBe(0);
      ensureMembershipGeneration(db);
      expect(readMembershipGeneration(db)).toBe(0);
      const row = db
        .prepare("SELECT value FROM inquiry_serial_meta WHERE key = ?")
        .get(TRACE_READ_MEMBERSHIP_GENERATION_KEY) as { value: string };
      expect(row.value).toBe("0");

      bumpMembershipGeneration(db);
      expect(readMembershipGeneration(db)).toBe(1);
      bumpMembershipGeneration(db);
      expect(readMembershipGeneration(db)).toBe(2);

      // Initialization never overwrites an existing generation.
      ensureMembershipGeneration(db);
      expect(readMembershipGeneration(db)).toBe(2);
    } finally {
      db.close();
    }
  });

  it("reads 0 without creating anything when the meta table is absent", () => {
    const db = new Database(":memory:");
    try {
      expect(readMembershipGeneration(db)).toBe(0);
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inquiry_serial_meta'")
        .all();
      expect(tables).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe("traceSchema mode", () => {
  it("keeps legacy without the parameter and rejects non-1 values", () => {
    expect(traceSchemaMode({})).toBe("legacy");
    expect(traceSchemaMode({ traceSchema: "1" })).toBe("trace");
    expect(traceSchemaMode({ traceSchema: "0" })).toBe("unsupported");
    expect(traceSchemaMode({ traceSchema: "2" })).toBe("unsupported");
    expect(traceSchemaMode({ traceSchema: "" })).toBe("unsupported");
  });
});
