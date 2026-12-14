import { openControlWriterConnection } from "./wal-schema.js";
/**
 * REQ-0171 T09B / Spec §4 — claim + guarded abort kernel tests.
 *
 * Real temp-file better-sqlite3 databases throughout. Coverage includes the
 * two-connection lock race, full rollback of BOTH rows on a forced failed
 * in-transaction predicate, and raced abort vs. terminal state. No secret
 * material appears in fixtures, outcomes or diagnostics.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withPublishVerificationTiming } from "../runtime/publish-verification-timing.js";

import {
  OperationClaimError,
  createOperationClaimWriter,
  type OperationClaimOutcome,
  type OperationClaimWriter
} from "./wal-operation-claims.js";

let dir: string;
let dbPath: string;
const closables: Array<{ close(): void }> = [];

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "req0171-t09b-"));
  dbPath = path.join(dir, "authority.sqlite");
});

afterEach(async () => {
  let closer = closables.pop();
  while (closer !== undefined) {
    closer.close();
    closer = closables.pop();
  }
  await rm(dir, { recursive: true, force: true });
});

function openWriter(options?: { busyTimeoutMs?: number }): OperationClaimWriter {
  const connection = openControlWriterConnection(dbPath, options);
  closables.push(connection);
  return createOperationClaimWriter(connection);
}

/** A second raw read/write connection, used for setup, inspection and racing. */
function openSecondConnection(busyTimeoutMs = 250): Database.Database {
  const db = new Database(dbPath, { timeout: busyTimeoutMs });
  db.pragma("foreign_keys = ON");
  closables.push(db);
  return db;
}

/** Short-lived readonly probe: always observes the latest COMMITTED state. */
function probe<T>(fn: (db: Database.Database) => T): T {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

interface OperationRowProbe {
  actor: string;
  request_digest: string;
  status: string;
  policy_rev: number | null;
  persisted: number;
  runtime_ack: number;
  receipt: string | null;
  created_at: string;
  updated_at: string;
}

interface GuardRowProbe {
  operation_id: string;
  writer_generation: number;
  state: string;
  resolved_at: string | null;
}

function readOperation(operationId: string): OperationRowProbe | undefined {
  return probe((db) =>
    db
      .prepare(
        `SELECT actor, request_digest, status, policy_rev, persisted, runtime_ack, receipt, created_at, updated_at
           FROM idempotency_keys WHERE operation_id = ?`
      )
      .get(operationId) as OperationRowProbe | undefined
  );
}

function readGuard(operationId: string, writerGeneration: number): GuardRowProbe | undefined {
  return probe((db) =>
    db
      .prepare(
        `SELECT operation_id, writer_generation, state, resolved_at
           FROM revocation_guards WHERE operation_id = ? AND writer_generation = ?`
      )
      .get(operationId, writerGeneration) as GuardRowProbe | undefined
  );
}

function installGuard(operationId: string, writerGeneration: number): void {
  const db = openSecondConnection();
  db.prepare(
    `INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
     VALUES (?, ?, 'pending', ?, ?)`
  ).run(operationId, writerGeneration, JSON.stringify({ narrowing: true }), new Date().toISOString());
}

/** Stand-in for the later terminal-commit slice: the exact durable committed row. */
function simulateCommittedOperation(operationId: string, receipt: unknown): void {
  const db = openSecondConnection();
  const result = db
    .prepare(
      `UPDATE idempotency_keys
          SET status = 'committed', persisted = 1, policy_rev = 1, receipt = ?, updated_at = ?
        WHERE operation_id = ? AND status = 'claimed'`
    )
    .run(JSON.stringify(receipt), new Date().toISOString(), operationId);
  expect(result.changes).toBe(1);
}

function setOperationStatusExternally(operationId: string, status: "not_committed" | "recovery_required"): void {
  const db = openSecondConnection();
  db.prepare("UPDATE idempotency_keys SET status = ?, updated_at = ? WHERE operation_id = ?").run(
    status,
    new Date().toISOString(),
    operationId
  );
}

function setGuardStateExternally(operationId: string, writerGeneration: number, state: "not_committed"): void {
  const db = openSecondConnection();
  db.prepare("UPDATE revocation_guards SET state = ?, resolved_at = ? WHERE operation_id = ? AND writer_generation = ?").run(
    state,
    new Date().toISOString(),
    operationId,
    writerGeneration
  );
}

function expectClaimError(fn: () => unknown, field: string, forbidden?: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(OperationClaimError);
    const claimError = error as OperationClaimError;
    expect(claimError.code).toBe("invalid_input");
    expect(claimError.message).toContain(field);
    if (forbidden) {
      expect(claimError.message).not.toContain(forbidden);
    }
    return;
  }
  expect.unreachable("expected OperationClaimError(invalid_input)");
}

const CLAIM = { operationId: "op-1", actor: "admin-a", requestDigest: "sha256:aa01" } as const;

describe("fresh WAL claim observation", () => {
  it("marks only the fresh INSERT, excluding replay, conflict, in-progress and transaction refusal", async () => {
    dbPath = path.join(dir, ".lucy-access", "access.sqlite");
    await mkdir(path.dirname(dbPath));
    const connection = openControlWriterConnection(dbPath);
    closables.push(connection);
    const writer = createOperationClaimWriter(connection);
    const observe = async (action: () => unknown, marked: boolean): Promise<void> => {
      await withPublishVerificationTiming({ projectRoot: dir, enteredAtMs: performance.now(), waitMs: 0 }, async (timing) => {
        action();
        expect(timing.firstDurableBoundary).toBe(marked ? "wal_operation_claim" : undefined);
        if (marked) expect(timing.firstDurableAtMs).toBeGreaterThanOrEqual(timing.enteredAtMs);
        else expect(timing.firstDurableAtMs).toBeUndefined();
      });
    };
    await observe(() => expect(writer.claim(CLAIM)).toEqual({ status: "claimed" }), true);
    await observe(() => expect(writer.claim(CLAIM)).toEqual({ status: "in_progress" }), false);
    await observe(() => expect(writer.claim({ ...CLAIM, actor: "another-actor" })).toEqual({ status: "conflict" }), false);
    const receipt = { operationId: CLAIM.operationId, policyRev: 1, persisted: true, runtimeAck: false };
    simulateCommittedOperation(CLAIM.operationId, receipt);
    await observe(() => expect(writer.claim(CLAIM)).toEqual({ status: "committed", policyRev: 1, receipt }), false);
    connection.db.exec("BEGIN IMMEDIATE");
    try {
      await observe(() => expect(writer.claim({ ...CLAIM, operationId: "op-refused" })).toEqual({ status: "recovery_required" }), false);
      expect(connection.db.prepare("SELECT 1 FROM idempotency_keys WHERE operation_id = 'op-refused'").get()).toBeUndefined();
    } finally {
      connection.db.exec("ROLLBACK");
    }
    await observe(() => expect(() => writer.claim({ ...CLAIM, operationId: "" })).toThrow(OperationClaimError), false);
  });
});

describe("claim()", () => {
  it("claims a fresh operation id with an exact in-flight row", () => {
    const writer = openWriter();
    expect(writer.claim(CLAIM)).toEqual({ status: "claimed" });

    const row = readOperation(CLAIM.operationId);
    expect(row).toMatchObject({
      actor: CLAIM.actor,
      request_digest: CLAIM.requestDigest,
      status: "claimed",
      policy_rev: null,
      persisted: 0,
      runtime_ack: 0,
      receipt: null
    });
    expect(row?.created_at).toBeTruthy();
    expect(row?.created_at).toBe(row?.updated_at);
  });

  it("reports in_progress when the same actor re-enters a claimed operation", () => {
    const writer = openWriter();
    expect(writer.claim(CLAIM)).toEqual({ status: "claimed" });
    const before = readOperation(CLAIM.operationId);

    expect(writer.claim(CLAIM)).toEqual({ status: "in_progress" });
    expect(probe((db) => db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get())).toEqual({ n: 1 });
    expect(readOperation(CLAIM.operationId)).toEqual(before);
  });

  it("answers one generic conflict shape for every identity mismatch cause", () => {
    const writer = openWriter();
    writer.claim(CLAIM);

    const outcomes: OperationClaimOutcome[] = [
      writer.claim({ ...CLAIM, actor: "admin-b" }),
      writer.claim({ ...CLAIM, requestDigest: "sha256:other" }),
      writer.claim({ ...CLAIM, actor: "admin-b", requestDigest: "sha256:other" })
    ];
    for (const outcome of outcomes) {
      expect(outcome).toEqual({ status: "conflict" });
      expect(Object.keys(outcome)).toEqual(["status"]);
    }
    // The conflict reveals nothing: the stored row is untouched.
    expect(readOperation(CLAIM.operationId)?.status).toBe("claimed");
  });

  it("replays the committed receipt only to the same actor with the same digest", () => {
    const RECEIPT = { operationId: CLAIM.operationId, baseRev: 0, policyRev: 1, persisted: true, runtimeAck: false };
    const writer = openWriter();
    writer.claim(CLAIM);
    simulateCommittedOperation(CLAIM.operationId, RECEIPT);

    const replay = writer.claim(CLAIM);
    expect(replay).toEqual({ status: "committed", policyRev: 1, receipt: RECEIPT });
    expect(writer.claim(CLAIM)).toEqual(replay);

    expect(writer.claim({ ...CLAIM, actor: "mallory" })).toEqual({ status: "conflict" });
    expect(writer.claim({ ...CLAIM, requestDigest: "sha256:evil" })).toEqual({ status: "conflict" });
    expect(writer.claim({ ...CLAIM, actor: "mallory", requestDigest: "sha256:evil" })).toEqual({ status: "conflict" });
  });

  it("keeps terminal and recovery operations closed to any actor", () => {
    const writer = openWriter();
    writer.claim(CLAIM);
    setOperationStatusExternally(CLAIM.operationId, "not_committed");
    expect(writer.claim(CLAIM)).toEqual({ status: "not_committed" });
    expect(writer.claim({ ...CLAIM, actor: "mallory" })).toEqual({ status: "conflict" });

    const other = { operationId: "op-2", actor: CLAIM.actor, requestDigest: CLAIM.requestDigest };
    writer.claim(other);
    setOperationStatusExternally(other.operationId, "recovery_required");
    expect(writer.claim(other)).toEqual({ status: "recovery_required" });
    expect(writer.claim({ ...other, actor: "mallory" })).toEqual({ status: "conflict" });
  });

  it("refuses an uncorrelated receipt and never reports a nested claim as durable", () => {
    const connection = openControlWriterConnection(dbPath);
    closables.push(connection);
    const writer = createOperationClaimWriter(connection);
    expect(connection.db.transaction(() => writer.claim(CLAIM))()).toEqual({ status: "recovery_required" });
    expect(readOperation(CLAIM.operationId)).toBeUndefined();
    writer.claim(CLAIM);
    simulateCommittedOperation(CLAIM.operationId, {
      operationId: "different-operation", policyRev: 1, persisted: true, runtimeAck: false
    });
    expect(writer.claim(CLAIM)).toEqual({ status: "recovery_required" });
  });

  it("rejects invalid input without touching the database or echoing values", () => {
    const writer = openWriter();
    expectClaimError(() => writer.claim({ operationId: "", actor: "a", requestDigest: "d" }), "operationId");
    expectClaimError(
      () => writer.claim({ operationId: "op", actor: "", requestDigest: "d" }),
      "actor",
      ""
    );
    const oversizedDigest = `sha256:${"f".repeat(300)}`;
    expectClaimError(
      () => writer.claim({ operationId: "op", actor: "a", requestDigest: oversizedDigest }),
      "requestDigest",
      oversizedDigest
    );
    expect(probe((db) => db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get())).toEqual({ n: 0 });
  });
});

describe("confirmNotCommitted()", () => {
  it("moves the operation and the exact guard row to not_committed in one transaction", () => {
    const writer = openWriter();
    writer.claim(CLAIM);
    writer.claim({ ...CLAIM, operationId: "op-2" });
    installGuard(CLAIM.operationId, 7);
    installGuard(CLAIM.operationId, 9);
    installGuard("op-2", 7);

    expect(writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: 7 })).toEqual({
      status: "not_committed"
    });

    expect(readOperation(CLAIM.operationId)?.status).toBe("not_committed");
    const resolved = readGuard(CLAIM.operationId, 7);
    expect(resolved?.state).toBe("not_committed");
    expect(resolved?.resolved_at).toBeTruthy();
    // Exact-row scoping: neither the other generation nor the other operation moved.
    expect(readGuard(CLAIM.operationId, 9)).toMatchObject({ state: "pending", resolved_at: null });
    expect(readOperation("op-2")?.status).toBe("claimed");
    expect(readGuard("op-2", 7)).toMatchObject({ state: "pending", resolved_at: null });
  });

  it("fails safely when the identity is wrong", () => {
    const writer = openWriter();
    writer.claim(CLAIM);
    installGuard(CLAIM.operationId, 7);

    expect(writer.confirmNotCommitted({ operationId: "op-missing", writerGeneration: 7 })).toEqual({
      status: "rejected",
      reason: "identity_mismatch"
    });
    expect(writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: 8 })).toEqual({
      status: "rejected",
      reason: "identity_mismatch"
    });
    const claimedOnly = { ...CLAIM, operationId: "op-noguard" };
    writer.claim(claimedOnly);
    expect(writer.confirmNotCommitted({ operationId: claimedOnly.operationId, writerGeneration: 0 })).toEqual({
      status: "rejected",
      reason: "identity_mismatch"
    });

    expect(readOperation(CLAIM.operationId)?.status).toBe("claimed");
    expect(readGuard(CLAIM.operationId, 7)).toMatchObject({ state: "pending", resolved_at: null });
    expect(readOperation("op-missing")).toBeUndefined();
  });

  it("fails safely when the commit already persisted", () => {
    const RECEIPT = { operationId: CLAIM.operationId, baseRev: 0, policyRev: 1, persisted: true, runtimeAck: false };
    const writer = openWriter();
    writer.claim(CLAIM);
    installGuard(CLAIM.operationId, 3);
    simulateCommittedOperation(CLAIM.operationId, RECEIPT);

    expect(writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: 3 })).toEqual({
      status: "rejected",
      reason: "commit_already_persisted"
    });

    const row = readOperation(CLAIM.operationId);
    expect(row).toMatchObject({ status: "committed", persisted: 1, policy_rev: 1 });
    expect(row?.receipt).toBe(JSON.stringify(RECEIPT));
    expect(readGuard(CLAIM.operationId, 3)).toMatchObject({ state: "pending", resolved_at: null });
  });

  it("rejects a raced abort against a terminal state without clobbering anything", () => {
    const writer = openWriter();
    writer.claim(CLAIM);
    installGuard(CLAIM.operationId, 1);

    expect(writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: 1 })).toEqual({
      status: "not_committed"
    });
    const resolvedAt = readGuard(CLAIM.operationId, 1)?.resolved_at;
    expect(writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: 1 })).toEqual({
      status: "rejected",
      reason: "operation_not_claimed"
    });
    expect(readOperation(CLAIM.operationId)?.status).toBe("not_committed");
    expect(readGuard(CLAIM.operationId, 1)?.resolved_at).toBe(resolvedAt);

    // Guard raced away by someone else while the operation still hangs in `claimed`:
    // the operation state must NOT be flipped by an abort whose predicate failed.
    const raced = { ...CLAIM, operationId: "op-raced" };
    writer.claim(raced);
    installGuard(raced.operationId, 1);
    setGuardStateExternally(raced.operationId, 1, "not_committed");
    expect(writer.confirmNotCommitted({ operationId: raced.operationId, writerGeneration: 1 })).toEqual({
      status: "rejected",
      reason: "guard_not_pending"
    });
    expect(readOperation(raced.operationId)?.status).toBe("claimed");
    expect(readGuard(raced.operationId, 1)?.state).toBe("not_committed");
  });

  it("rolls back every write when the in-transaction predicate fails", () => {
    const writer = openWriter();
    writer.claim(CLAIM);
    installGuard(CLAIM.operationId, 5);
    const before = {
      operation: readOperation(CLAIM.operationId),
      guard: readGuard(CLAIM.operationId, 5)
    };
    expect(before.operation?.status).toBe("claimed");
    expect(before.guard?.state).toBe("pending");

    const seenContexts: unknown[] = [];
    const outcome = writer.confirmNotCommitted({
      operationId: CLAIM.operationId,
      writerGeneration: 5,
      verify: (context) => {
        seenContexts.push(context);
        return false;
      }
    });
    expect(outcome).toEqual({ status: "rejected", reason: "verification_failed" });
    expect(seenContexts).toEqual([{ operationId: CLAIM.operationId, writerGeneration: 5 }]);

    // Read from a SECOND connection: not one byte of the abort survived.
    const inspect = openSecondConnection();
    const opRow = inspect
      .prepare("SELECT status, updated_at FROM idempotency_keys WHERE operation_id = ?")
      .get(CLAIM.operationId) as OperationRowProbe;
    const guardRow = inspect
      .prepare("SELECT state, resolved_at FROM revocation_guards WHERE operation_id = ? AND writer_generation = ?")
      .get(CLAIM.operationId, 5) as GuardRowProbe;
    expect(opRow).toMatchObject({ status: "claimed", updated_at: before.operation?.updated_at });
    expect(guardRow).toMatchObject({ state: "pending", resolved_at: null });

    // A throwing predicate also rolls back completely and the writer stays usable.
    expect(() =>
      writer.confirmNotCommitted({
        operationId: CLAIM.operationId,
        writerGeneration: 5,
        verify: () => {
          throw new Error("boom");
        }
      })
    ).toThrowError(/boom/);
    expect(readOperation(CLAIM.operationId)?.status).toBe("claimed");
    expect(readGuard(CLAIM.operationId, 5)).toMatchObject({ state: "pending", resolved_at: null });
    expect(writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: 5 })).toEqual({
      status: "not_committed"
    });
  });

  it("rejects invalid input without touching any row", () => {
    const writer = openWriter();
    writer.claim(CLAIM);
    installGuard(CLAIM.operationId, 2);

    expectClaimError(
      () => writer.confirmNotCommitted({ operationId: "", writerGeneration: 2 }),
      "operationId",
      ""
    );
    expectClaimError(
      () => writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: -1 }),
      "writerGeneration",
      "-1"
    );
    expectClaimError(
      () => writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: 1.5 }),
      "writerGeneration",
      "1.5"
    );
    expect(readOperation(CLAIM.operationId)?.status).toBe("claimed");
    expect(readGuard(CLAIM.operationId, 2)).toMatchObject({ state: "pending", resolved_at: null });
  });
});

describe("two-connection contention", () => {
  it("loses the claim write race inside the bounded busy timeout without partial writes", () => {
    const writer = openWriter({ busyTimeoutMs: 150 });
    const racer = openSecondConnection();
    racer.exec("BEGIN IMMEDIATE");
    try {
      expect(() => writer.claim(CLAIM)).toThrowError(/database is locked/i);
      expect(probe((db) => db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get())).toEqual({ n: 0 });
    } finally {
      racer.exec("ROLLBACK");
    }
    expect(writer.claim(CLAIM)).toEqual({ status: "claimed" });
    expect(probe((db) => db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get())).toEqual({ n: 1 });
  });

  it("loses the abort write race the same way and still completes afterwards", () => {
    const writer = openWriter({ busyTimeoutMs: 150 });
    writer.claim(CLAIM);
    installGuard(CLAIM.operationId, 4);

    const racer = openSecondConnection();
    racer.exec("BEGIN IMMEDIATE");
    try {
      expect(() => writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: 4 })).toThrowError(
        /database is locked/i
      );
    } finally {
      racer.exec("ROLLBACK");
    }
    expect(readOperation(CLAIM.operationId)?.status).toBe("claimed");
    expect(readGuard(CLAIM.operationId, 4)).toMatchObject({ state: "pending", resolved_at: null });

    expect(writer.confirmNotCommitted({ operationId: CLAIM.operationId, writerGeneration: 4 })).toEqual({
      status: "not_committed"
    });
    expect(readGuard(CLAIM.operationId, 4)?.state).toBe("not_committed");
  });

  it("never blocks a live read snapshot: claim runs BEGIN IMMEDIATE, not EXCLUSIVE", () => {
    const writer = openWriter();
    const reader = openSecondConnection();
    reader.exec("BEGIN");
    const countRows = "SELECT COUNT(*) AS n FROM idempotency_keys";
    expect(reader.prepare(countRows).get()).toEqual({ n: 0 });

    // The writer takes its immediate write transaction while the reader snapshot lives.
    expect(writer.claim(CLAIM)).toEqual({ status: "claimed" });
    expect(reader.prepare(countRows).get()).toEqual({ n: 0 });
    reader.exec("COMMIT");
    expect(reader.prepare(countRows).get()).toEqual({ n: 1 });
  });
});

describe("sweepOrphanedClaims() — REQ-0171 D171-02 writer-start sweep", () => {
  it("moves an orphaned claim and its pending guard to not_committed in one step", () => {
    const prior = openWriter();
    expect(prior.claim(CLAIM)).toEqual({ status: "claimed" });
    installGuard(CLAIM.operationId, 1);

    // The sweep runs in the next process, before it has claimed anything.
    const next = openWriter();
    expect(next.sweepOrphanedClaims().swept).toEqual([{ operationId: CLAIM.operationId, writerGeneration: 1 }]);
    expect(readOperation(CLAIM.operationId)?.status).toBe("not_committed");
    // The data plane has not confirmed the release yet: no resolution time.
    expect(readGuard(CLAIM.operationId, 1)).toMatchObject({ state: "not_committed", resolved_at: null });
    expect(next.listUnreleasedSweptGuards()).toEqual([{ operationId: CLAIM.operationId, writerGeneration: 1 }]);
    // Idempotent: a second sweep finds nothing left to resolve.
    expect(next.sweepOrphanedClaims().swept).toEqual([]);
  });

  it("never sweeps a claimed row that a policy revision already names, even without a stamped guard", () => {
    const prior = openWriter();
    expect(prior.claim(CLAIM)).toEqual({ status: "claimed" });
    installGuard(CLAIM.operationId, 1);
    openSecondConnection().prepare(
      `INSERT INTO policy_revisions (policy_rev, base_rev, access_commit_rev, catalog_rev, row_policy_template_rev,
        operation_id, access_config_digest, source_map_version, enabled_tables_digest, guard_watermark,
        changed_role_ids, changed_agent_ids, participating_revs, committed_at)
       VALUES (1, 0, 1, 0, 0, ?, 'sha256:mid', 'sm-mid', 'et-mid', 0, '[]', '[]', '[]', ?)`
    ).run(CLAIM.operationId, new Date().toISOString());

    const next = openWriter();
    expect(next.sweepOrphanedClaims()).toEqual({ swept: [] });
    expect(readOperation(CLAIM.operationId)?.status).toBe("claimed");
    expect(readGuard(CLAIM.operationId, 1)).toMatchObject({ state: "pending", resolved_at: null });
    expect(next.listUnreleasedSweptGuards()).toEqual([]);
  });

  it("records a confirmed release once and only for swept guards", () => {
    const prior = openWriter();
    expect(prior.claim(CLAIM)).toEqual({ status: "claimed" });
    installGuard(CLAIM.operationId, 1);
    const aborted = { operationId: "op-aborted", actor: "admin-a", requestDigest: "sha256:cc03" } as const;
    expect(prior.claim(aborted)).toEqual({ status: "claimed" });
    installGuard(aborted.operationId, 2);
    // The live writer's own guarded abort already stamps resolved_at.
    expect(prior.confirmNotCommitted({ operationId: aborted.operationId, writerGeneration: 2 }))
      .toEqual({ status: "not_committed" });

    const next = openWriter();
    next.sweepOrphanedClaims();
    expect(next.listUnreleasedSweptGuards()).toEqual([{ operationId: CLAIM.operationId, writerGeneration: 1 }]);
    expect(next.markSweptGuardReleased({ operationId: aborted.operationId, writerGeneration: 2 })).toBe(false);
    expect(next.markSweptGuardReleased({ operationId: "op-missing", writerGeneration: 1 })).toBe(false);

    expect(next.markSweptGuardReleased({ operationId: CLAIM.operationId, writerGeneration: 1 })).toBe(true);
    expect(readGuard(CLAIM.operationId, 1)?.resolved_at).toBeTruthy();
    expect(next.listUnreleasedSweptGuards()).toEqual([]);
    expect(next.markSweptGuardReleased({ operationId: CLAIM.operationId, writerGeneration: 1 })).toBe(false);
  });

  it("keeps an unconfirmed swept guard owed across a second writer restart", () => {
    const first = openWriter();
    expect(first.claim(CLAIM)).toEqual({ status: "claimed" });
    installGuard(CLAIM.operationId, 1);

    // Second generation sweeps, then exits before the data plane confirms the release.
    const second = openWriter();
    expect(second.sweepOrphanedClaims().swept).toEqual([{ operationId: CLAIM.operationId, writerGeneration: 1 }]);

    // Third generation: nothing new to sweep, but the release is still owed.
    const third = openWriter();
    expect(third.sweepOrphanedClaims()).toEqual({ swept: [] });
    expect(third.listUnreleasedSweptGuards()).toEqual([{ operationId: CLAIM.operationId, writerGeneration: 1 }]);
    expect(third.markSweptGuardReleased({ operationId: CLAIM.operationId, writerGeneration: 1 })).toBe(true);

    const fourth = openWriter();
    expect(fourth.sweepOrphanedClaims()).toEqual({ swept: [] });
    expect(fourth.listUnreleasedSweptGuards()).toEqual([]);
  });

  it("leaves committed and recovery-required operations untouched", () => {
    // The previous writer leaves the rows; a fresh writer (next process) runs the start-up sweep.
    const prior = openWriter();
    expect(prior.claim(CLAIM)).toEqual({ status: "claimed" });
    simulateCommittedOperation(CLAIM.operationId, {
      operationId: CLAIM.operationId, policyRev: 1, persisted: true, runtimeAck: false
    });
    const other = { operationId: "op-2", actor: "admin-a", requestDigest: "sha256:bb02" } as const;
    expect(prior.claim(other)).toEqual({ status: "claimed" });
    setOperationStatusExternally(other.operationId, "recovery_required");

    const next = openWriter();
    expect(next.sweepOrphanedClaims()).toEqual({ swept: [] });
    expect(readOperation(CLAIM.operationId)?.status).toBe("committed");
    expect(readOperation(other.operationId)?.status).toBe("recovery_required");
  });

  it("never sweeps a claimed row whose guard already carries a committed policy_rev (partial-commit middle state)", () => {
    const prior = openWriter();
    expect(prior.claim(CLAIM)).toEqual({ status: "claimed" });
    installGuard(CLAIM.operationId, 1);
    // Middle state: a revision row names this operation and the guard carries its policy rev,
    // while the operation row never flipped to committed.
    const db = openSecondConnection();
    db.prepare(
      `INSERT INTO policy_revisions (policy_rev, base_rev, access_commit_rev, catalog_rev, row_policy_template_rev,
        operation_id, access_config_digest, source_map_version, enabled_tables_digest, guard_watermark,
        changed_role_ids, changed_agent_ids, participating_revs, committed_at)
       VALUES (2, 1, 1, 0, 0, ?, 'sha256:mid', 'sm-mid', 'et-mid', 0, '[]', '[]', '[]', ?)`
    ).run(CLAIM.operationId, new Date().toISOString());
    db.prepare("UPDATE revocation_guards SET policy_rev = 2 WHERE operation_id = ? AND writer_generation = ?")
      .run(CLAIM.operationId, 1);

    const next = openWriter();
    expect(next.sweepOrphanedClaims()).toEqual({ swept: [] });
    expect(readOperation(CLAIM.operationId)?.status).toBe("claimed");
    expect(readGuard(CLAIM.operationId, 1)?.state).toBe("pending");
    const stamped = openSecondConnection()
      .prepare("SELECT policy_rev FROM revocation_guards WHERE operation_id = ? AND writer_generation = ?")
      .pluck()
      .get(CLAIM.operationId, 1);
    expect(stamped).toBe(2);
  });

  it("refuses to sweep once this writer has attempted a claim, and touches nothing", () => {
    const prior = openWriter();
    expect(prior.claim(CLAIM)).toEqual({ status: "claimed" });
    installGuard(CLAIM.operationId, 1);

    const writer = openWriter();
    const other = { operationId: "op-2", actor: "admin-a", requestDigest: "sha256:bb02" } as const;
    expect(writer.claim(other)).toEqual({ status: "claimed" });
    expect(writer.sweepOrphanedClaims()).toEqual({ swept: [], skipped: "writer_already_claimed" });
    expect(readOperation(CLAIM.operationId)?.status).toBe("claimed");
    expect(readGuard(CLAIM.operationId, 1)?.state).toBe("pending");
  });
});
