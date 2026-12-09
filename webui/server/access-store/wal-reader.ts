import { AWL_GUARD_SUMMARY_KEY, parseNarrowingGuardFromSummary } from "../proxy/authorization-barrier.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { countEntryPerf } from "../entry-performance-timing.js";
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
  // REQ-0173 SC-09: one render/parse/digest per committed state. `data_version`
  // changes on every commit by another connection, so any write (including an
  // out-of-band table edit) forces a fresh proof; callers get private copies.
  let memo: { dataVersion: number; policyRev: number; digest: string; proof: Extract<AccessColdProof, { status: "ok" }> } | undefined;
  const isolate = (proof: Extract<AccessColdProof, { status: "ok" }>): AccessColdProof => {
    const copy = structuredClone(proof);
    copy.snapshot.authority.loadedAtMs = Date.now();
    return copy;
  };
  return {
    async loadColdProof(): Promise<AccessColdProof> {
      if (closed) return unresolved();
      try {
        return db.transaction((): AccessColdProof => {
          const revision = db.prepare(`SELECT r.policy_rev, r.access_config_digest, r.committed_at, r.operation_id,
            r.catalog_rev, r.row_policy_template_rev, r.source_map_version, r.enabled_tables_digest, r.guard_watermark
            FROM policy_revisions r JOIN authority_metadata a ON a.policy_rev = r.policy_rev
            JOIN migration_state m ON m.status = 'completed' AND m.singleton = 1
            WHERE a.singleton = 1`).get() as { policy_rev: number; access_config_digest: string; committed_at: string;
              operation_id: string; catalog_rev: number; row_policy_template_rev: number;
              source_map_version: string; enabled_tables_digest: string; guard_watermark: number;
            } | undefined;
          if (!revision) return unresolved();
          const dataVersion = db.pragma("data_version", { simple: true }) as number;
          if (memo && memo.dataVersion === dataVersion && memo.policyRev === revision.policy_rev &&
            memo.digest === revision.access_config_digest) return isolate(memo.proof);
          countEntryPerf("walColdProofBuilds");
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
          const proof: Extract<AccessColdProof, { status: "ok" }> = { status: "ok", snapshot: {
            config: config as unknown as YamlAccessConfig, raw, mtimeMs,
            version: `wal-${revision.policy_rev}-${revision.access_config_digest}`,
            policyRev: revision.policy_rev, revokedTokens, guards,
            policyRevision: { operationId: revision.operation_id, rev: revision.policy_rev, guardWatermark: revision.guard_watermark,
              deps: { catalogRev: revision.catalog_rev, rowPolicyTemplateRev: revision.row_policy_template_rev,
                sourceMapVersion: revision.source_map_version, enabledTablesDigest: revision.enabled_tables_digest } },
            recovery: recovery ? { required: true, reason: "wal_access_recovery_required" } : { required: false },
            authority: { accessYamlPath: "", auditDbPath: connection.dbPath,
              revokedTokenCount: revokedTokens.length, guardCount: guards.length, loadedAtMs: Date.now() }
          } };
          memo = { dataVersion, policyRev: revision.policy_rev, digest: revision.access_config_digest, proof };
          return isolate(proof);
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
      memo = undefined;
      connection.close();
    }
  };
}
