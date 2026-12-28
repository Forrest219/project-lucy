/**
 * REQ-0171 T09B / Spec §4 — operation claim + guarded abort kernel.
 *
 * Scope guard for THIS slice: exactly two writer verbs on the reviewed WAL
 * schema (`wal-schema.ts`), and nothing else.
 *
 *   - `claim(operationId, actor, requestDigest)` maps to Spec §4
 *     `claimOrReplayOperation`: ONE short `BEGIN IMMEDIATE` that either
 *     acquires a fresh in-flight claim (status `claimed`) or proves the exact
 *     prior fate of that operation id. No compilation, no directory scan, no
 *     guard install ever happens inside this transaction.
 *   - `confirmNotCommitted(operationId, writerGeneration)` maps to Spec §4
 *     `confirmAndRecordNotCommitted`: the guarded abort for an operation that
 *     failed BEFORE commit. In ONE immediate transaction it demands the exact
 *     (operationId, writerGeneration) guard identity plus the exact
 *     `claimed` / `pending` rows, then moves BOTH the operation state and the
 *     guard state to `not_committed`. Wrong identity, a guard that already
 *     resolved, or a commit that already persisted all fail safe with every
 *     byte unchanged.
 *
 * Deliberately NOT here: the terminal commit itself (policy write,
 * `policy_revisions`, receipt write — a later slice), guard install/release,
 * runtime-ack flips, `AccessStore` wiring, routes, YAML projection and any
 * DDL change. The physical schema is owned by `wal-schema.ts`; this slice
 * only uses it.
 *
 * Replay / secrecy contract:
 *   - A stored `committed` receipt replays ONLY to the same actor with the
 *     same request digest. Anything else — different actor, or same actor
 *     with a different digest — receives the identical generic
 *     `{ status: "conflict" }`: a foreign actor cannot tell whether the
 *     operation id even exists beyond that generic conflict.
 *   - This module never logs. Error messages and outcomes carry field NAMES
 *     only — never actor, digest or receipt content — so no secret material
 *     reaches diagnostics.
 */

import type { WalConnection } from "./wal-schema.js";
import { markWalPublishDurableBoundary } from "../runtime/publish-verification-timing.js";
import { isWalAdmissionOpen } from "./wal-admission.js";

/** `idempotency_keys.status` domain, mirroring the DDL CHECK exactly. */
export type OperationStatus = "claimed" | "committed" | "not_committed" | "recovery_required";

/** `revocation_guards.state` domain, mirroring the DDL CHECK exactly. */
export type GuardRowState = "pending" | "released" | "not_committed";

export interface ClaimOperationInput {
  /** C3 reserves the actor-independent key even across a crash or rollback.
   * This is only a hash, not a persisted-stage receipt or delivery proof. */
  readonly delegated?: { readonly keyHash: string };
  readonly operationId: string;
  readonly actor: string;
  readonly requestDigest: string;
}

/**
 * Exact fate proof for `claim`. `conflict` is deliberately shape-identical
 * for every mismatch cause; `committed` replays the stored receipt verbatim
 * (parsed JSON) together with the durable `policyRev` as the commit proof.
 */
export type OperationClaimOutcome =
  | { readonly status: "claimed" }
  | { readonly status: "in_progress" }
  | { readonly status: "committed"; readonly policyRev: number; readonly receipt: unknown }
  | { readonly status: "not_committed" }
  | { readonly status: "recovery_required" }
  | { readonly status: "conflict" };

/** What the in-transaction abort predicate may see: the exact identity only. */
export interface OperationAbortContext {
  readonly operationId: string;
  readonly writerGeneration: number;
}

export interface AbortOperationInput {
  readonly operationId: string;
  readonly writerGeneration: number;
  /**
   * Optional extra predicate evaluated INSIDE the same immediate transaction,
   * after both CAS transitions have been issued but before commit. Returning
   * anything but `true` — or throwing — rolls back EVERY write of this abort
   * (`idempotency_keys` and `revocation_guards` together). This is the seam
   * the commit-time joint-invariant checks plug into.
   */
  readonly verify?: (context: OperationAbortContext) => boolean;
}

export type OperationAbortRejectReason =
  /** No such operation id, or no guard row at (operationId, writerGeneration). */
  | "identity_mismatch"
  /** The terminal commit is already durable; aborting must never clobber it. */
  | "commit_already_persisted"
  /** Operation row exists but is not `claimed` (already `not_committed` / `recovery_required`). */
  | "operation_not_claimed"
  /** Guard row exists but is no longer `pending` (already resolved). */
  | "guard_not_pending"
  /** The caller predicate rejected the abort after the CAS transitions ran. */
  | "verification_failed";

export type OperationAbortOutcome =
  | { readonly status: "not_committed" }
  | { readonly status: "rejected"; readonly reason: OperationAbortRejectReason };

export type OperationClaimErrorCode = "invalid_input";

export class OperationClaimError extends Error {
  readonly code: OperationClaimErrorCode;

  constructor(code: OperationClaimErrorCode, message: string) {
    super(message);
    this.name = "OperationClaimError";
    this.code = code;
  }
}

/** Typed, synchronous writer face for the control-plane sole writer. */
export interface OperationClaimWriter {
  readonly dbPath: string;
  claim(input: ClaimOperationInput): OperationClaimOutcome;
  confirmNotCommitted(input: AbortOperationInput): OperationAbortOutcome;
  /**
   * REQ-0171 D171-02 — writer-start sweep. Only valid before this process has
   * claimed anything. Every `claimed` row still durable at that point belongs to
   * a previous writer that died before commit, so it moves to `not_committed`
   * together with its pending guard rows, in one immediate transaction.
   * Rows with a committed `policy_rev` on any guard, or named by any
   * `policy_revisions` row, are never touched.
   * Refused (no rows touched, `skipped` set) once this writer has claimed.
   *
   * Swept guard rows keep `resolved_at = NULL`: the data plane may still hold
   * them in memory until a release is confirmed (see `markSweptGuardReleased`).
   */
  sweepOrphanedClaims(): OrphanedClaimSweep;
  /**
   * Every swept guard whose data-plane release is still unconfirmed, including
   * those left by earlier writer generations. Read-only; valid at any time.
   */
  listUnreleasedSweptGuards(): ReadonlyArray<GuardIdentityRef>;
  /**
   * Durably record that the data plane confirmed the release of one swept
   * guard. Idempotent: `false` when the row is absent, not a swept guard, or
   * already marked.
   */
  markSweptGuardReleased(identity: GuardIdentityRef): boolean;
}

export interface GuardIdentityRef {
  readonly operationId: string;
  readonly writerGeneration: number;
}

export interface OrphanedClaimSweep {
  readonly swept: ReadonlyArray<GuardIdentityRef>;
  /** Set only when the sweep was refused and nothing was touched. */
  readonly skipped?: "in_transaction" | "writer_already_claimed";
}

/** Internal control-flow signal: roll back the immediate transaction while
 *  returning a typed rejected outcome to the caller. Never crosses the API. */
class AbortRollback extends Error {
  constructor(readonly reason: OperationAbortRejectReason) {
    super("operation abort rejected; rolling back");
    this.name = "AbortRollback";
  }
}

/** Row shape of `idempotency_keys` as read inside the transactions. */
interface IdempotencyRow {
  operation_id: string;
  actor: string;
  request_digest: string;
  status: OperationStatus;
  policy_rev: number | null;
  persisted: 0 | 1;
  runtime_ack: 0 | 1;
  receipt: string | null;
  created_at: string;
  updated_at: string;
}

/** Row shape of `revocation_guards` as read inside the transactions. */
interface GuardRow {
  operation_id: string;
  writer_generation: number;
  state: GuardRowState;
  policy_rev: number | null;
}

const MAX_IDENTIFIER_LENGTH = 256;

function nowIso(): string {
  return new Date().toISOString();
}

function requireIdentifier(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_IDENTIFIER_LENGTH) {
    throw new OperationClaimError(
      "invalid_input",
      `operation claims require a non-empty ${field} of at most ${MAX_IDENTIFIER_LENGTH} characters`
    );
  }
}

function requireNonNegativeGeneration(field: string, value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new OperationClaimError("invalid_input", `operation aborts require ${field} to be a non-negative safe integer`);
  }
}

function validateClaimInput(input: ClaimOperationInput): void {
  if (input === null || typeof input !== "object") {
    throw new OperationClaimError("invalid_input", "operation claims require an input object");
  }
  requireIdentifier("operationId", input.operationId);
  requireIdentifier("actor", input.actor);
  requireIdentifier("requestDigest", input.requestDigest);
}

function validateAbortInput(input: AbortOperationInput): void {
  if (input === null || typeof input !== "object") {
    throw new OperationClaimError("invalid_input", "operation aborts require an input object");
  }
  requireIdentifier("operationId", input.operationId);
  requireNonNegativeGeneration("writerGeneration", input.writerGeneration);
  if (input.verify !== undefined && typeof input.verify !== "function") {
    throw new OperationClaimError("invalid_input", "operation aborts require verify to be a function when provided");
  }
}

export function createOperationClaimWriter(conn: WalConnection): OperationClaimWriter {
  if (conn.role !== "control-writer") throw new Error("access_writer_connection_required");
  const db = conn.db;
  const selectOperation = db.prepare(
    `SELECT operation_id, actor, request_digest, status, policy_rev, persisted, runtime_ack,
            receipt, created_at, updated_at
       FROM idempotency_keys
      WHERE operation_id = ?`
  );
  const insertClaim = db.prepare(
    `INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, receipt, created_at, updated_at)
     VALUES (?, ?, ?, 'claimed', ?, ?, ?)`
  );
  const selectGuard = db.prepare(
    `SELECT operation_id, writer_generation, state, policy_rev
       FROM revocation_guards
      WHERE operation_id = ? AND writer_generation = ?`
  );
  const abortOperation = db.prepare(
    `UPDATE idempotency_keys
        SET status = 'not_committed', updated_at = ?
      WHERE operation_id = ? AND status = 'claimed'`
  );
  const abortGuard = db.prepare(
    `UPDATE revocation_guards
        SET state = 'not_committed', resolved_at = ?
      WHERE operation_id = ? AND writer_generation = ? AND state = 'pending'`
  );

  const claimInTransaction = db.transaction((input: ClaimOperationInput): OperationClaimOutcome => {
    const row = selectOperation.get(input.operationId) as IdempotencyRow | undefined;
    if (row === undefined) {
      const now = nowIso();
      markWalPublishDurableBoundary(conn.dbPath);
      if (input.delegated && (!input.actor.startsWith("mcp:") || !/^[a-f0-9]{64}$/.test(input.delegated.keyHash))) {
        throw new OperationClaimError("invalid_input", "invalid delegated claim");
      }
      const reservation = input.delegated ? JSON.stringify({ delegated: { keyHash: input.delegated.keyHash } }) : null;
      insertClaim.run(input.operationId, input.actor, input.requestDigest, reservation, now, now);
      return { status: "claimed" };
    }
    if (row.actor !== input.actor || row.request_digest !== input.requestDigest) {
      return { status: "conflict" };
    }
    switch (row.status) {
      case "claimed":
        return { status: "in_progress" };
      case "committed": {
        if (row.policy_rev === null || row.receipt === null || row.persisted !== 1) return { status: "recovery_required" };
        const receipt = JSON.parse(row.receipt) as {
          operationId?: unknown; policyRev?: unknown; persisted?: unknown; runtimeAck?: unknown;
        } | null;
        if (!receipt || receipt.operationId !== input.operationId || receipt.policyRev !== row.policy_rev ||
            receipt.persisted !== true || receipt.runtimeAck !== Boolean(row.runtime_ack)) return { status: "recovery_required" };
        return { status: "committed", policyRev: row.policy_rev, receipt };
      }
      case "not_committed":
        return { status: "not_committed" };
      case "recovery_required":
        return { status: "recovery_required" };
    }
  });

  const abortInTransaction = db.transaction((input: AbortOperationInput): OperationAbortOutcome => {
    const reject = (reason: OperationAbortRejectReason): never => {
      throw new AbortRollback(reason);
    };
    const operation = selectOperation.get(input.operationId) as IdempotencyRow | undefined;
    if (operation === undefined) return reject("identity_mismatch");
    if (operation.status === "committed") return reject("commit_already_persisted");
    if (operation.status !== "claimed") return reject("operation_not_claimed");
    const guard = selectGuard.get(input.operationId, input.writerGeneration) as GuardRow | undefined;
    if (guard === undefined) return reject("identity_mismatch");
    if (guard.policy_rev !== null) return reject("commit_already_persisted");
    if (guard.state !== "pending") return reject("guard_not_pending");
    const now = nowIso();
    if (abortOperation.run(now, input.operationId).changes !== 1) return reject("operation_not_claimed");
    if (abortGuard.run(now, input.operationId, input.writerGeneration).changes !== 1) {
      return reject("guard_not_pending");
    }
    const context: OperationAbortContext = {
      operationId: input.operationId,
      writerGeneration: input.writerGeneration
    };
    if (input.verify !== undefined && input.verify(context) !== true) return reject("verification_failed");
    return { status: "not_committed" };
  });

  const selectOrphans = db.prepare(
    `SELECT operation_id FROM idempotency_keys k
      WHERE k.status = 'claimed'
        AND NOT EXISTS (SELECT 1 FROM revocation_guards g
                         WHERE g.operation_id = k.operation_id AND g.policy_rev IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM policy_revisions p WHERE p.operation_id = k.operation_id)`
  );
  const selectPendingGuardGenerations = db.prepare(
    `SELECT writer_generation FROM revocation_guards
      WHERE operation_id = ? AND state = 'pending' AND policy_rev IS NULL`
  );
  // `resolved_at` stays NULL until the data plane confirms the release. Only
  // this sweep produces `not_committed` rows without `resolved_at`.
  const sweepGuard = db.prepare(
    `UPDATE revocation_guards SET state = 'not_committed', resolved_at = NULL
      WHERE operation_id = ? AND writer_generation = ? AND state = 'pending' AND policy_rev IS NULL`
  );
  const sweepOperation = db.prepare(
    `UPDATE idempotency_keys SET status = 'not_committed', updated_at = ?
      WHERE operation_id = ? AND status = 'claimed'`
  );
  const sweepInTransaction = db.transaction((): OrphanedClaimSweep => {
    const now = nowIso();
    const swept: GuardIdentityRef[] = [];
    for (const { operation_id: operationId } of selectOrphans.all() as Array<{ operation_id: string }>) {
      const generations = selectPendingGuardGenerations.all(operationId) as Array<{ writer_generation: number }>;
      for (const { writer_generation: writerGeneration } of generations) {
        if (sweepGuard.run(operationId, writerGeneration).changes === 1) {
          swept.push({ operationId, writerGeneration });
        }
      }
      sweepOperation.run(now, operationId);
    }
    return { swept };
  });
  const unreleasedSweptGuard = `g.state = 'not_committed' AND g.resolved_at IS NULL AND g.policy_rev IS NULL
        AND EXISTS (SELECT 1 FROM idempotency_keys k WHERE k.operation_id = g.operation_id AND k.status = 'not_committed')
        AND NOT EXISTS (SELECT 1 FROM policy_revisions p WHERE p.operation_id = g.operation_id)`;
  const selectUnreleasedSwept = db.prepare(
    `SELECT g.operation_id AS operationId, g.writer_generation AS writerGeneration
       FROM revocation_guards g
      WHERE ${unreleasedSweptGuard}
      ORDER BY g.installed_at, g.operation_id, g.writer_generation`
  );
  const markReleased = db.prepare(
    `UPDATE revocation_guards AS g SET resolved_at = ?
      WHERE g.operation_id = ? AND g.writer_generation = ? AND ${unreleasedSweptGuard}`
  );

  // Once this writer has attempted a claim, its own in-flight rows are no longer
  // "orphans of a previous writer"; sweeping after that point would be unsafe.
  let claimAttempted = false;
  return {
    dbPath: conn.dbPath,
    sweepOrphanedClaims(): OrphanedClaimSweep {
      if (db.inTransaction) return { swept: [], skipped: "in_transaction" };
      if (claimAttempted) return { swept: [], skipped: "writer_already_claimed" };
      return sweepInTransaction.immediate();
    },
    listUnreleasedSweptGuards(): ReadonlyArray<GuardIdentityRef> {
      return selectUnreleasedSwept.all() as GuardIdentityRef[];
    },
    markSweptGuardReleased(identity: GuardIdentityRef): boolean {
      requireIdentifier("operationId", identity?.operationId);
      requireNonNegativeGeneration("writerGeneration", identity.writerGeneration);
      if (db.inTransaction) return false;
      return markReleased.run(nowIso(), identity.operationId, identity.writerGeneration).changes === 1;
    },
    claim(input: ClaimOperationInput): OperationClaimOutcome {
      validateClaimInput(input);
      if (db.inTransaction && !isWalAdmissionOpen(db)) return { status: "recovery_required" };
      claimAttempted = true;
      return claimInTransaction.immediate(input);
    },
    confirmNotCommitted(input: AbortOperationInput): OperationAbortOutcome {
      validateAbortInput(input);
      if (db.inTransaction && !isWalAdmissionOpen(db)) return { status: "rejected", reason: "verification_failed" };
      try {
        return abortInTransaction.immediate(input);
      } catch (error) {
        if (error instanceof AbortRollback) {
          return { status: "rejected", reason: error.reason };
        }
        throw error;
      }
    }
  };
}
