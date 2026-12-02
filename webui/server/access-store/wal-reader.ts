import { AWL_GUARD_SUMMARY_KEY, parseNarrowingGuardFromSummary } from "../proxy/authorization-barrier.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { stringifySafe } from "../yaml-safe.js";
import type { NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import type { YamlAccessConfig } from "../admin/access-config.js";
import { readWalAccessDocument } from "./wal-document.js";
import { openPrivateAccessReader } from "./wal-location.js";
import { readWalGuardState } from "./wal-runtime-receipts.js";
import type { AccessDataPlaneReader, AccessColdProof, RevokedTokenRecord } from "./types.js";

/** The Proxy's read-only revision source. Every cold snapshot comes from one WAL read transaction. */
export async function openWalDataPlaneReader(projectRoot: string): Promise<AccessDataPlaneReader> {
  const connection = await openPrivateAccessReader(projectRoot);
  const { db } = connection;
  let closed = false;
  const unresolved = (): AccessColdProof => ({ status: "unavailable", stage: "access_authority", reason: "wal_authority_unverified" });
  return {
    async loadColdProof(): Promise<AccessColdProof> {
      if (closed) return unresolved();
      try {
        return db.transaction((): AccessColdProof => {
          const revision = db.prepare(`SELECT r.policy_rev, r.access_config_digest, r.committed_at
            FROM policy_revisions r JOIN authority_metadata a ON a.policy_rev = r.policy_rev
            JOIN migration_state m ON m.status = 'completed' AND m.singleton = 1
            WHERE a.singleton = 1`).get() as { policy_rev: number; access_config_digest: string; committed_at: string } | undefined;
          if (!revision) return unresolved();
          const raw = stringifySafe(readWalAccessDocument(db), { lineWidth: 0 });
          const config = parseAccessConfigText(raw);
          if (computeAccessConfigDigest(config) !== revision.access_config_digest) return unresolved();
          const revokedTokens = db.prepare(`SELECT token_hash AS tokenHash, revoked_at AS revokedAt, reason
            FROM revoked_tokens ORDER BY revoked_at COLLATE BINARY, token_hash COLLATE BINARY`).all() as RevokedTokenRecord[];
          if (revokedTokens.some((token) => !/^sha256:[0-9a-f]{64}$/.test(token.tokenHash))) return unresolved();
          const guards: NarrowingGuard[] = [];
          const rows = db.prepare(`SELECT operation_id, writer_generation, guard FROM revocation_guards
            WHERE state = 'pending' ORDER BY installed_at, operation_id`).all() as {
              operation_id: string; writer_generation: number; guard: string;
            }[];
          for (const row of rows) {
            const guard = parseNarrowingGuardFromSummary({ [AWL_GUARD_SUMMARY_KEY]: JSON.parse(row.guard) });
            if (guard?.operationId !== row.operation_id || guard.writerGeneration !== row.writer_generation) return unresolved();
            guards.push(guard);
          }
          const recovery = db.prepare("SELECT 1 FROM idempotency_keys WHERE status = 'recovery_required' LIMIT 1").get();
          const mtimeMs = Date.parse(revision.committed_at);
          if (!Number.isFinite(mtimeMs)) return unresolved();
          return { status: "ok", snapshot: {
            config: config as unknown as YamlAccessConfig, raw, mtimeMs,
            version: `wal-${revision.policy_rev}-${revision.access_config_digest}`,
            policyRev: revision.policy_rev, revokedTokens, guards,
            recovery: recovery ? { required: true, reason: "wal_access_recovery_required" } : { required: false },
            authority: { accessYamlPath: "", auditDbPath: connection.dbPath,
              revokedTokenCount: revokedTokens.length, guardCount: guards.length, loadedAtMs: Date.now() }
          } };
        })();
      } catch {
        return unresolved();
      }
    },
    async readGuardState(identity) {
      if (closed) return null;
      try { return readWalGuardState(db, identity); } catch { return null; }
    },
    async isTokenRevoked(tokenHash) {
      if (!closed && /^sha256:[0-9a-f]{64}$/.test(tokenHash)) {
        try { return { ok: true, value: db.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash = ?").get(tokenHash) !== undefined }; }
        catch { /* an unavailable authority cannot clear a revocation */ }
      }
      return { ok: false, reason: "wal_revocation_lookup_unverified" };
    },
    async close() {
      closed = true;
      connection.close();
    }
  };
}
