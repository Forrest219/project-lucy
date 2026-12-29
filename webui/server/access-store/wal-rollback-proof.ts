import { BUSINESS_CATALOG } from "../../src/lib/businessCatalog.js";
import type Database from "better-sqlite3";
import type { RevokedTokenRecord } from "./types.js";
import type { WalConnection } from "./wal-schema.js";

export type WalRollbackProof =
  | { status: "blocked"; reason: "authority_unverified" | "active_guards" | "unsettled_operations" | "incompatible_role_scope" }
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

export type WalRollbackGate =
  | { status: "blocked"; reason: "authority_unverified" | "active_guards" | "unsettled_operations" | "incompatible_role_scope" }
  | { status: "clear"; policyRev: number; accessCommitRev: number; sourceDigest: string };

/**
 * The SC-07 safety gate core, shared by the proof and the offline rollback
 * bundle export. MUST run inside the caller's open read transaction so the
 * gate and any further state reads observe one consistent snapshot.
 */
export function inspectWalRollbackGate(db: Database.Database): WalRollbackGate {
  const failure = { status: "blocked", reason: "authority_unverified" } as const;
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
  // A legacy rollback must not reinterpret an unbound or disabled global
  // role as an ordinary empty selector. Never flatten future grants to a list.
  if (db.prepare("SELECT 1 FROM roles WHERE json_extract(spec, '$.allow.source_scope') = ? LIMIT 1").get(BUSINESS_CATALOG)) {
    return { status: "blocked", reason: "incompatible_role_scope" };
  }
  return { status: "clear", policyRev: revs.policy_rev, accessCommitRev: revs.access_commit_rev, sourceDigest: migration.source_digest };
}

export type WalTerminalReceipt = { operationId: string; policyRev: number; receipt: string };

/**
 * Every persisted operation receipt adoptable by a rollback, in committed
 * revision order. Returns `null` when any row cannot be safely adopted
 * (missing receipt, revision drift, or a non-terminal pledge): the caller
 * must refuse rather than carry an unverifiable history.
 */
export function collectWalTerminalReceipts(db: Database.Database, policyRev: number): WalTerminalReceipt[] | null {
  const operationReceipts = db.prepare(`SELECT operation_id AS operationId, policy_rev AS policyRev, receipt
    FROM idempotency_keys WHERE persisted = 1 ORDER BY policy_rev`).all() as {
      operationId: string; policyRev: number; receipt: string | null;
    }[];
  const valid = operationReceipts.at(-1)?.policyRev === policyRev &&
    operationReceipts.every(({ operationId, policyRev: rev, receipt }) => {
    if (!receipt || rev > policyRev) return false;
    const contents = JSON.parse(receipt) as Record<string, unknown> | null;
    return contents?.operationId === operationId && contents.policyRev === rev &&
      contents.persisted === true && contents.runtimeAck === true;
    });
  if (!valid) return null;
  return operationReceipts.map(({ operationId, policyRev: rev, receipt }) => ({ operationId, policyRev: rev, receipt: receipt! }));
}

/** One read transaction for the legacy rollback preflight. The caller must still quiesce the writer for cutover. */
export function readWalRollbackProof(conn: WalConnection): WalRollbackProof {
  const failure = { status: "blocked", reason: "authority_unverified" } as const;
  if (conn.role !== "data-plane-reader" || conn.db.inTransaction) return failure;
  const db = conn.db;
  try {
    return db.transaction((): WalRollbackProof => {
      const gate = inspectWalRollbackGate(db);
      if (gate.status === "blocked") return gate;
      const revokedTokens = db.prepare(`SELECT token_hash AS tokenHash, revoked_at AS revokedAt, reason
        FROM revoked_tokens ORDER BY token_hash COLLATE BINARY`).all() as RevokedTokenRecord[];
      const operationReceipts = collectWalTerminalReceipts(db, gate.policyRev);
      if (!operationReceipts) return failure;
      return {
        status: "verified", policyRev: gate.policyRev, accessCommitRev: gate.accessCommitRev,
        sourceDigest: gate.sourceDigest, revokedTokens,
        operationReceipts
      };
    })();
  } catch {
    return failure;
  }
}
