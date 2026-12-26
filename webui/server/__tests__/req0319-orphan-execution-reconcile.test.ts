import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXECUTION_STATE_TABLE,
  INTERRUPTED_BY_RESTART,
  INSTANCE_RESTARTED_REASON,
  createInMemoryOrphanExecutionStore,
  createSqliteOrphanExecutionStore,
  ensureOrphanExecutionStateTable,
  reconcileOrphanExecutionStates,
  reconcileOrphanExecutionStatesInSqlite,
  type ExecutionStateRecord,
  type OrphanExecutionStore
} from "../runtime/orphan-execution-reconcile.js";

const OLD_INSTANCE = "inst-old";
const CURRENT_INSTANCE = "inst-current";
const RECOVERED_AT = "2026-12-25T10:00:00.000Z";

function seedRecords(): ExecutionStateRecord[] {
  return [
    { executionId: "exec-running-1", status: "running", instanceId: OLD_INSTANCE },
    { executionId: "exec-running-2", status: "running", instanceId: OLD_INSTANCE },
    { executionId: "exec-pending-1", status: "pending", instanceId: OLD_INSTANCE },
    { executionId: "exec-completed", status: "completed", instanceId: OLD_INSTANCE },
    { executionId: "exec-failed", status: "failed", instanceId: OLD_INSTANCE },
    { executionId: "exec-cancelled", status: "cancelled", instanceId: OLD_INSTANCE },
    {
      executionId: "exec-already-interrupted",
      status: "interrupted_by_restart",
      instanceId: OLD_INSTANCE,
      recoveryReason: INSTANCE_RESTARTED_REASON,
      recoveredAt: "2026-12-24T09:00:00.000Z"
    },
    { executionId: "exec-current-running", status: "running", instanceId: CURRENT_INSTANCE },
    { executionId: "exec-legacy-null-instance", status: "pending", instanceId: null }
  ];
}

describe("REQ-0319 reconcileOrphanExecutionStates (in-memory store)", () => {
  it("converges 3 orphan running/pending records and leaves terminal/current records untouched", async () => {
    const store = createInMemoryOrphanExecutionStore(seedRecords());
    const report = await reconcileOrphanExecutionStates(store, {
      currentInstanceId: CURRENT_INSTANCE,
      nowIso: RECOVERED_AT
    });

    expect(report).toEqual({
      currentInstanceId: CURRENT_INSTANCE,
      reconciledAt: RECOVERED_AT,
      scannedCount: 5,
      orphanCandidateCount: 4,
      reconciledCount: 4,
      reconciledIds: [
        "exec-legacy-null-instance",
        "exec-pending-1",
        "exec-running-1",
        "exec-running-2"
      ],
      skippedIds: []
    });

    for (const id of [
      "exec-running-1",
      "exec-running-2",
      "exec-pending-1",
      "exec-legacy-null-instance"
    ]) {
      expect(store.get(id)).toMatchObject({
        status: INTERRUPTED_BY_RESTART,
        recoveryReason: INSTANCE_RESTARTED_REASON,
        recoveredAt: RECOVERED_AT,
        updatedAt: RECOVERED_AT
      });
    }

    for (const [id, status] of [
      ["exec-completed", "completed"],
      ["exec-failed", "failed"],
      ["exec-cancelled", "cancelled"],
      ["exec-already-interrupted", INTERRUPTED_BY_RESTART],
      ["exec-current-running", "running"]
    ] as const) {
      expect(store.get(id)?.status).toBe(status);
    }
    // Already-terminal interruption timestamp is never overwritten.
    expect(store.get("exec-already-interrupted")?.recoveredAt).toBe(
      "2026-12-24T09:00:00.000Z"
    );
    expect(store.get("exec-current-running")?.recoveredAt).toBeUndefined();
  });

  it("is idempotent across repeated calls and a second restart", async () => {
    const store = createInMemoryOrphanExecutionStore(seedRecords());
    const first = await reconcileOrphanExecutionStates(store, {
      currentInstanceId: CURRENT_INSTANCE,
      nowIso: RECOVERED_AT
    });
    expect(first.reconciledCount).toBe(4);

    const second = await reconcileOrphanExecutionStates(store, {
      currentInstanceId: CURRENT_INSTANCE,
      nowIso: "2026-12-25T10:05:00.000Z"
    });
    expect(second.reconciledCount).toBe(0);
    expect(second.reconciledIds).toEqual([]);
    expect(second.orphanCandidateCount).toBe(0);

    // Second restart with a brand-new current instance converges the remaining
    // live row from the previous instance but never rewrites terminal rows.
    const third = await reconcileOrphanExecutionStates(store, {
      currentInstanceId: "inst-next",
      nowIso: "2026-12-25T11:00:00.000Z"
    });
    expect(third.reconciledIds).toEqual(["exec-current-running"]);
    expect(third.reconciledCount).toBe(1);
    expect(store.get("exec-current-running")?.status).toBe(INTERRUPTED_BY_RESTART);
    expect(store.get("exec-current-running")?.recoveredAt).toBe("2026-12-25T11:00:00.000Z");
    expect(store.get("exec-running-1")?.recoveredAt).toBe(RECOVERED_AT);
    expect(store.get("exec-running-1")?.recoveryReason).toBe(INSTANCE_RESTARTED_REASON);
    expect(store.get("exec-already-interrupted")?.recoveredAt).toBe(
      "2026-12-24T09:00:00.000Z"
    );
    expect(store.get("exec-completed")?.status).toBe("completed");

    // A subsequent boot finds nothing left to converge.
    const fourth = await reconcileOrphanExecutionStates(store, {
      currentInstanceId: "inst-later",
      nowIso: "2026-12-25T12:00:00.000Z"
    });
    expect(fourth.reconciledCount).toBe(0);
    expect(fourth.orphanCandidateCount).toBe(0);
  });

  it("never overwrites a terminal record when the conditional transition loses a race", async () => {
    const base = createInMemoryOrphanExecutionStore([
      { executionId: "exec-race", status: "running", instanceId: OLD_INSTANCE },
      { executionId: "exec-old", status: "pending", instanceId: OLD_INSTANCE }
    ]);
    const racingStore: OrphanExecutionStore = {
      listUnterminated: async () => [
        { executionId: "exec-race", status: "running", instanceId: OLD_INSTANCE },
        { executionId: "exec-old", status: "pending", instanceId: OLD_INSTANCE }
      ],
      markInterruptedByRestart: async (input) => {
        if (input.executionId === "exec-race") return false;
        return base.markInterruptedByRestart(input);
      }
    };
    const report = await reconcileOrphanExecutionStates(racingStore, {
      currentInstanceId: CURRENT_INSTANCE,
      nowIso: RECOVERED_AT
    });
    expect(report.reconciledIds).toEqual(["exec-old"]);
    expect(report.skippedIds).toEqual(["exec-race"]);
    expect(report.reconciledCount).toBe(1);
  });

  it("rejects invalid inputs", async () => {
    const store = createInMemoryOrphanExecutionStore([]);
    await expect(
      reconcileOrphanExecutionStates(store, {
        currentInstanceId: "   ",
        nowIso: RECOVERED_AT
      })
    ).rejects.toThrow(TypeError);
    await expect(
      reconcileOrphanExecutionStates(store, {
        currentInstanceId: CURRENT_INSTANCE,
        nowIso: "not-a-timestamp"
      })
    ).rejects.toThrow(TypeError);
    await expect(
      reconcileOrphanExecutionStates({} as OrphanExecutionStore, {
        currentInstanceId: CURRENT_INSTANCE,
        nowIso: RECOVERED_AT
      })
    ).rejects.toThrow(TypeError);
  });
});

describe("REQ-0319 SQLite orphan execution adapter", () => {
  it("reconciles 3 orphan rows idempotently and preserves terminal rows across restarts", async () => {
    const database = new Database(":memory:");
    try {
      ensureOrphanExecutionStateTable(database);
      const insert = database.prepare(`
        INSERT INTO ${DEFAULT_EXECUTION_STATE_TABLE}
          (execution_id, status, instance_id, recovery_reason, recovered_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      insert.run("sql-running-1", "running", OLD_INSTANCE, null, null, null);
      insert.run("sql-running-2", "running", OLD_INSTANCE, null, null, null);
      insert.run("sql-pending-1", "pending", OLD_INSTANCE, null, null, null);
      insert.run("sql-completed", "completed", OLD_INSTANCE, null, null, "2026-12-24T00:00:00.000Z");
      insert.run(
        "sql-already-interrupted",
        "interrupted_by_restart",
        OLD_INSTANCE,
        INSTANCE_RESTARTED_REASON,
        "2026-12-24T09:00:00.000Z",
        "2026-12-24T09:00:00.000Z"
      );
      insert.run("sql-current-running", "running", CURRENT_INSTANCE, null, null, null);
      insert.run("sql-legacy-null", "pending", null, null, null, null);

      const first = await reconcileOrphanExecutionStatesInSqlite(database, {
        currentInstanceId: CURRENT_INSTANCE,
        nowIso: RECOVERED_AT
      });
      expect(first.reconciledIds).toEqual([
        "sql-legacy-null",
        "sql-pending-1",
        "sql-running-1",
        "sql-running-2"
      ]);
      expect(first.reconciledCount).toBe(4);
      expect(first.skippedIds).toEqual([]);

      const readRow = (id: string) =>
        database
          .prepare(`SELECT status, recovery_reason, recovered_at, updated_at FROM ${DEFAULT_EXECUTION_STATE_TABLE} WHERE execution_id = ?`)
          .get(id) as Record<string, unknown>;

      for (const id of first.reconciledIds) {
        expect(readRow(id)).toEqual({
          status: INTERRUPTED_BY_RESTART,
          recovery_reason: INSTANCE_RESTARTED_REASON,
          recovered_at: RECOVERED_AT,
          updated_at: RECOVERED_AT
        });
      }
      expect(readRow("sql-completed")).toEqual({
        status: "completed",
        recovery_reason: null,
        recovered_at: null,
        updated_at: "2026-12-24T00:00:00.000Z"
      });
      expect(readRow("sql-current-running").status).toBe("running");
      expect(readRow("sql-already-interrupted").recovered_at).toBe(
        "2026-12-24T09:00:00.000Z"
      );

      // Repeated call is idempotent and never overwrites terminal rows.
      const repeat = await reconcileOrphanExecutionStatesInSqlite(database, {
        currentInstanceId: CURRENT_INSTANCE,
        nowIso: "2026-12-25T10:05:00.000Z"
      });
      expect(repeat.reconciledCount).toBe(0);
      expect(readRow("sql-running-1").recovered_at).toBe(RECOVERED_AT);
      expect(readRow("sql-already-interrupted").recovery_reason).toBe(
        INSTANCE_RESTARTED_REASON
      );
      expect(readRow("sql-already-interrupted").updated_at).toBe(
        "2026-12-24T09:00:00.000Z"
      );

      // A second restart converges the row still live from the prior instance,
      // while leaving every terminal row untouched.
      const second = await reconcileOrphanExecutionStatesInSqlite(database, {
        currentInstanceId: "inst-next",
        nowIso: "2026-12-25T11:00:00.000Z"
      });
      expect(second.reconciledIds).toEqual(["sql-current-running"]);
      expect(readRow("sql-current-running").status).toBe(INTERRUPTED_BY_RESTART);
      expect(readRow("sql-running-1").recovered_at).toBe(RECOVERED_AT);
      expect(readRow("sql-already-interrupted").updated_at).toBe(
        "2026-12-24T09:00:00.000Z"
      );
      expect(readRow("sql-completed").status).toBe("completed");
    } finally {
      database.close();
    }
  });

  it("supports custom table/column mapping and rejects unsafe identifiers", async () => {
    const database = new Database(":memory:");
    try {
      ensureOrphanExecutionStateTable(database, {
        table: "custom_executions",
        executionIdColumn: "id",
        statusColumn: "state",
        instanceIdColumn: "owner_instance",
        recoveryReasonColumn: "reason",
        recoveredAtColumn: "recovered_time",
        updatedAtColumn: null
      });
      database
        .prepare(
          `INSERT INTO custom_executions (id, state, owner_instance, reason, recovered_time) VALUES (?, ?, ?, ?, ?)`
        )
        .run("custom-1", "running", OLD_INSTANCE, null, null);

      const store = createSqliteOrphanExecutionStore(database, {
        table: "custom_executions",
        executionIdColumn: "id",
        statusColumn: "state",
        instanceIdColumn: "owner_instance",
        recoveryReasonColumn: "reason",
        recoveredAtColumn: "recovered_time",
        updatedAtColumn: null
      });
      expect(store.markInterruptedByRestart({
        executionId: "custom-1",
        currentInstanceId: CURRENT_INSTANCE,
        recoveryReason: INSTANCE_RESTARTED_REASON,
        recoveredAt: RECOVERED_AT
      })).toBe(true);
      // Terminal transition is a no-op and reports false.
      expect(store.markInterruptedByRestart({
        executionId: "custom-1",
        currentInstanceId: "inst-next",
        recoveryReason: INSTANCE_RESTARTED_REASON,
        recoveredAt: "2026-12-25T12:00:00.000Z"
      })).toBe(false);
      const row = database
        .prepare("SELECT state, reason, recovered_time FROM custom_executions WHERE id = ?")
        .get("custom-1") as Record<string, unknown>;
      expect(row).toEqual({
        state: INTERRUPTED_BY_RESTART,
        reason: INSTANCE_RESTARTED_REASON,
        recovered_time: RECOVERED_AT
      });

      expect(() =>
        ensureOrphanExecutionStateTable(database, { table: "bad; DROP TABLE x" })
      ).toThrow(/Invalid SQLite identifier/);
      expect(() =>
        createSqliteOrphanExecutionStore(database, { statusColumn: "bad-column" })
      ).toThrow(/Invalid SQLite identifier/);
    } finally {
      database.close();
    }
  });

  it("ignores records already owned by the current instance in SQL", async () => {
    const database = new Database(":memory:");
    try {
      const store = createSqliteOrphanExecutionStore(database);
      ensureOrphanExecutionStateTable(database);
      database
        .prepare(
          `INSERT INTO execution_records (execution_id, status, instance_id) VALUES (?, ?, ?)`
        )
        .run("mine", "running", CURRENT_INSTANCE);
      const report = await reconcileOrphanExecutionStates(store, {
        currentInstanceId: CURRENT_INSTANCE,
        nowIso: RECOVERED_AT
      });
      expect(report.orphanCandidateCount).toBe(0);
      expect(report.reconciledCount).toBe(0);
      const row = database
        .prepare("SELECT status FROM execution_records WHERE execution_id = ?")
        .get("mine") as { status: string };
      expect(row.status).toBe("running");
    } finally {
      database.close();
    }
  });
});
