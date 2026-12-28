/**
 * REQ-0171 §4 runtime adoption — row_policy_templates prepared row kernel +
 * the typed WAL adapter the admin routes consume.
 *
 * Scope guard for THIS slice:
 *
 *   - `prepareWalTemplateRows` turns ONE validated template mutation batch
 *     (sealed upserts / deletes by `templateId`/`name`) into ONE sealed
 *     `PreparedWalChange`; the existing sole-writer commit port
 *     (`commitPreparedWalRevision`) consumes it unchanged. Cross-object
 *     Role/Agent/Token semantics stay with `wal-joint-rows.ts` — THIS kernel
 *     never touches them, and neither `wal-document.ts` nor
 *     `wal-joint-rows.ts` is modified.
 *   - `createWalTemplateRowsPort` is the typed adapter exposed to
 *     `admin/routes/row-policy.ts`. It reads the WHOLE verified authority
 *     baseline for validation, binds the exact validated candidate +
 *     trusted actor + response/policy evidence + operation UUID into one
 *     claim, and commits through the SAME writer/activation seam
 *     (`commitGuardedWalChange` + injected `WalDataPlaneActivation`) the
 *     Role write port uses. The route performs NO legacy file write and NO
 *     rollback in this mode.
 *
 * Owner/claim qualification is CALLER-SEALED: `commitGuardedWalChange`
 * owns `claimOrReplayOperation`; the route owns authorization and the
 * publish window (`withPublishCoordinator`). This kernel performs no
 * narrowing-guard work (template saves today create no guards).
 *
 * Boundary rules (Spec §4 事务外编译、事务内短提交):
 *   - OUTSIDE `BEGIN IMMEDIATE`: identifier/shape validation, the sealed
 *     snapshot read of every consumed template row (PK lookups only),
 *     dependency binding and all prepared values.
 *   - INSIDE the commit transaction (`checkRows`): bounded PK re-reads and
 *     exact durable byte compares of consumed rows, object-version CAS on
 *     `row_policy_templates` plus the authority baseline CAS the commit
 *     kernel already enforces. NO table scans, NO document serialization,
 *     NO filesystem, NO network inside the writable transaction.
 *   - `applyPreparedRows` only writes the prepared parameterized rows;
 *     `updated_template_rev` is the bound constant `expected.templateRev + 1`
 *     (the candidate dependency `deps.rowPolicyTemplateRev`), never re-read
 *     inside the transaction.
 *
 * In-scope validation honesty (fail-closed):
 *   - The in-use / rename reference rule and the whole-candidate validation
 *     stay ROUTE-side (existing `applyRowPolicyTemplateOperation` +
 *     `expandRowPolicyTemplatesInConfig` + preview). This kernel binds that
 *     validation to durability by refusing to commit unless (a) the
 *     validated `before` document digest still equals the CURRENT authority
 *     document digest, (b) every consumed row's exact sealed bytes still
 *     hold (object-version CAS), and (c) the commit kernel's
 *     `authority_metadata` revision CAS passes — so a validation computed
 *     over a moved baseline can never commit.
 *   - When any of the proof inputs (claim arbitration outcome, dependency
 *     generations, runtime ack fencing) is ambiguous, this module returns
 *     its own typed refusal outcome instead of claiming a completion.
 *
 * `template_id` vs `name` column: the current document projection
 * (`wal-document.ts`) keys templates by `template_id`; the migration import
 * mirrors `name = template_id`. Until a distinct display-name contract
 * lands, upserts must carry `name === templateId`.
 */

import { sha256Hex, stableJson } from "../config-digest.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { stringifySafe } from "../yaml-safe.js";
import { commitGuardedWalChange, type WalDataPlaneActivation } from "./guarded-wal-commit.js";
import { createOperationClaimWriter } from "./wal-operation-claims.js";
import { admitWalWrite } from "./wal-admission.js";
import type { PolicyDependencies } from "./policy-revisions.js";
import { readWalAccessDocument } from "./wal-document.js";
import type { PreparedWalChange, WalCommitBaseline } from "./wal-revision-commit.js";
import type { WalConnection } from "./wal-schema.js";

const MAX_IDENTIFIER_LENGTH = 256;
const MAX_AFFECTED_IDS = 20_000;

export type WalTemplateRowsRefusalReason =
  | "open_transaction"
  | "invalid_input"
  | "dependencies_changed"
  | "object_version_changed";

export type WalTemplateChange =
  | {
      readonly op: "upsert";
      readonly templateId: string;
      /** Mirrors `templateId` under the current document projection (see header). */
      readonly name: string;
      /** `null` = the template must NOT exist yet (insert); otherwise exact current `object_version`. */
      readonly expectVersion: number | null;
      readonly spec: Record<string, unknown>;
    }
  | { readonly op: "delete"; readonly templateId: string; readonly expectVersion: number };

export interface WalTemplateRowsInput {
  readonly operationId: string;
  readonly actor: string;
  readonly requestDigest: string;
  /** Digest of the RESULTING projected access document (caller-computed). */
  readonly accessConfigDigest: string;
  readonly expected: WalCommitBaseline;
  /** `rowPolicyTemplateRev` MUST be `expected.templateRev + 1` (bound once). */
  readonly deps: PolicyDependencies;
  readonly templates: readonly WalTemplateChange[];
  /** Affected-subject hints for the revision notice (caller-sealed, advisory). */
  readonly changedRoleIds?: readonly string[];
  readonly changedAgentIds?: readonly string[];
}

export type WalTemplateRowsOutcome =
  | {
      readonly status: "prepared";
      readonly change: PreparedWalChange;
      readonly changedTemplateIds: readonly string[];
    }
  | { readonly status: "refused"; readonly reason: WalTemplateRowsRefusalReason; readonly detail: string };

type TemplateRow = { template_id: string; name: string; object_version: number; spec: string };
interface SealedTemplateRow { templateId: string; name: string; objectVersion: number; spec: string }
interface PreparedTemplateRow { change: WalTemplateChange; canonicalSpec?: string; prior?: SealedTemplateRow }

type Refusal = { status: "refused"; reason: WalTemplateRowsRefusalReason; detail: string };
const refuse = (reason: WalTemplateRowsRefusalReason, detail: string): Refusal => ({ status: "refused", reason, detail });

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

function requireCanonicalSpec(field: string, value: unknown): string {
  if (!isRecord(value)) throw new PreparedRefusal(refuse("invalid_input", `${field} must be a JSON object`));
  try {
    return stableJson(value);
  } catch {
    throw new PreparedRefusal(refuse("invalid_input", `${field} must be JSON-serializable`));
  }
}

function requireIdentifierList(field: string, value: readonly string[] | undefined): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_AFFECTED_IDS || new Set(value).size !== value.length) {
    throw new PreparedRefusal(refuse("invalid_input", `${field} must be a unique list`));
  }
  for (const [index, id] of value.entries()) requireIdentifier(`${field}[${index}]`, id);
  return value;
}

export function prepareWalTemplateRows(connection: WalConnection, input: WalTemplateRowsInput): WalTemplateRowsOutcome {
  if (connection.role !== "control-writer") throw new Error("access_writer_connection_required");
  const db = connection.db;
  try {
    if (db.inTransaction) return refuse("open_transaction", "prepare must run outside any open transaction");
    return db.transaction((): WalTemplateRowsOutcome => prepareInsideSnapshot(connection, input))();
  } catch (error) {
    if (error instanceof PreparedRefusal) return error.refusal;
    throw error;
  }
}

function prepareInsideSnapshot(connection: WalConnection, input: WalTemplateRowsInput): WalTemplateRowsOutcome {
  const db = connection.db;
  if (!isRecord(input)) throw new PreparedRefusal(refuse("invalid_input", "input must be an object"));
  requireIdentifier("operationId", input.operationId);
  requireIdentifier("actor", input.actor);
  requireIdentifier("requestDigest", input.requestDigest);
  requireIdentifier("accessConfigDigest", input.accessConfigDigest);
  for (const field of ["policyRev", "accessCommitRev", "catalogRev", "templateRev"] as const) {
    requireRevision(`expected.${field}`, input.expected?.[field]);
  }
  requireRevision("deps.catalogRev", input.deps?.catalogRev);
  requireRevision("deps.rowPolicyTemplateRev", input.deps?.rowPolicyTemplateRev);
  requireIdentifier("deps.sourceMapVersion", input.deps?.sourceMapVersion);
  requireIdentifier("deps.enabledTablesDigest", input.deps?.enabledTablesDigest);

  const authority = db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev FROM authority_metadata WHERE singleton = 1`)
    .get() as WalCommitBaseline | undefined;
  if (!authority) throw new PreparedRefusal(refuse("dependencies_changed", "authority_metadata singleton is missing"));
  if (authority.policyRev !== input.expected.policyRev || authority.accessCommitRev !== input.expected.accessCommitRev ||
      authority.catalogRev !== input.expected.catalogRev || authority.templateRev !== input.expected.templateRev) {
    throw new PreparedRefusal(refuse("dependencies_changed", "authority revisions moved past the sealed baseline"));
  }

  // Candidate dependencies bound ONCE: a template save never moves the
  // catalog, and it bumps the template generation by exactly one. The commit
  // kernel re-verifies both against the transaction-current authority.
  if (input.deps.catalogRev !== input.expected.catalogRev ||
      input.deps.rowPolicyTemplateRev !== input.expected.templateRev + 1) {
    throw new PreparedRefusal(refuse("dependencies_changed", "template dependencies must bind catalogRev unchanged and templateRev + 1"));
  }

  const changes = [...(input.templates ?? [])];
  if (changes.length === 0) throw new PreparedRefusal(refuse("invalid_input", "at least one template change is required"));
  const changedRoleIds = requireIdentifierList("changedRoleIds", input.changedRoleIds);
  const changedAgentIds = requireIdentifierList("changedAgentIds", input.changedAgentIds);

  const seen = new Set<string>();
  const selectTemplate = db.prepare(`SELECT template_id, name, object_version, spec
    FROM row_policy_templates WHERE template_id = ?`);
  const prepared: PreparedTemplateRow[] = [];
  for (const change of changes) {
    if (!isRecord(change)) throw new PreparedRefusal(refuse("invalid_input", "templates[] entries must be objects"));
    requireIdentifier("templates[].templateId", change.templateId);
    if (seen.has(change.templateId)) throw new PreparedRefusal(refuse("invalid_input", "templates[] duplicates templateId"));
    seen.add(change.templateId);
    const priorRow = selectTemplate.get(change.templateId) as TemplateRow | undefined;
    const prior = priorRow && {
      templateId: priorRow.template_id, name: priorRow.name,
      objectVersion: priorRow.object_version, spec: priorRow.spec
    };
    if (change.op === "upsert") {
      requireIdentifier("templates[].name", change.name);
      if (change.name !== change.templateId) {
        throw new PreparedRefusal(refuse("invalid_input", "templates[].name must equal templateId under the current document projection"));
      }
      requireVersion("templates[].expectVersion", change.expectVersion, true);
      const canonicalSpec = requireCanonicalSpec("templates[].spec", change.spec);
      if (change.expectVersion === null) {
        if (prior !== undefined) throw new PreparedRefusal(refuse("object_version_changed", "template id is already occupied"));
        prepared.push({ change, canonicalSpec });
      } else {
        if (prior === undefined || prior.objectVersion !== change.expectVersion || prior.name !== change.name) {
          throw new PreparedRefusal(refuse("object_version_changed", "template object_version mismatch"));
        }
        if (prior.spec === canonicalSpec) {
          throw new PreparedRefusal(refuse("invalid_input", "upsert candidate is byte-identical to the stored template"));
        }
        prepared.push({ change, canonicalSpec, prior });
      }
    } else if (change.op === "delete") {
      requireVersion("templates[].expectVersion", change.expectVersion, false);
      if (prior === undefined || prior.objectVersion !== change.expectVersion) {
        throw new PreparedRefusal(refuse("object_version_changed", "template object_version mismatch"));
      }
      prepared.push({ change, prior });
    } else {
      throw new PreparedRefusal(refuse("invalid_input", "templates[].op must be upsert or delete"));
    }
  }

  const consumed = new Map<string, SealedTemplateRow>();
  for (const row of prepared) if (row.prior) consumed.set(row.prior.templateId, row.prior);
  const inserted = prepared
    .filter((row): row is PreparedTemplateRow & { change: WalTemplateChange & { op: "upsert" } } =>
      row.change.op === "upsert" && row.change.expectVersion === null)
    .map((row) => row.change.templateId);

  const checkRows: PreparedWalChange["checkRows"] = (txDb) => {
    // Bounded PK lookups only; exact durable byte compare of every consumed row.
    const selectByPk = txDb.prepare(`SELECT template_id AS "template_id", name AS name, object_version AS object_version, spec AS spec
      FROM row_policy_templates WHERE template_id = ?`);
    for (const sealed of consumed.values()) {
      const row = selectByPk.get(sealed.templateId) as TemplateRow | undefined;
      if (!row || row.name !== sealed.name || row.object_version !== sealed.objectVersion || row.spec !== sealed.spec) {
        return "OBJECT_VERSION_CHANGED";
      }
    }
    for (const templateId of inserted) {
      if (selectByPk.get(templateId) !== undefined) return "OBJECT_VERSION_CHANGED";
    }
    return "ok";
  };

  // Bound ONCE outside the transaction; identical to `deps.rowPolicyTemplateRev`.
  const recordTemplateRev = input.expected.templateRev + 1;
  const applyPreparedRows: PreparedWalChange["applyPreparedRows"] = (txDb) => {
    const recordedAt = new Date().toISOString();
    const requireOne = (affected: number): undefined => {
      if (affected !== 1) throw new Error("prepared_access_row_changed");
      return undefined;
    };
    const insertTemplate = txDb.prepare(`INSERT INTO row_policy_templates
      (template_id, name, object_version, spec, updated_template_rev, created_at, updated_at)
      VALUES (?, ?, 1, ?, ?, ?, ?)`);
    const updateTemplate = txDb.prepare(`UPDATE row_policy_templates SET name = ?, spec = ?,
      object_version = object_version + 1, updated_template_rev = ?, updated_at = ?
      WHERE template_id = ? AND object_version = ?`);
    const deleteTemplate = txDb.prepare("DELETE FROM row_policy_templates WHERE template_id = ? AND object_version = ?");
    for (const row of prepared) {
      if (row.change.op !== "upsert") continue;
      if (row.change.expectVersion === null) {
        insertTemplate.run(row.change.templateId, row.change.name, row.canonicalSpec!, recordTemplateRev, recordedAt, recordedAt);
      } else {
        requireOne(updateTemplate.run(row.change.name, row.canonicalSpec!, recordTemplateRev, recordedAt,
          row.change.templateId, row.change.expectVersion).changes);
      }
    }
    for (const row of prepared) {
      if (row.change.op === "delete") requireOne(deleteTemplate.run(row.change.templateId, row.change.expectVersion).changes);
    }
    return undefined;
  };

  const change: PreparedWalChange = {
    operationId: input.operationId,
    actor: input.actor,
    requestDigest: input.requestDigest,
    expected: input.expected,
    accessConfigDigest: input.accessConfigDigest,
    deps: input.deps,
    changedRoleIds: [...changedRoleIds].sort(),
    changedAgentIds: [...changedAgentIds].sort(),
    checkRows,
    applyPreparedRows
  };
  return { status: "prepared", change, changedTemplateIds: [...seen].sort() };
}

// ─── Route-facing typed WAL adapter ──────────────────────────────────────────

/** The whole verified authority baseline the template routes validate against. */
export type WalTemplateRowsBaseline = Readonly<{
  /** Parsed whole projected access document (the route's `before` source). */
  config: Record<string, unknown>;
  /** Canonical serialization of the projected document. */
  raw: string;
  /** Verified read-model version: `wal-<policyRev>-<accessConfigDigest>`. */
  version: string;
  policyRev: number;
  /** Current `authority_metadata` revisions sealed for the next commit CAS. */
  expected: WalCommitBaseline;
  /** Dependency generations of the CURRENT committed revision. */
  deps: PolicyDependencies;
  accessConfigDigest: string;
}>;

/** The exact validated candidate + trusted actor + response/policy evidence + operation UUID. */
export type WalTemplateRowsPersistInput = Readonly<{
  operationId: string;
  /** Durable idempotency actor key (`stableWalOperationActorKey`). */
  actor: string;
  changeType: string;
  targetId: string;
  /** The preview digest the client echoed (evidence bound into the claim). */
  candidateDigest: string;
  /** Baseline version the candidate was validated on (`wal-<rev>-<digest>`). */
  baselineVersion: string;
  /** Validated baseline document (must still equal the authority digest). */
  before: Record<string, unknown>;
  /** EXACT validated candidate document. */
  after: Record<string, unknown>;
  /** Route-computed affected-subject evidence for the revision notice. */
  changedRoleIds?: readonly string[];
  changedAgentIds?: readonly string[];
}>;

export type WalTemplateRowsPersistOutcome =
  | Readonly<{ kind: "committed"; operationId: string; policyRev: number; runtimeAck: boolean; version: string }>
  | Readonly<{ kind: "replayed"; operationId: string; policyRev: number; runtimeAck: boolean; version: string }>
  | Readonly<{ kind: "authority_unavailable" }>
  | Readonly<{ kind: "version_conflict" }>
  | Readonly<{ kind: "operation_conflict" }>
  | Readonly<{ kind: "operation_in_progress" }>
  | Readonly<{ kind: "operation_not_committed" }>
  | Readonly<{ kind: "runtime_confirmation_pending" }>
  | Readonly<{ kind: "not_committed"; operationId: string; reason: string }>
  | Readonly<{ kind: "recovery_required"; operationId?: string }>
  | Readonly<{ kind: "rejected"; reason: string }>;

export type WalTemplateRowsPort = Readonly<{
  /** Whole verified baseline for validation + read models; `undefined` = fail closed. */
  readWholeBaseline(): Promise<WalTemplateRowsBaseline | undefined>;
  /** Claim → prepare → short commit → activation of ONE validated template operation. */
  persistTemplateOperation(input: WalTemplateRowsPersistInput): Promise<WalTemplateRowsPersistOutcome>;
}>;

export type WalTemplateRowsPortDeps = Readonly<{
  /** The SAME sole control-writer connection the Role write port uses. */
  writer: WalConnection;
  /** The SAME data-plane activation face the Role write port uses. */
  activate: WalDataPlaneActivation;
}>;

type DocumentForDigest = Parameters<typeof computeAccessConfigDigest>[0];

/** Mirror `wal-document.ts` exactly: an empty block projects absent. */
function projectTemplateDocument(candidate: Record<string, unknown>): Record<string, unknown> {
  const doc = { ...candidate };
  const block = doc.row_policy_templates;
  if (!isRecord(block) || Object.keys(block).length === 0) delete doc.row_policy_templates;
  return doc;
}

/** Digest through the EXACT proof path the data-plane reader recomputes after commit. */
function digestProjected(candidate: Record<string, unknown>): { config: DocumentForDigest; raw: string; digest: string } {
  const raw = stringifySafe(projectTemplateDocument(candidate), { lineWidth: 0 });
  const config = parseAccessConfigText(raw);
  return { config, raw, digest: computeAccessConfigDigest(config) };
}

function templateBlockOf(candidate: Record<string, unknown>): Record<string, unknown> {
  const block = candidate.row_policy_templates;
  return isRecord(block) ? block : {};
}

/**
 * The typed WAL adapter for `admin/routes/row-policy.ts`.
 *
 * Ownership seam: the port BORROWS `writer` and `activate` — the wiring site
 * owns both lifecycles, so the lead connects the exact same writer/activation
 * port the Role write path uses. This port never opens files and never
 * claims startup reconciliation duties.
 */
export function createWalTemplateRowsPort(deps: WalTemplateRowsPortDeps): WalTemplateRowsPort {
  const { writer, activate } = deps;
  const db = writer.db;
  const operations = createOperationClaimWriter(writer);

  /** One consistent read of the CURRENT committed authority state. */
  const readBaseline = (): WalTemplateRowsBaseline | undefined => {
    return db.transaction((): WalTemplateRowsBaseline | undefined => {
      const migration = db.prepare("SELECT status FROM migration_state WHERE singleton = 1").pluck().get();
      if (migration !== "completed") return undefined;
      const authority = db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
        catalog_rev AS catalogRev, row_policy_template_rev AS templateRev FROM authority_metadata WHERE singleton = 1`)
        .get() as WalCommitBaseline | undefined;
      if (!authority || authority.policyRev === 0) return undefined;
      const revision = db.prepare(`SELECT policy_rev AS policyRev, access_config_digest AS accessConfigDigest,
        catalog_rev AS catalogRev, row_policy_template_rev AS rowPolicyTemplateRev,
        source_map_version AS sourceMapVersion, enabled_tables_digest AS enabledTablesDigest
        FROM policy_revisions WHERE policy_rev = ?`).get(authority.policyRev) as {
          policyRev: number; accessConfigDigest: string; catalogRev: number; rowPolicyTemplateRev: number;
          sourceMapVersion: string; enabledTablesDigest: string;
        } | undefined;
      if (!revision || revision.policyRev !== authority.policyRev ||
          revision.catalogRev !== authority.catalogRev || revision.rowPolicyTemplateRev !== authority.templateRev) {
        return undefined;
      }
      let document: Record<string, unknown>;
      try {
        document = readWalAccessDocument(db);
      } catch {
        return undefined;
      }
      const raw = stringifySafe(document, { lineWidth: 0 });
      const config = parseAccessConfigText(raw);
      if (computeAccessConfigDigest(config) !== revision.accessConfigDigest) return undefined;
      return {
        config: config as unknown as Record<string, unknown>,
        raw,
        version: `wal-${revision.policyRev}-${revision.accessConfigDigest}`,
        policyRev: revision.policyRev,
        expected: authority,
        deps: {
          catalogRev: revision.catalogRev,
          sourceMapVersion: revision.sourceMapVersion,
          enabledTablesDigest: revision.enabledTablesDigest,
          rowPolicyTemplateRev: revision.rowPolicyTemplateRev
        },
        accessConfigDigest: revision.accessConfigDigest
      };
    })();
  };

  const persist = async (input: WalTemplateRowsPersistInput): Promise<WalTemplateRowsPersistOutcome> => {
    if (!isRecord(input) ||
        typeof input.operationId !== "string" || input.operationId.length === 0 ||
        typeof input.actor !== "string" || input.actor.length === 0 ||
        typeof input.changeType !== "string" || typeof input.targetId !== "string" ||
        typeof input.candidateDigest !== "string" || typeof input.baselineVersion !== "string" ||
        !isRecord(input.before) || !isRecord(input.after)) {
      return { kind: "rejected", reason: "invalid_input" };
    }
    let afterDigest: string;
    try {
      afterDigest = digestProjected(input.after).digest;
    } catch {
      return { kind: "rejected", reason: "invalid_candidate_document" };
    }

    // Evidence bound into the idempotency claim: the operation kind + target,
    // the echoed preview digest, the validated baseline version and the exact
    // resulting document digest. An exact retry reproduces the SAME digest and
    // replays the durable receipt; anything else is a generic conflict.
    const requestDigest = sha256Hex(stableJson({
      kind: "row_policy_template_operation",
      changeType: input.changeType,
      targetId: input.targetId,
      candidateDigest: input.candidateDigest,
      baselineVersion: input.baselineVersion,
      accessConfigDigest: afterDigest
    }));

    // Replay arbitration comes BEFORE every baseline/version check: an exact
    // retry of a finished operation reports the durable receipt verbatim and
    // never re-runs validation or fresh-write freshness checks (Spec §4).
    if (db.prepare("SELECT 1 FROM idempotency_keys WHERE operation_id = ?").get(input.operationId)) {
      let claim;
      try {
        claim = await admitWalWrite(db, "wal-claim", () =>
          operations.claim({ operationId: input.operationId, actor: input.actor, requestDigest }));
      } catch {
        return { kind: "recovery_required", operationId: input.operationId };
      }
      switch (claim.status) {
        case "committed": {
          const receipt = claim.receipt as { policyRev?: unknown; runtimeAck?: unknown } | undefined;
          const committedRev = db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = ?")
            .pluck().get(claim.policyRev) as string | undefined;
          if (!committedRev || typeof receipt?.policyRev !== "number" || receipt.policyRev !== claim.policyRev ||
              typeof receipt.runtimeAck !== "boolean") {
            return { kind: "recovery_required", operationId: input.operationId };
          }
          return {
            kind: "replayed",
            operationId: input.operationId,
            policyRev: claim.policyRev,
            runtimeAck: receipt.runtimeAck,
            version: `wal-${claim.policyRev}-${committedRev}`
          };
        }
        case "claimed":
        case "in_progress":
          return { kind: "operation_in_progress" };
        case "not_committed":
          return { kind: "operation_not_committed" };
        case "recovery_required":
          return { kind: "recovery_required", operationId: input.operationId };
        case "conflict":
          return { kind: "operation_conflict" };
      }
    }

    let fresh: WalTemplateRowsBaseline | undefined;
    try {
      fresh = readBaseline();
      if (!fresh) return { kind: "authority_unavailable" };
      // Recheck the validated baseline under the writer's exact durable state;
      // a moved authority (even outside the publish window) can never commit.
      if (input.baselineVersion !== fresh.version || digestProjected(input.before).digest !== fresh.accessConfigDigest) {
        return { kind: "version_conflict" };
      }
    } catch {
      return { kind: "authority_unavailable" };
    }

    const currentRows = db.transaction(() => new Map(
      (db.prepare("SELECT template_id, name, object_version FROM row_policy_templates")
        .all() as Pick<TemplateRow, "template_id" | "name" | "object_version">[])
        .map((row) => [row.template_id, row] as const)
    ))();
    const beforeBlock = templateBlockOf(input.before);
    const afterBlock = templateBlockOf(input.after);
    const changes: WalTemplateChange[] = [];
    for (const templateId of Object.keys(afterBlock).sort()) {
      const definition = afterBlock[templateId];
      if (!isRecord(definition)) return { kind: "rejected", reason: "invalid_template_definition" };
      const beforeDefinition = beforeBlock[templateId];
      const current = currentRows.get(templateId);
      if (beforeDefinition === undefined) {
        if (current) return { kind: "version_conflict" };
        changes.push({ op: "upsert", templateId, name: templateId, expectVersion: null, spec: definition });
        continue;
      }
      if (stableJson(beforeDefinition) === stableJson(definition)) continue;
      if (!current) return { kind: "version_conflict" };
      changes.push({ op: "upsert", templateId, name: templateId, expectVersion: current.object_version, spec: definition });
    }
    for (const templateId of Object.keys(beforeBlock).sort()) {
      if (afterBlock[templateId] !== undefined) continue;
      const current = currentRows.get(templateId);
      if (!current) return { kind: "version_conflict" };
      changes.push({ op: "delete", templateId, expectVersion: current.object_version });
    }
    if (changes.length === 0) return { kind: "rejected", reason: "no_template_change" };

    const prepared = prepareWalTemplateRows(writer, {
      operationId: input.operationId,
      actor: input.actor,
      requestDigest,
      accessConfigDigest: afterDigest,
      expected: fresh.expected,
      deps: { ...fresh.deps, rowPolicyTemplateRev: fresh.expected.templateRev + 1 },
      templates: changes,
      changedRoleIds: input.changedRoleIds,
      changedAgentIds: input.changedAgentIds
    });
    if (prepared.status === "refused") {
      if (prepared.reason === "object_version_changed" || prepared.reason === "dependencies_changed") {
        return { kind: "version_conflict" };
      }
      return { kind: "rejected", reason: prepared.reason };
    }

    const result = await commitGuardedWalChange(writer, prepared.change, undefined, activate);
    if (result.status === "claim_refused") {
      switch (result.claim.status) {
        case "committed": {
          const receipt = result.claim.receipt as { policyRev?: unknown; runtimeAck?: unknown } | undefined;
          const committedRev = db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = ?")
            .pluck().get(result.claim.policyRev) as string | undefined;
          if (!committedRev || typeof receipt?.policyRev !== "number" || receipt.policyRev !== result.claim.policyRev ||
              typeof receipt.runtimeAck !== "boolean") {
            return { kind: "recovery_required" };
          }
          return {
            kind: "replayed",
            operationId: input.operationId,
            policyRev: result.claim.policyRev,
            runtimeAck: receipt.runtimeAck,
            version: `wal-${result.claim.policyRev}-${committedRev}`
          };
        }
        case "in_progress":
          return { kind: "operation_in_progress" };
        case "not_committed":
          return { kind: "operation_not_committed" };
        case "recovery_required":
          return { kind: "recovery_required", operationId: input.operationId };
        case "conflict":
        default:
          return { kind: "operation_conflict" };
      }
    }
    if (result.status === "not_committed") {
      if (result.reason === "RUNTIME_ACK_PENDING") return { kind: "runtime_confirmation_pending" };
      if (result.reason === "OBJECT_VERSION_CHANGED" || result.reason === "DEPENDENCIES_CHANGED") {
        return { kind: "version_conflict" };
      }
      return { kind: "not_committed", operationId: result.operationId, reason: result.reason };
    }
    if (result.status === "recovery_required") {
      return { kind: "recovery_required", operationId: result.operationId };
    }
    return {
      kind: "committed",
      operationId: result.receipt.operationId,
      policyRev: result.receipt.policyRev,
      runtimeAck: result.receipt.runtimeAck,
      version: `wal-${result.receipt.policyRev}-${afterDigest}`
    };
  };

  return {
    readWholeBaseline: async () => {
      try {
        return readBaseline();
      } catch {
        return undefined;
      }
    },
    persistTemplateOperation: persist
  };
}
