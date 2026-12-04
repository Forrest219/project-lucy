/**
 * REQ-0171 T03 — the LEGACY-carrier `AccessStore` adapter.
 *
 * This adapter fronts today's authority (access.yaml + `.ktx-ui/audit.sqlite`
 * + the recovery marker) behind the boundary in `./types.ts`. It implements NO
 * new authority semantics: reads go through the existing authority paths
 * (`readAccessYaml`, the `revoked_tokens` / `config_change_log` tables, the
 * recovery marker), and every write delegates untouched to the sole-writer
 * helpers (`writeAccessYaml` audit closure, recovery gate, guard rebuild).
 *
 * Carrier map (kept honest — T09 replaces this behind the same interface):
 *   - ACL:           `webui/config/access.yaml`       via `readAccessYaml`
 *   - revocations:   `audit.sqlite.revoked_tokens`    (rows written by
 *                    admin/agents.ts / admin/tokens.ts via `getAuditDb()`)
 *   - active guards: `audit.sqlite.config_change_log` summaries, parsed by the
 *                    shared pure reader `collectPersistedNarrowingGuards`
 *   - recovery gate: `.ktx-ui/access-recovery.json`   via `readAccessRecoveryMarker`
 */

import Database from "better-sqlite3";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import {
  collectPersistedNarrowingGuards,
  readAccessYaml,
  readAccessYamlVersion,
  rebuildNarrowingGuardsFromAudit,
  reconcileInterruptedAccessWrite,
  writeAccessYaml,
  ACCESS_YAML_REL,
  type AccessFile
} from "../admin/access-config.js";
import {
  markAccessRecoveryRequired,
  performVerifiedRecoveryClear,
  readAccessRecoveryMarker,
  readAccessRecoveryState,
  type AccessRecoveryState
} from "../access-recovery.js";
import { resolveAuditDbFilePath } from "../proxy/audit.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import {
  AWL_DOWNSTREAM_DRAINED_KEY,
  AWL_GUARD_RELEASED_KEY,
  AWL_GUARD_SUMMARY_KEY,
  AWL_PROXY_POLICY_ACTIVATED_KEY,
  AWL_PROXY_POLICY_REV_KEY,
  parseNarrowingGuardFromSummary
} from "../proxy/authorization-barrier.js";
import type { NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import type {
  AccessColdProof,
  AccessControlStore,
  AccessStore,
  AccessColdSnapshot,
  AccessDataPlaneReader,
  AccessReadResult,
  DurableGuardState,
  GuardIdentity,
  RevokedTokenRecord
} from "./types.js";

export interface LegacyAccessStoreOptions {
  /** Project root that holds `webui/config/access.yaml` and `.ktx-ui/`. */
  projectRoot: string;
  /** Override env (tests); defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
}

function errorCode(error: unknown): string | undefined {
  return error && typeof error === "object" ? (error as NodeJS.ErrnoException).code : undefined;
}

/**
 * Open the audit database READ-ONLY.
 *
 * Hard guarantees (differs from the mutable `getDb()` startup on purpose):
 *   - `fileMustExist`: a missing database is an UNRESOLVED authority — the
 *     reader never creates the file, the directory or any table;
 *   - `readonly` + `query_only = ON`: this handle can never change a byte;
 *   - no `mkdir`, no `prepareTraceDatabase`, no schema exec, no journal-mode
 *     switch, no file mutation at all. Only connection-local `busy_timeout` /
 *     `query_only`, which never touch the database file and never signal or
 *     lock another process.
 */
function openReadonlyAuditDb(
  dbPath: string
): { ok: true; db: Database.Database } | { ok: false; reason: string } {
  let db: Database.Database;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true, timeout: 100 });
  } catch (error) {
    return { ok: false, reason: `audit_db_open_failed:${errorCode(error) ?? "unknown"}` };
  }
  try {
    db.pragma("query_only = ON");
  } catch (error) {
    try { db.close(); } catch { /* best-effort */ }
    return { ok: false, reason: `audit_db_configure_failed:${errorCode(error) ?? "unknown"}` };
  }
  return { ok: true, db };
}

function readRevokedTokens(db: Database.Database): RevokedTokenRecord[] {
  const rows = db
    .prepare("SELECT token_hash, revoked_at, reason FROM revoked_tokens ORDER BY revoked_at ASC, token_hash ASC")
    .all() as Array<{ token_hash: string; revoked_at: string; reason: string | null }>;
  return rows.map((record) => ({
    tokenHash: record.token_hash,
    revokedAt: record.revoked_at,
    reason: record.reason
  }));
}

function readAuditColdState(db: Database.Database): {
  revokedTokens: RevokedTokenRecord[];
  guards: NarrowingGuard[];
  pendingIntents: number;
} {
  return db.transaction(() => {
    const revokedTokens = readRevokedTokens(db);
    if (revokedTokens.some((token) =>
      typeof token.tokenHash !== "string" || token.tokenHash.length === 0 ||
      typeof token.revokedAt !== "string" || !token.revokedAt ||
      (token.reason !== null && typeof token.reason !== "string")
    )) {
      throw new Error("malformed_revoked_token");
    }
    const guards = collectPersistedNarrowingGuards(db, { requireProof: true });
    const { count } = db.prepare(
      `SELECT COUNT(*) AS count FROM config_change_log WHERE file_path = ? AND write_status = 'pending'`
    ).get(ACCESS_YAML_REL) as { count: number };
    return { revokedTokens, guards, pendingIntents: count };
  })();
}

class LegacyAccessDataPlaneReader implements AccessDataPlaneReader {
  private closed = false;

  constructor(private readonly options: Required<LegacyAccessStoreOptions>) {}

  private auditDbPath(): string {
    return resolveAuditDbFilePath(this.options.projectRoot, this.options.env);
  }

  private readAuditState(): AccessReadResult<ReturnType<typeof readAuditColdState>> {
    if (this.closed) return { ok: false, reason: "reader_closed" };
    const opened = openReadonlyAuditDb(this.auditDbPath());
    if (!opened.ok) return opened;
    try {
      return { ok: true, value: readAuditColdState(opened.db) };
    } catch {
      return { ok: false, reason: "access_audit_unprovable" };
    } finally {
      opened.db.close();
    }
  }

  async loadColdProof(): Promise<AccessColdProof> {
    const { projectRoot } = this.options;
    let acl: AccessFile;
    try {
      acl = await readAccessYaml(projectRoot);
      parseAccessConfigText(acl.raw);
    } catch (error) {
      const code = errorCode(error);
      return {
        status: "unavailable",
        stage: "access_yaml",
        reason: code === "ENOENT" || code === "ENOTDIR"
          ? "access_yaml_missing"
          : error instanceof Error && (
            error.name === "YAMLParseError" || error.message === "invalid_access_config_shape"
          ) ? "access_yaml_invalid" : "access_yaml_unreadable"
      };
    }

    const marker = await readAccessRecoveryMarker(projectRoot);
    if (marker.status !== "present" && marker.status !== "absent") {
      return { status: "unavailable", stage: "recovery_marker", reason: `recovery_state_unprovable:${marker.status}` };
    }

    const audit = this.readAuditState();
    if (!audit.ok) return { status: "unavailable", stage: "audit_db", reason: audit.reason };

    // A legacy writer changes the ACL and audit separately. Verify both around
    // the marker read and refuse any observed movement instead of merging it.
    const [aclAgain, markerAgain] = await Promise.allSettled([
      readAccessYamlVersion(projectRoot),
      readAccessRecoveryMarker(projectRoot)
    ]);
    if (aclAgain.status !== "fulfilled" || aclAgain.value.version !== acl.version || aclAgain.value.raw !== acl.raw) {
      return { status: "unavailable", stage: "access_yaml", reason: "access_yaml_changed_during_proof" };
    }
    if (markerAgain.status !== "fulfilled" || !isDeepStrictEqual(markerAgain.value, marker)) {
      return { status: "unavailable", stage: "recovery_marker", reason: "recovery_marker_changed_during_proof" };
    }
    const auditAgain = this.readAuditState();
    if (!auditAgain.ok) return { status: "unavailable", stage: "audit_db", reason: auditAgain.reason };
    if (!isDeepStrictEqual(auditAgain.value, audit.value)) {
      return { status: "unavailable", stage: "audit_db", reason: "access_audit_changed_during_proof" };
    }

    const { revokedTokens, guards, pendingIntents } = audit.value;
    const recovery: AccessRecoveryState = marker.status === "present" && marker.state.required
      ? marker.state
      : pendingIntents > 0
        ? { required: true, reason: "unterminated_access_intents" }
        : { required: false };
    const snapshot: AccessColdSnapshot = {
      config: acl.config,
      raw: acl.raw,
      version: acl.version,
      mtimeMs: acl.mtimeMs,
      revokedTokens,
      guards,
      recovery,
      authority: {
        accessYamlPath: path.join(this.options.projectRoot, ACCESS_YAML_REL),
        auditDbPath: this.auditDbPath(),
        revokedTokenCount: revokedTokens.length,
        guardCount: guards.length,
        loadedAtMs: Date.now()
      }
    };
    return { status: "ok", snapshot };
  }

  async isTokenRevoked(tokenHash: string): Promise<AccessReadResult<boolean>> {
    if (this.closed) return { ok: false, reason: "reader_closed" };
    const opened = openReadonlyAuditDb(this.auditDbPath());
    if (!opened.ok) return opened;
    try {
      const row = opened.db
        .prepare("SELECT 1 FROM revoked_tokens WHERE token_hash = ?")
        .get(tokenHash);
      return { ok: true, value: row !== undefined };
    } catch {
      return { ok: false, reason: "revoked_tokens_unreadable" };
    } finally {
      opened.db.close();
    }
  }

  async readGuardState(identity: GuardIdentity): Promise<DurableGuardState | null> {
    const { legacyAuditId } = identity;
    if (this.closed || typeof legacyAuditId !== "number" || !Number.isSafeInteger(legacyAuditId) || legacyAuditId < 1) {
      return null;
    }
    const opened = openReadonlyAuditDb(this.auditDbPath());
    if (!opened.ok) return null;
    try {
      const row = opened.db.prepare(
        "SELECT write_status, new_summary FROM config_change_log WHERE id = ? AND file_path = ?"
      ).get(legacyAuditId, ACCESS_YAML_REL) as { write_status: string; new_summary: string | null } | undefined;
      if (!row?.new_summary) return null;
      const parsed = JSON.parse(row.new_summary);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

      const guard = parseNarrowingGuardFromSummary({ [AWL_GUARD_SUMMARY_KEY]: parsed[AWL_GUARD_SUMMARY_KEY] });
      if (!guard || guard.operationId !== identity.operationId || guard.writerGeneration !== identity.writerGeneration) {
        return null;
      }
      if (row.write_status === "pending" && parsed[AWL_GUARD_RELEASED_KEY] !== true) {
        return { state: "pending", guard };
      }
      if (row.write_status === "rolled_back" && parsed[AWL_GUARD_RELEASED_KEY] === true) {
        return { state: "not_committed", identity };
      }
      if (row.write_status === "committed") {
        // Committed alone is insufficient — require durable Proxy activation markers (N-01).
        const activated = parsed[AWL_PROXY_POLICY_ACTIVATED_KEY] === true;
        const policyRev = parsed[AWL_PROXY_POLICY_REV_KEY];
        if (!activated || typeof policyRev !== "number" || !Number.isSafeInteger(policyRev) || policyRev < 1) {
          return null;
        }
        if (parsed[AWL_DOWNSTREAM_DRAINED_KEY] === true) {
          return { state: "committed_and_drained", identity, policyRev };
        }
        if (parsed[AWL_GUARD_RELEASED_KEY] === true) return null;
        return { state: "committed_pending_cutoff", guard, policyRev };
      }
      return null;
    } catch {
      return null;
    } finally {
      opened.db.close();
    }
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

function createLegacyControlStore(options: Required<LegacyAccessStoreOptions>): AccessControlStore {
  const { projectRoot } = options;
  return {
    readConfig: () => readAccessYaml(projectRoot),
    readConfigVersion: () => readAccessYamlVersion(projectRoot),
    async writeConfig(config, audit) {
      const result = await writeAccessYaml(projectRoot, config, audit);
      const committed = result.status === "committed";
      if (result.written !== committed || result.runtimeAck !== committed) {
        throw new Error("legacy_access_write_receipt_inconsistent");
      }
      return result;
    },
    startupReconcile: () => reconcileInterruptedAccessWrite(projectRoot),
    installPersistedGuards: () => rebuildNarrowingGuardsFromAudit(),
    readRecoveryState: () => readAccessRecoveryState(projectRoot),
    markRecoveryRequired: (input) => markAccessRecoveryRequired(projectRoot, input),
    performVerifiedRecoveryClear: (expected) => performVerifiedRecoveryClear(projectRoot, expected ?? {})
  };
}

/**
 * The legacy-carrier store. Construction is side-effect free: no file is
 * opened and nothing is initialized until a method is called.
 */
export function createLegacyAccessStore(options: LegacyAccessStoreOptions): AccessStore {
  const full: Required<LegacyAccessStoreOptions> = { env: process.env, ...options };
  return {
    dataPlane: new LegacyAccessDataPlaneReader(full),
    control: createLegacyControlStore(full)
  };
}
