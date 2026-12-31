/**
 * REQ-0171 T10B / Spec §4 — legacy-to-WAL authority import kernel.
 *
 * Scope guard for THIS slice: import an explicitly prepared, normalized
 * legacy payload (produced from the `captureLegacyMigrationBackup` proof) into
 * an EMPTY WAL authority inside ONE short `BEGIN IMMEDIATE` transaction, then
 * mark the migration completed. Nothing else:
 *
 *   - NO YAML parsing / normalization (an earlier step turns the proof into
 *     `MigrationImportPayload`; this kernel never sees plaintext secrets);
 *   - NO capability-digest derivation or verification (the caller proves
 *     `capabilityDigest` OUTSIDE the transaction; a missing canonical hash is
 *     a refusal in this slice);
 *   - NO backup capture (`wal-migration-backup.ts`), NO rollback tooling, NO
 *     migration activation / routes / `AccessStore` wiring, NO DDL changes
 *     (the physical schema is owned by `wal-schema.ts`).
 *
 * Transaction contract (Spec §4 幂等迁移与中断恢复):
 *   - `migration_state` is `completed` for the SAME source digest: verify the
 *     linked operation row, receipt and access-config digest, then return an
 *     EXACT no-op (`noop`) — no byte changes, so crash-retry is safe.
 *   - `migration_state` is `completed` for a DIFFERENT digest, a non-empty
 *     marker remains mid-flight (`in_progress` / `aborted` / tampered), or
 *     the authority tables/metadata already carry rows without a completion
 *     marker: `conflict` — the import never overwrites an occupied authority.
 *   - Otherwise every role / Agent / Token-hash / row-policy template /
 *     revoked Token row inserts ATOMICALLY, together with the migration
 *     receipt (a committed `idempotency_keys` row replayable by the claims
 *     kernel), ONE `policy_revisions` row linked to that operation, ONE
 *     `config_change_log` audit row, the metadata revs and the completion
 *     marker. Any failure inside the transaction rolls ALL of it back; the
 *     process may then crash and retry idempotently.
 *
 * Nested-transaction contract: `better-sqlite3` silently degrades a nested
 * transaction to a savepoint, so a caller-driven outer rollback could undo
 * work this kernel already reported as durable. Like the sibling commit and
 * claims kernels, an import attempted inside any open transaction is refused
 * BEFORE writing (`refused` / `nested_transaction`) and can never emit a
 * false durable confirmation.
 *
 * Refusal-before-write contract: all payload validation (shape, identifier
 * bounds, JSON serializability, per-domain duplicate keys, Token→Agent
 * references, active-vs-revoked hash overlaps, unresolved legacy recovery
 * state or guards) runs OUTSIDE the transaction. A refusal throws
 * `MigrationImportRefusal` and never touches the database.
 *
 * Secrecy contract: this kernel receives Token HASHES plus metadata only and
 * must never serialize plaintext Tokens into the database, diagnostics or
 * error text. This module never logs; refusal reasons carry field NAMES and
 * collection indexes only — never record content.
 */

import type { WalConnection } from "./wal-schema.js";
import { rejectCompileInMigrationRoleRecord } from "../compile/transfer.js";

const MAX_IDENTIFIER_LENGTH = 256;
const MAX_FIELD_LENGTH = 2_048;
const MAX_COLLECTION_SIZE = 1_000_000;
const SOURCE_DIGEST_RE = /^[0-9a-f]{64}$/;
const TOKEN_HASH_RE = /^sha256:[0-9a-f]{64}$/;
const TOKEN_METADATA_FIELDS = new Set([
  "label", "token_hint", "device_name", "actor_id", "actor_kind", "eval_mark", "last_used", "ordinal"
]);

export type MigrationImportRefusalCode =
  | "missing_capability_digest"
  | "invalid_payload"
  | "duplicate_key"
  | "unresolved_reference"
  | "unresolved_recovery"
  | "unresolved_guards";

export class MigrationImportRefusal extends Error {
  readonly code: MigrationImportRefusalCode;

  constructor(code: MigrationImportRefusalCode, message: string) {
    super(message);
    this.name = "MigrationImportRefusal";
    this.code = code;
  }
}

/** Dependency generations proven outside the transaction (Spec §2 deps). */
export interface MigrationImportDependencies {
  readonly catalogRev: number;
  readonly sourceMapVersion: string;
  readonly enabledTablesDigest: string;
}

export interface MigrationRoleRecord {
  readonly id: string;
  readonly enabled: boolean;
  /** Normalized role spec (role id excluded); must be JSON-serializable. */
  readonly spec: Record<string, unknown>;
}

export interface MigrationAgentRecord {
  readonly id: string;
  readonly enabled: boolean;
  /** Normalized bindings (role ids, legacy allow, per-source constraints). */
  readonly bindings: Record<string, unknown>;
}

export interface MigrationTokenRecord {
  /** The durable Token HASH from the legacy authority — never plaintext. */
  readonly hash: string;
  readonly agentId: string;
  readonly issuedAt: string;
  readonly expiresAt?: string | null;
  /** Display metadata only (label, hint, device, actor); no secret material. */
  readonly metadata: Record<string, unknown>;
}

export interface MigrationRowPolicyTemplateRecord {
  readonly id: string;
  readonly name: string;
  readonly spec: Record<string, unknown>;
}

export interface MigrationRevokedTokenRecord {
  readonly tokenHash: string;
  readonly revokedAt: string;
  readonly reason?: string | null;
}

export interface MigrationImportPayload {
  /** sha256 hex digest of the verified legacy snapshot (backup manifest digest). */
  readonly sourceDigest: string;
  readonly roles: readonly MigrationRoleRecord[];
  readonly agents: readonly MigrationAgentRecord[];
  readonly tokens: readonly MigrationTokenRecord[];
  readonly rowPolicyTemplates: readonly MigrationRowPolicyTemplateRecord[];
  readonly revokedTokens: readonly MigrationRevokedTokenRecord[];
  /** Top-level configuration inputs, including defaults, outside the object tables. */
  readonly documentMetadata: Record<string, unknown>;
  readonly deps: MigrationImportDependencies;
  /**
   * Legacy safety state captured WITH the proof. Migration is refused while
   * the legacy authority still requires access recovery or carries active
   * narrowing guards — importing either would fabricate a clean-looking
   * authority from an unresolved one.
   */
  readonly recoveryRequired: boolean;
  readonly guards: readonly unknown[];
}

export type MigrationImportCounts = Readonly<{
  roles: number;
  agents: number;
  tokens: number;
  rowPolicyTemplates: number;
  revokedTokens: number;
}>;

export type MigrationImportConflictReason =
  /** A different legacy source was already imported (or marker content drifted). */
  | "completed_for_different_source"
  /** Authority tables/metadata already carry rows but no completion marker exists. */
  | "authority_occupied"
  /** Marker says `in_progress` / `aborted`, singletons are missing, or the stored
   *  receipt linkage for the same digest was tampered with. */
  | "migration_marker_inconsistent";

export type MigrationImportOutcome =
  | { readonly status: "imported"; readonly sourceDigest: string; readonly policyRev: number;
      readonly counts: MigrationImportCounts; readonly transactionMs: number }
  | { readonly status: "noop"; readonly sourceDigest: string; readonly policyRev: number }
  | { readonly status: "conflict"; readonly reason: MigrationImportConflictReason }
  | { readonly status: "refused"; readonly reason: "nested_transaction" }
  /** Commit result unknown (e.g. I/O error while committing). The caller must
   *  re-run the import — it replays as `noop` or surfaces the real state —
   *  before reporting anything as durable. */
  | { readonly status: "uncertain" };

const MIGRATION_ACTOR = "migration-import";
const MIGRATION_OPERATION_PREFIX = "migration-import-";
const MIGRATION_RECEIPT_FORMAT = "migration-import-v1";

function refuse(code: MigrationImportRefusalCode, message: string): never {
  throw new MigrationImportRefusal(code, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function isJsonValue(value: unknown): boolean {
  if (value === null) return true;
  switch (typeof value) {
    case "boolean":
    case "string":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object":
      return Array.isArray(value) ? value.every(isJsonValue) : isRecord(value) && Object.values(value).every(isJsonValue);
    default:
      return false;
  }
}

function requireIdentifier(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_IDENTIFIER_LENGTH) {
    refuse("invalid_payload", `migration import requires a non-empty ${field} of at most ${MAX_IDENTIFIER_LENGTH} characters`);
  }
}

function requireOptionalText(field: string, value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > MAX_FIELD_LENGTH) {
    refuse("invalid_payload", `migration import requires ${field} to be null or text of at most ${MAX_FIELD_LENGTH} characters`);
  }
  return value;
}

function requireJsonRecord(field: string, value: unknown): string {
  if (!isRecord(value) || !isJsonValue(value)) {
    refuse("invalid_payload", `migration import requires ${field} to be a JSON-serializable object`);
  }
  return JSON.stringify(value);
}

function requireCollection(field: string, value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > MAX_COLLECTION_SIZE) {
    refuse("invalid_payload", `migration import requires ${field} to be a bounded array`);
  }
  return value;
}

function requireUnique(field: string, seen: Set<string>, value: string, index: number): void {
  if (seen.has(value)) {
    refuse("duplicate_key", `migration import refuses duplicate ${field} at index ${index}`);
  }
  seen.add(value);
}

interface PreparedImport {
  readonly sourceDigest: string;
  readonly capabilityDigest: string;
  readonly accessConfigDigest: string;
  readonly documentMetadata: string;
  readonly operationId: string;
  readonly deps: MigrationImportDependencies;
  readonly roles: ReadonlyArray<{ id: string; enabled: 0 | 1; spec: string }>;
  readonly agents: ReadonlyArray<{ id: string; enabled: 0 | 1; bindings: string }>;
  readonly tokens: ReadonlyArray<{ hash: string; agentId: string; issuedAt: string; expiresAt: string | null; metadata: string }>;
  readonly templates: ReadonlyArray<{ id: string; name: string; spec: string }>;
  readonly revoked: ReadonlyArray<{ hash: string; revokedAt: string; reason: string | null }>;
  readonly counts: MigrationImportCounts;
}

/** Validate and pre-serialize everything OUTSIDE the transaction. */
type ImportDigests = { capabilityDigest: string; accessConfigDigest: string };

function prepareImport(payload: MigrationImportPayload, digests: ImportDigests): PreparedImport {
  if (!isRecord(payload)) refuse("invalid_payload", "migration import requires a payload object");
  const { capabilityDigest, accessConfigDigest } = digests;
  if (typeof capabilityDigest !== "string" || !SOURCE_DIGEST_RE.test(capabilityDigest)) {
    refuse("missing_capability_digest", "migration import requires the independently verified capability digest");
  }
  if (typeof accessConfigDigest !== "string" || !SOURCE_DIGEST_RE.test(accessConfigDigest)) {
    refuse("invalid_payload", "migration import requires the verified access config digest");
  }
  if (!isRecord(payload.documentMetadata) || Object.keys(payload.documentMetadata).some((key) =>
    ["roles", "users", "tokens", "row_policy_templates"].includes(key))) {
    refuse("invalid_payload", "migration import requires non-object-table document metadata");
  }
  const documentMetadata = requireJsonRecord("accessDocument", payload.documentMetadata);
  if (!SOURCE_DIGEST_RE.test(String(payload.sourceDigest))) {
    refuse("invalid_payload", "migration import requires sourceDigest to be a sha256 hex digest");
  }
  if (payload.recoveryRequired !== false) {
    refuse("unresolved_recovery", "migration import requires the legacy recovery state to be fully resolved");
  }
  if (!Array.isArray(payload.guards) || payload.guards.length > 0) {
    refuse("unresolved_guards", "migration import requires zero active legacy narrowing guards");
  }
  const deps = payload.deps as MigrationImportDependencies | undefined;
  if (!isRecord(deps) || !Number.isSafeInteger(deps.catalogRev) || deps.catalogRev < 0 ||
      typeof deps.sourceMapVersion !== "string" || deps.sourceMapVersion.length === 0 ||
      deps.sourceMapVersion.length > MAX_IDENTIFIER_LENGTH ||
      typeof deps.enabledTablesDigest !== "string" || deps.enabledTablesDigest.length === 0 ||
      deps.enabledTablesDigest.length > MAX_IDENTIFIER_LENGTH) {
    refuse("invalid_payload", "migration import requires verified dependency generations (catalogRev, sourceMapVersion, enabledTablesDigest)");
  }

  const roles = requireCollection("roles", payload.roles).map((record, index) => {
    if (!isRecord(record)) refuse("invalid_payload", `migration import requires roles[${index}] to be an object`);
    requireIdentifier("roles[].id", record.id);
    if (typeof record.enabled !== "boolean") refuse("invalid_payload", `migration import requires roles[${index}].enabled to be boolean`);
    const spec = requireJsonRecord(`roles[${index}].spec`, record.spec);
    // REQ-0377 T3 — ordinary/legacy import must never carry or overwrite
    // SQL compile grants or disclosure bindings.
    if (rejectCompileInMigrationRoleRecord(spec)) {
      refuse("invalid_payload", `migration import refuses roles[${index}] carrying SQL 编译授权或披露绑定`);
    }
    return { id: record.id as string, enabled: record.enabled ? 1 as const : 0 as const, spec };
  });
  const agents = requireCollection("agents", payload.agents).map((record, index) => {
    if (!isRecord(record)) refuse("invalid_payload", `migration import requires agents[${index}] to be an object`);
    requireIdentifier("agents[].id", record.id);
    if (typeof record.enabled !== "boolean") refuse("invalid_payload", `migration import requires agents[${index}].enabled to be boolean`);
    if (!isRecord(record.bindings) || Object.keys(record.bindings).some((key) => key.toLowerCase() === "tokens")) {
      refuse("invalid_payload", "migration import keeps credentials outside Agent bindings");
    }
    return { id: record.id as string, enabled: record.enabled ? 1 as const : 0 as const, bindings: requireJsonRecord(`agents[${index}].bindings`, record.bindings) };
  });
  const tokens = requireCollection("tokens", payload.tokens).map((record, index) => {
    if (!isRecord(record)) refuse("invalid_payload", `migration import requires tokens[${index}] to be an object`);
    if (typeof record.hash !== "string" || !TOKEN_HASH_RE.test(record.hash)) {
      refuse("invalid_payload", "migration import requires a canonical tokens[].hash");
    }
    const metadata = record.metadata ?? {};
    if (!isRecord(metadata) || Object.entries(metadata).some(([key, value]) =>
      !TOKEN_METADATA_FIELDS.has(key) || !(value === null || typeof value === "string" ||
      typeof value === "boolean" || (Number.isSafeInteger(value) && typeof value === "number")))) {
      refuse("invalid_payload", "migration import refuses unsupported Token metadata fields");
    }
    requireIdentifier("tokens[].agentId", record.agentId);
    if (typeof record.issuedAt !== "string" || record.issuedAt.length === 0 || record.issuedAt.length > MAX_FIELD_LENGTH) {
      refuse("invalid_payload", `migration import requires tokens[${index}].issuedAt to be text`);
    }
    return {
      hash: record.hash as string,
      agentId: record.agentId as string,
      issuedAt: record.issuedAt as string,
      expiresAt: requireOptionalText(`tokens[${index}].expiresAt`, record.expiresAt),
      metadata: requireJsonRecord(`tokens[${index}].metadata`, metadata)
    };
  });
  const templates = requireCollection("rowPolicyTemplates", payload.rowPolicyTemplates).map((record, index) => {
    if (!isRecord(record)) refuse("invalid_payload", `migration import requires rowPolicyTemplates[${index}] to be an object`);
    requireIdentifier("rowPolicyTemplates[].id", record.id);
    requireIdentifier("rowPolicyTemplates[].name", record.name);
    return { id: record.id as string, name: record.name as string, spec: requireJsonRecord(`rowPolicyTemplates[${index}].spec`, record.spec) };
  });
  const revoked = requireCollection("revokedTokens", payload.revokedTokens).map((record, index) => {
    if (!isRecord(record)) refuse("invalid_payload", `migration import requires revokedTokens[${index}] to be an object`);
    if (typeof record.tokenHash !== "string" || !TOKEN_HASH_RE.test(record.tokenHash)) {
      refuse("invalid_payload", "migration import requires a canonical revokedTokens[].tokenHash");
    }
    if (typeof record.revokedAt !== "string" || record.revokedAt.length === 0 || record.revokedAt.length > MAX_FIELD_LENGTH) {
      refuse("invalid_payload", `migration import requires revokedTokens[${index}].revokedAt to be text`);
    }
    return { hash: record.tokenHash as string, revokedAt: record.revokedAt as string, reason: requireOptionalText(`revokedTokens[${index}].reason`, record.reason) };
  });

  const roleIds = new Set<string>();
  roles.forEach((role, index) => requireUnique("roles[].id", roleIds, role.id, index));
  const agentIds = new Set<string>();
  agents.forEach((agent, index) => requireUnique("agents[].id", agentIds, agent.id, index));
  const templateIds = new Set<string>();
  templates.forEach((template, index) => requireUnique("rowPolicyTemplates[].id", templateIds, template.id, index));
  const tokenHashes = new Set<string>();
  tokens.forEach((token, index) => {
    requireUnique("tokens[].hash", tokenHashes, token.hash, index);
    if (!agentIds.has(token.agentId)) {
      refuse("unresolved_reference", `migration import refuses tokens[${index}] whose agentId is not an imported agent`);
    }
  });
  const revokedHashes = new Set<string>();
  revoked.forEach((record, index) => {
    requireUnique("revokedTokens[].tokenHash", revokedHashes, record.hash, index);
  });

  return {
    sourceDigest: payload.sourceDigest,
    capabilityDigest,
    accessConfigDigest,
    documentMetadata,
    operationId: `${MIGRATION_OPERATION_PREFIX}${payload.sourceDigest}`,
    deps,
    roles,
    agents,
    tokens,
    templates,
    revoked,
    counts: {
      roles: roles.length,
      agents: agents.length,
      tokens: tokens.length,
      rowPolicyTemplates: templates.length,
      revokedTokens: revoked.length
    }
  };
}

interface MigrationMarker {
  status: string;
  source_digest: string | null;
}

const IMPORT_BASELINE_REVISION_STAMP = { policyRev: 0, accessCommitRev: 0 };

/**
 * Import the verified legacy payload into the WAL authority. See the file
 * header for the full contract. `conn` must be the control-plane sole writer.
 */
export function importLegacyMigration(
  conn: WalConnection,
  payload: MigrationImportPayload,
  digests: ImportDigests
): MigrationImportOutcome {
  if (conn.role !== "control-writer") throw new Error("access_writer_connection_required");
  const prepared = prepareImport(payload, digests);
  const { db } = conn;
  if (db.inTransaction) return { status: "refused", reason: "nested_transaction" };
  const started = performance.now();
  try {
    const outcome = db.transaction((): MigrationImportOutcome => {
      const marker = db.prepare("SELECT status, source_digest FROM migration_state WHERE singleton = 1").get() as MigrationMarker | undefined;
      if (!marker) return { status: "conflict", reason: "migration_marker_inconsistent" };

      if (marker.status === "completed") {
        if (marker.source_digest !== prepared.sourceDigest) return { status: "conflict", reason: "completed_for_different_source" };
        const operation = db.prepare("SELECT status, policy_rev, persisted, receipt FROM idempotency_keys WHERE operation_id = ?")
          .get(prepared.operationId) as { status: string; policy_rev: number | null; persisted: number; receipt: string | null } | undefined;
        const revision = db.prepare("SELECT policy_rev, access_config_digest FROM policy_revisions WHERE operation_id = ?")
          .get(prepared.operationId) as { policy_rev: number; access_config_digest: string } | undefined;
        let receipt: Record<string, unknown> | null;
        try {
          receipt = operation?.receipt ? JSON.parse(operation.receipt) as Record<string, unknown> | null : null;
        } catch {
          receipt = null;
        }
        if (!operation || operation.status !== "committed" || operation.persisted !== 1 || operation.policy_rev === null ||
            revision?.policy_rev !== operation.policy_rev || revision.access_config_digest !== prepared.accessConfigDigest ||
            receipt?.operationId !== prepared.operationId || receipt.policyRev !== operation.policy_rev || receipt.persisted !== true ||
            receipt.sourceDigest !== prepared.sourceDigest || receipt.capabilityDigest !== prepared.capabilityDigest) {
          return { status: "conflict", reason: "migration_marker_inconsistent" };
        }
        return { status: "noop", sourceDigest: prepared.sourceDigest, policyRev: operation.policy_rev };
      }
      if (marker.status !== "") return { status: "conflict", reason: "migration_marker_inconsistent" };

      const occupied = db.prepare(
        `SELECT (SELECT COUNT(*) FROM roles) + (SELECT COUNT(*) FROM agents) + (SELECT COUNT(*) FROM tokens) +
                (SELECT COUNT(*) FROM revoked_tokens) + (SELECT COUNT(*) FROM row_policy_templates) +
                (SELECT COUNT(*) FROM policy_revisions) + (SELECT COUNT(*) FROM idempotency_keys) +
                (SELECT COUNT(*) FROM revocation_guards) + (SELECT COUNT(*) FROM config_change_log) AS rows`
      ).pluck().get() as number;
      const revisions = db.prepare(
        "SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev, catalog_rev AS catalogRev, row_policy_template_rev AS templateRev, guard_watermark AS guardWatermark FROM authority_metadata WHERE singleton = 1"
      ).get() as { policyRev: number; accessCommitRev: number; catalogRev: number; templateRev: number; guardWatermark: number } | undefined;
      if (!revisions || occupied > 0 || revisions.policyRev !== 0 || revisions.accessCommitRev !== 0 ||
          revisions.catalogRev !== 0 || revisions.templateRev !== 0 || revisions.guardWatermark !== 0) {
        return { status: "conflict", reason: "authority_occupied" };
      }

      const recordedAt = new Date().toISOString();
      const templateRev = prepared.counts.rowPolicyTemplates > 0 ? 1 : 0;
      const insertRole = db.prepare("INSERT INTO roles (role_id, enabled, object_version, spec, updated_commit_rev, created_at, updated_at) VALUES (?, ?, 1, ?, 1, ?, ?)");
      const insertAgent = db.prepare("INSERT INTO agents (agent_id, enabled, object_version, bindings, updated_commit_rev, created_at, updated_at) VALUES (?, ?, 1, ?, 1, ?, ?)");
      const insertToken = db.prepare("INSERT INTO tokens (token_hash, agent_id, issued_at, expires_at, issued_rev, metadata) VALUES (?, ?, ?, ?, 1, ?)");
      const insertTemplate = db.prepare("INSERT INTO row_policy_templates (template_id, name, object_version, spec, updated_template_rev, created_at, updated_at) VALUES (?, ?, 1, ?, 1, ?, ?)");
      const insertRevoked = db.prepare("INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)");
      for (const role of prepared.roles) insertRole.run(role.id, role.enabled, role.spec, recordedAt, recordedAt);
      for (const agent of prepared.agents) insertAgent.run(agent.id, agent.enabled, agent.bindings, recordedAt, recordedAt);
      for (const token of prepared.tokens) insertToken.run(token.hash, token.agentId, token.issuedAt, token.expiresAt, token.metadata);
      for (const template of prepared.templates) insertTemplate.run(template.id, template.name, template.spec, recordedAt, recordedAt);
      for (const record of prepared.revoked) insertRevoked.run(record.hash, record.revokedAt, record.reason);

      const receipt = {
        format: MIGRATION_RECEIPT_FORMAT,
        operationId: prepared.operationId,
        policyRev: 1,
        persisted: true as const,
        runtimeAck: false as const,
        sourceDigest: prepared.sourceDigest,
        capabilityDigest: prepared.capabilityDigest,
        counts: prepared.counts
      };
      db.prepare(`INSERT INTO idempotency_keys
        (operation_id, actor, request_digest, status, policy_rev, persisted, runtime_ack, receipt, created_at, updated_at)
        VALUES (?, ?, ?, 'committed', 1, 1, 0, ?, ?, ?)`)
        .run(prepared.operationId, MIGRATION_ACTOR, prepared.sourceDigest, JSON.stringify(receipt), recordedAt, recordedAt);
      db.prepare(`INSERT INTO policy_revisions
        (policy_rev, base_rev, access_commit_rev, catalog_rev, row_policy_template_rev, operation_id, access_config_digest,
         source_map_version, enabled_tables_digest, guard_watermark, changed_role_ids, changed_agent_ids, participating_revs, committed_at)
        VALUES (1, 0, 1, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`)
        .run(prepared.deps.catalogRev, templateRev, prepared.operationId, prepared.accessConfigDigest,
          prepared.deps.sourceMapVersion, prepared.deps.enabledTablesDigest,
          JSON.stringify([...prepared.roles.map((role) => role.id)].sort()),
          JSON.stringify([...prepared.agents.map((agent) => agent.id)].sort()),
          JSON.stringify({ ...IMPORT_BASELINE_REVISION_STAMP, catalogRev: prepared.deps.catalogRev, templateRev: 0 }),
          recordedAt);
      db.prepare(`UPDATE authority_metadata SET policy_rev = 1, access_commit_rev = 1, catalog_rev = ?,
        row_policy_template_rev = ?, access_document_metadata = ?, updated_at = ? WHERE singleton = 1`)
        .run(prepared.deps.catalogRev, templateRev, prepared.documentMetadata, recordedAt);
      db.prepare("INSERT INTO config_change_log (operation_id, actor, kind, status, summary, recorded_at) VALUES (?, ?, 'migration_import', 'completed', ?, ?)")
        .run(prepared.operationId, MIGRATION_ACTOR, JSON.stringify(receipt), recordedAt);
      const marked = db.prepare("UPDATE migration_state SET status = 'completed', source_digest = ?, started_at = ?, completed_at = ? WHERE singleton = 1 AND status = ''")
        .run(prepared.sourceDigest, recordedAt, recordedAt);
      if (marked.changes !== 1) throw new Error("migration_marker_changed_during_import");
      return { status: "imported", sourceDigest: prepared.sourceDigest, policyRev: 1, counts: prepared.counts, transactionMs: 0 };
    }).immediate();
    return outcome.status === "imported" ? { ...outcome, transactionMs: performance.now() - started } : outcome;
  } catch {
    // See wal-revision-commit: the caller must re-check durable state (a plain
    // retry is idempotent) before reporting anything as committed.
    return { status: "uncertain" };
  }
}
