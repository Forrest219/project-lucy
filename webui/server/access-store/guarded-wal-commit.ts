import type { NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import type { GuardAck } from "../runtime/access-guard-ack.js";
import { createOperationClaimWriter, type OperationClaimOutcome } from "./wal-operation-claims.js";
import { persistWalNarrowingGuard } from "./wal-guard-authority.js";
import { commitPreparedWalRevision, currentReceiptRuntimeUnproved, type PreparedWalChange, type WalCommitBaseline } from "./wal-revision-commit.js";
import { readPendingCutoffAtRevision, recordWalRuntimeAck, releaseWalGuardAfterCutoff, type WalRuntimeReceipt } from "./wal-runtime-receipts.js";
import { admitWalWrite } from "./wal-admission.js";
import type { PolicyRevisionNotice } from "./policy-revisions.js";
import type { WalConnection } from "./wal-schema.js";

export type WalDataPlaneActivation = {
  installGuard: (guard: NarrowingGuard) => Promise<GuardAck>;
  activatePolicy: (notice: PolicyRevisionNotice) => Promise<boolean>;
  /**
   * Optional exact CURRENT proof (REQ-0171 T09 R3): true only when the data
   * plane confirms this exact (operationId, rev, version) triple IS its
   * current active revision. Used by the bounded runtime-ack reconciliation;
   * the receipt may advance only after this proof or an exact activation ack.
   */
  confirmCurrent?: (expected: { operationId: string; rev: number; version: string }) => Promise<boolean>;
  confirmCutoff: (guard: NarrowingGuard, policyRev: number) => Promise<boolean>;
  reconcileGuard: (guard: NarrowingGuard) => Promise<void>;
};

type Result =
  | { status: "claim_refused"; claim: Exclude<OperationClaimOutcome, { status: "claimed" }> }
  | { status: "not_committed"; operationId: string; reason: string }
  | { status: "recovery_required"; operationId: string; receipt?: WalRuntimeReceipt }
  | { status: "committed"; receipt: WalRuntimeReceipt };

function closeClaimWithoutGuard(db: WalConnection["db"], identity: { operationId: string; actor: string; requestDigest: string }): Promise<boolean> {
  return admitWalWrite(db, "wal-claim", () => {
    const { operationId, actor, requestDigest } = identity;
    return db.transaction(() => db.prepare(`UPDATE idempotency_keys SET status = 'not_committed', updated_at = ?
      WHERE operation_id = ? AND actor = ? AND request_digest = ? AND status = 'claimed'
        AND NOT EXISTS (SELECT 1 FROM revocation_guards WHERE operation_id = ? AND state = 'pending')`)
      .run(new Date().toISOString(), operationId, actor, requestDigest, operationId).changes === 1).immediate();
  });
}

/** Commit an already authorized and compiled mutation through the sole writer and its independent data plane. */
export async function commitGuardedWalChange(connection: WalConnection, change: PreparedWalChange,
  guard: NarrowingGuard | undefined, dataPlane: WalDataPlaneActivation): Promise<Result> {
  const { db } = connection;
  const { operationId, actor, requestDigest } = change;
  const recovery = (receipt?: WalRuntimeReceipt): Result => ({ status: "recovery_required", operationId, ...(receipt ? { receipt } : {}) });
  if (guard?.operationId !== undefined && (guard.operationId !== operationId || guard.policyRef !== change.accessConfigDigest)) {
    return { status: "not_committed", operationId, reason: "GUARD_BINDING_MISMATCH" };
  }
  const operations = createOperationClaimWriter(connection);
  let claim: OperationClaimOutcome;
  try {
    const current = db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton = 1").pluck().get() as number | undefined;
    if (current !== undefined && current > 0 &&
        !db.prepare("SELECT 1 FROM idempotency_keys WHERE operation_id = ?").get(operationId)) {
      if (currentReceiptRuntimeUnproved(db, current)) {
        return { status: "not_committed", operationId, reason: "RUNTIME_ACK_PENDING" };
      }
      if (readPendingCutoffAtRevision(db, current)) {
        return { status: "not_committed", operationId, reason: "GUARD_CUTOFF_PENDING" };
      }
    }
    claim = await admitWalWrite(db, "wal-claim", () => operations.claim(change));
  } catch {
    return recovery();
  }
  if (claim.status !== "claimed") return { status: "claim_refused", claim };

  let installed = false;
  let persistedReceipt: WalRuntimeReceipt | undefined;
  const confirmNoCommit = async (reason: string): Promise<Result> => {
    let confirmed = false;
    if (guard && installed) {
      confirmed = (await admitWalWrite(db, "wal-claim", () =>
        operations.confirmNotCommitted({ operationId, writerGeneration: guard.writerGeneration }))).status === "not_committed";
      if (confirmed) await dataPlane.reconcileGuard(guard).catch(() => undefined);
    } else {
      confirmed = await closeClaimWithoutGuard(db, change);
    }
    return confirmed ? { status: "not_committed", operationId, reason } : recovery();
  };

  try {
    if (guard) {
      installed = await admitWalWrite(db, "wal-guard", () =>
        persistWalNarrowingGuard(db, { guard, currentPolicyRev: change.expected.policyRev, actor, requestDigest }));
      if (!installed) return await confirmNoCommit("GUARD_UNVERIFIED");
      const ack = await dataPlane.installGuard(guard).catch((): GuardAck => ({ status: "unknown" }));
      if (ack.status !== "active") return await confirmNoCommit("ACCESS_GUARD_SYNC_UNAVAILABLE");
    }

    const outcome = await admitWalWrite(db, "wal-commit", () =>
      commitPreparedWalRevision(db, { ...change, guardGeneration: guard?.writerGeneration }));
    if (outcome.status === "not_committed") return await confirmNoCommit(outcome.code);
    if (outcome.status === "uncertain") {
      await admitWalWrite(db, "wal-claim", () =>
        db.prepare(`UPDATE idempotency_keys SET status = 'recovery_required', updated_at = ?
          WHERE operation_id = ? AND actor = ? AND request_digest = ? AND status = 'claimed'`)
          .run(new Date().toISOString(), operationId, actor, requestDigest));
      return recovery();
    }

    const policyRev = outcome.notice.newRev;
    const pending: WalRuntimeReceipt = { operationId, policyRev, persisted: true, runtimeAck: false };
    persistedReceipt = pending;
    const active = await dataPlane.activatePolicy(outcome.notice).catch(() => false);
    if (!active) return { status: "committed", receipt: pending };
    const receipt = await admitWalWrite(db, "wal-receipt", () =>
      recordWalRuntimeAck(db, { operationId, activePolicyRev: policyRev }));
    if (!receipt) return recovery(pending);
    persistedReceipt = receipt;
    if (guard) {
      const downstreamCut = await dataPlane.confirmCutoff(guard, policyRev).catch(() => false);
      const released = await admitWalWrite(db, "wal-release", () =>
        releaseWalGuardAfterCutoff(db, { operationId, writerGeneration: guard.writerGeneration, activePolicyRev: policyRev, downstreamCut, expectedAuthorityRev: policyRev }));
      if (!released) {
        return recovery(receipt);
      }
      await dataPlane.reconcileGuard(guard).catch(() => undefined);
    }
    return { status: "committed", receipt };
  } catch {
    return recovery(persistedReceipt);
  }
}

/**
 * Exact identity + baseline of a guarded external-effect operation (REQ-0171 /
 * REQ-0161). The caller already verified every field BEFORE entering: the
 * baseline is re-checked exactly inside the short commit transaction after the
 * effect ran, and the guard's `policyRef` must equal `accessConfigDigest`.
 */
export type GuardedWalEffectIdentity = Readonly<{
  operationId: string;
  actor: string;
  requestDigest: string;
  /** Verified current access config digest; binds the exact guard. */
  accessConfigDigest: string;
  /** Exact verified authority baseline; re-checked post-effect by the commit. */
  expected: WalCommitBaseline;
}>;

/**
 * The ONLY window where caller-hosted external effects may run: after the
 * durable claim, the persisted WAL guard AND the independent data plane's
 * active ack, strictly outside any SQLite transaction (protected file writes /
 * engine compiles under the caller's own locks). Returns the exact change to
 * commit, or null — or throws — to refuse. Runs at most once per operation
 * identity: claim refusals / replays / an inactive guard never invoke it.
 */
export type GuardedWalEffectPrepare = (identity: GuardedWalEffectIdentity) => Promise<PreparedWalChange | null>;

function preparedChangeMatchesIdentity(prepared: PreparedWalChange, identity: GuardedWalEffectIdentity): boolean {
  const expected = prepared.expected;
  return prepared.operationId === identity.operationId && prepared.actor === identity.actor &&
    prepared.requestDigest === identity.requestDigest && prepared.accessConfigDigest === identity.accessConfigDigest &&
    expected !== null && typeof expected === "object" &&
    expected.policyRev === identity.expected.policyRev && expected.accessCommitRev === identity.expected.accessCommitRev &&
    expected.catalogRev === identity.expected.catalogRev && expected.templateRev === identity.expected.templateRev;
}

/**
 * Commit through the sole writer with an OPTIONAL caller-hosted external
 * effect in the guarded window. Ordering contract:
 *
 *   1. Same fences as the static path (RUNTIME_ACK_PENDING / GUARD_CUTOFF_PENDING
 *      pre-admission, exact claim-or-replay, exact guard binding). Any refusal
 *      here — including a replay of a completed operation — resolves with the
 *      callback never invoked and the durable receipt replayed verbatim.
 *   2. The narrowing guard is persisted AND the independent data plane must ack
 *      it active before the effect. A failure here happens before any effect,
 *      so the guarded abort (`confirmNotCommitted`) still applies exactly.
 *   3. The prepare callback runs outside any SQLite transaction and returns the
 *      change to commit, re-verified against the claimed identity + baseline.
 *   4. From the moment the callback was invoked, nothing may claim
 *      `not_committed`: a throw, an unknown (null / identity-mismatched)
 *      preparation, a refused or uncertain commit leaves the guard pending and
 *      flips the durable claim to `recovery_required` — a queryable recovery
 *      point — so the next attempt with the same identity is REFUSED at the
 *      claim with zero effect. Success performs the same short commit and the
 *      same exact activation / cutoff / release sequence as the static path.
 */
export async function commitGuardedWalEffect(connection: WalConnection, identity: GuardedWalEffectIdentity,
  guard: NarrowingGuard, prepare: GuardedWalEffectPrepare,
  dataPlane: WalDataPlaneActivation): Promise<Result> {
  const { db } = connection;
  const { operationId, actor, requestDigest, accessConfigDigest, expected } = identity;
  const recovery = (receipt?: WalRuntimeReceipt): Result =>
    ({ status: "recovery_required", operationId, ...(receipt ? { receipt } : {}) });
  if (guard.operationId !== operationId || guard.policyRef !== accessConfigDigest) {
    return { status: "not_committed", operationId, reason: "GUARD_BINDING_MISMATCH" };
  }
  const operations = createOperationClaimWriter(connection);
  let claim: OperationClaimOutcome;
  try {
    const current = db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton = 1").pluck().get() as number | undefined;
    if (current !== undefined && current > 0 &&
        !db.prepare("SELECT 1 FROM idempotency_keys WHERE operation_id = ?").get(operationId)) {
      if (currentReceiptRuntimeUnproved(db, current)) {
        return { status: "not_committed", operationId, reason: "RUNTIME_ACK_PENDING" };
      }
      if (readPendingCutoffAtRevision(db, current)) {
        return { status: "not_committed", operationId, reason: "GUARD_CUTOFF_PENDING" };
      }
    }
    claim = await admitWalWrite(db, "wal-claim", () => operations.claim({ operationId, actor, requestDigest }));
  } catch {
    return recovery();
  }
  if (claim.status !== "claimed") return { status: "claim_refused", claim };

  /** Guarded abort: legal ONLY before the effect ran. */
  let installed = false;
  const confirmNoCommit = async (reason: string): Promise<Result> => {
    const confirmed = installed
      ? (await admitWalWrite(db, "wal-claim", () =>
          operations.confirmNotCommitted({ operationId, writerGeneration: guard.writerGeneration }))).status === "not_committed"
      : await closeClaimWithoutGuard(db, identity);
    if (confirmed && installed) await dataPlane.reconcileGuard(guard).catch(() => undefined);
    return confirmed ? { status: "not_committed", operationId, reason } : recovery();
  };
  /** Queryable recovery point after the effect ran: guard kept pending, claim flipped, no fate claimed. */
  const markRecovery = (): Promise<void> => admitWalWrite(db, "wal-claim", () => {
    db.prepare(`UPDATE idempotency_keys SET status = 'recovery_required', updated_at = ?
      WHERE operation_id = ? AND actor = ? AND request_digest = ? AND status = 'claimed'`)
      .run(new Date().toISOString(), operationId, actor, requestDigest);
    return undefined;
  });

  let persistedReceipt: WalRuntimeReceipt | undefined;
  try {
    installed = await admitWalWrite(db, "wal-guard", () =>
      persistWalNarrowingGuard(db, { guard, currentPolicyRev: expected.policyRev, actor, requestDigest }));
    if (!installed) return await confirmNoCommit("GUARD_UNVERIFIED");
    const ack = await dataPlane.installGuard(guard).catch((): GuardAck => ({ status: "unknown" }));
    if (ack.status !== "active") return await confirmNoCommit("ACCESS_GUARD_SYNC_UNAVAILABLE");
    const anchored = db.prepare(`SELECT 1 FROM authority_metadata a
      JOIN policy_revisions r ON r.policy_rev = a.policy_rev
      JOIN migration_state m ON m.singleton = 1 AND m.status = 'completed'
      JOIN revocation_guards g ON g.operation_id = ? AND g.writer_generation = ? AND g.state = 'pending' AND g.policy_rev IS NULL
      WHERE a.singleton = 1 AND a.policy_rev = ? AND a.access_commit_rev = ? AND a.catalog_rev = ?
        AND a.row_policy_template_rev = ? AND r.access_config_digest = ?`)
      .get(operationId, guard.writerGeneration, expected.policyRev, expected.accessCommitRev, expected.catalogRev,
        expected.templateRev, guard.versionRef);
    if (!anchored) return await confirmNoCommit("DEPENDENCIES_CHANGED");

    // The effect window: claim durable, guard durable and active, no SQLite transaction open.
    let prepared: PreparedWalChange | null;
    try {
      prepared = await prepare(identity);
    } catch {
      prepared = null;
    }
    if (prepared === null || !preparedChangeMatchesIdentity(prepared, identity)) {
      await markRecovery();
      return recovery();
    }

    const outcome = await admitWalWrite(db, "wal-commit", () =>
      commitPreparedWalRevision(db, { ...prepared, guardGeneration: guard.writerGeneration }));
    if (outcome.status === "not_committed" || outcome.status === "uncertain") {
      await markRecovery();
      return recovery();
    }

    const policyRev = outcome.notice.newRev;
    const pending: WalRuntimeReceipt = { operationId, policyRev, persisted: true, runtimeAck: false };
    persistedReceipt = pending;
    const active = await dataPlane.activatePolicy(outcome.notice).catch(() => false);
    if (!active) return { status: "committed", receipt: pending };
    const receipt = await admitWalWrite(db, "wal-receipt", () =>
      recordWalRuntimeAck(db, { operationId, activePolicyRev: policyRev }));
    if (!receipt) return recovery(pending);
    persistedReceipt = receipt;
    const downstreamCut = await dataPlane.confirmCutoff(guard, policyRev).catch(() => false);
    const released = await admitWalWrite(db, "wal-release", () =>
      releaseWalGuardAfterCutoff(db, { operationId, writerGeneration: guard.writerGeneration, activePolicyRev: policyRev, downstreamCut, expectedAuthorityRev: policyRev }));
    if (!released) {
      return recovery(receipt);
    }
    await dataPlane.reconcileGuard(guard).catch(() => undefined);
    return { status: "committed", receipt };
  } catch {
    return recovery(persistedReceipt);
  }
}
