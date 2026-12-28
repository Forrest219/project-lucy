import type Database from "better-sqlite3";
import { readPendingCutoffAtRevision } from "./wal-runtime-receipts.js";
import { hasOtherPendingCatalogGuard } from "./wal-guard-authority.js";
import type { PolicyDependencies, PolicyRevisionNotice } from "./policy-revisions.js";
import { isWalAdmissionOpen } from "./wal-admission.js";

type AuthorityRevisions = Readonly<{
  policyRev: number;
  accessCommitRev: number;
  catalogRev: number;
  templateRev: number;
  guardWatermark: number;
}>;

export type WalCommitBaseline = Omit<AuthorityRevisions, "guardWatermark">;

export type PreparedWalChange = {
  operationId: string;
  actor: string;
  requestDigest: string;
  expected: WalCommitBaseline;
  accessConfigDigest: string;
  deps: PolicyDependencies;
  changedRoleIds: readonly string[];
  changedAgentIds: readonly string[];
  guardGeneration?: number;
  delegated?: import("./wal-delegated-receipt.js").DelegatedReceipt;
  /** Recheck objects, actor and cross-object rules against current rows using bounded SQL. */
  checkRows: (db: Database.Database) => "ok" | "OBJECT_VERSION_CHANGED" | "FORBIDDEN" | "JOINT_COMMIT_REJECTED";
  /** Apply prepared row values. All compilation and file I/O finish before entering this port. */
  applyPreparedRows: (db: Database.Database, nextAccessRev: number) => undefined;
};

type Refusal = "INCONSISTENT_AUTHORITY" | "UNVERIFIED_CLAIM" | "DEPENDENCIES_CHANGED" | "GUARD_UNVERIFIED" |
  "RUNTIME_ACK_PENDING" | "GUARD_CUTOFF_PENDING" | "WRITE_TRANSACTION_ROLLED_BACK" |
  Exclude<ReturnType<PreparedWalChange["checkRows"]>, "ok">;

/**
 * REQ-0171 T09 R3 — a FRESH revision may only commit on top of a current
 * revision whose durable receipt is runtime-acknowledged. While the current
 * WAL runtime confirmation is unproved (`persisted = 1 AND runtime_ack = 0`)
 * every later write is refused with RUNTIME_ACK_PENDING, which keeps the
 * pending revision equal to the CURRENT latest revision: the bounded exact
 * activation reconciliation always targets the current revision and can never
 * be stranded behind a newer one, and the rollback gate
 * (`readWalRollbackProof`, unsettled receipts) can settle again.
 */
export function currentReceiptRuntimeUnproved(db: Database.Database, policyRev: number): boolean {
  const current = db.prepare(`SELECT k.runtime_ack AS runtimeAck FROM policy_revisions r
    JOIN idempotency_keys k ON k.operation_id = r.operation_id AND k.status = 'committed' AND k.persisted = 1
    WHERE r.policy_rev = ?`).get(policyRev) as { runtimeAck: number } | undefined;
  return !current || current.runtimeAck !== 1;
}

export type WalCommitOutcome =
  | { status: "committed"; persisted: true; runtimeAck: false; notice: PolicyRevisionNotice; transactionMs: number }
  | { status: "not_committed"; code: Refusal }
  | { status: "uncertain" };

function readRevisions(db: Database.Database): AuthorityRevisions | undefined {
  return db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev, guard_watermark AS guardWatermark
    FROM authority_metadata WHERE singleton = 1`).get() as AuthorityRevisions | undefined;
}

function sameRevisions(left: AuthorityRevisions, right: WalCommitBaseline): boolean {
  return left.policyRev === right.policyRev && left.accessCommitRev === right.accessCommitRev &&
    left.catalogRev === right.catalogRev && left.templateRev === right.templateRev;
}

export function commitPreparedWalRevision(db: Database.Database, change: PreparedWalChange): WalCommitOutcome {
  if (db.inTransaction && !isWalAdmissionOpen(db)) return { status: "not_committed", code: "INCONSISTENT_AUTHORITY" };
  const { operationId, actor, requestDigest, expected, deps, guardGeneration } = change;
  const started = performance.now();
  const notCommitted = (code: Refusal): WalCommitOutcome => ({ status: "not_committed", code });
  let readyToCommit = false;
  try {
    const result = db.transaction((): WalCommitOutcome => {
      const migration = db.prepare("SELECT status FROM migration_state WHERE singleton = 1").pluck().get();
      const current = readRevisions(db);
      if (migration !== "completed" || !current) return notCommitted("INCONSISTENT_AUTHORITY");
      const claim = db.prepare("SELECT actor, request_digest, status FROM idempotency_keys WHERE operation_id = ?")
        .get(operationId) as { actor: string; request_digest: string; status: string } | undefined;
      if (claim?.status !== "claimed" || claim.actor !== actor || claim.request_digest !== requestDigest) return notCommitted("UNVERIFIED_CLAIM");
      // Each dependency generation moves at most one real publication per
      // revision (catalog / row-policy template adapters); any larger jump or a
      // decrease would stamp an unverified generation onto the authority.
      const bounded = (value: number, base: number): boolean => value === base || value === base + 1;
      if (!sameRevisions(current, expected) || !bounded(deps.catalogRev, current.catalogRev) ||
          !bounded(deps.rowPolicyTemplateRev, current.templateRev)) return notCommitted("DEPENDENCIES_CHANGED");
      if (current.policyRev > 0 && current.catalogRev === deps.catalogRev) {
        const inputs = db.prepare("SELECT source_map_version, enabled_tables_digest FROM policy_revisions WHERE policy_rev = ?")
          .get(current.policyRev) as { source_map_version: string; enabled_tables_digest: string } | undefined;
        if (!inputs) return notCommitted("INCONSISTENT_AUTHORITY");
        if (inputs.source_map_version !== deps.sourceMapVersion || inputs.enabled_tables_digest !== deps.enabledTablesDigest) {
          return notCommitted("DEPENDENCIES_CHANGED");
        }
      }
      const guard = db.prepare("SELECT writer_generation, state FROM revocation_guards WHERE operation_id = ? AND state = 'pending'")
        .all(operationId) as { writer_generation: number; state: string }[];
      if (guardGeneration === undefined ? guard.length > 0 : guard.length !== 1 || guard[0].writer_generation !== guardGeneration) {
        return notCommitted("GUARD_UNVERIFIED");
      }
      if (change.delegated && Date.now() >= change.delegated.validUntil) return notCommitted("FORBIDDEN");
      const checked = change.checkRows(db);
      if (checked !== "ok") return notCommitted(checked);
      if (current.policyRev > 0 && currentReceiptRuntimeUnproved(db, current.policyRev)) {
        return notCommitted("RUNTIME_ACK_PENDING");
      }
      if (readPendingCutoffAtRevision(db, current.policyRev)) {
        return notCommitted("GUARD_CUTOFF_PENDING");
      }
      if (hasOtherPendingCatalogGuard(db, operationId)) return notCommitted("GUARD_CUTOFF_PENDING");

      const newRev = current.policyRev + 1;
      const nextAccessRev = current.accessCommitRev + 1;
      const recordedAt = new Date().toISOString();
      const notice: PolicyRevisionNotice = {
        operationId, baseRev: current.policyRev, newRev, deps, guardWatermark: current.guardWatermark,
        changedRoleIds: change.changedRoleIds, changedAgentIds: change.changedAgentIds
      };
      if (change.applyPreparedRows(db, nextAccessRev) !== undefined) throw new Error("invalid_prepared_access_mutation");
      db.prepare(`INSERT INTO policy_revisions
        (policy_rev, base_rev, access_commit_rev, catalog_rev, row_policy_template_rev, operation_id, access_config_digest,
         source_map_version, enabled_tables_digest, guard_watermark, changed_role_ids, changed_agent_ids, participating_revs, committed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(newRev, current.policyRev, nextAccessRev, deps.catalogRev, deps.rowPolicyTemplateRev, operationId,
          change.accessConfigDigest, deps.sourceMapVersion, deps.enabledTablesDigest, current.guardWatermark,
          JSON.stringify(notice.changedRoleIds), JSON.stringify(notice.changedAgentIds), JSON.stringify(expected), recordedAt);
      db.prepare(`UPDATE authority_metadata SET policy_rev = ?, access_commit_rev = ?, catalog_rev = ?,
        row_policy_template_rev = ?, updated_at = ? WHERE singleton = 1`)
        .run(newRev, nextAccessRev, deps.catalogRev, deps.rowPolicyTemplateRev, recordedAt);
      if (guardGeneration !== undefined) {
        db.prepare("UPDATE revocation_guards SET policy_rev = ? WHERE operation_id = ? AND writer_generation = ?")
          .run(newRev, operationId, guardGeneration);
      }
      const receipt = { operationId, persisted: true, runtimeAck: false, policyRev: newRev,
        ...(change.delegated ? { delegated: change.delegated } : {}) };
      const recorded = db.prepare(`UPDATE idempotency_keys SET status = 'committed', policy_rev = ?, persisted = 1,
        receipt = ?, updated_at = ? WHERE operation_id = ? AND status = 'claimed' AND actor = ? AND request_digest = ?`)
        .run(newRev, JSON.stringify(receipt), recordedAt, operationId, actor, requestDigest);
      if (recorded.changes !== 1) throw new Error("access_claim_changed_during_commit");
      db.prepare("INSERT INTO config_change_log (operation_id, actor, kind, status, summary, recorded_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(operationId, actor, "access_policy", "committed", JSON.stringify(receipt), recordedAt);
      readyToCommit = true;
      return { status: "committed", persisted: true, runtimeAck: false, notice, transactionMs: 0 };
    }).immediate();
    return result.status === "committed" ? { ...result, transactionMs: performance.now() - started } : result;
  } catch (error) {
    // A constraint rejected before COMMIT can be proved rolled back. The guard
    // still needs its own durable not-committed transition before release.
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (!readyToCommit && (!db.inTransaction || isWalAdmissionOpen(db)) &&
        typeof code === "string" && code.startsWith("SQLITE_CONSTRAINT_")) {
      try {
        const current = readRevisions(db);
        const pending = db.prepare(`SELECT 1 FROM idempotency_keys AS claim
          WHERE claim.operation_id = ? AND claim.actor = ? AND claim.request_digest = ?
            AND claim.status = 'claimed' AND claim.persisted = 0 AND claim.policy_rev IS NULL
            AND NOT EXISTS (SELECT 1 FROM policy_revisions WHERE operation_id = claim.operation_id)`)
          .get(operationId, actor, requestDigest);
        if (current && sameRevisions(current, expected) && pending) {
          return notCommitted("WRITE_TRANSACTION_ROLLED_BACK");
        }
      } catch {
        // A failed post-rollback read cannot prove that the guard is safe to release.
      }
    }
    return { status: "uncertain" };
  }
}
