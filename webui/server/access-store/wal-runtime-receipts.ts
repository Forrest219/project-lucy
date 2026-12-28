import type Database from "better-sqlite3";
import { AWL_GUARD_SUMMARY_KEY, parseNarrowingGuardFromSummary } from "../proxy/authorization-barrier.js";
import type { NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import type { DurableGuardState, GuardIdentity } from "./types.js";
import { admitWalWrite, isWalAdmissionOpen } from "./wal-admission.js";

export type WalRuntimeReceipt = {
  operationId: string;
  policyRev: number;
  persisted: true;
  runtimeAck: boolean;
};

type StoredReceipt = { receipt: string; runtime_ack: 0 | 1; policy_rev: number };

function readReceipt(db: Database.Database, operationId: string): WalRuntimeReceipt | null {
  const row = db.prepare(`SELECT k.receipt, k.runtime_ack, k.policy_rev
    FROM idempotency_keys k JOIN policy_revisions r ON r.operation_id = k.operation_id AND r.policy_rev = k.policy_rev
    WHERE k.operation_id = ? AND k.status = 'committed' AND k.persisted = 1`).get(operationId) as StoredReceipt | undefined;
  if (!row?.receipt) return null;
  const receipt = JSON.parse(row.receipt) as Partial<WalRuntimeReceipt> | null;
  if (!receipt || receipt.operationId !== operationId || receipt.policyRev !== row.policy_rev ||
      receipt.persisted !== true || receipt.runtimeAck !== Boolean(row.runtime_ack)) return null;
  return { operationId, policyRev: row.policy_rev, persisted: true, runtimeAck: Boolean(row.runtime_ack) };
}

export function readWalGuardState(db: Database.Database, identity: GuardIdentity): DurableGuardState | null {
  return db.transaction((): DurableGuardState | null => {
    const { operationId, writerGeneration } = identity;
    const row = db.prepare(`SELECT g.state, g.guard, g.policy_rev AS guard_rev, k.status
      FROM revocation_guards g JOIN idempotency_keys k ON g.operation_id = k.operation_id
      WHERE g.operation_id = ? AND g.writer_generation = ?`).get(operationId, writerGeneration) as {
        state: "pending" | "released" | "not_committed"; guard: string; guard_rev: number | null; status: string;
      } | undefined;
    if (!row) return null;
    const guard = parseNarrowingGuardFromSummary({ [AWL_GUARD_SUMMARY_KEY]: JSON.parse(row.guard) });
    if (guard?.operationId !== operationId || guard.writerGeneration !== writerGeneration) return null;
    if (row.state === "not_committed" && row.status === "not_committed" && row.guard_rev === null) return { state: "not_committed", identity };
    if (row.state === "pending" && row.status === "claimed" && row.guard_rev === null) return { state: "pending", guard };
    if (row.status !== "committed" || row.guard_rev === null) return null;
    const receipt = readReceipt(db, operationId);
    if (!receipt?.runtimeAck || receipt.policyRev !== row.guard_rev) return null;
    return row.state === "released" ? { state: "committed_and_drained", identity, policyRev: receipt.policyRev }
      : row.state === "pending" ? { state: "committed_pending_cutoff", guard, policyRev: receipt.policyRev } : null;
  })();
}

/** Record an exact validated, same-epoch data-plane activation on the existing receipt. */
export function recordWalRuntimeAck(db: Database.Database, proof: { operationId: string; activePolicyRev: number }): WalRuntimeReceipt | null {
  if (db.inTransaction && !isWalAdmissionOpen(db)) return null;
  return db.transaction(() => {
    const receipt = readReceipt(db, proof.operationId);
    if (!receipt || receipt.policyRev !== proof.activePolicyRev) return null;
    if (receipt.runtimeAck) return receipt;
    const now = new Date().toISOString();
    const acknowledged = { ...receipt, runtimeAck: true };
    const changed = db.prepare(`UPDATE idempotency_keys SET runtime_ack = 1,
      receipt = json_set(receipt, '$.runtimeAck', json('true')), updated_at = ?
      WHERE operation_id = ? AND policy_rev = ? AND runtime_ack = 0`).run(now, proof.operationId, proof.activePolicyRev);
    if (changed.changes !== 1) throw new Error("runtime_receipt_changed");
    db.prepare(`INSERT INTO config_change_log (operation_id, actor, kind, status, summary, recorded_at)
      VALUES (?, 'system', 'access_policy', 'runtime_activated', ?, ?)`)
      .run(proof.operationId, JSON.stringify(acknowledged), now);
    return acknowledged;
  }).immediate();
}

/** Commit one proved local downstream cutoff without releasing another operation's guard. */
export function releaseWalGuardAfterCutoff(db: Database.Database, proof: {
  operationId: string;
  writerGeneration: number;
  activePolicyRev: number;
  downstreamCut: boolean;
  /**
   * Optional atomic CURRENT-revision pin (reconcile path): when present, the
   * release transaction first re-proves `authority_metadata.policy_rev` still
   * equals it, so a revision committed AFTER the cutoff confirmation can never
   * ride a stale confirmation into releasing its predecessor's guard. The
   * freshly committed path omits it (its own fences hold).
   */
  expectedAuthorityRev?: number;
}): boolean {
  if (!proof.downstreamCut || (db.inTransaction && !isWalAdmissionOpen(db))) return false;
  return db.transaction(() => {
    if (proof.expectedAuthorityRev !== undefined &&
        db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton = 1").pluck().get() !== proof.expectedAuthorityRev) {
      return false;
    }
    const receipt = readReceipt(db, proof.operationId);
    if (!receipt?.runtimeAck || receipt.policyRev !== proof.activePolicyRev) return false;
    const updated = db.prepare(`UPDATE revocation_guards SET state = 'released', resolved_at = ?
      WHERE operation_id = ? AND writer_generation = ? AND policy_rev = ? AND state = 'pending'`)
      .run(new Date().toISOString(), proof.operationId, proof.writerGeneration, proof.activePolicyRev);
    if (updated.changes === 1) return true;
    return db.prepare(`SELECT 1 FROM revocation_guards
      WHERE operation_id = ? AND writer_generation = ? AND policy_rev = ? AND state = 'released'`)
      .get(proof.operationId, proof.writerGeneration, proof.activePolicyRev) !== undefined;
  }).immediate();
}

/*
 * REQ-0171 T09/T10 review followup — recoverable cutoff completion.
 *
 * A guarded commit may durably persist revision N AND flip its exact receipt
 * to runtimeAck:true while the downstream-cutoff IPC answer never lands
 * (dropped reply) or the writer restarts mid-callback. The durable state is
 * then a `pending` guard BOUND to that committed revision plus a fully
 * acknowledged receipt: exactly `committed_pending_cutoff`. That state must
 * never be READ as cutoff-complete (only a durable `released` row proves
 * cutoff completion), and it must be finishable after recovery, exactly once
 * and from any number of repeated callbacks, by the sole writer that
 * re-attested the active revision.
 */

export type CommittedGuardCutoffIdentity = {
  operationId: string;
  writerGeneration: number;
  /**
   * The ACTUAL ACTIVE running policy revision the caller attested at recovery
   * (e.g. re-proven through an exact CURRENT read). This reconcile never
   * treats a later authority revision as a substitute: anything short of an
   * exact equality with the guard's committed binding refuses to release.
   */
  activePolicyRev: number;
};

/** The two independent data-plane verbs of the guarded commit face. */
export type GuardCutoffDataPlane = {
  confirmCutoff: (guard: NarrowingGuard, policyRev: number) => Promise<boolean>;
  reconcileGuard: (guard: NarrowingGuard) => Promise<void>;
};

export type GuardCutoffUnresolvedReason =
  /** Guard/claim rows exist but the COMMIT itself is not durable: this reconcile never clears it. */
  | "commit_unproven"
  /** Durable commit exists, but the acknowledged receipt is absent or bound to another revision. */
  | "ack_unproven"
  /** The caller-attested active revision is not the guard's committed binding. */
  | "revision_mismatch"
  /** The authority already advanced beyond the guard's committed revision. */
  | "later_revision"
  /** `confirmCutoff` did not prove the downstream cutoff (no ack / rejected / lost). */
  | "cutoff_unconfirmed";

export type GuardCutoffReconcileOutcome =
  /** The durable release is in place from this attempt (a competing attempt converges onto the same state). */
  | { status: "released"; policyRev: number }
  /**
   * The durable release predated this call; the data plane's possibly surviving
   * LOCAL guard copy was reconciled again. No durable mutation, no marker.
   */
  | { status: "reconciled"; policyRev: number }
  /** No committed cutoff exists for this exact identity (absent or not_committed). */
  | { status: "not_pending" }
  /** Nothing was released and nothing was cleared; the durable rows are untouched. */
  | { status: "unresolved"; reason: GuardCutoffUnresolvedReason; policyRev: number | null };

type GuardCutoffDurableState =
  | { status: "not_pending" }
  | { status: "commit_unproven" }
  | { status: "ack_unproven"; policyRev: number }
  | { status: "revision_mismatch"; policyRev: number }
  | { status: "later_revision"; policyRev: number }
  | { status: "pending_cutoff"; guard: NarrowingGuard; policyRev: number }
  | { status: "drained"; guard: NarrowingGuard; policyRev: number };

/**
 * ONE short local read: fetch the typed guard by the exact
 * (operationId, writerGeneration) identity, re-verify its parsed summary
 * against that identity, and classify it against the exact durable receipt and
 * the authority's own current revision. No row is ever mutated here.
 */
function readGuardCutoffDurableState(db: Database.Database, input: CommittedGuardCutoffIdentity): GuardCutoffDurableState {
  return db.transaction((): GuardCutoffDurableState => {
    const row = db.prepare(`SELECT g.state, g.guard, g.policy_rev AS guardRev, k.status AS claimStatus
      FROM revocation_guards g JOIN idempotency_keys k ON k.operation_id = g.operation_id
      WHERE g.operation_id = ? AND g.writer_generation = ?`)
      .get(input.operationId, input.writerGeneration) as {
        state: "pending" | "released" | "not_committed"; guard: string; guardRev: number | null; claimStatus: string;
      } | undefined;
    if (!row) return { status: "not_pending" };
    const guard = parseNarrowingGuardFromSummary({ [AWL_GUARD_SUMMARY_KEY]: JSON.parse(row.guard) });
    if (guard?.operationId !== input.operationId || guard.writerGeneration !== input.writerGeneration) {
      return { status: "not_pending" };
    }
    if (row.state === "not_committed" && row.claimStatus === "not_committed" && row.guardRev === null) {
      return { status: "not_pending" };
    }
    if (row.state === "pending" && row.claimStatus === "claimed" && row.guardRev === null) {
      return { status: "commit_unproven" };
    }
    if (row.claimStatus !== "committed" || row.guardRev === null) return { status: "not_pending" };
    const receipt = readReceipt(db, input.operationId);
    if (!receipt?.runtimeAck || receipt.policyRev !== row.guardRev) return { status: "ack_unproven", policyRev: row.guardRev };
    if (row.guardRev !== input.activePolicyRev) return { status: "revision_mismatch", policyRev: row.guardRev };
    const current = db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton = 1").pluck().get() as number | undefined;
    if (current !== row.guardRev) return { status: "later_revision", policyRev: row.guardRev };
    return row.state === "pending" ? { status: "pending_cutoff", guard, policyRev: row.guardRev }
      : row.state === "released" ? { status: "drained", guard, policyRev: row.guardRev }
      : { status: "not_pending" };
  })();
}

export type UnresolvedCommittedGuardCutoff = {
  operationId: string;
  writerGeneration: number;
  policyRev: number;
};

/**
 * Durable successor-write FENCE detection for an unresolved committed cutoff.
 * Returns the exact identity of the pending guard bound to the authority's
 * CURRENT committed revision (its commit proven durable via the claim row), or
 * null. While non-null, a FRESH durable successor write on top of the current
 * revision must stay fenced: the bounded reconcile targets the current
 * revision only, so a successor commit could strand the unresolved guard
 * behind a revision it can no longer reach. Exact matching receipts/replay
 * stay allowed: the claims kernel replays the same operation's committed
 * receipt BEFORE successor admission, so this helper deliberately ignores any
 * candidate operation id and checks only current-revision guarantees. It
 * complements — never replaces — the runtime-ack fence
 * (`currentReceiptRuntimeUnproved`); guards bound to non-current revisions are
 * out of its scope (the rollback gate re-scans every pending guard anyway).
 */
export function unresolvedCommittedGuardCutoff(db: Database.Database): UnresolvedCommittedGuardCutoff | null {
  if (db.inTransaction) return null;
  return db.transaction((): UnresolvedCommittedGuardCutoff | null => {
    const current = db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton = 1").pluck().get() as number | undefined;
    return current === undefined ? null : readPendingCutoffAtRevision(db, current);
  })();
}

export function readPendingCutoffAtRevision(db: Database.Database, policyRev: number): UnresolvedCommittedGuardCutoff | null {
  const row = db.prepare(`SELECT g.operation_id AS operationId, g.writer_generation AS writerGeneration, g.policy_rev AS policyRev
    FROM revocation_guards g JOIN idempotency_keys k ON k.operation_id = g.operation_id AND k.status = 'committed' AND k.persisted = 1
    WHERE g.state = 'pending' AND g.policy_rev = ? LIMIT 1`).get(policyRev) as UnresolvedCommittedGuardCutoff | undefined;
  return row ?? null;
}

/**
 * Idempotent reconcile of the EXACT committed CURRENT revision's guard cutoff
 * after its exact runtimeAck was recovered.
 *
 * Verified durably and internally (single short read transaction) BEFORE any
 * IPC: the typed guard at exactly (operationId, writerGeneration) with a
 * summary re-parsing to the same identity; the committed claim bound to
 * exactly `activePolicyRev`; and `readReceipt` proving `runtimeAck:true` at
 * that exact revision — no ack, rejected/mismatched proof, later revision or
 * missing data all leave every durable byte untouched. The release itself
 * (`releaseWalGuardAfterCutoff`, with the current-revision pin re-proven
 * atomically INSIDE its transaction) runs only after the data plane's own
 * `confirmCutoff` acks the exact (guard, policyRev) pair; `reconcileGuard`
 * then drops the local copy. Every SQLite step is a short local transaction;
 * both IPC calls happen strictly outside any transaction. Returns null only
 * when invoked inside a transaction.
 */
export async function reconcileCommittedGuardCutoff(db: Database.Database, input: CommittedGuardCutoffIdentity,
  dataPlane: GuardCutoffDataPlane): Promise<GuardCutoffReconcileOutcome | null> {
  if (db.inTransaction) return null;
  const durable = readGuardCutoffDurableState(db, input);
  switch (durable.status) {
    case "not_pending":
      return { status: "not_pending" };
    case "commit_unproven":
      return { status: "unresolved", reason: "commit_unproven", policyRev: null };
    case "ack_unproven":
    case "revision_mismatch":
    case "later_revision":
      return { status: "unresolved", reason: durable.status, policyRev: durable.policyRev };
    case "drained":
      await dataPlane.reconcileGuard(durable.guard).catch(() => undefined);
      return { status: "reconciled", policyRev: durable.policyRev };
    case "pending_cutoff": {
      const { guard, policyRev } = durable;
      const downstreamCut = await dataPlane.confirmCutoff(guard, policyRev).catch(() => false);
      const released = await admitWalWrite(db, "wal-release", () => releaseWalGuardAfterCutoff(db, {
        operationId: input.operationId, writerGeneration: input.writerGeneration,
        activePolicyRev: policyRev, downstreamCut, expectedAuthorityRev: policyRev
      }));
      if (released) {
        // Best-effort local reconcile: the durable release is authoritative; a
        // lost answer here is finished by the next callback's `drained` branch.
        await dataPlane.reconcileGuard(guard).catch(() => undefined);
        return { status: "released", policyRev };
      }
      const recheck = readGuardCutoffDurableState(db, input);
      if (recheck.status === "drained") {
        // A competing attempt released it in between: converge, no double work.
        await dataPlane.reconcileGuard(recheck.guard).catch(() => undefined);
        return { status: "reconciled", policyRev: recheck.policyRev };
      }
      if (recheck.status === "revision_mismatch" || recheck.status === "later_revision") {
        return { status: "unresolved", reason: recheck.status, policyRev: recheck.policyRev };
      }
      return { status: "unresolved", reason: "cutoff_unconfirmed", policyRev };
    }
  }
}
