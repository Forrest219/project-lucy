/**
 * REQ-0377 — compile disclosure core.
 *
 * Server-managed per-role `compileDisclosure` records bind a role's explicit
 * `data_query_compile` grant to the exact source definition the administrator
 * confirmed (physical mapping, visible columns, direct SUM measures, normalized
 * disclosable row predicate). Records store only a SHA-256 definition digest,
 * never credentials or raw predicate constants.
 *
 * Implements:
 *   - canonical, stable UTF-8 JSON + SHA-256 definition digest
 *   - row-policy disclosure eligibility (full row OR one visible column = one
 *     approved static scalar; everything else is `compile_unsupported`)
 *   - per-source confirmation / invalidation / revocation with monotonic
 *     `grantRevision`
 *   - digest matching against the CURRENT effective definition and row scope
 *     (fail closed to `compile_stale`; never silently narrow back)
 */
import { createHash } from "node:crypto";
import type { ResolvedRowPolicyPredicate, RowGrant } from "../proxy/row-policy.js";
import type {
  CompileEvidenceKind,
  CompilePartitionKeyEvidence
} from "../object-types-sidecar.js";

// ─── Canonical stable JSON ───────────────────────────────────────────────────

type JsonScalar = string | number | boolean | null;
type JsonValue = JsonScalar | JsonValue[] | { [key: string]: JsonValue };

/**
 * Normalize a number by its field type. Finite safe integers keep their exact
 * value; `-0` folds to `0`; non-finite values are rejected by callers before
 * hashing so a corrupt definition can never produce a stable digest.
 */
export function normalizeCompileNumber(value: number): number {
  if (!Number.isFinite(value)) throw new Error("non-finite number in compile definition");
  if (Object.is(value, -0)) return 0;
  return value;
}

/** Stable UTF-8 canonical JSON (sorted object keys; caller sorts unordered sets). */
export function canonicalCompileJson(value: unknown): string {
  const visit = (input: unknown): JsonValue => {
    if (input === null) return null;
    if (typeof input === "string" || typeof input === "boolean") return input;
    if (typeof input === "number") {
      const normalized = normalizeCompileNumber(input);
      if (!Number.isFinite(normalized)) throw new Error("non-finite number in compile definition");
      return normalized;
    }
    if (Array.isArray(input)) return input.map(visit);
    if (typeof input === "object") {
      const record = input as Record<string, unknown>;
      const out: Record<string, JsonValue> = {};
      for (const key of Object.keys(record).sort()) {
        const item = record[key];
        if (item === undefined) continue;
        out[key] = visit(item);
      }
      return out;
    }
    throw new Error(`unsupported value in compile definition: ${typeof input}`);
  };
  return JSON.stringify(visit(value));
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// ─── Definition digest ───────────────────────────────────────────────────────

export interface CompileDefinitionColumn {
  name: string;
  type: string;
  /** Whether the column is visible to the compiling identity. */
  visible: boolean;
}

export type CompileMeasureAggregation = "SUM";

export interface CompileDefinitionMeasure {
  /** Semantic measure name (e.g. `amount_sum`). */
  name: string;
  /** Direct physical column the SUM aggregates. */
  column: string;
  aggregation: CompileMeasureAggregation;
  /** Partition semantics tied to this measure/source (optional). */
  partitionSemantics?: string | null;
}

export type CompileDisclosableRowPredicate =
  | { kind: "full_row" }
  | {
      kind: "column_eq";
      column: string;
      valueType: "string" | "number" | "boolean";
      value: string | number | boolean;
    };

export interface CompileDefinitionSnapshot {
  engine: "doris" | "mysql";
  /** Immutable target instance identifier. */
  instanceId: string;
  /** Physical catalog for Doris; null for MySQL 8.4 (two-part target). */
  catalog: string | null;
  database: string;
  table: string;
  tableType: string;
  evidenceKind: CompileEvidenceKind;
  columns: readonly CompileDefinitionColumn[];
  measures: readonly CompileDefinitionMeasure[];
  partitionKeys?: readonly CompilePartitionKeyEvidence[];
  rowPredicate: CompileDisclosableRowPredicate;
}

function normalizeRowPredicateForDigest(predicate: CompileDisclosableRowPredicate): JsonValue {
  if (predicate.kind === "full_row") return { kind: "full_row" };
  const value = predicate.valueType === "number"
    ? normalizeCompileNumber(predicate.value as number)
    : predicate.value;
  return {
    kind: "column_eq",
    column: predicate.column,
    valueType: predicate.valueType,
    value
  };
}

/**
 * Canonical definition digest (Spec §65).
 *
 * Includes engine + target instance, catalog/physical db.table, table type and
 * evidence kind, visible column set & types, direct SUM measure definitions and
 * partition semantics, and the normalized disclosable row predicate.
 * Excludes descriptions, sync timestamps, global publish sequence and no-op
 * refresh counters. Unordered sets (columns/measures/partition keys) are
 * sorted so insertion order never changes the digest.
 */
export function computeCompileDefinitionDigest(input: CompileDefinitionSnapshot): string {
  const columns = [...input.columns]
    .map((column) => ({
      name: column.name,
      type: column.type,
      visible: column.visible === true
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type));
  const measures = [...input.measures]
    .map((measure) => ({
      name: measure.name,
      column: measure.column,
      aggregation: measure.aggregation,
      partitionSemantics: measure.partitionSemantics ?? null
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.column.localeCompare(b.column));
  const partitionKeys = [...(input.partitionKeys ?? [])]
    .map((key) => ({
      name: key.name,
      type: key.type,
      position: normalizeCompileNumber(key.position),
      dateFormatProof: key.dateFormatProof
    }))
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  const payload: JsonValue = {
    version: 1,
    engine: input.engine,
    instanceId: input.instanceId,
    catalog: input.catalog,
    database: input.database,
    table: input.table,
    tableType: input.tableType,
    evidenceKind: input.evidenceKind,
    columns,
    measures,
    partitionKeys,
    rowPredicate: normalizeRowPredicateForDigest(input.rowPredicate)
  };
  return sha256Hex(canonicalCompileJson(payload));
}

// ─── Row-policy disclosure eligibility ───────────────────────────────────────

export interface CompileRowDisclosurePolicy {
  /** Columns visible to the compiling identity (exact published identifiers). */
  visibleColumns: readonly string[];
  /** Whether this static scalar constant is approved for disclosure. */
  isConstantDisclosable?: (column: string, value: string | number | boolean) => boolean;
  /** Personal Agent constraints applied on this source, if any. */
  personalConstraints?: readonly ResolvedRowPolicyPredicate[];
  /**
   * Personal constraint constants are private by default. Even when an owner
   * explicitly approves them, each predicate must still pass the single visible
   * column + approved constant check below.
   */
  allowPersonalConstraintConstants?: boolean;
  /** Optional canonical source name; when given, every predicate must match it. */
  sourceName?: string;
}

export type CompileRowDisclosureResult =
  | { ok: true; predicate: CompileDisclosableRowPredicate }
  | { ok: false; reason: "compile_unsupported"; detail: string };

function normalizeSourceName(value: string): string {
  return value.trim().toLowerCase();
}

function evaluateSinglePredicate(
  predicate: ResolvedRowPolicyPredicate,
  policy: CompileRowDisclosurePolicy,
  visible: ReadonlySet<string>
): CompileRowDisclosureResult {
  if (policy.sourceName !== undefined) {
    const expectedSource = normalizeSourceName(policy.sourceName);
    if (normalizeSourceName(predicate.sourceName) !== expectedSource) {
      return { ok: false, reason: "compile_unsupported", detail: "row_predicate_source_mismatch" };
    }
  }
  if (predicate.op !== "eq") {
    return { ok: false, reason: "compile_unsupported", detail: "row_predicate_operator_unsupported" };
  }
  if (typeof predicate.field !== "string" || !predicate.field.trim()) {
    return { ok: false, reason: "compile_unsupported", detail: "row_predicate_field_missing" };
  }
  if (!visible.has(predicate.field)) {
    return { ok: false, reason: "compile_unsupported", detail: "row_predicate_column_not_visible" };
  }
  const raw = predicate.value;
  if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
    return { ok: false, reason: "compile_unsupported", detail: "row_predicate_value_not_scalar" };
  }
  let value: string | number | boolean;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return { ok: false, reason: "compile_unsupported", detail: "row_predicate_value_non_finite" };
    }
    value = normalizeCompileNumber(raw);
  } else {
    value = raw;
  }
  if (!policy.isConstantDisclosable || !policy.isConstantDisclosable(predicate.field, value)) {
    return { ok: false, reason: "compile_unsupported", detail: "row_predicate_constant_not_approved" };
  }
  const valueType = typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "string";
  return {
    ok: true,
    predicate: {
      kind: "column_eq",
      column: predicate.field,
      valueType,
      value
    }
  };
}

/**
 * Evaluate whether the CURRENT effective row scope for one source is disclosable.
 *
 * `finalRows` is the existing `finalRowsBySource` grant: OR across every
 * effective capability on that source, AND personal constraints. It is never
 * recomputed from compile roles only. Missing evidence is NOT assumed full row.
 */
export function evaluateCompileRowDisclosure(
  finalRows: RowGrant | undefined,
  policy: CompileRowDisclosurePolicy
): CompileRowDisclosureResult {
  const visible = new Set(policy.visibleColumns);
  const personal = policy.personalConstraints ?? [];
  if (personal.length > 0) {
    if (!policy.allowPersonalConstraintConstants) {
      return { ok: false, reason: "compile_unsupported", detail: "personal_constraint_private_values" };
    }
    for (const constraint of personal) {
      const evaluated = evaluateSinglePredicate(constraint, policy, visible);
      if (!evaluated.ok) return evaluated;
    }
  }
  if (finalRows === undefined) {
    // No trustworthy row-scope record → never assume full row.
    return { ok: false, reason: "compile_unsupported", detail: "row_scope_missing" };
  }
  if (finalRows.kind === "all") {
    if (personal.length > 0) {
      return { ok: false, reason: "compile_unsupported", detail: "row_scope_inconsistent" };
    }
    return { ok: true, predicate: { kind: "full_row" } };
  }
  const arms = finalRows.orArms ?? [];
  if (arms.length === 0) {
    return { ok: false, reason: "compile_unsupported", detail: "row_predicate_empty" };
  }
  if (arms.length > 1) {
    return { ok: false, reason: "compile_unsupported", detail: "complex_disjunction" };
  }
  const arm = arms[0] ?? [];
  if (arm.length === 0) {
    return { ok: false, reason: "compile_unsupported", detail: "row_predicate_empty" };
  }
  if (arm.length > 1) {
    return { ok: false, reason: "compile_unsupported", detail: "multiple_predicates_unsupported" };
  }
  return evaluateSinglePredicate(arm[0]!, policy, visible);
}

// ─── Persisted compileDisclosure records ─────────────────────────────────────

export interface CompileDisclosureSourceRecord {
  connectionId: string;
  sourceName: string;
  /** Monotonic per-source grant revision. */
  grantRevision: number;
  /** SHA-256 hex of the confirmed canonical source definition. */
  definitionDigest: string;
  /** ISO timestamp of the server-side confirmation. */
  confirmedAt: string;
  /** Present once the source definition substantially changed. */
  invalidatedAt?: string;
  invalidationReason?: string;
  invalidatedDigest?: string;
}

export interface CompileDisclosure {
  roleId: string;
  /** Keyed by `compileSourceKey(connectionId, sourceName)`. */
  sources: Record<string, CompileDisclosureSourceRecord>;
}

export function compileSourceKey(connectionId: string, sourceName: string): string {
  return `${connectionId.trim()}::${sourceName.trim()}`;
}

export function createCompileDisclosure(roleId: string): CompileDisclosure {
  return { roleId, sources: {} };
}

export function getCompileDisclosureRecord(
  disclosure: CompileDisclosure | undefined | null,
  connectionId: string,
  sourceName: string
): CompileDisclosureSourceRecord | undefined {
  if (!disclosure) return undefined;
  return disclosure.sources[compileSourceKey(connectionId, sourceName)];
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export interface ConfirmCompileSourceInput {
  roleId: string;
  connectionId: string;
  sourceName: string;
  definitionDigest: string;
  confirmedAt: string;
  grantRevision?: number;
}

/**
 * Server-only helper to (re)confirm one source. Clears any prior invalidation
 * and advances the monotonic `grantRevision`. Callers persist the returned
 * object on the Role in the same controlled write transaction as `allow.tools`.
 */
export function confirmCompileDisclosureSource(
  disclosure: CompileDisclosure | undefined,
  input: ConfirmCompileSourceInput
): CompileDisclosure {
  if (!Number.isInteger(input.grantRevision ?? 1) || (input.grantRevision ?? 1) < 1) {
    throw new Error("grantRevision must be a positive integer");
  }
  if (!SHA256_HEX_RE.test(input.definitionDigest)) {
    throw new Error("definitionDigest must be a SHA-256 hex digest");
  }
  if (!Number.isFinite(Date.parse(input.confirmedAt))) {
    throw new Error("confirmedAt must be an ISO timestamp");
  }
  const base = disclosure && disclosure.roleId === input.roleId
    ? disclosure
    : createCompileDisclosure(input.roleId);
  const key = compileSourceKey(input.connectionId, input.sourceName);
  const previous = base.sources[key];
  const nextRevision = input.grantRevision ?? (previous ? previous.grantRevision + 1 : 1);
  const nextRecord: CompileDisclosureSourceRecord = {
    connectionId: input.connectionId.trim(),
    sourceName: input.sourceName.trim(),
    grantRevision: nextRevision,
    definitionDigest: input.definitionDigest,
    confirmedAt: input.confirmedAt
  };
  return {
    roleId: input.roleId,
    sources: { ...base.sources, [key]: nextRecord }
  };
}

export interface InvalidateCompileSourceInput {
  connectionId: string;
  sourceName: string;
  reason: string;
  /** Digest of the current (changed) definition. Never a plaintext constant. */
  invalidatedDigest?: string;
  at: string;
}

/**
 * Record a substantial source change so restoring the old definition later
 * STILL requires an explicit re-confirmation (the invalidation fact is not
 * cleared by digest equality alone).
 */
export function invalidateCompileDisclosureSource(
  disclosure: CompileDisclosure,
  input: InvalidateCompileSourceInput
): CompileDisclosure {
  const key = compileSourceKey(input.connectionId, input.sourceName);
  const previous = disclosure.sources[key];
  if (!previous) return disclosure;
  const nextRecord: CompileDisclosureSourceRecord = {
    ...previous,
    grantRevision: previous.grantRevision + 1,
    invalidatedAt: input.at,
    invalidationReason: input.reason,
    ...(input.invalidatedDigest ? { invalidatedDigest: input.invalidatedDigest } : {})
  };
  return { ...disclosure, sources: { ...disclosure.sources, [key]: nextRecord } };
}

/** Revocation deletes the binding; later definitions can never resurrect it. */
export function revokeCompileDisclosureSource(
  disclosure: CompileDisclosure,
  connectionId: string,
  sourceName: string
): CompileDisclosure {
  const key = compileSourceKey(connectionId, sourceName);
  if (!(key in disclosure.sources)) return disclosure;
  const sources = { ...disclosure.sources };
  delete sources[key];
  return { ...disclosure, sources };
}

export type CompileDisclosureBindingEvaluation =
  | { ok: true; status: "valid"; record: CompileDisclosureSourceRecord }
  | { ok: false; reason: "compile_stale"; detail: string };

/**
 * Match a persisted confirmation against the CURRENT effective definition
 * digest. Any mismatch, missing record, or recorded invalidation fails closed
 * as `compile_stale` — the caller must never silently narrow the row scope
 * back to the previously confirmed predicate.
 */
export function evaluateCompileDisclosureBinding(input: {
  record: CompileDisclosureSourceRecord | undefined | null;
  currentDigest: string;
}): CompileDisclosureBindingEvaluation {
  const record = input.record;
  if (!record) {
    return { ok: false, reason: "compile_stale", detail: "missing_confirmation" };
  }
  if (record.invalidatedAt) {
    return { ok: false, reason: "compile_stale", detail: "confirmation_invalidated" };
  }
  if (record.definitionDigest !== input.currentDigest) {
    return { ok: false, reason: "compile_stale", detail: "definition_mismatch" };
  }
  return { ok: true, status: "valid", record };
}

export type CompileSourceDefinitionBase = Omit<CompileDefinitionSnapshot, "rowPredicate">;

export type CompileSourceDisclosureEvaluation =
  | {
      ok: true;
      definitionDigest: string;
      rowPredicate: CompileDisclosableRowPredicate;
      record: CompileDisclosureSourceRecord;
    }
  | { ok: false; reason: "compile_unsupported" | "compile_stale"; detail: string };

/**
 * End-to-end source disclosure check: evaluate the CURRENT effective row scope
 * (from `finalRowsBySource`), compute the current definition digest, then match
 * the persisted confirmation. If another effective capability widens the row
 * scope (e.g. East → full row), the digest mismatches and the call fails closed
 * as `compile_stale`; it never narrows back to the old predicate.
 */
export function evaluateCompileSourceDisclosure(input: {
  finalRows: RowGrant | undefined;
  rowPolicy: CompileRowDisclosurePolicy;
  definition: CompileSourceDefinitionBase;
  record: CompileDisclosureSourceRecord | undefined | null;
}): CompileSourceDisclosureEvaluation {
  const rowDisclosure = evaluateCompileRowDisclosure(input.finalRows, input.rowPolicy);
  if (!rowDisclosure.ok) {
    return { ok: false, reason: "compile_unsupported", detail: rowDisclosure.detail };
  }
  const definitionDigest = computeCompileDefinitionDigest({
    ...input.definition,
    rowPredicate: rowDisclosure.predicate
  });
  const binding = evaluateCompileDisclosureBinding({
    record: input.record,
    currentDigest: definitionDigest
  });
  if (!binding.ok) {
    return { ok: false, reason: binding.reason, detail: binding.detail };
  }
  return {
    ok: true,
    definitionDigest,
    rowPredicate: rowDisclosure.predicate,
    record: binding.record
  };
}
