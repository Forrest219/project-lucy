/**
 * AC-P1 Row Policy — compile-time binding + FinalRows helpers (Spec 99).
 * Gate B approved 2026-08-09.
 */
import { createHash } from "node:crypto";
import {
  loadSourceFieldCatalogWithProvenance,
  normalizeRef,
  type RowPolicyCatalogPhase,
  type RowPolicyAdapterCapabilities,
  type RowPolicyCatalogStage,
  type RowPolicyCatalogStatus,
  type SourceFieldCatalog
} from "./row-policy-catalog.js";
import { closeCompileSlice, resumeCompileSlice, yieldToEventLoop } from "../admin/yield-slices.js";
import {
  compileFilterTreeToSql,
  isCanonicalFilterTree,
  resolveRlsAnalyticalFlags,
  sqlLiteralForDialect,
  type CanonicalFilterNode,
  type CanonicalFilterTree,
  type NormalizedSqlDialect,
  type RlsAnalyticalFlags
} from "./scoped-sql-literal.js";
import { validateScopedMeasureExprs } from "./scoped-expr-guard.js";
import { validateAndNormalizeScopedFilters } from "./scoped-filter-guard.js";

/**
 * The field-catalog concern (Schema Manifest loading, overlay proving, catalog
 * provenance) lives in `row-policy-catalog.ts` since Lucy v0.25. The names below
 * are re-exported so every existing import path keeps working.
 */
export {
  addProvenOverlayFields,
  createRowPolicyCatalogPhase,
  isProvenRowLevelExpr,
  loadPhysicalColumnsFromSchema,
  loadSourceFieldCatalog,
  loadSourceFieldCatalogWithProvenance,
  resetRowPolicyCatalogCacheForTests,
  resolveManifestFilePath,
  type OverlayField,
  type RowPolicyAdapterCapabilities,
  type RowPolicyCatalogPhase,
  type ResolvedManifestFile,
  type RowPolicyCatalogResult,
  type RowPolicyCatalogStage,
  type RowPolicyCatalogStatus,
  type RowPolicyTableIdentity,
  type SourceFieldCatalog
} from "./row-policy-catalog.js";

import {
  canonicalizeRowPolicyV2,
  validateRowPolicyV2Limits,
  type RowPolicyV2Group
} from "./row-policy-sql.js";

export type RowPolicyOp = "eq" | "in" | "not_in";

export interface RowPolicyPredicateInput {
  field: string;
  op: RowPolicyOp;
  value?: string | number | boolean;
  values?: Array<string | number | boolean>;
}

export interface ResolvedRowPolicyPredicate {
  field: string;
  sourceName: string;
  op: RowPolicyOp;
  value?: string | number | boolean;
  values?: Array<string | number | boolean>;
}

/** TRUE grant (row_access: all) or scoped ForcedPredicateAST (OR of AND groups). */
export type RowGrant =
  | { kind: "all" }
  | {
      kind: "scoped";
      digest: string;
      /** Flattened predicates (debug / legacy digest input). */
      predicates: ResolvedRowPolicyPredicate[];
      /** OR arms: each arm is one AND group. */
      orArms: ResolvedRowPolicyPredicate[][];
      /**
       * REQ-0172 SC-01 — single-arm legacy bucket map keyed by {@link rowGrantSourceScopeKey}.
       * Present for single-group grants for backward compatibility.
       */
      bySource?: ReadonlyMap<string, ResolvedRowPolicyPredicate[]>;
      /**
       * REQ-0273 — grouped OR-of-AND arms per canonical source, keyed by {@link rowGrantSourceScopeKey}.
       * Preserves group boundaries without flattening across OR arms.
       */
      bySourceArms?: ReadonlyMap<string, ResolvedRowPolicyPredicate[][]>;
      /** Policy schema version (1 = legacy single AND group, 2 = OR-of-AND with not_in). */
      version?: 1 | 2;
    };

export interface ForcedFiltersPayload {
  /** OR of Role grants; each inner list is AND (single Role row_policy). */
  or: Array<{ and: Array<{ field: string; op: RowPolicyOp; value?: string | number | boolean; values?: Array<string | number | boolean> }> }>;
  /** REQ-0137 Mode B: per-source forced payloads when 2 protected sources are joined. */
  perSourcePayloads?: ForcedFiltersPayload[];
}

const UNSAFE_FIELD = /[()'"`;\\]|--|\/\*|\*\/|\bor\b|\band\b|\bunion\b|\bselect\b/i;
const SAFE_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SAFE_QUALIFIED = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;

function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

/**
 * R5 §3.5 — the attribution layer on top of the existing machine reason codes.
 *
 * The reason codes (`row_policy_field_unresolved:*`) stay exactly as they are; the
 * attribution adds the four-tuple (connection / schema / table / field), the failure
 * stage, and the three-way split between 「字段不存在」, 「清单不可用」 and
 * 「目录能力未知」.
 */
export type RowPolicyFieldAttributionCode =
  | "row_policy_field_unknown"
  | "row_policy_catalog_unavailable"
  | "row_policy_catalog_capability_unknown"
  | "row_policy_field_unresolved";

export interface RowPolicyFieldAttribution {
  code: RowPolicyFieldAttributionCode;
  /** Compile stage of the failure. */
  stage: "row_grant";
  /** Catalog stage, when the failure is a catalog failure. */
  catalogStage?: RowPolicyCatalogStage;
  connectionId: string;
  schema: string;
  sourceName: string;
  field: string;
  /** The machine reason code this attribution was derived from. */
  reason: string;
}

/** Context the binder needs to attribute a failure (the four-tuple + catalog provenance). */
export interface RowPolicyBindingContext {
  connectionId?: string;
  schema?: string;
  catalogStatus?: RowPolicyCatalogStatus;
  catalogStage?: RowPolicyCatalogStage;
}

function attributeBindingFailure(
  reason: string,
  rawField: string,
  sourceName: string,
  context?: RowPolicyBindingContext
): RowPolicyFieldAttribution | undefined {
  // Without a context the caller cannot be attributed (e.g. the Agent-constraint
  // binder, which is outside the row-policy path). The machine reason still stands.
  if (!context) return undefined;
  const base = {
    stage: "row_grant" as const,
    connectionId: context.connectionId ?? "",
    schema: context.schema ?? "",
    sourceName,
    field: rawField.trim(),
    reason
  };
  const catalogDriven =
    reason === "row_policy_field_unresolved:no_catalog" ||
    reason === "row_policy_field_unresolved:unknown";
  if (!catalogDriven) {
    // empty / unsafe / shape / cross_source / measure keep their own codes.
    return { code: "row_policy_field_unresolved", ...base };
  }
  if (context.catalogStatus === "catalog_capability_unknown") {
    return { code: "row_policy_catalog_capability_unknown", ...base };
  }
  if (context.catalogStatus === "manifest_unavailable") {
    return { code: "row_policy_catalog_unavailable", catalogStage: context.catalogStage, ...base };
  }
  if (context.catalogStatus === "loaded") {
    // Only a reliably loaded catalog may claim 「字段不存在」.
    return { code: "row_policy_field_unknown", ...base };
  }
  return { code: "row_policy_field_unresolved", ...base };
}

/**
 * Spec 99 §3.2 — bind field to row-level catalog; measures → unresolved.
 *
 * The failure branch now carries the R5 attribution next to the unchanged machine
 * reason code. The attribution never widens a binding: an unbound field stays
 * unbound and the request stays denied.
 */
export function bindRowPolicyField(
  rawField: string,
  sourceName: string,
  catalog: SourceFieldCatalog | null,
  context?: RowPolicyBindingContext
):
  | { ok: true; field: string; sourceName: string }
  | { ok: false; reason: string; attribution?: RowPolicyFieldAttribution } {
  const fail = (reason: string) => ({
    ok: false as const,
    reason,
    attribution: attributeBindingFailure(reason, rawField, sourceName, context)
  });
  const trimmed = rawField.trim();
  if (!trimmed) return fail("row_policy_field_unresolved:empty");
  if (UNSAFE_FIELD.test(trimmed)) return fail("row_policy_field_unresolved:unsafe");
  if (!SAFE_IDENT.test(trimmed) && !SAFE_QUALIFIED.test(trimmed)) {
    return fail("row_policy_field_unresolved:shape");
  }

  let fieldName = trimmed;
  let qualifiedSource: string | undefined;
  if (SAFE_QUALIFIED.test(trimmed)) {
    const [src, field] = trimmed.split(".");
    qualifiedSource = src;
    fieldName = field;
    if (normalizeRef(qualifiedSource) !== normalizeRef(sourceName)) {
      return fail("row_policy_field_unresolved:cross_source");
    }
  }

  if (!catalog) return fail("row_policy_field_unresolved:no_catalog");

  const normField = normalizeRef(fieldName);
  if (catalog.measures.has(normField)) {
    return fail("row_policy_field_unresolved:measure");
  }
  if (!catalog.columns.has(normField)) {
    return fail("row_policy_field_unresolved:unknown");
  }

  return {
    ok: true,
    field: fieldName,
    sourceName
  };
}

export type RowPolicyColumnTypeFamily = "string" | "number" | "boolean" | "unsupported" | "unknown";

const STRING_COLUMN_TYPES = new Set([
  "string", "varchar", "char", "character", "character varying", "text",
  "tinytext", "mediumtext", "longtext", "nvarchar", "nchar", "clob",
  "enum", "set", "uuid", "citext",
  "date", "datetime", "timestamp", "timestamp without time zone",
  "timestamp with time zone", "timestamptz", "time"
]);

const NUMBER_COLUMN_TYPES = new Set([
  "number", "numeric", "decimal", "dec", "fixed",
  "int", "integer", "bigint", "smallint", "tinyint", "mediumint",
  "int2", "int4", "int8", "uint8", "uint16", "uint32", "uint64",
  "float", "float4", "float8", "double", "double precision", "real",
  "serial", "bigserial"
]);

const BOOLEAN_COLUMN_TYPES = new Set(["boolean", "bool"]);

const UNSUPPORTED_COLUMN_TYPES = new Set([
  "json", "jsonb", "array", "map", "struct", "uniontype",
  "binary", "varbinary", "blob", "tinyblob", "mediumblob", "longblob", "bytea",
  "geometry", "point", "linestring", "polygon"
]);

/**
 * REQ-0273 §2 — classify a schema column type string into a scalar comparison
 * family. Unknown / complex / binary types never silently match a literal.
 */
export function classifyRowPolicyColumnType(rawType: string): RowPolicyColumnTypeFamily {
  const normalized = rawType
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/\b(unsigned|signed|zerofill|not\s+null|null)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return "unknown";
  if (STRING_COLUMN_TYPES.has(normalized)) return "string";
  if (NUMBER_COLUMN_TYPES.has(normalized)) return "number";
  if (BOOLEAN_COLUMN_TYPES.has(normalized)) return "boolean";
  if (UNSUPPORTED_COLUMN_TYPES.has(normalized)) return "unsupported";
  return "unknown";
}

/**
 * REQ-0273 §2 — verify predicate literal scalar type(s) against authoritative
 * column type metadata when declared in the Schema Manifest / overlay.
 * Never echoes policy literal values in the returned failure reason.
 */
export function validatePredicateAgainstColumnType(
  pred: RowPolicyPredicateInput,
  fieldName: string,
  catalog: SourceFieldCatalog | null
): { ok: true } | { ok: false; reason: "row_policy_type_mismatch" } {
  const rawType = catalog?.columnTypes?.get(normalizeRef(fieldName));
  if (!rawType) return { ok: true };
  const family = classifyRowPolicyColumnType(rawType);
  if (family === "unsupported" || family === "unknown") {
    return { ok: false, reason: "row_policy_type_mismatch" };
  }
  const values = pred.op === "eq"
    ? (pred.value === undefined ? [] : [pred.value])
    : (pred.values ?? []);
  for (const val of values) {
    if (typeof val !== family) {
      return { ok: false, reason: "row_policy_type_mismatch" };
    }
  }
  return { ok: true };
}

/**
 * R5 — human/machine readable rendering of the attribution, appended to the
 * failure reason so the four-tuple travels with the error.
 */
export function formatRowPolicyAttribution(attribution: RowPolicyFieldAttribution): string {
  const parts = [
    `code=${attribution.code}`,
    `connection=${attribution.connectionId}`,
    `schema=${attribution.schema}`,
    `source=${attribution.sourceName}`,
    `field=${attribution.field}`
  ];
  if (attribution.catalogStage) {
    parts.splice(1, 0, `catalog_stage=${attribution.catalogStage}`);
  }
  return parts.join(";");
}

function parseSinglePredicate(
  item: unknown,
  options: { allowNotIn: boolean; requireHomogeneousList: boolean }
): { ok: true; predicate: RowPolicyPredicateInput } | { ok: false; reason: string } {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return { ok: false, reason: "row_policy_predicate_invalid" };
  }
  const pred = item as Record<string, unknown>;
  for (const key of Object.keys(pred)) {
    if (key !== "field" && key !== "op" && key !== "value" && key !== "values") {
      return { ok: false, reason: "row_policy_invalid_key" };
    }
  }
  if (typeof pred.field !== "string") return { ok: false, reason: "row_policy_field_unresolved:empty" };
  const allowedOps = options.allowNotIn ? ["eq", "in", "not_in"] : ["eq", "in"];
  if (typeof pred.op !== "string" || !allowedOps.includes(pred.op)) {
    return { ok: false, reason: "row_policy_op_forbidden" };
  }
  // Spec §3.1: forbid supplying both `value` and `values`.
  if (pred.value !== undefined && pred.values !== undefined) {
    return { ok: false, reason: "row_policy_predicate_invalid" };
  }
  if (pred.op === "eq") {
    if (!isScalar(pred.value) || (options.allowNotIn && typeof pred.value === "number" && !Number.isFinite(pred.value))) {
      return { ok: false, reason: "row_policy_value_invalid" };
    }
    return { ok: true, predicate: { field: pred.field, op: "eq", value: pred.value } };
  }
  const values = Array.isArray(pred.values)
    ? pred.values
    : !options.allowNotIn && Array.isArray(pred.value)
      ? pred.value
      : undefined;
  if (!values || values.length === 0 || values.some((v) => !isScalar(v) || (options.allowNotIn && typeof v === "number" && !Number.isFinite(v)))) {
    return { ok: false, reason: "row_policy_values_invalid" };
  }
  if (options.requireHomogeneousList) {
    const firstType = typeof values[0];
    if (values.some((v) => typeof v !== firstType)) {
      return { ok: false, reason: "row_policy_type_mismatch" };
    }
  }
  return {
    ok: true,
    predicate: {
      field: pred.field,
      op: pred.op as RowPolicyOp,
      values: values as Array<string | number | boolean>
    }
  };
}

export function parseRowPolicyShape(
  raw: unknown,
  options?: { allowV2?: boolean }
):
  | { ok: true; version: 1 | 2; predicates: RowPolicyPredicateInput[]; groups: RowPolicyPredicateInput[][] }
  | { ok: false; reason: string } {
  const allowV2 = options?.allowV2 ?? true;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "row_policy_invalid" };
  }
  const record = raw as Record<string, unknown>;
  const keys = Object.keys(record);

  // Persisted `sql_condition` is always forbidden (fail-closed per SC-17).
  if (Object.prototype.hasOwnProperty.call(record, "sql_condition")) {
    return { ok: false, reason: "row_policy_invalid_key" };
  }

  const hasV2Keys =
    Object.prototype.hasOwnProperty.call(record, "version") ||
    Object.prototype.hasOwnProperty.call(record, "any_of");

  if (hasV2Keys) {
    if (!allowV2) {
      return { ok: false, reason: "row_policy_invalid_key" };
    }
    // Mutually exclusive with legacy `predicates`.
    if (Object.prototype.hasOwnProperty.call(record, "predicates")) {
      return { ok: false, reason: "row_policy_invalid_key" };
    }
    for (const key of keys) {
      if (key !== "version" && key !== "any_of") {
        return { ok: false, reason: "row_policy_invalid_key" };
      }
    }
    if (record.version !== 2) {
      return { ok: false, reason: "row_policy_version_unsupported" };
    }
    if (!Array.isArray(record.any_of) || record.any_of.length === 0) {
      return { ok: false, reason: "row_policy_predicates_required" };
    }
    const groups: RowPolicyV2Group[] = [];
    for (const rawGroup of record.any_of) {
      if (!rawGroup || typeof rawGroup !== "object" || Array.isArray(rawGroup)) {
        return { ok: false, reason: "row_policy_predicate_invalid" };
      }
      const groupObj = rawGroup as Record<string, unknown>;
      for (const gk of Object.keys(groupObj)) {
        if (gk !== "all_of") return { ok: false, reason: "row_policy_invalid_key" };
      }
      if (!Array.isArray(groupObj.all_of) || groupObj.all_of.length === 0) {
        return { ok: false, reason: "row_policy_predicates_required" };
      }
      const allOf: RowPolicyPredicateInput[] = [];
      for (const item of groupObj.all_of) {
        const parsedPred = parseSinglePredicate(item, { allowNotIn: true, requireHomogeneousList: true });
        if (!parsedPred.ok) return parsedPred;
        allOf.push(parsedPred.predicate);
      }
      groups.push({ all_of: allOf });
    }
    const limitErr = validateRowPolicyV2Limits(groups);
    if (limitErr) return { ok: false, reason: limitErr.reason };
    const canonical = canonicalizeRowPolicyV2({ version: 2, any_of: groups });
    const groupArrays = canonical.any_of.map((g) => g.all_of);
    return {
      ok: true,
      version: 2,
      predicates: groupArrays.flat(),
      groups: groupArrays
    };
  }

  for (const key of keys) {
    if (key !== "predicates") return { ok: false, reason: "row_policy_invalid_key" };
  }
  if (!Array.isArray(record.predicates) || record.predicates.length === 0) {
    return { ok: false, reason: "row_policy_predicates_required" };
  }
  const predicates: RowPolicyPredicateInput[] = [];
  for (const item of record.predicates) {
    const parsedPred = parseSinglePredicate(item, { allowNotIn: false, requireHomogeneousList: false });
    if (!parsedPred.ok) return parsedPred;
    predicates.push(parsedPred.predicate);
  }
  return { ok: true, version: 1, predicates, groups: [predicates] };
}

export function rowGrantDigest(predicates: ResolvedRowPolicyPredicate[]): string {
  const normalized = predicates
    .map((p) => ({
      field: normalizeRef(p.field),
      sourceName: normalizeRef(p.sourceName),
      op: p.op,
      value: p.value,
      values: p.values ? [...p.values].map((v) => (typeof v === "string" ? normalizeRef(String(v)) : v)).sort() : undefined
    }))
    .sort((a, b) => `${a.sourceName}.${a.field}`.localeCompare(`${b.sourceName}.${b.field}`) || a.op.localeCompare(b.op));
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex").slice(0, 16);
}

/**
 * REQ-0273 — Group-aware digest that distinguishes AND vs OR boundaries and operators.
 * For single-arm legacy eq/in grants, delegates to {@link rowGrantDigest} to preserve
 * existing digest stability.
 */
export function rowGrantArmsDigest(orArms: ResolvedRowPolicyPredicate[][]): string {
  const hasV2Feature =
    orArms.length > 1 ||
    orArms.some((arm) => arm.some((p) => p.op === "not_in"));
  if (!hasV2Feature) {
    return rowGrantDigest(orArms[0] ?? []);
  }
  const normalizedArms = orArms
    .map((arm) =>
      arm
        .map((p) => ({
          field: normalizeRef(p.field),
          sourceName: normalizeRef(p.sourceName),
          op: p.op,
          value: p.value,
          values: p.values ? [...p.values].map((v) => (typeof v === "string" ? v : v)).sort() : undefined
        }))
        .sort((a, b) => `${a.sourceName}.${a.field}`.localeCompare(`${b.sourceName}.${b.field}`) || a.op.localeCompare(b.op))
    )
    .map((arm) => JSON.stringify(arm))
    .sort();
  return createHash("sha256").update(JSON.stringify({ v: 2, orArms: normalizedArms })).digest("hex").slice(0, 16);
}

/** Cooperative slicing variant for 200-table × 200-predicate grants. */
export async function rowGrantDigestSliced(predicates: ResolvedRowPolicyPredicate[]): Promise<string> {
  const normalized = new Array<{
    field: string;
    sourceName: string;
    op: RowPolicyOp;
    value?: string | number | boolean;
    values?: Array<string | number | boolean>;
  }>(predicates.length);
  for (let i = 0; i < predicates.length; i += 1) {
    if (i % 128 === 0 && i > 0) await yieldToEventLoop();
    const p = predicates[i];
    normalized[i] = {
      field: normalizeRef(p.field),
      sourceName: normalizeRef(p.sourceName),
      op: p.op,
      value: p.value,
      values: p.values ? [...p.values].map((v) => (typeof v === "string" ? normalizeRef(String(v)) : v)).sort() : undefined
    };
  }
  normalized.sort((a, b) => `${a.sourceName}.${a.field}`.localeCompare(`${b.sourceName}.${b.field}`) || a.op.localeCompare(b.op));
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex").slice(0, 16);
}

/**
 * REQ-0172 SC-01 — canonical bucket key for one bound source: normalized
 * (connection, schema, source). Compile-time bucketing and the per-source
 * lookup share this exact key so a table name that reappears under another
 * schema or connection always lands in a different bucket.
 */
export function rowGrantSourceScopeKey(
  connectionId: string,
  schema: string | undefined,
  sourceName: string
): string {
  return `${normalizeRef(connectionId)}\0${normalizeRef(schema ?? "")}\0${normalizeRef(sourceName)}`;
}

type TypedScalarTuple = ["s" | "n" | "b", string | boolean];

/**
 * REQ-0172 SC-01 — canonical string form of a JS number inside the exact key.
 * `String()` is injective over finite doubles (shortest round-trip form) and
 * names every non-finite value exactly ("NaN" / "Infinity" / "-Infinity");
 * only `-0` needs an explicit case because String(-0) === "0". Serializing the
 * raw number through JSON.stringify would conflate NaN/+Infinity/-Infinity
 * into `null` and `-0` into `0`, silently folding granted predicates that
 * carry distinct accepted values.
 */
function canonicalNumberKey(value: number): string {
  return Object.is(value, -0) ? "-0" : String(value);
}

function typedScalarTuple(value: string | number | boolean): TypedScalarTuple {
  if (typeof value === "string") return ["s", value];
  if (typeof value === "boolean") return ["b", value];
  return ["n", canonicalNumberKey(value)];
}

/**
 * REQ-0172 SC-01 — EXACT predicate identity, never a value-normalizing digest
 * (rowGrantDigest is deliberately NOT used for equality): field, operator and
 * the ORIGINAL scalar type & value; `in` keeps its values in original order.
 * Strings keep case/whitespace; number `1`, string `"1"` and boolean `true`
 * stay distinct; `eq` vs single-value `in` and reordered `in` lists survive.
 * The field compares as stored — pre-bind the raw spelling, post-bind the
 * exact string the binder returned (forced_filters forwards it verbatim) —
 * and numbers serialize through {@link canonicalNumberKey} so NaN, +Infinity,
 * -Infinity, `0` and `-0` all stay distinct accepted values.
 */
function exactRowPredicateKey(
  pred: {
    field: string;
    op: RowPolicyOp;
    value?: string | number | boolean;
    values?: Array<string | number | boolean>;
  }
): string {
  const values = pred.op === "eq"
    ? [pred.value === undefined ? null : typedScalarTuple(pred.value)]
    : (pred.values ?? []).map(typedScalarTuple);
  return JSON.stringify([pred.field, pred.op, values]);
}

/**
 * REQ-0172 SC-01 — collapse ONLY duplicates provably identical under
 * {@link exactRowPredicateKey}, keeping the first occurrence. This folds the
 * shared-group serialization fan-out (byte-identical clones) without ever
 * widening, reordering or value-normalizing distinct predicates.
 *
 * Exported for the write path (`admin/roles.ts`): the Role save/preview
 * candidate folds its inline AND lists with the SAME exact rule the compiler
 * applies defensively, so the persisted configuration and the runtime product
 * can never disagree about what "one predicate" means.
 */
export function exactDistinctRowPolicyPredicates<T extends {
  field: string;
  op: RowPolicyOp;
  value?: string | number | boolean;
  values?: Array<string | number | boolean>;
}>(predicates: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const predicate of predicates) {
    const key = exactRowPredicateKey(predicate);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(predicate);
  }
  return out;
}

/**
 * Spec 99 §3.2 — compile one scoped row grant.
 *
 * Lucy v0.25 (L25-14 §3.5): the field catalog is loaded WITH its provenance so a
 * binding failure can be attributed to 「字段不存在」, 「清单不可用」 or
 * 「目录能力未知」. The machine reason codes and the granted shape are unchanged;
 * only the failure branch gained an `attribution` field.
 */
export async function compileScopedRowGrant(
  rowPolicyRaw: unknown,
  sources: Array<{
    connectionId: string;
    sourceName: string;
    schema?: string;
    /** Schema as it appears on disk — used for diagnostics only, never for the manifest path. */
    schemaDisplay?: string;
  }>,
  options?: {
    adapterCapabilities?: RowPolicyAdapterCapabilities;
    /**
     * REQ-0172 Day-0 follow-up — the caller phase's manifest read/parse memo
     * (preview / strict save phases only): one fresh read per resolved
     * manifest file per phase instead of per-table reads, never the
     * process-global stat/epoch display cache.
     */
    catalogPhase?: RowPolicyCatalogPhase;
  }
): Promise<
  | { ok: true; grant: RowGrant }
  | { ok: false; reason: string; attribution?: RowPolicyFieldAttribution }
> {
  const parsed = parseRowPolicyShape(rowPolicyRaw);
  if (!parsed.ok) return parsed;

  // REQ-0172 / REQ-0273 — defensive EXACT dedupe within EACH AND group independently.
  const inputGroups = parsed.groups.map((group) => exactDistinctRowPolicyPredicates(group));

  // REQ-0132 §2.3: bounded concurrent catalog loading (default 8) — avoids serial stat() storms
  // when compiling row grants for many sources in one pass.
  const CATALOG_CONCURRENCY = 8;
  const catalogResults = new Map<number, Awaited<ReturnType<typeof loadSourceFieldCatalogWithProvenance>>>();
  let nextIndex = 0;
  async function loadNext(): Promise<void> {
    while (nextIndex < sources.length) {
      const index = nextIndex++;
      const source = sources[index];
      closeCompileSlice();
      catalogResults.set(index, await loadSourceFieldCatalogWithProvenance(
        {
          connectionId: source.connectionId,
          schema: source.schema ?? "",
          sourceName: source.sourceName
        },
        options?.adapterCapabilities,
        options?.catalogPhase
      ));
      resumeCompileSlice();
    }
  }
  await Promise.all(Array.from({ length: Math.min(CATALOG_CONCURRENCY, sources.length) }, () => loadNext()));

  const resolved: ResolvedRowPolicyPredicate[] = [];
  // REQ-0172 + REQ-0273 — bucket bound AND arms per canonical source.
  // `bySourceArms` ALWAYS preserves OR group boundaries; `bySource` is populated
  // for single-group grants to keep legacy consumers/tests compatible.
  const bySource = new Map<string, ResolvedRowPolicyPredicate[]>();
  const bySourceArms = new Map<string, ResolvedRowPolicyPredicate[][]>();
  const allOrArms: ResolvedRowPolicyPredicate[][] = inputGroups.map(() => []);

  for (let i = 0; i < sources.length; i++) {
    await yieldToEventLoop();
    const source = sources[i];
    const catalogResult = catalogResults.get(i)!;
    const sourceArms: ResolvedRowPolicyPredicate[][] = [];

    for (let gIdx = 0; gIdx < inputGroups.length; gIdx += 1) {
      const groupPreds = inputGroups[gIdx]!;
      const arm: ResolvedRowPolicyPredicate[] = [];
      for (let predIndex = 0; predIndex < groupPreds.length; predIndex += 1) {
        if (predIndex % 8 === 0 && predIndex > 0) await yieldToEventLoop();
        const pred = groupPreds[predIndex]!;
        const bound = bindRowPolicyField(pred.field, source.sourceName, catalogResult.catalog, {
          connectionId: source.connectionId,
          schema: source.schemaDisplay ?? source.schema ?? "",
          catalogStatus: catalogResult.status,
          catalogStage:
            catalogResult.status === "manifest_unavailable" ? catalogResult.stage : undefined
        });
        if (!bound.ok) return { ok: false, reason: bound.reason, attribution: bound.attribution };
        const typeCheck = validatePredicateAgainstColumnType(pred, bound.field, catalogResult.catalog);
        if (!typeCheck.ok) {
          return {
            ok: false,
            reason: typeCheck.reason,
            attribution: attributeBindingFailure(typeCheck.reason, pred.field, source.sourceName, {
              connectionId: source.connectionId,
              schema: source.schemaDisplay ?? source.schema ?? "",
              catalogStatus: catalogResult.status,
              catalogStage:
                catalogResult.status === "manifest_unavailable" ? catalogResult.stage : undefined
            })
          };
        }
        arm.push({
          field: bound.field,
          sourceName: bound.sourceName,
          op: pred.op,
          value: pred.value,
          values: pred.values
        });
      }
      const distinctArm = exactDistinctRowPolicyPredicates(arm);
      sourceArms.push(distinctArm);
      allOrArms[gIdx]!.push(...distinctArm);
      resolved.push(...distinctArm);
    }

    const scopeKey = rowGrantSourceScopeKey(source.connectionId, source.schema, source.sourceName);
    if (!bySourceArms.has(scopeKey)) bySourceArms.set(scopeKey, sourceArms);
    if (sourceArms.length === 1 && !bySource.has(scopeKey)) {
      bySource.set(scopeKey, sourceArms[0]!);
    }
  }

  const digest = parsed.version === 2
    ? rowGrantArmsDigest(allOrArms)
    : await rowGrantDigestSliced(resolved);

  return {
    ok: true,
    grant: {
      kind: "scoped",
      version: parsed.version,
      digest,
      predicates: resolved,
      orArms: allOrArms,
      ...(parsed.version === 1 ? { bySource } : {}),
      bySourceArms
    }
  };
}

/**
 * Merge capability row grants for the same (tool, source) or across tools for the same source.
 * OR semantics: all wins; scoped arms concatenate with exact-arm deduplication so merging
 * identical grants across tools never inflates branch count (REQ-0273 SC-09 / SC-14).
 */
export function mergeRowGrants(a: RowGrant, b: RowGrant): RowGrant {
  if (a.kind === "all" || b.kind === "all") return { kind: "all" };
  const combinedArms = [...a.orArms, ...b.orArms];
  const seenArms = new Set<string>();
  const dedupedArms: ResolvedRowPolicyPredicate[][] = [];
  for (const arm of combinedArms) {
    const key = JSON.stringify(
      arm.map((p) => `${normalizeRef(p.sourceName)}\0${exactRowPredicateKey(p)}`).sort()
    );
    if (seenArms.has(key)) continue;
    seenArms.add(key);
    dedupedArms.push(arm);
  }
  const digests = [a.digest, b.digest].sort();
  const isIdenticalDigest = a.digest === b.digest && dedupedArms.length === a.orArms.length;
  return {
    kind: "scoped",
    version: a.version === 2 || b.version === 2 ? 2 : a.version ?? b.version,
    digest: isIdenticalDigest
      ? a.digest
      : createHash("sha256").update(digests.join("|")).digest("hex").slice(0, 16),
    predicates: dedupedArms.flat(),
    orArms: dedupedArms
  };
}

export function buildForcedFiltersPayload(grant: RowGrant, sourceName: string): ForcedFiltersPayload | undefined {
  if (grant.kind === "all") return undefined;
  const or = grant.orArms
    .map((arm) => arm.filter((p) => normalizeRef(p.sourceName) === normalizeRef(sourceName)))
    .filter((arm) => arm.length > 0)
    .map((arm) => ({
      and: arm.map((p) => ({
        field: `${p.sourceName}.${p.field}`,
        op: p.op,
        value: p.value,
        values: p.values
      }))
    }));
  if (or.length === 0) return undefined;
  return { or };
}

export function rowGrantIsAll(grant: RowGrant | true | undefined): boolean {
  if (grant === undefined || grant === true) return true;
  return grant.kind === "all";
}

const UNCONDITIONAL_FORBIDDEN_QUERY_SHAPE_KEYS = [
  "joins",
  "join",
  "leftJoin",
  "left_join",
  "subquery",
  "subqueries",
  "from"
] as const;

/**
 * REQ-0137 §3.5.3 Priority #2 — true when args carry any unconditional forbidden
 * query-shape key (un-declared joins / subquery / custom FROM). Exported so the
 * ACL gate can reject these BEFORE connection-reference extraction turns
 * `join: "x"` into `unknown_or_forbidden_connection:x`.
 */
export function hasForbiddenQueryShapeKey(args: unknown): boolean {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  const record = args as Record<string, unknown>;
  return UNCONDITIONAL_FORBIDDEN_QUERY_SHAPE_KEYS.some(
    (key) => record[key] !== undefined && record[key] !== null
  );
}

export type RlsAnalyticalShapeMode =
  | "legacy_denied"
  | "expr_ast"
  | "filters_tree"
  | "filters_string_normalized"
  | "join_mode_a"
  | "join_mode_b"
  | "deny:expr_unsafe"
  | "deny:expr_dialect_unsupported"
  | "deny:filters_tree"
  | "deny:filters_string"
  | "deny:filters_literal"
  | "deny:join_shape";

export interface ValidateProtectedLucyQueryOptions {
  flags?: RlsAnalyticalFlags;
  env?: NodeJS.ProcessEnv;
  dialect?: NormalizedSqlDialect;
  visibleColumnsBySource?: ReadonlyMap<string, ReadonlySet<string>>;
  defaultSource?: string;
}

export type ValidateAndPrepareProtectedResult =
  | {
      ok: true;
      normalizedArgs: Record<string, unknown>;
      shapeMode?: RlsAnalyticalShapeMode;
      referencedSources: string[];
    }
  | {
      ok: false;
      reason: string;
      shapeMode: RlsAnalyticalShapeMode;
    };

function rejectCodeToShapeMode(reason: string): RlsAnalyticalShapeMode {
  switch (reason) {
    case "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped":
      return "deny:expr_unsafe";
    case "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect":
      return "deny:expr_dialect_unsupported";
    case "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped":
      return "deny:filters_tree";
    case "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped":
      return "deny:filters_string";
    case "invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped":
      return "deny:filters_literal";
    default:
      return "legacy_denied";
  }
}

/**
 * Spec 99 / ADR §5.1 / REQ-0137 §3.5.3 — authoritative fail-closed shape check &
 * AST/CanonicalFilterTree normalizer for lucy_query on FinalRows-scoped sources.
 * Enforces exact Priority #1-#10 order; when all Kill-Switches are false,
 * behavior is byte-for-byte identical to v0.43.0.
 */
export function validateAndPrepareProtectedLucyQueryArgs(
  args: unknown,
  options: ValidateProtectedLucyQueryOptions = {}
): ValidateAndPrepareProtectedResult {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { ok: true, normalizedArgs: {}, referencedSources: [] };
  }
  const record = { ...(args as Record<string, unknown>) };
  const flags = options.flags ?? resolveRlsAnalyticalFlags(options.env);
  const dialect = options.dialect ?? "mysql";
  const referencedSources = new Set<string>();

  // Priority #1: Non-empty query/sql -> raw_query_forbidden
  for (const key of ["query", "sql"] as const) {
    if (typeof record[key] === "string" && String(record[key]).trim().length > 0) {
      return { ok: false, reason: "raw_query_forbidden", shapeMode: "legacy_denied" };
    }
  }

  // Priority #2: Unconditional forbidden query shape keys + conditional having
  for (const key of UNCONDITIONAL_FORBIDDEN_QUERY_SHAPE_KEYS) {
    if (record[key] !== undefined && record[key] !== null) {
      return { ok: false, reason: "row_policy_query_shape_forbidden", shapeMode: "legacy_denied" };
    }
  }
  if (record.having !== undefined && record.having !== null) {
    if (!(flags.havingEnabled && flags.phase0EProven)) {
      return { ok: false, reason: "row_policy_query_shape_forbidden", shapeMode: "legacy_denied" };
    }
  }

  // Priorities #2 (filter keys), #4, #5, #6, #7: filters validation & normalization
  let shapeMode: RlsAnalyticalShapeMode | undefined;
  if (record.filters !== undefined && record.filters !== null) {
    const filterRes = validateAndNormalizeScopedFilters(record.filters, {
      flags,
      dialect,
      visibleColumnsBySource: options.visibleColumnsBySource,
      defaultSource: options.defaultSource
    });
    if (!filterRes.ok) {
      return {
        ok: false,
        reason: filterRes.code,
        shapeMode: rejectCodeToShapeMode(filterRes.code)
      };
    }
    for (const s of filterRes.referencedSources) referencedSources.add(s);
    if (filterRes.usedFilterString) {
      shapeMode = "filters_string_normalized";
      record.filters = filterRes.trees;
    } else if (filterRes.usedFilterTree) {
      shapeMode = "filters_tree";
      record.filters = filterRes.trees;
    } else if (flags.filterTreeEnabled || flags.filterStringEnabled) {
      record.filters = filterRes.trees;
    }
  }

  // Priorities #8, #9, #10: measures[].expr validation & canonical AST rewriting
  if (Array.isArray(record.measures)) {
    const hasExpr = record.measures.some(
      (m) =>
        m &&
        typeof m === "object" &&
        !Array.isArray(m) &&
        Object.prototype.hasOwnProperty.call(m, "expr") &&
        (m as { expr?: unknown }).expr !== undefined &&
        (m as { expr?: unknown }).expr !== null
    );
    if (hasExpr) {
      if (!flags.exprEnabled) {
        return {
          ok: false,
          reason: "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped",
          shapeMode: "legacy_denied"
        };
      }
      const exprRes = validateScopedMeasureExprs(record.measures, {
        dialect,
        visibleColumnsBySource: options.visibleColumnsBySource ?? new Map(),
        defaultSource: options.defaultSource,
        phase0BProven: flags.phase0BProven
      });
      if (!exprRes.ok) {
        return {
          ok: false,
          reason: exprRes.code,
          shapeMode: rejectCodeToShapeMode(exprRes.code)
        };
      }
      for (const s of exprRes.referencedSources) referencedSources.add(s);
      record.measures = exprRes.normalizedMeasures;
      if (!shapeMode) shapeMode = "expr_ast";
    }
  }

  return {
    ok: true,
    normalizedArgs: record,
    shapeMode,
    referencedSources: [...referencedSources]
  };
}

/**
 * Spec 99 / ADR §5.1 — fail-closed shape checks for lucy_query on FinalRows-scoped sources.
 * Returns a deny reason, or undefined when args are acceptable for Proxy injection.
 */
export function validateProtectedLucyQueryArgs(
  args: unknown,
  options: ValidateProtectedLucyQueryOptions = {}
): string | undefined {
  const res = validateAndPrepareProtectedLucyQueryArgs(args, options);
  return res.ok ? undefined : res.reason;
}

/**
 * REQ-0273 SC-15 — Redacted forced filter leaf for question-side Explain diagnostics.
 * Preserves nested `{ or: [{ and: [...] }] }` skeleton for legacy client compatibility
 * while stripping all policy literal `value` / `values`.
 */
export interface RedactedForcedFilterLeaf {
  field: string;
  op: RowPolicyOp;
  valueCount: number;
  redacted: true;
}

export interface RedactedForcedFiltersPayload {
  or: Array<{ and: RedactedForcedFilterLeaf[] }>;
}

/**
 * ADR §2.1.1 E1–E5 & REQ-0273 SC-15 — local explain diagnostics for protected / unprotected sources.
 * Does not execute queries or forward upstream. Never exposes policy literal values.
 */
export interface ExplainForcedPredicateDiagnostics {
  /** E5 — client-readable semantics */
  semantics: "permission_forced_predicate_diagnostic";
  /** E1 */
  upstreamForwarded: false;
  /** E2 */
  containsResultRows: false;
  /** E3 — FinalRows ≠ TRUE when any requested source is scoped */
  finalRowsNonTrue: boolean;
  /** E3 — Redacted ForcedPredicateAST summary / digests (null when FinalRows is TRUE) */
  forcedPredicateAst: null | {
    redacted: true;
    digests: string[];
    forcedFilters: RedactedForcedFiltersPayload;
    sources: Array<{
      connectionId: string;
      sourceName: string;
      digest: string;
      armCount: number;
      predicateCount: number;
    }>;
  };
  /** E4 — execution path for lucy_query (explain itself may still succeed) */
  executionPath: {
    tool: "lucy_query";
    /** Legacy response field: the product enforces row policies without an operator flag. */
    upstreamForcedPredicateProven: boolean;
    wouldDeny: boolean;
    denyReason?: string;
    note: string;
  };
}

export function buildExplainForcedPredicateDiagnostics(input: {
  capabilities: Array<{
    tool: string;
    connectionId: string;
    sourceName: string;
    rowGrant: RowGrant;
  }>;
  requestedSources: Array<{ connectionId?: string; sourceName?: string }>;
  /** Spec 100 — precomputed FinalRows; when set, explain uses FinalRows not bare rowGrant. */
  finalRowsBySource?: Record<string, RowGrant>;
}): ExplainForcedPredicateDiagnostics {
  const protectedSources: Array<{
    connectionId: string;
    sourceName: string;
    digest: string;
    grant: Extract<RowGrant, { kind: "scoped" }>;
  }> = [];

  for (const requested of input.requestedSources) {
    const sourceName = typeof requested.sourceName === "string" ? normalizeRef(requested.sourceName) : "";
    const connectionId =
      typeof requested.connectionId === "string" ? normalizeRef(requested.connectionId) : "";
    if (!sourceName) continue;

    const matches = input.capabilities.filter((cap) => {
      if (cap.tool !== "lucy_explain_query" && cap.tool !== "lucy_query") return false;
      if (normalizeRef(cap.sourceName) !== sourceName) return false;
      if (connectionId && normalizeRef(cap.connectionId) !== connectionId) return false;
      return true;
    });
    if (matches.length === 0) continue;
    const match = matches[0]!;
    const key = `${normalizeRef(match.connectionId)}\0${normalizeRef(match.sourceName)}`;
    // REQ-0273 SC-14: merge across all matched tools for the same canonical source if finalRowsBySource is absent.
    const mergedFromCaps = matches.slice(1).reduce<RowGrant>((acc, cap) => mergeRowGrants(acc, cap.rowGrant), matches[0]!.rowGrant);
    const finalRows = input.finalRowsBySource?.[key] ?? mergedFromCaps;
    if (finalRows.kind === "scoped") {
      if (
        !protectedSources.some(
          (item) =>
            normalizeRef(item.sourceName) === normalizeRef(match.sourceName) &&
            normalizeRef(item.connectionId) === normalizeRef(match.connectionId)
        )
      ) {
        protectedSources.push({
          connectionId: match.connectionId,
          sourceName: match.sourceName,
          digest: finalRows.digest,
          grant: finalRows
        });
      }
    }
  }

  const finalRowsNonTrue = protectedSources.length > 0;
  let forcedPredicateAst: ExplainForcedPredicateDiagnostics["forcedPredicateAst"] = null;
  if (finalRowsNonTrue) {
    const or: RedactedForcedFiltersPayload["or"] = [];
    const sourcesSummary: Array<{
      connectionId: string;
      sourceName: string;
      digest: string;
      armCount: number;
      predicateCount: number;
    }> = [];
    for (const item of protectedSources) {
      const payload = buildForcedFiltersPayload(item.grant, item.sourceName);
      const armCount = payload?.or.length ?? 0;
      let predicateCount = 0;
      if (payload) {
        for (const arm of payload.or) {
          predicateCount += arm.and.length;
          or.push({
            and: arm.and.map((leaf) => ({
              field: leaf.field,
              op: leaf.op,
              valueCount: leaf.op === "eq" ? 1 : (leaf.values?.length ?? 0),
              redacted: true as const
            }))
          });
        }
      }
      sourcesSummary.push({
        connectionId: item.connectionId,
        sourceName: item.sourceName,
        digest: item.digest,
        armCount,
        predicateCount
      });
    }
    forcedPredicateAst = {
      redacted: true,
      digests: protectedSources.map((item) => item.digest),
      forcedFilters: { or },
      sources: sourcesSummary
    };
  }

  return {
    semantics: "permission_forced_predicate_diagnostic",
    upstreamForwarded: false,
    containsResultRows: false,
    finalRowsNonTrue,
    forcedPredicateAst,
    executionPath: {
      tool: "lucy_query",
      upstreamForcedPredicateProven: true,
      wouldDeny: false,
      note: finalRowsNonTrue
        ? "Explain is a local diagnostic only. Row policies are enforced automatically by the Proxy; no operator flag is required. Other query checks still apply; this response is not a data return."
        : "Explain is a local diagnostic only. FinalRows is TRUE for requested sources; this response is not a data return."
    }
  };
}

/**
 * Compile Proxy ForcedPredicateAST into parenthesized filter expressions for
 * bundled `@kaelio/ktx` (currently strips unknown `forced_filters` at MCP schema).
 * Fields must already be safe `source.column` from Lucy compile binding.
 */
export interface ProtectedSourceJoinInput {
  sourceName: string;
  connectionId: string;
  grant: Extract<RowGrant, { kind: "scoped" }>;
}

export interface RequestedSourceSummary {
  sourceName: string;
  connectionId: string;
  isProtected: boolean;
}

export type MultiSourceJoinValidationResult =
  | { ok: true; mode?: "join_mode_a" | "join_mode_b" }
  | {
      ok: false;
      reason: "row_policy_query_shape_forbidden";
      shapeMode: "deny:join_shape" | "legacy_denied";
    };

/**
 * REQ-0137 §3.4 / Priority #3 — Controlled multi-source JOIN validator.
 * Mode A: 1 protected source + 1-2 unprotected sources (total <= 3, same connection, no self-join).
 * Mode B: 2 protected sources + 0-1 unprotected source (total <= 3, same connection, no self-join).
 * Requires BOTH `LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED=true` AND `LUCY_RLS_PHASE0_C_PROVEN=true`.
 */
export function validateControlledMultiSourceJoin(input: {
  protectedSources: ProtectedSourceJoinInput[];
  allSources: RequestedSourceSummary[];
  flags: RlsAnalyticalFlags;
}): MultiSourceJoinValidationResult {
  const { protectedSources, allSources, flags } = input;
  if (protectedSources.length === 0) return { ok: true };
  if (protectedSources.length === 1 && allSources.length <= 1) {
    return { ok: true };
  }
  if (!(flags.multiSourceJoinEnabled && flags.phase0CProven)) {
    return {
      ok: false,
      reason: "row_policy_query_shape_forbidden",
      shapeMode: "legacy_denied"
    };
  }
  if (protectedSources.length > 2 || allSources.length > 3) {
    return {
      ok: false,
      reason: "row_policy_query_shape_forbidden",
      shapeMode: "deny:join_shape"
    };
  }
  const connections = new Set(allSources.map((s) => s.connectionId));
  if (connections.size > 1) {
    return {
      ok: false,
      reason: "row_policy_query_shape_forbidden",
      shapeMode: "deny:join_shape"
    };
  }
  const seenNames = new Set<string>();
  for (const src of allSources) {
    const key = src.sourceName.trim().toLowerCase();
    if (seenNames.has(key)) {
      return {
        ok: false,
        reason: "row_policy_query_shape_forbidden",
        shapeMode: "deny:join_shape"
      };
    }
    seenNames.add(key);
  }
  if (protectedSources.length === 1) {
    return { ok: true, mode: "join_mode_a" };
  }
  return { ok: true, mode: "join_mode_b" };
}

const MAX_COMBINED_MODE_B_ARMS = 64;

/**
 * REQ-0137 Mode B — Build dual canonical forced predicates for 1 or 2 protected sources.
 */
export function buildMultiSourceForcedFiltersPayload(
  protectedSources: Array<{ sourceName: string; grant: Extract<RowGrant, { kind: "scoped" }> }>
): ForcedFiltersPayload | null {
  if (protectedSources.length === 0 || protectedSources.length > 2) return null;
  if (protectedSources.length === 1) {
    return buildForcedFiltersPayload(protectedSources[0]!.grant, protectedSources[0]!.sourceName) ?? null;
  }
  const p1 = buildForcedFiltersPayload(protectedSources[0]!.grant, protectedSources[0]!.sourceName);
  const p2 = buildForcedFiltersPayload(protectedSources[1]!.grant, protectedSources[1]!.sourceName);
  if (!p1 || !p2) return null;
  if (p1.or.length * p2.or.length > MAX_COMBINED_MODE_B_ARMS) return null;
  const combinedOr: ForcedFiltersPayload["or"] = [];
  for (const arm1 of p1.or) {
    for (const arm2 of p2.or) {
      combinedOr.push({ and: [...arm1.and, ...arm2.and] });
    }
  }
  return {
    or: combinedOr,
    perSourcePayloads: [p1, p2]
  };
}

export function compileForcedFiltersToUpstreamFilterExprs(
  payload: ForcedFiltersPayload,
  options: { dialect?: NormalizedSqlDialect; phase0BProven?: boolean } = {}
): string[] {
  if (payload.perSourcePayloads && payload.perSourcePayloads.length > 0) {
    const out: string[] = [];
    for (const sub of payload.perSourcePayloads) {
      const exprs = compileForcedFiltersToUpstreamFilterExprs(
        { or: sub.or },
        options
      );
      if (exprs.length === 0) return [];
      out.push(...exprs);
    }
    return out;
  }
  const dialect = options.dialect ?? "mysql";
  const lit = (value: string | number | boolean): string =>
    sqlLiteralForDialect(value, dialect, {
      isForcedFilter: true,
      phase0BProven: options.phase0BProven
    });
  const orParts: string[] = [];
  for (const arm of payload.or) {
    const andParts: string[] = [];
    for (const leaf of arm.and) {
      const field = leaf.field.trim();
      if (!SAFE_QUALIFIED.test(field)) {
        throw new Error(`forced_filters field unsafe for upstream emit: ${leaf.field}`);
      }
      if (leaf.op === "eq") {
        if (leaf.value === undefined) {
          throw new Error(`forced_filters eq missing value for ${field}`);
        }
        andParts.push(`${field} = ${lit(leaf.value)}`);
      } else if (leaf.op === "in") {
        if (!leaf.values?.length) {
          throw new Error(`forced_filters in missing values for ${field}`);
        }
        andParts.push(`${field} IN (${leaf.values.map((v) => lit(v)).join(", ")})`);
      } else if (leaf.op === "not_in") {
        if (!leaf.values?.length) {
          throw new Error(`forced_filters not_in missing values for ${field}`);
        }
        // REQ-0273: emit `NOT (field IN (...))` so both MySQL and Hive AST checks preserve parentheses.
        andParts.push(`NOT (${field} IN (${leaf.values.map((v) => lit(v)).join(", ")}))`);
      } else {
        throw new Error(`forced_filters op forbidden: ${String((leaf as { op?: unknown }).op)}`);
      }
    }
    if (andParts.length === 0) continue;
    orParts.push(`(${andParts.join(" AND ")})`);
  }
  if (orParts.length === 0) return [];
  if (orParts.length === 1) return [orParts[0]!];
  return [`(${orParts.join(" OR ")})`];
}

function normalizeConstraintValue(value: unknown): string {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  return String(value);
}

/**
 * Conservative equivalence key when collation / PAD SPACE semantics are not
 * proven: two strings that match after trimEnd + lowercase MAY be equal in
 * MySQL/SQLServer CI collations, so we must NOT prune them as disjoint.
 */
function looseConstraintKey(value: string): string {
  return value.trimEnd().toLowerCase();
}

function valuesFromLeaf(leaf: { op: string; value?: unknown; values?: unknown[] }): Set<string> | null {
  if (leaf.op === "eq") {
    if (leaf.value === undefined || leaf.value === null) return null;
    return new Set([normalizeConstraintValue(leaf.value)]);
  }
  if (leaf.op === "in") {
    const raw = Array.isArray(leaf.values) ? leaf.values : Array.isArray(leaf.value) ? leaf.value : [];
    if (raw.length === 0) return null;
    return new Set(raw.map(normalizeConstraintValue));
  }
  return null;
}

function conservativePositiveIntersect(a: Set<string>, b: Set<string>): Set<string> {
  const bLoose = new Set([...b].map(looseConstraintKey));
  const next = new Set<string>();
  for (const value of a) {
    if (b.has(value) || bLoose.has(looseConstraintKey(value))) {
      next.add(value);
    }
  }
  return next;
}

/** Extract eq/in field constraints from lucy_query user filters (structured only). */
function extractUserEqInConstraints(filters: unknown): Map<string, Set<string>> {
  const byField = new Map<string, Set<string>>();
  if (filters === undefined || filters === null) return byField;
  const items = Array.isArray(filters) ? filters : [filters];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const field = typeof record.field === "string" ? record.field.trim() : "";
    if (!field || !SAFE_QUALIFIED.test(field)) continue;
    const op = typeof record.op === "string" ? record.op.trim().toLowerCase() : "";
    if (op !== "eq" && op !== "in") continue;
    const values = valuesFromLeaf({
      op,
      value: record.value,
      values: Array.isArray(record.values) ? (record.values as unknown[]) : undefined
    });
    if (!values || values.size === 0) continue;
    const existing = byField.get(field);
    if (!existing) {
      byField.set(field, values);
      continue;
    }
    // Multiple user constraints on same field AND together → conservative intersection.
    byField.set(field, conservativePositiveIntersect(existing, values));
  }
  return byField;
}

/**
 * True when FinalRows = (forced OR arms) AND user eq/in filters has provably
 * empty intersection. Only eq/in are considered; unknown filter shapes or
 * collation-ambiguous string pairs (differing only by case/trailing space) do
 * not trigger early pruning (REQ-0273 §2/§5).
 */
function extractConstraintsFromCanonicalNode(
  node: CanonicalFilterNode,
  out: Map<string, Set<string>>
): void {
  if (node.kind === "group") {
    if (node.op === "and") {
      for (const child of node.children) extractConstraintsFromCanonicalNode(child, out);
    }
    return;
  }
  if (node.op === "=" && node.value !== undefined) {
    const set = new Set([normalizeConstraintValue(node.value)]);
    const prev = out.get(node.field);
    out.set(node.field, prev ? conservativePositiveIntersect(prev, set) : set);
  } else if (node.op === "in" && node.values && node.values.length > 0) {
    const set = new Set(node.values.map((v) => normalizeConstraintValue(v)));
    const prev = out.get(node.field);
    out.set(node.field, prev ? conservativePositiveIntersect(prev, set) : set);
  }
}

function nodeContradictsForced(
  node: CanonicalFilterNode,
  forcedFilters: ForcedFiltersPayload
): boolean {
  if (node.kind === "group" && node.op === "or") {
    // An OR group contradicts forcedFilters only if EVERY branch contradicts.
    return node.children.length > 0 && node.children.every((c) => nodeContradictsForced(c, forcedFilters));
  }
  const constraints = new Map<string, Set<string>>();
  extractConstraintsFromCanonicalNode(node, constraints);
  if (constraints.size === 0) return false;
  return constraintsContradictForced(constraints, forcedFilters);
}

function constraintsContradictForced(
  userConstraints: Map<string, Set<string>>,
  forcedFilters: ForcedFiltersPayload
): boolean {
  return forcedFilters.or.every((arm) => {
    const byField = new Map<string, { positive: Set<string> | null; excluded: Set<string> }>();
    for (const leaf of arm.and ?? []) {
      const field = typeof leaf.field === "string" ? leaf.field.trim() : "";
      if (!field) continue;
      const entry = byField.get(field) ?? { positive: null, excluded: new Set<string>() };
      if (leaf.op === "not_in") {
        const raw = Array.isArray(leaf.values) ? leaf.values : [];
        for (const v of raw) entry.excluded.add(normalizeConstraintValue(v));
      } else {
        const armValues = valuesFromLeaf(leaf);
        if (armValues) {
          entry.positive = entry.positive === null
            ? armValues
            : conservativePositiveIntersect(entry.positive, armValues);
        }
      }
      byField.set(field, entry);
    }

    for (const [field, entry] of byField.entries()) {
      const userValues = userConstraints.get(field);
      if (!userValues) continue;
      if (userValues.size === 0) return true;
      // Conservative positive intersection, then subtract only exact-matched exclusions.
      const effective = entry.positive !== null
        ? conservativePositiveIntersect(userValues, entry.positive)
        : new Set(userValues);
      for (const ex of entry.excluded) {
        effective.delete(ex);
      }
      if (effective.size === 0) return true;
    }
    return false;
  });
}

export function isScopeIntersectionEmpty(
  userArgs: unknown,
  forcedFilters: ForcedFiltersPayload | undefined
): boolean {
  if (!forcedFilters?.or?.length) return false;
  const record = userArgs && typeof userArgs === "object" && !Array.isArray(userArgs)
    ? (userArgs as Record<string, unknown>)
    : {};
  const rawItems = Array.isArray(record.filters)
    ? record.filters
    : record.filters !== undefined
      ? [record.filters]
      : [];

  // Check CanonicalFilterTree items (including OR groups where all branches contradict).
  const canonicalTrees = rawItems.filter(isCanonicalFilterTree) as CanonicalFilterTree[];
  for (const tree of canonicalTrees) {
    if (nodeContradictsForced(tree.root, forcedFilters)) return true;
  }

  const userConstraints = extractUserEqInConstraints(record.filters);
  for (const tree of canonicalTrees) {
    extractConstraintsFromCanonicalNode(tree.root, userConstraints);
  }
  if (userConstraints.size === 0) return false;

  return constraintsContradictForced(userConstraints, forcedFilters);
}

/**
 * Spec 99 §6 / BY-05 — strip user-forged forced_* fields, inject Proxy payload.
 *
 * Lucy owns the carrier for bundled KTX `@kaelio/ktx@0.16.0` (Kaelio upstream is
 * out of scope): keep `forced_filters` for audit/forward-compat, and prepend the
 * compiled forced predicate into `filters[]` so stock KTX applies it via AND.
 * Any CanonicalFilterTree entries are compiled into outer-parenthesized SQL strings.
 */
export function applyLucyQueryForcedFilters(
  args: unknown,
  forcedFilters: ForcedFiltersPayload | undefined,
  options: { dialect?: NormalizedSqlDialect; phase0BProven?: boolean } = {}
): Record<string, unknown> {
  const record = args && typeof args === "object" && !Array.isArray(args)
    ? { ...(args as Record<string, unknown>) }
    : {};
  delete record.forced_filters;
  delete record.forcedFilters;
  if (forcedFilters) {
    record.forced_filters = forcedFilters;
    const forcedExprs = compileForcedFiltersToUpstreamFilterExprs(forcedFilters, options);
    if (forcedExprs.length === 0) throw new Error("row_policy_forced_filters_empty");
    const existingRaw = Array.isArray(record.filters)
      ? [...record.filters]
      : record.filters === undefined
        ? []
        : [record.filters];
    const existing = existingRaw.map((item) =>
      isCanonicalFilterTree(item)
        ? compileFilterTreeToSql(item, options.dialect ?? "mysql", {
            phase0BProven: options.phase0BProven
          })
        : item
    );
    record.filters = [...forcedExprs, ...existing];
  }
  return record;
}
