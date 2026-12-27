import type Database from "better-sqlite3";
import { sha256Hex, stableJson } from "../config-digest.js";
import { effectiveExpiryMs } from "../admin/token-expiry-policy.js";

function requireSettledWal(db: Database.Database) {
  if (!db.prepare("SELECT 1 FROM migration_state WHERE singleton=1 AND status='completed'").get() ||
      db.prepare("SELECT 1 FROM revocation_guards WHERE state='pending' LIMIT 1").get() ||
      db.prepare("SELECT 1 FROM idempotency_keys WHERE status IN ('claimed','recovery_required') LIMIT 1").get()) {
    throw new Error("recovery_wal_evidence_required");
  }
}

// Compare permissions, never revision numbers or token material. Reissuing changes
// the Agent version and policy revision. Source and target must agree on every
// role, row policy and catalog dependency even if only one principal is admitted.
export function walScope(db: Database.Database, agentId: string) {
  requireSettledWal(db);
  const agent = db.prepare("SELECT bindings FROM agents WHERE agent_id=? AND enabled=1").pluck().get(agentId) as string | undefined;
  const authority = db.prepare(`SELECT m.access_document_metadata, m.catalog_rev, m.row_policy_template_rev,
    p.enabled_tables_digest, p.source_map_version FROM authority_metadata m JOIN policy_revisions p
    ON p.policy_rev=m.policy_rev AND p.access_commit_rev=m.access_commit_rev WHERE m.singleton=1`).get();
  if (!agent || !authority) throw new Error("recovery_agent_unverified");
  return [
    stableJson(JSON.parse(agent)), authority,
    db.prepare("SELECT role_id, enabled, spec FROM roles ORDER BY role_id").all(),
    db.prepare("SELECT template_id, name, spec FROM row_policy_templates ORDER BY template_id").all()
  ];
}

export type WalBoundary = { revision: number; log: number };
export function walBoundary(db: Database.Database): WalBoundary {
  return db.prepare(`SELECT policy_rev AS revision, (SELECT COALESCE(MAX(id),0) FROM config_change_log) AS log
    FROM authority_metadata WHERE singleton=1`).get() as WalBoundary;
}

// Isolation permits exactly one reissued identity. A renewal also moves issued_rev,
// so require the actual Owner issue request and a new joint commit followed by
// durable activation. An audit.sqlite entry alone cannot prove a WAL revocation.
export function verifyWalReissue(db: Database.Database, imported: string[], boundary: WalBoundary,
  ownerUid: string, agentId: string): string {
  requireSettledWal(db);
  const invalid = () => new Error("recovery_wal_reissue_evidence_required");
  if (!ownerUid || !boundary || ![boundary.revision,boundary.log].every(n => Number.isSafeInteger(n) && n >= 0)) throw invalid();
  const revoked = db.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash=?");
  if (imported.some(hash => !revoked.get(hash))) throw new Error("recovery_historical_credentials_not_revoked");
  const tokens = db.prepare("SELECT token_hash, metadata, expires_at, issued_rev FROM tokens WHERE agent_id=?").all(agentId) as
    { token_hash: string; metadata: string; expires_at: string; issued_rev: number }[];
  if (tokens.length !== 1) throw new Error("recovery_replacement_ambiguous");
  const [{token_hash: hash, metadata, expires_at, issued_rev}] = tokens;
  if (!/^sha256:[0-9a-f]{64}$/.test(hash) || imported.includes(hash) || revoked.get(hash)
      || (effectiveExpiryMs(expires_at) ?? 0) <= Date.now()) throw invalid();
  const row = db.prepare(`SELECT a.object_version, k.request_digest, k.operation_id, k.policy_rev, k.receipt
    FROM agents a JOIN policy_revisions p ON a.updated_commit_rev=p.access_commit_rev
    JOIN authority_metadata m ON m.singleton=1 AND m.policy_rev=p.policy_rev AND m.access_commit_rev=p.access_commit_rev
    JOIN idempotency_keys k ON k.operation_id=p.operation_id AND k.policy_rev=p.policy_rev
    JOIN config_change_log c ON c.operation_id=k.operation_id AND c.actor=k.actor AND c.kind='access_policy' AND c.status='committed'
    JOIN config_change_log ack ON ack.operation_id=k.operation_id AND ack.actor='system' AND ack.kind='access_policy'
      AND ack.status='runtime_activated' AND ack.id>c.id
    WHERE a.agent_id=? AND a.enabled=1 AND a.updated_commit_rev=? AND p.policy_rev>? AND c.id>?
      AND k.actor=? AND k.status='committed' AND k.persisted=1 AND k.runtime_ack=1`)
    .get(agentId, issued_rev, boundary.revision, boundary.log, "account:" + ownerUid) as
      { object_version:number; request_digest:string; operation_id:string; policy_rev:number; receipt:string } | undefined;
  if (!row || row.object_version < 2) throw invalid();
  const receipt = JSON.parse(row.receipt);
  const {label, device_name} = JSON.parse(metadata);
  const expected = sha256Hex(stableJson({ scope:"lucy-admin-tokens", kind:"issue", agentId, label,
    device_name: device_name ?? null, expires_at, agentObjectVersion:row.object_version - 1, committedTokenHashes:[] }));
  if (!label || row.request_digest !== expected || receipt?.operationId !== row.operation_id ||
      receipt?.policyRev !== row.policy_rev || receipt?.persisted !== true || receipt?.runtimeAck !== true) throw invalid();
  return hash;
}
