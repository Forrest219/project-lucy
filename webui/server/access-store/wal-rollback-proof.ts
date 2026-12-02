import type { RevokedTokenRecord } from "./types.js";
import type { WalConnection } from "./wal-schema.js";

export type WalRollbackProof =
  | { status: "blocked"; reason: "authority_unverified" | "active_guards" | "unsettled_operations" }
  | {
      status: "verified";
      policyRev: number;
      accessCommitRev: number;
      sourceDigest: string;
      revokedTokens: readonly RevokedTokenRecord[];
      /** Terminal receipts that a rollback must carry with the YAML and revocation export. */
      operationReceipts: readonly { operationId: string; policyRev: number; receipt: string }[];
    };

type MigrationState = { status: string; source_digest: string | null };
type Revisions = { policy_rev: number; access_commit_rev: number };

/** One read transaction for the legacy rollback preflight. The caller must still quiesce the writer for cutover. */
export function readWalRollbackProof(conn: WalConnection): WalRollbackProof {
  const failure = { status: "blocked", reason: "authority_unverified" } as const;
  if (conn.role !== "data-plane-reader" || conn.db.inTransaction) return failure;
  const db = conn.db;
  try {
    return db.transaction((): WalRollbackProof => {
      const migration = db.prepare("SELECT status, source_digest FROM migration_state WHERE singleton = 1")
        .get() as MigrationState | undefined;
      const revs = db.prepare("SELECT policy_rev, access_commit_rev FROM authority_metadata WHERE singleton = 1")
        .get() as Revisions | undefined;
      if (migration?.status !== "completed" || !migration.source_digest || !revs || revs.policy_rev < 1 || revs.access_commit_rev < 1) {
        return failure;
      }
      if (db.prepare("SELECT 1 FROM revocation_guards WHERE state = 'pending' LIMIT 1").get()) {
        return { status: "blocked", reason: "active_guards" };
      }
      if (db.prepare(`SELECT 1 FROM idempotency_keys WHERE status IN ('claimed', 'recovery_required')
        OR (persisted = 1 AND runtime_ack = 0) LIMIT 1`).get()) {
        return { status: "blocked", reason: "unsettled_operations" };
      }
      const revokedTokens = db.prepare(`SELECT token_hash AS tokenHash, revoked_at AS revokedAt, reason
        FROM revoked_tokens ORDER BY token_hash COLLATE BINARY`).all() as RevokedTokenRecord[];
      const operationReceipts = db.prepare(`SELECT operation_id AS operationId, policy_rev AS policyRev, receipt
        FROM idempotency_keys WHERE persisted = 1 ORDER BY policy_rev`).all() as {
          operationId: string; policyRev: number; receipt: string | null;
        }[];
      const valid = operationReceipts.at(-1)?.policyRev === revs.policy_rev &&
        operationReceipts.every(({ operationId, policyRev, receipt }) => {
        if (!receipt || policyRev > revs.policy_rev) return false;
        const contents = JSON.parse(receipt) as Record<string, unknown> | null;
        return contents?.operationId === operationId && contents.policyRev === policyRev &&
          contents.persisted === true && contents.runtimeAck === true;
        });
      if (!valid) return failure;
      return {
        status: "verified", policyRev: revs.policy_rev, accessCommitRev: revs.access_commit_rev,
        sourceDigest: migration.source_digest, revokedTokens,
        operationReceipts: operationReceipts.map(({ operationId, policyRev, receipt }) => ({ operationId, policyRev, receipt: receipt! }))
      };
    })();
  } catch {
    return failure;
  }
}
