import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ReloadCoordinator,
  createReloadCoordinator,
  type ReloadAuditRecord,
  type ReloadChangeEvent,
  type ReloadExecutionBatch,
  type ReloadExecutionResult
} from "../runtime/reload-coordinator.js";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

const CHANGE_TYPES = [
  "enabled_tables_update",
  "row_policy_update",
  "agent_patch",
  "semantic_table_import"
] as const;

afterEach(() => {
  vi.useRealTimers();
});

describe("REQ-0319 ReloadCoordinator", () => {
  it("coalesces 12 concurrent multi-admin writes into one single-flight reload", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z"));
    const batches: ReloadExecutionBatch[] = [];
    const audits: ReloadAuditRecord[] = [];
    const coordinator = createReloadCoordinator({
      executeReload: async (batch) => {
        batches.push(batch);
        return { bufferedRequestsReleased: 5, rejected503Count: 1 };
      },
      debounceMs: 1_500,
      maxCoalesceWaitMs: 5_000,
      nowMs: () => Date.now(),
      onAudit: (record) => audits.push(record)
    });

    const receipts = Array.from({ length: 12 }, (_, index) =>
      coordinator.schedule({
        changeType: CHANGE_TYPES[index % CHANGE_TYPES.length],
        actor: index % 2 === 0 ? "local-admin" : "lucy_admin",
        targetScope: `scope-${index % 3}`
      })
    );
    expect(receipts.map((receipt) => receipt.targetGeneration)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
    ]);
    expect(receipts.every((receipt) => receipt.reloadScheduled)).toBe(true);
    expect(coordinator.currentTargetGeneration()).toBe(12);
    expect(coordinator.pendingChangeCount()).toBe(12);
    expect(coordinator.isReloadInFlight()).toBe(false);
    expect(batches).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1_499);
    expect(batches).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(batches).toHaveLength(1);
    expect(batches[0].generation).toBe(12);
    expect(batches[0].mergedChangeCount).toBe(12);
    expect(batches[0].actors).toEqual(["local-admin", "lucy_admin"]);
    expect(batches[0].changeTypes).toEqual([...CHANGE_TYPES]);
    expect(batches[0].targetScopes).toEqual(["scope-0", "scope-1", "scope-2"]);
    expect(coordinator.pendingChangeCount()).toBe(0);
    expect(coordinator.isReloadInFlight()).toBe(false);

    await flushMicrotasks();
    expect(audits).toEqual([
      {
        generation: 12,
        mergedChangeCount: 12,
        actors: ["local-admin", "lucy_admin"],
        changeTypes: [...CHANGE_TYPES],
        reloadDurationMs: 0,
        bufferedRequestsReleased: 5,
        rejected503Count: 1,
        outcome: "ok"
      }
    ]);
  });

  it("coalesces 16 mixed writes within 3s into <= 2 strict single-flight reloads", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z"));
    const batches: ReloadExecutionBatch[] = [];
    let active = 0;
    let maxConcurrent = 0;
    let reloadCount = 0;
    const snapshot = new Set<string>();
    const coordinator = createReloadCoordinator({
      executeReload: async (batch) => {
        active += 1;
        maxConcurrent = Math.max(maxConcurrent, active);
        reloadCount += 1;
        batches.push(batch);
        for (const change of batch.changes) {
          if (change.targetScope) snapshot.add(change.targetScope);
        }
        await vi.advanceTimersByTimeAsync(50);
        active -= 1;
        return undefined;
      },
      debounceMs: 1_500,
      maxCoalesceWaitMs: 5_000,
      nowMs: () => Date.now(),
      onAudit: () => {}
    });

    for (let index = 0; index < 16; index += 1) {
      coordinator.schedule({
        changeType: CHANGE_TYPES[index % CHANGE_TYPES.length],
        actor: index % 2 === 0 ? "local-admin" : "lucy_admin",
        targetScope: `write-${index}`
      });
      if (index < 15) await vi.advanceTimersByTimeAsync(200);
    }
    await vi.advanceTimersByTimeAsync(6_000);
    await flushMicrotasks();

    expect(maxConcurrent).toBe(1);
    expect(reloadCount).toBeLessThanOrEqual(2);
    expect(reloadCount).toBeGreaterThanOrEqual(1);
    expect(snapshot.size).toBe(16);
    expect(batches.reduce((sum, batch) => sum + batch.mergedChangeCount, 0)).toBe(16);
  });

  it("respects the maxCoalesceWaitMs hard ceiling under continuous debounce resets", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z"));
    const startWall = Date.now();
    const reloadStartOffsets: number[] = [];
    const batches: ReloadExecutionBatch[] = [];
    const coordinator = createReloadCoordinator({
      executeReload: async (batch) => {
        reloadStartOffsets.push(Date.now() - startWall);
        batches.push(batch);
      },
      debounceMs: 1_000,
      maxCoalesceWaitMs: 2_500,
      nowMs: () => Date.now(),
      onAudit: () => {}
    });

    coordinator.schedule({ changeType: "enabled_tables_update", actor: "local-admin" });
    for (let elapsed = 400; elapsed <= 2_400; elapsed += 400) {
      await vi.advanceTimersByTimeAsync(400);
      coordinator.schedule({ changeType: "agent_patch", actor: "lucy_admin" });
    }
    expect(reloadStartOffsets).toHaveLength(0);

    // Remaining ceiling at t=2400 is 100ms; the debounce timer must not push past t=2500.
    await vi.advanceTimersByTimeAsync(100);
    expect(reloadStartOffsets).toEqual([2_500]);
    expect(batches).toHaveLength(1);
    expect(batches[0].mergedChangeCount).toBe(7);
    expect(batches[0].actors).toEqual(["local-admin", "lucy_admin"]);
  });

  it("runs exactly one coalesced follow-up for writes arriving during an in-flight reload", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z"));
    const audits: ReloadAuditRecord[] = [];
    const batches: ReloadExecutionBatch[] = [];
    const firstReload = deferred<ReloadExecutionResult>();
    const secondReload = deferred<ReloadExecutionResult>();
    let active = 0;
    let maxConcurrent = 0;
    let callIndex = 0;
    const coordinator = new ReloadCoordinator({
      executeReload: async (batch) => {
        active += 1;
        maxConcurrent = Math.max(maxConcurrent, active);
        batches.push(batch);
        try {
          const gate = callIndex === 0 ? firstReload : secondReload;
          callIndex += 1;
          return await gate.promise;
        } finally {
          active -= 1;
        }
      },
      debounceMs: 1_500,
      maxCoalesceWaitMs: 5_000,
      nowMs: () => Date.now(),
      onAudit: (record) => audits.push(record)
    });

    const firstReceipt = coordinator.schedule({
      changeType: "enabled_tables_update",
      actor: "local-admin"
    });
    expect(firstReceipt).toEqual({ reloadScheduled: true, targetGeneration: 1 });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(batches).toHaveLength(1);
    expect(batches[0].generation).toBe(1);
    expect(coordinator.isReloadInFlight()).toBe(true);

    const inFlightReceipts = [];
    for (let index = 0; index < 5; index += 1) {
      inFlightReceipts.push(
        coordinator.schedule({
          changeType: CHANGE_TYPES[index % CHANGE_TYPES.length],
          actor: index % 2 === 0 ? "local-admin" : "lucy_admin"
        })
      );
    }
    expect(inFlightReceipts.map((receipt) => receipt.targetGeneration)).toEqual([
      2, 3, 4, 5, 6
    ]);
    expect(inFlightReceipts.every((receipt) => receipt.reloadScheduled)).toBe(true);
    expect(coordinator.pendingChangeCount()).toBe(5);
    // No concurrent reload starts while the first one is in flight.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(batches).toHaveLength(1);
    expect(maxConcurrent).toBe(1);

    firstReload.resolve({ bufferedRequestsReleased: 2, rejected503Count: 0 });
    await flushMicrotasks();
    expect(batches).toHaveLength(2);
    expect(batches[1].generation).toBe(6);
    expect(batches[1].mergedChangeCount).toBe(5);
    expect(coordinator.pendingChangeCount()).toBe(0);
    expect(coordinator.isReloadInFlight()).toBe(true);

    secondReload.resolve({ bufferedRequestsReleased: 0, rejected503Count: 1 });
    await flushMicrotasks();
    expect(coordinator.isReloadInFlight()).toBe(false);
    expect(maxConcurrent).toBe(1);
    expect(audits.map((audit) => audit.generation)).toEqual([1, 6]);
    expect(audits[0]).toMatchObject({
      generation: 1,
      mergedChangeCount: 1,
      actors: ["local-admin"],
      changeTypes: ["enabled_tables_update"],
      bufferedRequestsReleased: 2,
      rejected503Count: 0,
      outcome: "ok"
    });
    expect(audits[1]).toMatchObject({
      generation: 6,
      mergedChangeCount: 5,
      actors: ["local-admin", "lucy_admin"],
      bufferedRequestsReleased: 0,
      rejected503Count: 1,
      outcome: "ok"
    });

    // Idle again: a later write schedules a fresh debounced reload.
    coordinator.schedule({ changeType: "manual_reindex", actor: "lucy_admin" });
    expect(coordinator.currentTargetGeneration()).toBe(7);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(batches).toHaveLength(3);
    expect(batches[2].generation).toBe(7);
  });

  it("emits structured audit telemetry with duration and readTelemetry fallback", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z"));
    const audits: ReloadAuditRecord[] = [];
    let clock = 1_000;
    const coordinator = createReloadCoordinator({
      executeReload: async () => {
        clock = 1_375;
        return {};
      },
      debounceMs: 0,
      maxCoalesceWaitMs: 0,
      nowMs: () => clock,
      readTelemetry: () => ({ bufferedRequestsReleased: 9, rejected503Count: 3 }),
      onAudit: (record) => audits.push(record)
    });

    coordinator.schedule({ changeType: "semantic_table_import", actor: "lucy_admin" });
    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();
    expect(audits).toEqual([
      {
        generation: 1,
        mergedChangeCount: 1,
        actors: ["lucy_admin"],
        changeTypes: ["semantic_table_import"],
        reloadDurationMs: 375,
        bufferedRequestsReleased: 9,
        rejected503Count: 3,
        outcome: "ok"
      }
    ]);
  });

  it("records outcome=error when executeReload rejects and still serves the next reload", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z"));
    const audits: ReloadAuditRecord[] = [];
    let calls = 0;
    const coordinator = createReloadCoordinator({
      executeReload: async () => {
        calls += 1;
        if (calls === 1) throw new Error("reload boom");
        return { outcome: "ok" };
      },
      debounceMs: 100,
      nowMs: () => Date.now(),
      onAudit: (record) => audits.push(record)
    });

    coordinator.schedule({ changeType: "manual_reindex", actor: "local-admin" });
    await vi.advanceTimersByTimeAsync(100);
    await flushMicrotasks();
    expect(audits).toHaveLength(1);
    expect(audits[0].outcome).toBe("error");
    expect(audits[0]).toMatchObject({
      generation: 1,
      mergedChangeCount: 1,
      actors: ["local-admin"],
      changeTypes: ["manual_reindex"],
      bufferedRequestsReleased: 0,
      rejected503Count: 0
    });

    coordinator.schedule({ changeType: "row_policy_update", actor: "lucy_admin" });
    await vi.advanceTimersByTimeAsync(100);
    await flushMicrotasks();
    expect(audits).toHaveLength(2);
    expect(audits[1].outcome).toBe("ok");
    expect(audits[1].generation).toBe(2);
  });

  it("dispose() clears pending timers and blocks follow-ups and future schedules", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T10:00:00.000Z"));
    let calls = 0;
    const first = deferred<void>();
    const coordinator = createReloadCoordinator({
      executeReload: async () => {
        calls += 1;
        if (calls === 1) await first.promise;
      },
      debounceMs: 1_500,
      nowMs: () => Date.now(),
      onAudit: () => {}
    });

    coordinator.schedule({ changeType: "enabled_tables_update", actor: "local-admin" });
    expect(vi.getTimerCount()).toBe(1);
    coordinator.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(coordinator.isDisposed()).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toBe(0);

    const disposedReceipt = coordinator.schedule({
      changeType: "agent_patch",
      actor: "lucy_admin"
    });
    expect(disposedReceipt).toEqual({ reloadScheduled: false, targetGeneration: 1 });
    expect(coordinator.pendingChangeCount()).toBe(0);

    // Dispose during an in-flight reload: buffered writes never spawn a follow-up.
    const second = createReloadCoordinator({
      executeReload: async () => {
        calls += 1;
        if (calls === 2) await first.promise;
      },
      debounceMs: 1_500,
      nowMs: () => Date.now(),
      onAudit: () => {}
    });
    second.schedule({ changeType: "enabled_tables_update", actor: "local-admin" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(calls).toBe(1);
    second.schedule({ changeType: "agent_patch", actor: "lucy_admin" });
    expect(second.pendingChangeCount()).toBe(1);
    second.dispose();
    first.resolve();
    await flushMicrotasks();
    expect(calls).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(second.isReloadInFlight()).toBe(false);
  });

  it("validates executeReload and change events", () => {
    expect(() =>
      createReloadCoordinator({ executeReload: undefined as never })
    ).toThrow(TypeError);
    const coordinator = createReloadCoordinator({
      executeReload: () => undefined,
      onAudit: () => {}
    });
    expect(() =>
      coordinator.schedule({ changeType: "", actor: "local-admin" })
    ).toThrow(TypeError);
    expect(() =>
      coordinator.schedule({ changeType: "agent_patch", actor: "  " })
    ).toThrow(TypeError);
    coordinator.dispose();
  });
});
