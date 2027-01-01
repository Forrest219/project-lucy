/**
 * REQ-0171 T09 / Spec §2 / REQ-0161 §5.2 — cross-object prepared row kernel.
 *
 * Scope guard for THIS slice: turn ONE validated Role / Agent / Token mutation
 * batch into ONE sealed `PreparedWalChange` (see `wal-revision-commit.ts`), the
 * existing sole-writer commit port consumes. Nothing else:
 *
 *   - NO operation claiming (`wal-operation-claims.ts`), NO narrowing guards,
 *     NO runtime acks, NO route / endpoint / `AccessStore` wiring, NO admins
 *     authority, NO DDL changes (the physical schema is `wal-schema.ts`).
 *   - The resulting WAL document is projected PURELY from the same sealed rows
 *     this kernel prepares (`projectedDocument` in the prepared reply, §6) via
 *     the ONE canonical `projectWalAccessDocument` shared with
 *     `readWalAccessDocument` (`wal-document.ts`) — no rollback-only
 *     write-transaction probe is ever needed. The caller computes
 *     `accessConfigDigest` over that document OUTSIDE any write lock and seals
 *     it onto the SAME prepared plan (`change.accessConfigDigest`) before
 *     committing; sealing it upfront in the input remains accepted.
 *   - Owner qualification is CALLER-SEALED: `actorIsOwner` is proven outside
 *     from the admins authority (route-side `requireOwnerForOps` semantics)
 *     and is only RE-CHECKED here against the sealed, byte-compared snapshot.
 *
 * Boundary rules (Spec §4 事务外编译、事务内短提交):
 *   - OUTSIDE `BEGIN IMMEDIATE`: identifier / shape validation, full row
 *     reads and full-row comparisons, affected-subject enumeration, the effective
 *     (control-plane write authorization) evaluation, all prepared values, and
 *     the pure resulting-document projection (all inside a DEFERRED read
 *     transaction; no preview INSERT/UPDATE and no write reservation).
 *   - INSIDE the commit transaction (via `checkRows`): bounded PK lookups
 *     and one tail scan, exact durable byte compares of every consumed row,
 *     object-version CAS, the REQ-0161 §5.2 joint invariants on CURRENT
 *     `tokens` / `revoked_tokens`. No compilation, no filesystem, no network.
 *   - `applyPreparedRows` only writes the prepared parameterized rows.
 *
 * §5.2.1 write-set contract (R2-W3／T09): "usable write authorization" is
 * decided by `hasEffectiveControlPlaneWriteGrant` (`ops/ops-grants.ts`) —
 * the full registry of `write: true` control-plane tools (Wave-1 connection
 * writes **and** registered concept writes). Only-concept-read / `write:
 * false` never counts. Evaluation still uses exact non-delegation
 * (`collectOpsGrants` / `matchOpsGrantForTarget`) with `connectionIds =
 * null` (declared connections, dormant included; `*` is literal). Legacy
 * `user.allow` never produces ops authorization. Wave-1-only admin gates
 * elsewhere continue to use `hasWaveAWriteGrant`.
 *
 * Owner-gate widths (REQ-0161 §5.1／§5.2.1 + REQ-0170 SC-06):
 *   - Token issue / renew / revoke on an effective-write Agent (pre OR post).
 *   - Agent enable / disable / delete on an effective-write Agent (pre OR
 *     post); delete is also a binding change (below).
 *   - Agent BINDING changes (create / role-set change) whose pre OR post
 *     role set TOUCHES the control plane — ANY non-empty `allow.ops`, the
 *     `rolesTouchControlPlane` parity — broader than effective write.
 *   - Role writes whose pre OR post spec CARRIES a non-empty `allow.ops`
 *     (the `roleCarriesOpsGrant` parity), independent of the enabled flag —
 *     broader than effective write.
 *   - REQ-0170 SC-06 wide package: THIS kernel only seals **structural**
 *     wides (`lucy_admin`／`catalog_bound+*` via
 *     `roleIsStructurallyAllEnabledWidePackage`). Live business-connection
 *     inventory is unavailable inside the prepared-row transaction, so
 *     equivalent-wide (`catalog_bound` covering every business connection)
 *     is NOT re-derived here. Full equivalent detection + Owner gate run on
 *     the HTTP／Token route via the WAL snapshot's required
 *     `holdsAllEnabledWide` (connection discovery failure → snapshot null →
 *     503 fail-closed). Structural-only here cannot bypass Owner on Token
 *     issue: the route gate fires first with the full predicate.
 *
 * Joint invariants enforced here (REQ-0161 §5.2／§5.2.1 / REQ-0171 §2):
 *   1. FIRST CONTROL-PLANE WRITE GRANT (§5.2.1 group 1／3) — for every
 *      affected Agent whose evaluated effective write set flips false → true
 *      (Wave-1 or concept write; multi-Agent sharing a role checked ONE BY
 *      ONE), every historical issued Token of that Agent must ALREADY be in
 *      `revoked_tokens` pre-change. Same-change revokes do NOT satisfy this.
 *      Same-change issuance to a transitioning Agent is also refused: the
 *      owner may issue only AFTER a separate grant is confirmed effective.
 *      Expansion while already writable (§5.2.1 group 2) is NOT a first
 *      grant and does not force mass revoke.
 *   2. OWNER GATES — Token / Agent lifecycle on an Agent with effective write
 *      (pre OR post) requires sealed owner qualification; binding／Role ops
 *      touch gates remain broader (`allow.ops` presence).
 *
 * All-or-nothing: any violated invariant or CAS rejects the WHOLE change;
 * `commitPreparedWalRevision` rolls back every prepared row, the revision row
 * and the receipt together.
 *
 * Secrecy contract: this module never logs and never sees plaintext Tokens
 * (hashes only); refusal details carry field NAMES and row indexes only.
 */

import { isCatalogExplorerRoleId } from "../../src/lib/builtinIds.js";
import { stableJson } from "../config-digest.js";
import { hasEffectiveControlPlaneWriteGrant } from "../ops/ops-grants.js";
import { roleIsStructurallyAllEnabledWidePackage } from "../admin/all-enabled-wide-package.js";
import type { PolicyDependencies } from "./policy-revisions.js";
import {
  projectWalAccessDocument,
  type WalDocumentAgentRow,
  type WalDocumentRoleRow,
  type WalDocumentTemplateRow,
  type WalDocumentTokenRow
} from "./wal-document.js";
import type { PreparedWalChange, WalCommitBaseline } from "./wal-revision-commit.js";
import type { WalConnection } from "./wal-schema.js";
import {
  DEFAULT_TOKEN_PROTOCOLS_JSON,
  normalizeTokenProtocols,
  serializeTokenProtocols,
  type TokenProtocol
} from "./token-protocols.js";

const MAX_IDENTIFIER_LENGTH = 256;
const MAX_REASON_LENGTH = 1_024;
const MAX_METADATA_BYTES = 2_048;
const TOKEN_HASH_RE = /^sha256:[0-9a-f]{64}$/;

/** Display-only Token metadata fields (mirrors the migration import allowlist). */
const TOKEN_METADATA_FIELDS = new Set([
  "label", "token_hint", "device_name", "actor_id", "actor_kind", "eval_mark", "last_used", "ordinal"
]);

export type WalJointRowsRefusalReason =
  | "open_transaction"
  | "invalid_input"
  | "dependencies_changed"
  | "object_version_changed"
  | "unresolved_reference"
  | "forbidden"
  | "joint_commit_rejected";

export type WalRoleChange =
  | {
      readonly op: "upsert";
      readonly roleId: string;
      /** `null` = the role must NOT exist yet (insert); otherwise exact current `object_version`. */
      readonly expectVersion: number | null;
      readonly enabled: boolean;
      readonly spec: Record<string, unknown>;
    }
  | { readonly op: "delete"; readonly roleId: string; readonly expectVersion: number };

export type WalAgentChange =
  | {
      readonly op: "upsert";
      readonly agentId: string;
      /** `null` = the Agent must NOT exist yet (insert); otherwise exact current `object_version`. */
      readonly expectVersion: number | null;
      readonly enabled: boolean;
      readonly bindings: Record<string, unknown>;
    }
  | { readonly op: "delete"; readonly agentId: string; readonly expectVersion: number };

/** Preview binding for an EXISTING Token row; the kernel seals and recompares the full stored row. */
export interface WalTokenExpectation {
  readonly agentId: string;
  readonly issuedAt: string;
  readonly expiresAt: string | null;
}

export type WalTokenChange =
  | {
      readonly op: "issue";
      readonly tokenHash: string;
      readonly agentId: string;
      readonly issuedAt: string;
      readonly expiresAt: string | null;
      readonly protocols?: readonly TokenProtocol[];
      readonly metadata?: Record<string, unknown>;
    }
  | {
      readonly op: "renew";
      readonly tokenHash: string;
      readonly expect: WalTokenExpectation;
      /** Defaults to keeping the stored issuance time. */
      readonly issuedAt?: string;
      readonly expiresAt: string | null;
      /** When provided, REPLACES the stored display metadata (canonicalized). */
      readonly metadata?: Record<string, unknown>;
    }
  | {
      readonly op: "revoke";
      readonly tokenHash: string;
      readonly expect: WalTokenExpectation;
      readonly reason?: string;
    };

export interface WalJointRowsInput {
  readonly operationId: string;
  readonly actor: string;
  /** Sealed owner qualification, proven by the caller OUTSIDE this kernel. */
  readonly actorIsOwner: boolean;
  readonly requestDigest: string;
  /**
   * Digest of the RESULTING full access document (caller-computed). Optional: when
   * omitted, compute it over the returned `projectedDocument` OUTSIDE the write lock
   * and seal it onto `change.accessConfigDigest` of the SAME prepared plan before
   * committing — no full re-prepare, no rollback-only probe write transaction.
   */
  readonly accessConfigDigest?: string;
  readonly expected: WalCommitBaseline;
  readonly deps: PolicyDependencies;
  readonly roles?: readonly WalRoleChange[];
  readonly agents?: readonly WalAgentChange[];
  readonly tokens?: readonly WalTokenChange[];
}

export type WalJointRowsOutcome =
  | {
      readonly status: "prepared";
      readonly change: PreparedWalChange;
      /**
       * The pure projection of the RESULTING access document over the exact sealed
       * Role/Agent/Token rows this plan commits — byte-parity with
       * `readWalAccessDocument` after a successful commit (ordering, enabled-role
       * filter, template omission and `tokens: []` rules all come from the ONE
       * canonical `projectWalAccessDocument`). Compute `accessConfigDigest` from
       * THIS document, outside the write lock.
       */
      readonly projectedDocument: Record<string, unknown>;
      /** Every Agent whose authorization view this change can move (bound to a changed Role, mutated, Token-targeted). */
      readonly affectedAgentIds: readonly string[];
      /** Agents whose W-A flips false → true under this change. */
      readonly writeGrantAgentIds: readonly string[];
      readonly changedRoleIds: readonly string[];
      readonly changedAgentIds: readonly string[];
    }
  | { readonly status: "refused"; readonly reason: WalJointRowsRefusalReason; readonly detail: string };

/** Legacy `roleCarriesOpsGrant` parity: a non-empty `allow.ops` array, independent of enablement. */
function specCarriesOpsGrants(spec: Record<string, unknown>): boolean {
  const ops = (spec as { allow?: { ops?: unknown } }).allow?.ops;
  return Array.isArray(ops) && ops.length > 0;
}



type RoleRow = { role_id: string; enabled: 0 | 1; object_version: number; spec: string };
type AgentRow = { agent_id: string; enabled: 0 | 1; object_version: number; bindings: string };
type TokenRow = {
  token_hash: string; agent_id: string; issued_at: string; expires_at: string | null;
  issued_rev: number; protocols: string; metadata: string;
};

type Refusal = { status: "refused"; reason: WalJointRowsRefusalReason; detail: string };
const refuse = (reason: WalJointRowsRefusalReason, detail: string): Refusal => ({ status: "refused", reason, detail });

class PreparedRefusal extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.detail);
    this.name = "PreparedRefusal";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireIdentifier(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_IDENTIFIER_LENGTH) {
    throw new PreparedRefusal(refuse("invalid_input", `${field} must be a non-empty string of at most ${MAX_IDENTIFIER_LENGTH} characters`));
  }
}

function requireRevision(field: string, value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new PreparedRefusal(refuse("invalid_input", `${field} must be a non-negative safe integer`));
  }
}

function requireVersion(field: string, value: unknown, nullable: boolean): asserts value is number | null {
  if (nullable && value === null) return;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new PreparedRefusal(refuse("invalid_input", `${field} must be ${nullable ? "null or " : ""}an object_version (integer >= 1)`));
  }
}

function requireIsoTimestamp(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0 || !Number.isFinite(Date.parse(value))) {
    throw new PreparedRefusal(refuse("invalid_input", `${field} must be a parseable ISO-8601 timestamp`));
  }
}

function requireNullableIsoTimestamp(field: string, value: unknown): asserts value is string | null {
  if (value === null) return;
  requireIsoTimestamp(field, value);
}

function requireCanonicalRecord(field: string, value: unknown): string {
  if (!isRecord(value)) {
    throw new PreparedRefusal(refuse("invalid_input", `${field} must be a JSON object`));
  }
  let canonical: string;
  try {
    canonical = stableJson(value);
  } catch {
    throw new PreparedRefusal(refuse("invalid_input", `${field} must be JSON-serializable`));
  }
  return canonical;
}

function requireTokenMetadata(field: string, value: unknown): string {
  const canonical = requireCanonicalRecord(field, value);
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!TOKEN_METADATA_FIELDS.has(key)) {
      throw new PreparedRefusal(refuse("invalid_input", `${field}.${key} is not a permitted display field`));
    }
  }
  if (canonical.length > MAX_METADATA_BYTES) {
    throw new PreparedRefusal(refuse("invalid_input", `${field} exceeds ${MAX_METADATA_BYTES} canonical bytes`));
  }
  return canonical;
}

function requireTokenHash(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !TOKEN_HASH_RE.test(value)) {
    throw new PreparedRefusal(refuse("invalid_input", `${field} must be a sha256 Token hash`));
  }
}

function requireBindingsRoleIds(field: string, bindings: Record<string, unknown>): void {
  for (const key of Object.keys(bindings)) {
    if (key.toLowerCase() === "tokens") {
      throw new PreparedRefusal(refuse("invalid_input", `${field} must never carry credentials (tokens)`));
    }
  }
  const single = bindings.role;
  if (single !== undefined && (typeof single !== "string" || single.length > MAX_IDENTIFIER_LENGTH)) {
    throw new PreparedRefusal(refuse("invalid_input", `${field}.role must be a Role id string`));
  }
  const multi = bindings.roles;
  if (multi !== undefined) {
    if (!Array.isArray(multi) || multi.some((id) => typeof id !== "string" || id.length > MAX_IDENTIFIER_LENGTH)) {
      throw new PreparedRefusal(refuse("invalid_input", `${field}.roles must be a list of Role id strings`));
    }
  }
}

/** Role ids an Agent row binds (legacy singular `role` + multi `roles`), exact same read inside and outside. */
function agentRoleIds(bindings: Record<string, unknown>): string[] {
  const out: string[] = [];
  const single = bindings.role;
  if (typeof single === "string" && single.length > 0) out.push(single);
  const multi = bindings.roles;
  if (Array.isArray(multi)) {
    for (const id of multi) if (typeof id === "string" && id.length > 0 && !out.includes(id)) out.push(id);
  }
  return out;
}

type RoleView = ReadonlyMap<string, { enabled: boolean; spec: Record<string, unknown> }>;

function parseRecord(json: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed)) throw new Error("stored_access_row_unverified");
  return parsed;
}

function agentHasWriteAuthorization(
  agent: { enabled: boolean; bindings: Record<string, unknown> } | undefined,
  roles: RoleView
): boolean {
  if (!agent) return false;
  const roleIds = agentRoleIds(agent.bindings);
  if (roleIds.length === 0) return false;
  const view: Record<string, { allow?: { ops?: unknown } } | undefined> = {};
  for (const roleId of roleIds) {
    const row = roles.get(roleId);
    if (!row || !row.enabled) continue;
    const allow = (row.spec as { allow?: { ops?: unknown } }).allow;
    view[roleId] = allow ? { allow: { ops: allow.ops } } : { allow: undefined };
  }
  return hasEffectiveControlPlaneWriteGrant({ roles: view }, roleIds, null);
}

/** Legacy `rolesTouchControlPlane` parity: any bound role carries a non-empty `allow.ops`. */
function bindingsTouchControlPlane(bindings: Record<string, unknown>, roles: RoleView): boolean {
  for (const roleId of agentRoleIds(bindings)) {
    const row = roles.get(roleId);
    if (row && specCarriesOpsGrants(row.spec)) return true;
  }
  return false;
}

interface SealedRoleRow { roleId: string; enabled: 0 | 1; objectVersion: number; spec: string }
interface SealedAgentRow { agentId: string; enabled: 0 | 1; objectVersion: number; bindings: string }
interface SealedTokenRow { tokenHash: string; agentId: string; issuedAt: string; expiresAt: string | null; protocols: string; metadata: string }

interface PreparedRoleRow {
  change: WalRoleChange;
  canonicalSpec?: string;
  prior?: SealedRoleRow;
  carriesOpsBefore: boolean;
  carriesOpsAfter: boolean;
}

interface PreparedAgentRow {
  change: WalAgentChange;
  canonicalBindings?: string;
  prior?: SealedAgentRow;
  /** Create, or the bound role-set changed (excluding a plain enable flip). */
  bindingsChanged: boolean;
}

interface PreparedTokenRow {
  change: WalTokenChange;
  prior?: SealedTokenRow;
  nextIssuedAt?: string;
  nextExpiresAt?: string | null;
  nextProtocols?: string;
  nextMetadata?: string;
}

export function prepareWalJointRows(connection: WalConnection, input: WalJointRowsInput): WalJointRowsOutcome {
  if (connection.role !== "control-writer") throw new Error("access_writer_connection_required");
  const db = connection.db;
  try {
    if (db.inTransaction) return refuse("open_transaction", "prepare must run outside any open transaction");
    return db.transaction((): WalJointRowsOutcome => prepareInsideSnapshot(connection, input))();
  } catch (error) {
    if (error instanceof PreparedRefusal) return error.refusal;
    throw error;
  }
}

function prepareInsideSnapshot(connection: WalConnection, input: WalJointRowsInput): WalJointRowsOutcome {
  const db = connection.db;
  if (!isRecord(input)) throw new PreparedRefusal(refuse("invalid_input", "input must be an object"));
  requireIdentifier("operationId", input.operationId);
  requireIdentifier("actor", input.actor);
  requireIdentifier("requestDigest", input.requestDigest);
  if (input.accessConfigDigest !== undefined) requireIdentifier("accessConfigDigest", input.accessConfigDigest);
  if (typeof input.actorIsOwner !== "boolean") {
    throw new PreparedRefusal(refuse("invalid_input", "actorIsOwner must be a sealed boolean"));
  }
  for (const field of ["policyRev", "accessCommitRev", "catalogRev", "templateRev"] as const) {
    requireRevision(`expected.${field}`, input.expected?.[field]);
  }
  requireRevision("deps.catalogRev", input.deps?.catalogRev);
  requireRevision("deps.rowPolicyTemplateRev", input.deps?.rowPolicyTemplateRev);
  requireIdentifier("deps.sourceMapVersion", input.deps?.sourceMapVersion);
  requireIdentifier("deps.enabledTablesDigest", input.deps?.enabledTablesDigest);

  const authority = db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev,
    access_document_metadata AS accessDocumentMetadata FROM authority_metadata WHERE singleton = 1`)
    .get() as (WalCommitBaseline & { accessDocumentMetadata: string }) | undefined;
  if (!authority) throw new PreparedRefusal(refuse("dependencies_changed", "authority_metadata singleton is missing"));
  if (authority.policyRev !== input.expected.policyRev || authority.accessCommitRev !== input.expected.accessCommitRev ||
      authority.catalogRev !== input.expected.catalogRev || authority.templateRev !== input.expected.templateRev) {
    throw new PreparedRefusal(refuse("dependencies_changed", "authority revisions moved past the sealed baseline"));
  }
  // Joint row writes never advance a dependency generation: the catalog and the
  // row-policy templates own their publications (`wal-catalog-dependency-commit.ts`
  // / `wal-template-rows.ts`). Sealing the unchanged generations here keeps a
  // role / Agent / Token batch from stamping an unverified future generation
  // onto `policy_revisions` (REQ-0171 §2 dependency-generation integrity).
  if (input.deps.catalogRev !== input.expected.catalogRev ||
      input.deps.rowPolicyTemplateRev !== input.expected.templateRev) {
    throw new PreparedRefusal(refuse("dependencies_changed",
      "joint row dependencies must bind the sealed catalogRev and templateRev unchanged"));
  }

  const roleChanges = [...(input.roles ?? [])];
  const agentChanges = [...(input.agents ?? [])];
  const tokenChanges = [...(input.tokens ?? [])];
  if (roleChanges.length + agentChanges.length + tokenChanges.length === 0) {
    throw new PreparedRefusal(refuse("invalid_input", "at least one role, agent or token change is required"));
  }
  const seenRoles = new Set<string>();
  const seenAgents = new Set<string>();
  const seenTokens = new Set<string>();

  const currentRoles = new Map<string, RoleRow>();
  const currentAgents = new Map<string, AgentRow>();
  for (const row of db.prepare("SELECT role_id, enabled, object_version, spec FROM roles").all() as RoleRow[]) {
    currentRoles.set(row.role_id, row);
  }
  for (const row of db.prepare("SELECT agent_id, enabled, object_version, bindings FROM agents").all() as AgentRow[]) {
    currentAgents.set(row.agent_id, row);
  }
  // ONE authenticated snapshot of every row the resulting document descends from:
  // consumed below for preparation, the effective-write evaluation AND the pure projection (§6).
  const currentTokens = new Map<string, TokenRow>();
  for (const row of db.prepare(`SELECT token_hash, agent_id, issued_at, expires_at, issued_rev, protocols, metadata
    FROM tokens`).all() as TokenRow[]) {
    currentTokens.set(row.token_hash, row);
  }
  const currentTemplates = db.prepare("SELECT template_id, spec FROM row_policy_templates")
    .all() as WalDocumentTemplateRow[];
  const selectRevoked = db.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash = ?");

  // ── 1. Validate every change and seal the exact consumed rows (full-row compare happens HERE, outside).
  const preparedRoles: PreparedRoleRow[] = [];
  for (const change of roleChanges) {
    requireIdentifier("roles[].roleId", change?.roleId);
    if (seenRoles.has(change.roleId)) throw new PreparedRefusal(refuse("invalid_input", "roles[] duplicates roleId"));
    seenRoles.add(change.roleId);
    const priorRow = currentRoles.get(change.roleId);
    const prior = priorRow && {
      roleId: priorRow.role_id, enabled: priorRow.enabled, objectVersion: priorRow.object_version, spec: priorRow.spec
    };
    if (change.op === "upsert") {
      requireVersion("roles[].expectVersion", change.expectVersion, true);
      if (typeof change.enabled !== "boolean") throw new PreparedRefusal(refuse("invalid_input", "roles[].enabled must be boolean"));
      const canonicalSpec = requireCanonicalRecord("roles[].spec", change.spec);
      if (change.expectVersion === null ? prior !== undefined : prior?.objectVersion !== change.expectVersion) {
        throw new PreparedRefusal(refuse("object_version_changed", `role object_version mismatch (expected sealed null/or explicit version)`));
      }
      preparedRoles.push({
        change, canonicalSpec, ...(prior ? { prior } : {}),
        carriesOpsBefore: prior ? specCarriesOpsGrants(parseRecord(prior.spec)) : false,
        carriesOpsAfter: specCarriesOpsGrants(change.spec)
      });
    } else if (change.op === "delete") {
      requireVersion("roles[].expectVersion", change.expectVersion, false);
      if (prior?.objectVersion !== change.expectVersion) {
        throw new PreparedRefusal(refuse("object_version_changed", "role object_version mismatch"));
      }
      preparedRoles.push({ change, prior, carriesOpsBefore: specCarriesOpsGrants(parseRecord(prior.spec)), carriesOpsAfter: false });
    } else {
      throw new PreparedRefusal(refuse("invalid_input", "roles[].op must be upsert or delete"));
    }
  }

  const preparedAgents: PreparedAgentRow[] = [];
  for (const change of agentChanges) {
    requireIdentifier("agents[].agentId", change?.agentId);
    if (seenAgents.has(change.agentId)) throw new PreparedRefusal(refuse("invalid_input", "agents[] duplicates agentId"));
    seenAgents.add(change.agentId);
    const priorRow = currentAgents.get(change.agentId);
    const prior = priorRow && {
      agentId: priorRow.agent_id, enabled: priorRow.enabled, objectVersion: priorRow.object_version, bindings: priorRow.bindings
    };
    if (change.op === "upsert") {
      requireVersion("agents[].expectVersion", change.expectVersion, true);
      if (typeof change.enabled !== "boolean") throw new PreparedRefusal(refuse("invalid_input", "agents[].enabled must be boolean"));
      requireBindingsRoleIds("agents[].bindings", change.bindings);
      const canonicalBindings = requireCanonicalRecord("agents[].bindings", change.bindings);
      if (change.expectVersion === null ? prior !== undefined : prior?.objectVersion !== change.expectVersion) {
        throw new PreparedRefusal(refuse("object_version_changed", "agent object_version mismatch"));
      }
      const bindingsChanged = !prior ||
        JSON.stringify(agentRoleIds(parseRecord(prior.bindings))) !== JSON.stringify(agentRoleIds(change.bindings));
      preparedAgents.push({ change, canonicalBindings, ...(prior ? { prior } : {}), bindingsChanged });
    } else if (change.op === "delete") {
      requireVersion("agents[].expectVersion", change.expectVersion, false);
      if (prior?.objectVersion !== change.expectVersion) {
        throw new PreparedRefusal(refuse("object_version_changed", "agent object_version mismatch"));
      }
      preparedAgents.push({ change, prior, bindingsChanged: true });
    } else {
      throw new PreparedRefusal(refuse("invalid_input", "agents[].op must be upsert or delete"));
    }
  }

  const preparedTokens: PreparedTokenRow[] = [];
  for (const change of tokenChanges) {
    requireTokenHash("tokens[].tokenHash", change?.tokenHash);
    if (seenTokens.has(change.tokenHash)) throw new PreparedRefusal(refuse("invalid_input", "tokens[] duplicates tokenHash"));
    seenTokens.add(change.tokenHash);
    const priorRow = currentTokens.get(change.tokenHash);
    const prior = priorRow && {
      tokenHash: priorRow.token_hash, agentId: priorRow.agent_id, issuedAt: priorRow.issued_at,
      expiresAt: priorRow.expires_at, protocols: priorRow.protocols, metadata: priorRow.metadata
    };
    if (change.op === "issue") {
      requireIdentifier("tokens[].agentId", change.agentId);
      requireIsoTimestamp("tokens[].issuedAt", change.issuedAt);
      requireNullableIsoTimestamp("tokens[].expiresAt", change.expiresAt);
      let nextProtocols: string;
      try {
        nextProtocols = change.protocols === undefined
          ? DEFAULT_TOKEN_PROTOCOLS_JSON
          : serializeTokenProtocols(normalizeTokenProtocols(change.protocols, { allowUndefined: false }));
      } catch (err) {
        throw new PreparedRefusal(refuse("invalid_input", err instanceof Error ? err.message : "invalid tokens[].protocols"));
      }
      const metadata = requireTokenMetadata("tokens[].metadata", change.metadata ?? {});
      if (prior !== undefined || selectRevoked.get(change.tokenHash) !== undefined) {
        throw new PreparedRefusal(refuse("object_version_changed", "token hash is already occupied (active or durably revoked)"));
      }
      preparedTokens.push({ change, nextIssuedAt: change.issuedAt, nextExpiresAt: change.expiresAt, nextProtocols, nextMetadata: metadata });
    } else {
      requireIdentifier("tokens[].expect.agentId", change.expect?.agentId);
      requireIsoTimestamp("tokens[].expect.issuedAt", change.expect?.issuedAt);
      requireNullableIsoTimestamp("tokens[].expect.expiresAt", change.expect?.expiresAt);
      const matchesPrior = prior !== undefined && prior.agentId === change.expect.agentId &&
        prior.issuedAt === change.expect.issuedAt && prior.expiresAt === change.expect.expiresAt;
      if (!matchesPrior) throw new PreparedRefusal(refuse("object_version_changed", "token row moved past the previewed identity"));
      if (change.op === "renew") {
        if (change.issuedAt !== undefined) requireIsoTimestamp("tokens[].issuedAt", change.issuedAt);
        requireNullableIsoTimestamp("tokens[].expiresAt", change.expiresAt);
        const metadata = change.metadata === undefined ? prior.metadata : requireTokenMetadata("tokens[].metadata", change.metadata);
        // Spec D2: renew MUST preserve stored protocols and never drop or mutate them.
        preparedTokens.push({ change, prior, nextIssuedAt: change.issuedAt ?? prior.issuedAt, nextExpiresAt: change.expiresAt, nextProtocols: prior.protocols, nextMetadata: metadata });
      } else {
        if (change.reason !== undefined && (typeof change.reason !== "string" || change.reason.length > MAX_REASON_LENGTH)) {
          throw new PreparedRefusal(refuse("invalid_input", `tokens[].reason must be a string of at most ${MAX_REASON_LENGTH} characters`));
        }
        preparedTokens.push({ change, prior });
      }
    }
  }

  // ── 2. Cross-reference integrity over the post-state object sets.
  const postRoles = new Set(currentRoles.keys());
  for (const row of preparedRoles) {
    if (row.change.op === "delete") postRoles.delete(row.change.roleId);
    else postRoles.add(row.change.roleId);
  }
  const postAgents = new Set(currentAgents.keys());
  for (const row of preparedAgents) {
    if (row.change.op === "delete") postAgents.delete(row.change.agentId);
    else postAgents.add(row.change.agentId);
  }
  for (const row of preparedAgents) {
    if (row.change.op !== "upsert") continue;
    for (const roleId of agentRoleIds(row.change.bindings)) {
      if (!postRoles.has(roleId)) throw new PreparedRefusal(refuse("unresolved_reference", "agent bindings reference an absent role"));
    }
  }
  for (const row of preparedRoles) {
    if (row.change.op !== "delete") continue;
    for (const agent of currentAgents.values()) {
      if (postAgents.has(agent.agent_id) && agentRoleIds(parseRecord(agent.bindings)).includes(row.change.roleId) &&
          !preparedAgents.some((candidate) => candidate.change.agentId === agent.agent_id)) {
        throw new PreparedRefusal(refuse("unresolved_reference", "role is still bound by an agent"));
      }
    }
    for (const candidate of preparedAgents) {
      if (candidate.change.op === "upsert" && agentRoleIds(candidate.change.bindings).includes(row.change.roleId)) {
        throw new PreparedRefusal(refuse("unresolved_reference", "role is still bound by an agent"));
      }
    }
  }
  for (const row of preparedTokens) {
    if (row.change.op === "issue" && !postAgents.has(row.change.agentId)) {
      throw new PreparedRefusal(refuse("unresolved_reference", "token issue targets an absent agent"));
    }
  }
  // Agent deletion must be coupled with a durable revoke of EVERY remaining active Token.
  for (const row of preparedAgents) {
    if (row.change.op !== "delete") continue;
    for (const token of currentTokens.values()) {
      if (token.agent_id !== row.change.agentId) continue;
      const covered = preparedTokens.some((candidate) => candidate.change.op === "revoke" && candidate.change.tokenHash === token.token_hash);
      if (!covered) throw new PreparedRefusal(refuse("unresolved_reference", "agent delete requires a durable revoke of every active token"));
    }
  }

  // ── 3. Affected-subject enumeration and effective-write evaluation (outside the write lock).
  const changedRoleIds = preparedRoles.map((row) => row.change.roleId);
  const changedRoleSet = new Set(changedRoleIds);
  const agentOverlay = new Map<string, { enabled: boolean; bindings: Record<string, unknown> } | undefined>();
  for (const row of preparedAgents) {
    agentOverlay.set(row.change.agentId, row.change.op === "upsert" ? { enabled: row.change.enabled, bindings: row.change.bindings } : undefined);
  }
  const affectedAgentIds = [...new Set([
    ...[...currentAgents.values()]
      .filter((agent) => agentRoleIds(parseRecord(agent.bindings)).some((id) => changedRoleSet.has(id)))
      .map((agent) => agent.agent_id),
    ...preparedAgents.map((row) => row.change.agentId),
    ...preparedAgents
      .filter((row) => row.change.op === "upsert" && agentRoleIds(row.change.bindings).some((id) => changedRoleSet.has(id)))
      .map((row) => row.change.agentId),
    ...preparedTokens.map((row) => (row.change.op === "issue" ? row.change.agentId : row.prior!.agentId))
  ])].sort();

  const roleOverlay = new Map<string, { enabled: boolean; spec: Record<string, unknown> } | undefined>();
  for (const row of preparedRoles) {
    roleOverlay.set(row.change.roleId, row.change.op === "upsert" ? { enabled: row.change.enabled, spec: row.change.spec } : undefined);
  }
  const rolesBefore: RoleView = new Map([...currentRoles.entries()]
    .map(([id, row]) => [id, { enabled: row.enabled === 1, spec: parseRecord(row.spec) }]));
  const rolesAfter: Map<string, { enabled: boolean; spec: Record<string, unknown> }> = new Map(rolesBefore);
  for (const [roleId, overlay] of roleOverlay) {
    if (overlay) rolesAfter.set(roleId, overlay);
    else rolesAfter.delete(roleId);
  }

  const writeGrantAgentIds: string[] = [];
  const waByAgent = new Map<string, { before: boolean; after: boolean }>();
  for (const agentId of affectedAgentIds) {
    const current = currentAgents.get(agentId);
    const before = agentHasWriteAuthorization(
      current && { enabled: current.enabled === 1, bindings: parseRecord(current.bindings) }, rolesBefore);
    const after = !agentOverlay.has(agentId)
      ? agentHasWriteAuthorization(current && { enabled: current.enabled === 1, bindings: parseRecord(current.bindings) }, rolesAfter)
      : agentHasWriteAuthorization(agentOverlay.get(agentId), rolesAfter);
    waByAgent.set(agentId, { before, after });
    if (!before && after) writeGrantAgentIds.push(agentId);
  }

  // ── 4a. First-write-grant rule on the sealed snapshot (fail fast; re-verified inside the commit).
  const transitioningTokenHashes = new Map<string, string[]>();
  for (const agentId of writeGrantAgentIds) {
    if (preparedTokens.some((row) => row.change.op === "issue" && row.change.agentId === agentId)) {
      throw new PreparedRefusal(refuse("joint_commit_rejected",
        "first write-authorization grant must be confirmed separately before token issuance"));
    }
    const hashes = [...currentTokens.values()].filter((row) => row.agent_id === agentId).map((row) => row.token_hash);
    transitioningTokenHashes.set(agentId, hashes);
    const unrevoked = hashes.filter((hash) => selectRevoked.get(hash) === undefined);
    if (unrevoked.length > 0) {
      throw new PreparedRefusal(refuse("joint_commit_rejected",
        "first write-authorization grant requires every historical token of every affected agent to be durably revoked"));
    }
  }

  // ── 4b. Owner gates on the sealed snapshot (fail fast; re-verified inside the commit).
  //        Token gates and Agent enable/disable use the full effective-write set;
  //        Agent BINDING changes and Role writes keep the
  //        legacy broader requirement (any non-empty `allow.ops`).
  const touchStructuralWide = (ids: string[], view: RoleView): boolean => ids.some((id) => {
    const role = view.get(id);
    return role
      ? roleIsStructurallyAllEnabledWidePackage(id, role.spec)
      : isCatalogExplorerRoleId(id);
  });
  const ownerViolations: string[] = [];
  for (const row of preparedTokens) {
    const agentId = row.change.op === "issue" ? row.change.agentId : row.prior!.agentId;
    const wa = waByAgent.get(agentId);
    if (wa?.before || wa?.after) ownerViolations.push("token mutation on a write-authorized agent");
    // REQ-0170 SC-06 — structural wide only (see module header: equivalent-wide is
    // HTTP／snapshot `holdsAllEnabledWide`; discovery failure fails closed there).
    const current = currentAgents.get(agentId);
    const afterBindings = agentOverlay.has(agentId)
      ? agentOverlay.get(agentId)
      : (current && { enabled: current.enabled === 1, bindings: parseRecord(current.bindings) });
    const afterIds = afterBindings ? agentRoleIds(afterBindings.bindings) : [];
    if (touchStructuralWide(afterIds, rolesAfter)) {
      ownerViolations.push("token mutation on an all-enabled wide package agent");
    }
  }
  for (const row of preparedAgents) {
    const wa = waByAgent.get(row.change.agentId);
    if (row.change.op === "delete") {
      const priorIds = agentRoleIds(parseRecord(row.prior!.bindings));
      if (bindingsTouchControlPlane(parseRecord(row.prior!.bindings), rolesBefore) || wa?.before) {
        ownerViolations.push("agent delete affecting control-plane reach");
      }
      // REQ-0170 SC-06 — 仅承载结构宽包的 Agent 删除须 owner。
      if (priorIds.length > 0 && priorIds.every((id) => touchStructuralWide([id], rolesBefore))) {
        ownerViolations.push("agent delete affecting all-enabled wide package");
      }
      continue;
    }
    if (row.bindingsChanged) {
      const touchBefore = row.prior ? bindingsTouchControlPlane(parseRecord(row.prior.bindings), rolesBefore) : false;
      const touchAfter = bindingsTouchControlPlane(row.change.bindings, rolesAfter);
      if (touchBefore || touchAfter) ownerViolations.push("agent binding change affecting control-plane reach");
      const beforeIds = row.prior ? agentRoleIds(parseRecord(row.prior.bindings)) : [];
      const afterIds = agentRoleIds(row.change.bindings);
      if (touchStructuralWide(beforeIds, rolesBefore) || touchStructuralWide(afterIds, rolesAfter)) {
        ownerViolations.push("agent binding change affecting all-enabled wide package");
      }
    }
    const enabledFlipped = row.prior !== undefined && (row.prior.enabled === 1) !== row.change.enabled;
    if (enabledFlipped && (wa?.before || wa?.after)) {
      ownerViolations.push("agent enable/disable on a write-authorized agent");
    }
  }
  for (const row of preparedRoles) {
    if (row.carriesOpsBefore || row.carriesOpsAfter) ownerViolations.push("role carrying control-plane grants (allow.ops)");
    // REQ-0170 SC-06 — structural wide package (lucy_admin / catalog_bound+*).
    const beforeWide = row.prior
      ? roleIsStructurallyAllEnabledWidePackage(row.change.roleId, parseRecord(row.prior.spec))
      : false;
    const afterWide = row.change.op === "upsert"
      ? roleIsStructurallyAllEnabledWidePackage(row.change.roleId, row.change.spec)
      : false;
    if (beforeWide || afterWide) ownerViolations.push("role carrying all-enabled wide package");
  }
  if (ownerViolations.length > 0 && !input.actorIsOwner) {
    throw new PreparedRefusal(refuse("forbidden", ownerViolations[0]));
  }

  // ── 5. Seal everything the commit transaction will durably compare.
  const consumedRoleRows = new Map<string, SealedRoleRow>();
  const referencedRoleIds = new Set<string>(changedRoleIds);
  for (const agentId of affectedAgentIds) {
    const current = currentAgents.get(agentId);
    if (current) for (const roleId of agentRoleIds(parseRecord(current.bindings))) referencedRoleIds.add(roleId);
    const overlay = agentOverlay.get(agentId);
    if (overlay) for (const roleId of agentRoleIds(overlay.bindings)) referencedRoleIds.add(roleId);
  }
  for (const roleId of referencedRoleIds) {
    const row = currentRoles.get(roleId);
    if (row) consumedRoleRows.set(roleId, { roleId: row.role_id, enabled: row.enabled, objectVersion: row.object_version, spec: row.spec });
  }
  const consumedAgentRows = new Map<string, SealedAgentRow>();
  for (const agentId of affectedAgentIds) {
    const row = currentAgents.get(agentId);
    if (row) consumedAgentRows.set(agentId, { agentId: row.agent_id, enabled: row.enabled, objectVersion: row.object_version, bindings: row.bindings });
  }
  const sealedAffectedAgentIds = affectedAgentIds;

  const checkRows: PreparedWalChange["checkRows"] = (txDb) => {
    // Exact durable byte compare of every consumed row (small bounded SQL only).
    const selectRole = txDb.prepare("SELECT role_id, enabled, object_version, spec FROM roles WHERE role_id = ?");
    for (const sealed of consumedRoleRows.values()) {
      const row = selectRole.get(sealed.roleId) as RoleRow | undefined;
      if (!row || row.enabled !== sealed.enabled || row.object_version !== sealed.objectVersion || row.spec !== sealed.spec) {
        return "OBJECT_VERSION_CHANGED";
      }
    }
    const selectAgent = txDb.prepare("SELECT agent_id, enabled, object_version, bindings FROM agents WHERE agent_id = ?");
    for (const sealed of consumedAgentRows.values()) {
      const row = selectAgent.get(sealed.agentId) as AgentRow | undefined;
      if (!row || row.enabled !== sealed.enabled || row.object_version !== sealed.objectVersion || row.bindings !== sealed.bindings) {
        return "OBJECT_VERSION_CHANGED";
      }
    }
    const selectTokenRow = txDb.prepare(`SELECT token_hash, agent_id, issued_at, expires_at, protocols, metadata FROM tokens WHERE token_hash = ?`);
    const selectRevokedRow = txDb.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash = ?");
    for (const prepared of preparedTokens) {
      if (prepared.change.op === "issue") {
        // The occupation check consumed `revoked_tokens` at prepare time; re-verify the absence durably
        // so a historical revocation can never be silently lost between the snapshot and the commit.
        if (selectTokenRow.get(prepared.change.tokenHash) !== undefined) return "OBJECT_VERSION_CHANGED";
        if (selectRevokedRow.get(prepared.change.tokenHash) !== undefined) return "OBJECT_VERSION_CHANGED";
        continue;
      }
      const sealed = prepared.prior!;
      const row = selectTokenRow.get(sealed.tokenHash) as Omit<TokenRow, "issued_rev"> | undefined;
      if (!row || row.agent_id !== sealed.agentId || row.issued_at !== sealed.issuedAt ||
          row.expires_at !== sealed.expiresAt || row.protocols !== sealed.protocols || row.metadata !== sealed.metadata) {
        return "OBJECT_VERSION_CHANGED";
      }
    }
    // Re-enumerate affected subjects from CURRENT bindings with the same pure read.
    const scanned = txDb.prepare("SELECT agent_id, bindings FROM agents").all() as Pick<AgentRow, "agent_id" | "bindings">[];
    const reEnumerated = [...new Set([
      ...scanned
        .filter((agent) => agentRoleIds(parseRecord(agent.bindings)).some((id) => changedRoleSet.has(id)))
        .map((agent) => agent.agent_id),
      ...preparedAgents.map((row) => row.change.agentId),
      ...preparedTokens.map((row) => (row.change.op === "issue" ? row.change.agentId : row.prior!.agentId))
    ])].sort();
    if (reEnumerated.length !== sealedAffectedAgentIds.length ||
        reEnumerated.some((id, index) => sealedAffectedAgentIds[index] !== id)) {
      return "OBJECT_VERSION_CHANGED";
    }
    // REQ-0161 §5.2／§5.2.1 first-write invariant against CURRENT durable token state.
    const selectHashes = txDb.prepare("SELECT token_hash FROM tokens WHERE agent_id = ?");
    for (const [agentId, sealedHashes] of transitioningTokenHashes) {
      const currentHashes = (selectHashes.all(agentId) as { token_hash: string }[]).map((row) => row.token_hash);
      if (sealedHashes.some((hash) => !currentHashes.includes(hash))) return "OBJECT_VERSION_CHANGED";
      const unrevoked = currentHashes.filter((hash) => selectRevokedRow.get(hash) === undefined);
      if (unrevoked.length > 0) return "JOINT_COMMIT_REJECTED";
    }
    // Owner gates were evaluated on the sealed snapshot; byte compares above keep the seal exact.
    if (ownerViolations.length > 0 && !input.actorIsOwner) return "FORBIDDEN";
    return "ok";
  };

  const applyPreparedRows: PreparedWalChange["applyPreparedRows"] = (txDb, nextAccessRev) => {
    const recordedAt = new Date().toISOString();
    const requireOne = (changes: number): undefined => {
      if (changes !== 1) throw new Error("prepared_access_row_changed");
      return undefined;
    };
    const insertRole = txDb.prepare(`INSERT INTO roles (role_id, enabled, object_version, spec, updated_commit_rev, created_at, updated_at)
      VALUES (?, ?, 1, ?, ?, ?, ?)`);
    const updateRole = txDb.prepare(`UPDATE roles SET enabled = ?, spec = ?, object_version = object_version + 1,
      updated_commit_rev = ?, updated_at = ? WHERE role_id = ? AND object_version = ?`);
    const deleteRole = txDb.prepare("DELETE FROM roles WHERE role_id = ? AND object_version = ?");
    const insertAgent = txDb.prepare(`INSERT INTO agents (agent_id, enabled, object_version, bindings, updated_commit_rev, created_at, updated_at)
      VALUES (?, ?, 1, ?, ?, ?, ?)`);
    const updateAgent = txDb.prepare(`UPDATE agents SET enabled = ?, bindings = ?, object_version = object_version + 1,
      updated_commit_rev = ?, updated_at = ? WHERE agent_id = ? AND object_version = ?`);
    const deleteAgent = txDb.prepare("DELETE FROM agents WHERE agent_id = ? AND object_version = ?");
    const insertToken = txDb.prepare(`INSERT INTO tokens (token_hash, agent_id, issued_at, expires_at, issued_rev, protocols, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const updateToken = txDb.prepare(`UPDATE tokens SET issued_at = ?, expires_at = ?, metadata = ?, issued_rev = ?
      WHERE token_hash = ? AND agent_id = ? AND issued_at = ?`);
    const deleteToken = txDb.prepare("DELETE FROM tokens WHERE token_hash = ? AND agent_id = ? AND issued_at = ?");
    // Recovery can import a newer cutoff while an older binding still exists.
    // Remove only the exact sealed binding below and retain the original
    // revocation time and reason. All other constraint errors must roll back.
    const insertRevocation = txDb.prepare(`INSERT INTO revoked_tokens (token_hash, revoked_at, reason)
      VALUES (?, ?, ?) ON CONFLICT(token_hash) DO NOTHING`);

    for (const row of preparedRoles) {
      if (row.change.op !== "upsert") continue;
      if (row.change.expectVersion === null) {
        insertRole.run(row.change.roleId, row.change.enabled ? 1 : 0, row.canonicalSpec!, nextAccessRev, recordedAt, recordedAt);
      } else {
        requireOne(updateRole.run(row.change.enabled ? 1 : 0, row.canonicalSpec!, nextAccessRev, recordedAt,
          row.change.roleId, row.change.expectVersion).changes);
      }
    }
    for (const row of preparedAgents) {
      if (row.change.op !== "upsert") continue;
      if (row.change.expectVersion === null) {
        insertAgent.run(row.change.agentId, row.change.enabled ? 1 : 0, row.canonicalBindings!, nextAccessRev, recordedAt, recordedAt);
      } else {
        requireOne(updateAgent.run(row.change.enabled ? 1 : 0, row.canonicalBindings!, nextAccessRev, recordedAt,
          row.change.agentId, row.change.expectVersion).changes);
      }
    }
    for (const row of preparedTokens) {
      if (row.change.op === "issue") {
        insertToken.run(row.change.tokenHash, row.change.agentId, row.nextIssuedAt!, row.nextExpiresAt!, nextAccessRev, row.nextProtocols!, row.nextMetadata!);
      } else if (row.change.op === "renew") {
        requireOne(updateToken.run(row.nextIssuedAt!, row.nextExpiresAt!, row.nextMetadata!, nextAccessRev,
          row.change.tokenHash, row.prior!.agentId, row.prior!.issuedAt).changes);
      }
    }
    for (const row of preparedTokens) {
      if (row.change.op !== "revoke") continue;
      requireOne(deleteToken.run(row.change.tokenHash, row.prior!.agentId, row.prior!.issuedAt).changes);
      insertRevocation.run(row.change.tokenHash, recordedAt, row.change.reason ?? null);
    }
    for (const row of preparedAgents) {
      if (row.change.op === "delete") requireOne(deleteAgent.run(row.change.agentId, row.change.expectVersion).changes);
    }
    for (const row of preparedRoles) {
      if (row.change.op === "delete") requireOne(deleteRole.run(row.change.roleId, row.change.expectVersion).changes);
    }
    return undefined;
  };

  const changedAgentIds = [...new Set([
    ...preparedAgents.map((row) => row.change.agentId),
    ...affectedAgentIds
  ])].sort();

  // ── 6. Project the RESULTING document purely from the SAME sealed rows the commit
  //       transaction durably writes (`applyPreparedRows`): the canonical patch values
  //       reseat here, making the projected document the single-source-of-truth
  //       post-state. Runs inside the DEFERRED read transaction — no preview
  //       INSERT/UPDATE, no write reservation, no full serialize / compile / digest.
  //       The caller digests this document OUTSIDE any lock and seals
  //       `change.accessConfigDigest` on THIS plan before committing.
  const projectedRoles = new Map<string, WalDocumentRoleRow>();
  for (const row of currentRoles.values()) {
    projectedRoles.set(row.role_id, { role_id: row.role_id, enabled: row.enabled, spec: row.spec });
  }
  for (const row of preparedRoles) {
    if (row.change.op === "delete") projectedRoles.delete(row.change.roleId);
    else projectedRoles.set(row.change.roleId, {
      role_id: row.change.roleId, enabled: row.change.enabled ? 1 : 0, spec: row.canonicalSpec!
    });
  }
  const projectedAgents = new Map<string, WalDocumentAgentRow>();
  for (const row of currentAgents.values()) {
    projectedAgents.set(row.agent_id, { agent_id: row.agent_id, enabled: row.enabled, bindings: row.bindings });
  }
  for (const row of preparedAgents) {
    if (row.change.op === "delete") projectedAgents.delete(row.change.agentId);
    else projectedAgents.set(row.change.agentId, {
      agent_id: row.change.agentId, enabled: row.change.enabled ? 1 : 0, bindings: row.canonicalBindings!
    });
  }
  const projectedTokens = new Map<string, WalDocumentTokenRow>();
  for (const row of currentTokens.values()) {
    projectedTokens.set(row.token_hash, {
      token_hash: row.token_hash, agent_id: row.agent_id, issued_at: row.issued_at,
      expires_at: row.expires_at, protocols: row.protocols, metadata: row.metadata
    });
  }
  for (const row of preparedTokens) {
    if (row.change.op === "revoke") {
      projectedTokens.delete(row.change.tokenHash);
      continue;
    }
    // issue + renew: `applyPreparedRows` inserts / reseats the same next* values; a
    // renewal keeps the stored agent identity and protocols, exactly like the UPDATE.
    projectedTokens.set(row.change.tokenHash, {
      token_hash: row.change.tokenHash,
      agent_id: row.change.op === "issue" ? row.change.agentId : row.prior!.agentId,
      issued_at: row.nextIssuedAt!,
      expires_at: row.nextExpiresAt!,
      protocols: row.nextProtocols!,
      metadata: row.nextMetadata!
    });
  }
  const projectedDocument = projectWalAccessDocument({
    metadataJson: authority.accessDocumentMetadata,
    roles: [...projectedRoles.values()],
    agents: [...projectedAgents.values()],
    tokens: [...projectedTokens.values()],
    templates: currentTemplates
  });

  const change: PreparedWalChange = {
    operationId: input.operationId,
    actor: input.actor,
    requestDigest: input.requestDigest,
    expected: input.expected,
    // Possibly empty when the input omitted it — sealed by the caller from
    // `projectedDocument` on THIS prepared plan before committing (no re-prepare).
    accessConfigDigest: input.accessConfigDigest ?? "",
    deps: input.deps,
    changedRoleIds: [...changedRoleIds].sort(),
    changedAgentIds,
    checkRows,
    applyPreparedRows
  };
  return {
    status: "prepared", change, projectedDocument, affectedAgentIds: sealedAffectedAgentIds,
    writeGrantAgentIds, changedRoleIds: change.changedRoleIds, changedAgentIds
  };
}
