import type Database from "better-sqlite3";
import { stableJson } from "../config-digest.js";
import { AWL_GUARD_SUMMARY_KEY, parseNarrowingGuardFromSummary } from "../proxy/authorization-barrier.js";
import type { NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import { isWalAdmissionOpen } from "./wal-admission.js";

export function hasOtherPendingCatalogGuard(db: Database.Database, operationId: string): boolean {
  return db.prepare(`SELECT 1 FROM revocation_guards WHERE state = 'pending' AND operation_id <> ?
    AND json_type(guard, '$.catalogSourceKeys') = 'array' LIMIT 1`).get(operationId) !== undefined;
}

/** Persist only an exact operation's protection, after claim, authorization and baseline checks. */
export function persistWalNarrowingGuard(db: Database.Database, input: {
  guard: NarrowingGuard;
  currentPolicyRev: number;
  actor: string;
  requestDigest: string;
}): boolean {
  const { currentPolicyRev, actor, requestDigest } = input;
  const guard = parseNarrowingGuardFromSummary({ [AWL_GUARD_SUMMARY_KEY]: input.guard });
  if (!guard || (db.inTransaction && !isWalAdmissionOpen(db))) return false;
  const expected = stableJson(guard);
  return db.transaction(() => {
    const authority = db.prepare(`SELECT r.policy_rev, r.access_config_digest FROM policy_revisions r
      JOIN authority_metadata a ON a.policy_rev = r.policy_rev AND a.singleton = 1
      JOIN migration_state m ON m.singleton = 1 AND m.status = 'completed'`).get() as {
        policy_rev: number; access_config_digest: string;
      } | undefined;
    if (authority?.policy_rev !== currentPolicyRev || guard.versionRef !== authority.access_config_digest) return false;
    if (!db.prepare(`SELECT 1 FROM idempotency_keys WHERE operation_id = ? AND status = 'claimed'
        AND actor = ? AND request_digest = ?`).get(guard.operationId, actor, requestDigest)) return false;
    if (guard.catalogSourceKeys && hasOtherPendingCatalogGuard(db, guard.operationId)) return false;
    const existing = db.prepare(`SELECT writer_generation, state, guard FROM revocation_guards WHERE operation_id = ?`)
      .all(guard.operationId) as { writer_generation: number; state: string; guard: string }[];
    if (existing.length > 0) {
      return existing.length === 1 && existing[0].writer_generation === guard.writerGeneration &&
        existing[0].state === "pending" && stableJson(JSON.parse(existing[0].guard)) === expected;
    }
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
      VALUES (?, ?, 'pending', ?, ?)`).run(guard.operationId, guard.writerGeneration, expected, now);
    db.prepare("UPDATE authority_metadata SET guard_watermark = guard_watermark + 1 WHERE singleton = 1").run();
    return true;
  }).immediate();
}
