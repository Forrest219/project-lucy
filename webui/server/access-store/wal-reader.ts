import { AWL_GUARD_SUMMARY_KEY, parseNarrowingGuardFromSummary } from "../proxy/authorization-barrier.js";
import { canonicalizeAccessDocument, type CanonicalAccessDocument } from "../proxy/access-config-canonical.js";
import {
  countAccessConfigFullReconstruction,
  recallVerifiedDocument,
  rememberVerifiedDocument
} from "../proxy/access-config-parse-scope.js";
import type { NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import type { YamlAccessConfig } from "../admin/access-config.js";
import { readWalAccessDocument } from "./wal-document.js";
import { openPrivateAccessReader } from "./wal-location.js";
import { readWalGuardState } from "./wal-runtime-receipts.js";
import type {
  AccessDataPlaneReader, AccessColdProof, AccessColdProofHead, AccessColdProofHeadResult, RevokedTokenRecord
} from "./types.js";

/** The Proxy's read-only revision source. Every cold snapshot comes from one WAL read transaction. */
export async function openWalDataPlaneReader(projectRoot: string): Promise<AccessDataPlaneReader> {
  const connection = await openPrivateAccessReader(projectRoot);
  const { db } = connection;
  let closed = false;
  const unresolved = (): AccessColdProof & { status: "unavailable" } =>
    ({ status: "unavailable", stage: "access_authority", reason: "wal_authority_unverified" });

  /**
   * The committed header, recovery state, revocations and pending guards of the
   * current revision — every datum of a cold proof except the document. Must run
   * inside the caller's read transaction; `undefined` = unresolved (fail closed).
   */
  function readHead(): AccessColdProofHead | undefined {
    const revision = db.prepare(`SELECT r.policy_rev, r.access_config_digest, r.committed_at, r.operation_id,
      r.catalog_rev, r.row_policy_template_rev, r.source_map_version, r.enabled_tables_digest, r.guard_watermark
      FROM policy_revisions r JOIN authority_metadata a ON a.policy_rev = r.policy_rev
      JOIN migration_state m ON m.status = 'completed' AND m.singleton = 1
      WHERE a.singleton = 1`).get() as { policy_rev: number; access_config_digest: string; committed_at: string;
        operation_id: string; catalog_rev: number; row_policy_template_rev: number;
        source_map_version: string; enabled_tables_digest: string; guard_watermark: number;
      } | undefined;
    if (!revision) return undefined;
    const revokedTokens = db.prepare(`SELECT token_hash AS tokenHash, revoked_at AS revokedAt, reason
      FROM revoked_tokens ORDER BY revoked_at COLLATE BINARY, token_hash COLLATE BINARY`).all() as RevokedTokenRecord[];
    if (revokedTokens.some((token) => !/^sha256:[0-9a-f]{64}$/.test(token.tokenHash))) return undefined;
    const guards: NarrowingGuard[] = [];
    const rows = db.prepare(`SELECT operation_id, writer_generation, guard FROM revocation_guards
      WHERE state = 'pending' ORDER BY installed_at, operation_id`).all() as {
        operation_id: string; writer_generation: number; guard: string;
      }[];
    for (const row of rows) {
      const guard = parseNarrowingGuardFromSummary({ [AWL_GUARD_SUMMARY_KEY]: JSON.parse(row.guard) });
      if (guard?.operationId !== row.operation_id || guard.writerGeneration !== row.writer_generation) return undefined;
      guards.push(guard);
    }
    const recovery = db.prepare("SELECT 1 FROM idempotency_keys WHERE status = 'recovery_required' LIMIT 1").get();
    const mtimeMs = Date.parse(revision.committed_at);
    if (!Number.isFinite(mtimeMs)) return undefined;
    return {
      mtimeMs,
      version: `wal-${revision.policy_rev}-${revision.access_config_digest}`,
      accessConfigDigest: revision.access_config_digest,
      policyRev: revision.policy_rev, revokedTokens, guards,
      policyRevision: { operationId: revision.operation_id, rev: revision.policy_rev, guardWatermark: revision.guard_watermark,
        deps: { catalogRev: revision.catalog_rev, rowPolicyTemplateRev: revision.row_policy_template_rev,
          sourceMapVersion: revision.source_map_version, enabledTablesDigest: revision.enabled_tables_digest } },
      recovery: recovery ? { required: true, reason: "wal_access_recovery_required" } : { required: false },
      authority: { accessYamlPath: "", auditDbPath: connection.dbPath,
        revokedTokenCount: revokedTokens.length, guardCount: guards.length, loadedAtMs: Date.now() }
    };
  }

  /**
   * The verified document of the head's revision. Inside one admin write
   * (operation scope) every read of the same `(policyRev, accessCommitRev, digest, operation)`
   * shares ONE reconstruction/digest; outside a scope each load re-proves the rows.
   */
  function readVerifiedDocument(head: AccessColdProofHead): CanonicalAccessDocument | undefined {
    const accessCommitRev = db.prepare("SELECT access_commit_rev FROM authority_metadata WHERE singleton = 1")
      .pluck().get() as number | undefined;
    if (accessCommitRev === undefined) return undefined;
    const key = `${connection.dbPath}|${head.policyRev}|${accessCommitRev}|${head.accessConfigDigest}|${head.policyRevision?.operationId}`;
    const shared = recallVerifiedDocument<CanonicalAccessDocument>(key);
    if (shared) return shared;
    countAccessConfigFullReconstruction();
    const document = canonicalizeAccessDocument(readWalAccessDocument(db));
    if (document.digest !== head.accessConfigDigest) return undefined;
    rememberVerifiedDocument(key, document);
    return document;
  }

  return {
    async loadColdProof(): Promise<AccessColdProof> {
      if (closed) return unresolved();
      try {
        return db.transaction((): AccessColdProof => {
          const head = readHead();
          if (!head) return unresolved();
          const document = readVerifiedDocument(head);
          if (!document) return unresolved();
          const { accessConfigDigest: _digest, ...rest } = head;
          return {
            status: "ok",
            snapshot: {
              ...rest,
              config: document.config as unknown as YamlAccessConfig,
              get raw() { return document.raw; }
            }
          };
        })();
      } catch {
        return unresolved();
      }
    },
    async loadColdProofHead(): Promise<AccessColdProofHeadResult> {
      if (closed) return unresolved();
      try {
        return db.transaction((): AccessColdProofHeadResult => {
          const head = readHead();
          return head ? { status: "ok", head } : unresolved();
        })();
      } catch {
        return unresolved();
      }
    },
    async peekAuthorityVersion(): Promise<string | null> {
      if (closed) return null;
      try {
        return db.transaction((): string | null => {
          const row = db.prepare(`SELECT r.policy_rev, r.access_config_digest
            FROM policy_revisions r JOIN authority_metadata a ON a.policy_rev = r.policy_rev
            JOIN migration_state m ON m.status = 'completed' AND m.singleton = 1
            WHERE a.singleton = 1`).get() as { policy_rev: number; access_config_digest: string } | undefined;
          if (!row) return null;
          if (db.prepare("SELECT 1 FROM idempotency_keys WHERE status = 'recovery_required' LIMIT 1").get()) return null;
          return `wal-${row.policy_rev}-${row.access_config_digest}`;
        })();
      } catch {
        return null;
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
