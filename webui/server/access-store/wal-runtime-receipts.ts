import type Database from "better-sqlite3";
import { AWL_GUARD_SUMMARY_KEY, parseNarrowingGuardFromSummary } from "../proxy/authorization-barrier.js";
import type { DurableGuardState, GuardIdentity } from "./types.js";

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
  if (db.inTransaction) return null;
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
}): boolean {
  if (!proof.downstreamCut || db.inTransaction) return false;
  return db.transaction(() => {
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
