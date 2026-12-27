/**
 * REQ-0331 / P1-C — deterministic recovery helpers.
 *
 * 1. Verify denial-example field references against declared source facts and
 *    the current field-exposure snapshot before recommending copy-paste args.
 * 2. Classify deterministic upstream query input errors conservatively so the
 *    proxy never asks the caller to replay an unchanged invalid request.
 *
 * Pure verification/classification functions are exported for tests and never
 * echo upstream SQL, credentials or hidden source names.
 */
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readCatalogYaml } from "../catalog-yaml-cache.js";
import { loadContentPaths } from "../paths.js";
import { normalizeSourceRef } from "../source-name-registry.js";
import {
  exposureDecision,
  loadExposureSet,
  loadServingGeneration,
  normalizeColumnName,
  snapshotHasAnyTrimmedOrExpectedFault
} from "./field-exposure.js";

export type QuerySourceRef = {
  connectionId: string;
  schema?: string;
  sourceName: string;
};

export type SourceFieldFacts = {
  columns: string[];
  measures: string[];
  segments: string[];
  /** Columns whose schema metadata proves a numeric type (needed for SUM(col)). */
  numericColumns?: string[];
};

export type DenialExample = {
  source: string;
  args: Record<string, unknown>;
};

export type FieldCorrection = {
  from: string;
  to: string;
};

export type CandidateVerification =
  | {
      ok: true;
      args: Record<string, unknown>;
      corrections: FieldCorrection[];
      verifiedCount: number;
    }
  | {
      ok: false;
      reason:
        | "complex_expression"
        | "unverified_field"
        | "source_conflict"
        | "fact_unknown"
        | "exposure"
        | "no_fields";
    };

const IDENTIFIER = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const QUALIFIED_IDENTIFIER =
  /^[\p{L}_][\p{L}\p{N}_-]*(?:\.[\p{L}_][\p{L}\p{N}_-]*)+$/u;
const SOURCE_KEYS = ["sourceName", "source_name", "source", "table"] as const;
const CONNECTION_KEYS = ["connectionId", "connection_id", "connection"] as const;
const UNVERIFIABLE_ARG_KEYS = ["query", "sql", "where", "having", "joins", "join"] as const;
const ALLOWED_ARG_KEYS = new Set<string>([
  ...SOURCE_KEYS,
  ...CONNECTION_KEYS,
  ...UNVERIFIABLE_ARG_KEYS,
  "measures",
  "dimensions",
  "segments",
  "filters",
  "order_by",
  "orderBy",
  "limit",
  "include_empty"
]);
const FILTER_OP_ALIASES = new Set([
  "=", "==", "eq", "equals", "equal", "is",
  "!=", "<>", "ne", "neq", "not_equal", "not_equals", "is_not",
  ">", "gt", ">=", "gte", "ge", "<", "lt", "<=", "lte", "le",
  "in", "not_in", "notin", "nin",
  "contains", "include", "includes", "match", "matches", "like",
  "starts_with", "startswith", "prefix", "ends_with", "endswith", "suffix",
  "is_null", "isnull", "null", "is_not_null", "isnotnull", "not_null"
]);
const SAFE_ALIAS_MAX_LENGTH = 64;

function isSafeAliasName(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= SAFE_ALIAS_MAX_LENGTH
    && IDENTIFIER.test(value);
}

const NUMERIC_COLUMN_TYPES = new Set([
  "number", "numeric", "decimal", "dec", "int", "integer", "bigint", "smallint",
  "tinyint", "mediumint", "float", "double", "real", "fixed", "money", "serial",
  "bigserial"
]);

type VerificationFailureReason = Extract<CandidateVerification, { ok: false }>["reason"];

export function sourceFactKey(source: Pick<QuerySourceRef, "connectionId" | "schema" | "sourceName">): string {
  return `${source.connectionId}\u0000${source.schema ?? ""}\u0000${source.sourceName}`;
}

function isNumericColumnType(type: unknown): boolean {
  if (typeof type !== "string") return false;
  const base = type.trim().toLowerCase().replace(/\(.*$/, "").trim();
  return NUMERIC_COLUMN_TYPES.has(base);
}

function columnMetaFromYaml(value: unknown): { names: string[]; numeric: string[] } {
  const names: string[] = [];
  const numeric: string[] = [];
  if (!Array.isArray(value)) return { names, numeric };
  for (const item of value) {
    if (typeof item === "string" && item.trim()) {
      names.push(item.trim());
      continue;
    }
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const record = item as { name?: unknown; type?: unknown };
      if (typeof record.name === "string" && record.name.trim()) {
        const name = record.name.trim();
        names.push(name);
        if (isNumericColumnType(record.type)) numeric.push(name);
      }
    }
  }
  return { names, numeric };
}

function namesFromYaml(value: unknown): string[] {
  return columnMetaFromYaml(value).names;
}

function isSafePathSegment(value: string | undefined): value is string {
  return typeof value === "string"
    && value.length > 0
    && value !== "."
    && value !== ".."
    && !/[\\/\0]/.test(value);
}

function mergeNames(target: string[], additions: readonly string[]): void {
  for (const name of additions) {
    if (!target.includes(name)) target.push(name);
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Read declared columns / measures / segments for visible sources. Missing or
 * unreadable files simply leave the source without facts (callers fail closed).
 */
export async function loadSourceFieldFacts(
  sources: readonly QuerySourceRef[]
): Promise<Map<string, SourceFieldFacts>> {
  const out = new Map<string, SourceFieldFacts>();
  if (sources.length === 0) return out;
  let semanticLayer: string;
  try {
    semanticLayer = (await loadContentPaths()).semanticLayer;
  } catch {
    return out;
  }
  for (const source of sources) {
    const facts: SourceFieldFacts = { columns: [], measures: [], segments: [], numericColumns: [] };
    if (!isSafePathSegment(source.connectionId)) {
      out.set(sourceFactKey(source), facts);
      continue;
    }
    const connectionRoot = path.join(semanticLayer, source.connectionId);
    if (isSafePathSegment(source.sourceName)) {
      const overlayPath = path.join(connectionRoot, `${source.sourceName}.yaml`);
      const overlay = asRecord(await readCatalogYaml(overlayPath).catch(() => undefined));
      if (overlay) {
        const overlayColumns = columnMetaFromYaml(overlay.columns);
        mergeNames(facts.columns, overlayColumns.names);
        mergeNames(facts.numericColumns!, overlayColumns.numeric);
        mergeNames(facts.columns, namesFromYaml(overlay.dimensions));
        mergeNames(facts.measures, namesFromYaml(overlay.measures));
        mergeNames(facts.segments, namesFromYaml(overlay.segments));
      }
    }
    if (isSafePathSegment(source.schema)) {
      const schemaPath = path.join(connectionRoot, "_schema", `${source.schema}.yaml`);
      const schemaYaml = asRecord(await readCatalogYaml(schemaPath).catch(() => undefined));
      const tables = asRecord(schemaYaml?.tables);
      // Exact table key only: never fuzzy-match another table's declarations.
      if (tables && Object.prototype.hasOwnProperty.call(tables, source.sourceName)) {
        const table = asRecord(tables[source.sourceName]);
        if (table) {
          const tableColumns = columnMetaFromYaml(table.columns);
          mergeNames(facts.columns, tableColumns.names);
          mergeNames(facts.numericColumns!, tableColumns.numeric);
          mergeNames(facts.measures, namesFromYaml(table.measures));
          mergeNames(facts.segments, namesFromYaml(table.segments));
        }
      }
    }
    out.set(sourceFactKey(source), facts);
  }
  return out;
}

/**
 * Current field-exposure visibility per source. "unavailable" means the
 * snapshot cannot prove visibility, so no example may be produced for it.
 */
export async function loadSourceExposureExclusions(
  sources: readonly QuerySourceRef[]
): Promise<Map<string, ReadonlySet<string> | "unavailable">> {
  const out = new Map<string, ReadonlySet<string> | "unavailable">();
  if (sources.length === 0) return out;
  let snapshot: Awaited<ReturnType<typeof loadServingGeneration>>;
  try {
    snapshot = await loadServingGeneration();
  } catch {
    for (const source of sources) out.set(sourceFactKey(source), "unavailable");
    return out;
  }
  const hasFault = snapshotHasAnyTrimmedOrExpectedFault(snapshot);
  for (const source of sources) {
    const schema = source.schema ?? "";
    if (!schema.trim()) {
      out.set(sourceFactKey(source), hasFault ? "unavailable" : new Set());
      continue;
    }
    const exposure = loadExposureSet(source.connectionId, schema, source.sourceName, snapshot);
    const decision = exposureDecision(exposure, "lucy_query", {
      connectionId: source.connectionId,
      schema,
      sourceName: source.sourceName
    });
    if (!decision.allow) {
      out.set(sourceFactKey(source), "unavailable");
    } else if (decision.fullInventory) {
      out.set(sourceFactKey(source), new Set());
    } else {
      const excluded = new Set<string>();
      for (const name of decision.excluded) excluded.add(normalizeColumnName(name));
      out.set(sourceFactKey(source), excluded);
    }
  }
  return out;
}

function isSimpleRef(value: string): boolean {
  return IDENTIFIER.test(value) || QUALIFIED_IDENTIFIER.test(value);
}

function resolveDeclaredName(
  leaf: string,
  declared: readonly string[]
): { name: string; correction?: FieldCorrection } | undefined {
  if (!IDENTIFIER.test(leaf)) return undefined;
  if (declared.includes(leaf)) return { name: leaf };
  const matches = [...new Set(declared.filter((name) => name.toLowerCase() === leaf.toLowerCase()))];
  if (matches.length !== 1) return undefined;
  const name = matches[0]!;
  return { name, correction: { from: leaf, to: name } };
}

function canonicalSourcePrefix(prefix: string, candidate: QuerySourceRef): string | undefined {
  const normalized = normalizeSourceRef(prefix);
  const variants = [
    candidate.sourceName,
    candidate.schema ? `${candidate.schema}.${candidate.sourceName}` : "",
    `${candidate.connectionId}.${candidate.sourceName}`,
    candidate.schema ? `${candidate.connectionId}.${candidate.schema}.${candidate.sourceName}` : ""
  ].filter((value): value is string => Boolean(value));
  return variants.find((variant) => normalizeSourceRef(variant) === normalized);
}

function isExcluded(name: string, excluded: ReadonlySet<string>): boolean {
  return excluded.has(normalizeColumnName(name));
}

type RefKind = "column" | "measure" | "segment";

/**
 * Verify every field/measure/segment reference against one candidate source.
 * Bare refs are qualified only after the declared name is confirmed; unique
 * case-insensitive matches return a correction, never a silent guess.
 */
export function verifyCandidateQueryArgs(input: {
  originalArgs: Record<string, unknown>;
  candidate: QuerySourceRef;
  facts: SourceFieldFacts | undefined;
  excluded?: ReadonlySet<string> | "unavailable";
}): CandidateVerification {
  const { originalArgs, candidate, facts, excluded } = input;
  // Missing facts or a missing/unavailable exposure decision can never prove
  // visibility; fail closed instead of treating the source as unrestricted.
  if (!excluded || excluded === "unavailable" || !facts) return { ok: false, reason: "exposure" };
  if (!originalArgs || typeof originalArgs !== "object" || Array.isArray(originalArgs)) {
    return { ok: false, reason: "complex_expression" };
  }
  if (facts.columns.length === 0 && facts.measures.length === 0 && facts.segments.length === 0) {
    return { ok: false, reason: "fact_unknown" };
  }
  const exclusions = excluded;

  const fail = (reason: VerificationFailureReason): CandidateVerification => ({
    ok: false,
    reason
  });

  // Only known query arguments may be carried into a recommended example.
  for (const key of Object.keys(originalArgs)) {
    if (!ALLOWED_ARG_KEYS.has(key)) return fail("complex_expression");
  }
  for (const key of UNVERIFIABLE_ARG_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(originalArgs, key)) continue;
    const value = originalArgs[key];
    const nonEmpty = typeof value === "string"
      ? value.trim().length > 0
      : Array.isArray(value)
        ? value.length > 0
        : Boolean(value);
    if (nonEmpty) return fail("complex_expression");
  }
  const limit = originalArgs.limit;
  if (limit !== undefined
    && (typeof limit !== "number" || !Number.isFinite(limit) || !Number.isInteger(limit) || limit <= 0)) {
    return fail("complex_expression");
  }
  const includeEmpty = originalArgs.include_empty;
  if (includeEmpty !== undefined && typeof includeEmpty !== "boolean") {
    return fail("complex_expression");
  }

  // Every identity alias present must agree with the candidate source.
  for (const key of CONNECTION_KEYS) {
    const value = originalArgs[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return fail("source_conflict");
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (normalizeSourceRef(trimmed) !== normalizeSourceRef(candidate.connectionId)) {
      return fail("source_conflict");
    }
  }
  for (const key of SOURCE_KEYS) {
    const value = originalArgs[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return fail("source_conflict");
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (!canonicalSourcePrefix(trimmed, candidate)) return fail("source_conflict");
  }
  if (
    originalArgs.order_by !== undefined
    && originalArgs.orderBy !== undefined
    && !isDeepStrictEqual(originalArgs.order_by, originalArgs.orderBy)
  ) {
    return fail("complex_expression");
  }

  const corrections: FieldCorrection[] = [];
  const addCorrection = (correction: FieldCorrection | undefined) => {
    if (!correction) return;
    if (correction.from === correction.to) return;
    if (!corrections.some((item) => item.from === correction.from && item.to === correction.to)) {
      corrections.push(correction);
    }
  };
  let verifiedCount = 0;

  const declaredFor = (kind: RefKind): readonly string[] => (
    kind === "column" ? facts.columns : kind === "measure" ? facts.measures : facts.segments
  );

  const rewriteRef = (
    raw: string,
    kind: RefKind
  ): { ok: true; value: string } | { ok: false; reason: "complex_expression" | "unverified_field" | "exposure" } => {
    const value = raw.trim();
    if (!value) return { ok: false, reason: "unverified_field" };
    if (!isSimpleRef(value)) return { ok: false, reason: "complex_expression" };
    const lastDot = value.lastIndexOf(".");
    const leaf = lastDot > 0 ? value.slice(lastDot + 1) : value;
    if (!IDENTIFIER.test(leaf)) return { ok: false, reason: "complex_expression" };
    const declared = declaredFor(kind);
    const resolved = resolveDeclaredName(leaf, declared);
    if (!resolved) {
      // A single dangling identifier may still be a well-formed check; treat
      // unqualified/qualified shape errors as unverified rather than complex.
      return { ok: false, reason: "unverified_field" };
    }
    if (isExcluded(resolved.name, exclusions)) return { ok: false, reason: "exposure" };
    if (lastDot <= 0) {
      addCorrection(resolved.correction);
      return { ok: true, value: `${candidate.sourceName}.${resolved.name}` };
    }
    const rawPrefix = value.slice(0, lastDot);
    const prefix = canonicalSourcePrefix(rawPrefix, candidate);
    if (!prefix) return { ok: false, reason: "unverified_field" };
    if (prefix !== rawPrefix) addCorrection({ from: rawPrefix, to: prefix });
    addCorrection(resolved.correction);
    return { ok: true, value: `${prefix}.${resolved.name}` };
  };

  // Explicit SUM(<single declared numeric column>) only; any other expression
  // (nested functions, arithmetic, multiple args, COUNT/AVG, DISTINCT) is rejected.
  const rewriteAggregateColumnRef = (
    inner: string,
    requireNumeric: boolean
  ): { ok: true; value: string } | { ok: false; reason: "complex_expression" | "unverified_field" | "exposure" } => {
    const value = inner.trim();
    if (!isSimpleRef(value)) return { ok: false, reason: "complex_expression" };
    const lastDot = value.lastIndexOf(".");
    const leaf = lastDot > 0 ? value.slice(lastDot + 1) : value;
    if (!IDENTIFIER.test(leaf)) return { ok: false, reason: "complex_expression" };
    const resolved = resolveDeclaredName(leaf, facts.columns);
    if (!resolved) return { ok: false, reason: "unverified_field" };
    if (requireNumeric && !(facts.numericColumns ?? []).includes(resolved.name)) {
      return { ok: false, reason: "unverified_field" };
    }
    if (isExcluded(resolved.name, exclusions)) return { ok: false, reason: "exposure" };
    if (lastDot <= 0) {
      addCorrection(resolved.correction);
      return { ok: true, value: `${candidate.sourceName}.${resolved.name}` };
    }
    const rawPrefix = value.slice(0, lastDot);
    const prefix = canonicalSourcePrefix(rawPrefix, candidate);
    if (!prefix) return { ok: false, reason: "unverified_field" };
    if (prefix !== rawPrefix) addCorrection({ from: rawPrefix, to: prefix });
    addCorrection(resolved.correction);
    return { ok: true, value: `${prefix}.${resolved.name}` };
  };

  const rewriteMeasureExpr = (
    raw: string
  ): { ok: true; value: string } | { ok: false; reason: "complex_expression" | "unverified_field" | "exposure" } => {
    const value = raw.trim();
    if (!value) return { ok: false, reason: "unverified_field" };
    if (isSimpleRef(value)) return rewriteRef(value, "measure");
    const sumMatch = /^SUM\s*\(([^()]*)\)$/i.exec(value);
    if (sumMatch) {
      const inner = sumMatch[1]!.trim();
      if (!inner) return { ok: false, reason: "complex_expression" };
      const column = rewriteAggregateColumnRef(inner, true);
      if (!column.ok) return column;
      return { ok: true, value: `SUM(${column.value})` };
    }
    const countMatch = /^COUNT\s*\(([^()]*)\)$/i.exec(value);
    if (countMatch) {
      const inner = countMatch[1]!.trim();
      if (!inner) return { ok: false, reason: "complex_expression" };
      const distinct = /^DISTINCT\s+([\s\S]+)$/i.exec(inner);
      if (distinct) {
        const ref = distinct[1]!.trim();
        if (!isSimpleRef(ref)) return { ok: false, reason: "complex_expression" };
        const column = rewriteAggregateColumnRef(ref, false);
        if (!column.ok) return column;
        return { ok: true, value: `COUNT(DISTINCT ${column.value})` };
      }
      if (inner === "*" || /\s/.test(inner)) return { ok: false, reason: "complex_expression" };
      const column = rewriteAggregateColumnRef(inner, false);
      if (!column.ok) return column;
      return { ok: true, value: `COUNT(${column.value})` };
    }
    return { ok: false, reason: "complex_expression" };
  };

  const resolveColumnOrMeasure = (
    raw: string
  ): { ok: true; value: string } | { ok: false; reason: "complex_expression" | "unverified_field" | "exposure" } => {
    const column = rewriteRef(raw, "column");
    if (column.ok) return column;
    if (column.reason === "exposure" || column.reason === "complex_expression") return column;
    const measure = rewriteRef(raw, "measure");
    return measure;
  };

  const declaredAliases = new Map<string, number>();
  const recordAlias = (name: unknown): void => {
    if (typeof name !== "string") return;
    const trimmed = name.trim();
    if (!trimmed || trimmed.includes(".")) return;
    declaredAliases.set(trimmed, (declaredAliases.get(trimmed) ?? 0) + 1);
  };
  const isUniqueAlias = (field: string): boolean => declaredAliases.get(field) === 1;

  const next: Record<string, unknown> = {
    connectionId: candidate.connectionId,
    sourceName: candidate.sourceName
  };
  if (limit !== undefined) next.limit = limit;
  if (includeEmpty !== undefined) next.include_empty = includeEmpty;

  // measures
  if (originalArgs.measures !== undefined) {
    if (!Array.isArray(originalArgs.measures)) return fail("complex_expression");
    const rewrittenMeasures: unknown[] = [];
    for (const item of originalArgs.measures) {
      if (typeof item === "string") {
        const result = rewriteMeasureExpr(item);
        if (!result.ok) return fail(result.reason);
        rewrittenMeasures.push(result.value);
        verifiedCount += 1;
        continue;
      }
      const object = asRecord(item);
      if (!object) return fail("complex_expression");
      if (Object.keys(object).some((key) => key !== "expr" && key !== "name")) {
        return fail("complex_expression");
      }
      if (typeof object.expr !== "string" || !object.expr.trim()) {
        return fail("complex_expression");
      }
      let name: string | undefined;
      if (object.name !== undefined) {
        if (!isSafeAliasName(object.name)) return fail("complex_expression");
        name = object.name;
      }
      const result = rewriteMeasureExpr(object.expr);
      if (!result.ok) return fail(result.reason);
      // Keep object measure shape (name alias / aggregation semantics) instead
      // of flattening it into a bare string.
      const rewritten: Record<string, unknown> = { expr: result.value };
      if (name !== undefined) rewritten.name = name;
      recordAlias(name);
      rewrittenMeasures.push(rewritten);
      verifiedCount += 1;
    }
    next.measures = rewrittenMeasures;
  }

  // dimensions
  if (originalArgs.dimensions !== undefined) {
    if (!Array.isArray(originalArgs.dimensions)) return fail("complex_expression");
    const rewrittenDimensions: unknown[] = [];
    for (const item of originalArgs.dimensions) {
      if (typeof item === "string") {
        const result = rewriteRef(item, "column");
        if (!result.ok) return fail(result.reason);
        rewrittenDimensions.push(result.value);
        verifiedCount += 1;
        continue;
      }
      const object = asRecord(item);
      if (!object) return fail("complex_expression");
      if (Object.keys(object).some((key) => key !== "field" && key !== "name" && key !== "granularity")) {
        return fail("complex_expression");
      }
      if (typeof object.field !== "string" || !object.field.trim()) return fail("complex_expression");
      let granularity: string | undefined;
      if (object.granularity !== undefined) {
        if (!isSafeAliasName(object.granularity)) return fail("complex_expression");
        granularity = object.granularity;
      }
      let name: string | undefined;
      if (object.name !== undefined) {
        if (!isSafeAliasName(object.name)) return fail("complex_expression");
        name = object.name;
      }
      const result = rewriteRef(object.field, "column");
      if (!result.ok) return fail(result.reason);
      const rewritten: Record<string, unknown> = { field: result.value };
      if (granularity !== undefined) rewritten.granularity = granularity;
      if (name !== undefined) rewritten.name = name;
      if (name !== undefined && !(granularity ?? "").trim()) recordAlias(name);
      rewrittenDimensions.push(rewritten);
      verifiedCount += 1;
    }
    next.dimensions = rewrittenDimensions;
  }

  // segments
  if (originalArgs.segments !== undefined) {
    if (!Array.isArray(originalArgs.segments)) return fail("complex_expression");
    const rewrittenSegments: unknown[] = [];
    for (const item of originalArgs.segments) {
      if (typeof item !== "string") return fail("complex_expression");
      const result = rewriteRef(item, "segment");
      if (!result.ok) return fail(result.reason);
      rewrittenSegments.push(result.value);
      verifiedCount += 1;
    }
    next.segments = rewrittenSegments;
  }

  // filters (structured only; free-form SQL expressions stay conservative)
  if (originalArgs.filters !== undefined) {
    const rewriteFilterNode = (
      node: unknown
    ): { ok: true; value: unknown } | { ok: false; reason: "complex_expression" | "unverified_field" | "exposure" } => {
      const object = asRecord(node);
      if (!object) return { ok: false, reason: "complex_expression" };
      const keys = Object.keys(object);
      const hasAnd = keys.includes("and");
      const hasOr = keys.includes("or");
      if (hasAnd || hasOr) {
        if (keys.length !== 1) return { ok: false, reason: "complex_expression" };
        const key = hasAnd ? "and" : "or";
        const children = object[key];
        if (!Array.isArray(children) || children.length === 0) {
          return { ok: false, reason: "complex_expression" };
        }
        const rewrittenChildren: unknown[] = [];
        for (const child of children) {
          const result = rewriteFilterNode(child);
          if (!result.ok) return result;
          rewrittenChildren.push(result.value);
        }
        return { ok: true, value: { [key]: rewrittenChildren } };
      }
      for (const key of keys) {
        if (key !== "field" && key !== "op" && key !== "value" && key !== "values") {
          return { ok: false, reason: "complex_expression" };
        }
      }
      if (typeof object.field !== "string") return { ok: false, reason: "complex_expression" };
      const result = resolveColumnOrMeasure(object.field);
      if (!result.ok) return result;
      const rewritten: Record<string, unknown> = { field: result.value };
      if (object.op !== undefined) {
        if (typeof object.op !== "string") return { ok: false, reason: "complex_expression" };
        const op = object.op.trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
        if (!FILTER_OP_ALIASES.has(op)) return { ok: false, reason: "complex_expression" };
        rewritten.op = object.op;
      }
      const hasValue = Object.prototype.hasOwnProperty.call(object, "value");
      const hasValues = Object.prototype.hasOwnProperty.call(object, "values");
      if (hasValue && hasValues) return { ok: false, reason: "complex_expression" };
      if (hasValue) {
        if (object.value === undefined) return { ok: false, reason: "complex_expression" };
        rewritten.value = object.value;
      }
      if (hasValues) {
        if (object.values === undefined) return { ok: false, reason: "complex_expression" };
        rewritten.values = object.values;
      }
      return { ok: true, value: rewritten };
    };
    const countLeaves = (value: unknown): number => {
      if (Array.isArray(value)) return value.reduce((sum, item) => sum + countLeaves(item), 0);
      const object = asRecord(value);
      if (!object) return 0;
      if (object.and !== undefined) return countLeaves(object.and);
      if (object.or !== undefined) return countLeaves(object.or);
      return typeof object.field === "string" ? 1 : 0;
    };
    if (Array.isArray(originalArgs.filters)) {
      const rewrittenFilters: unknown[] = [];
      for (const item of originalArgs.filters) {
        const result = rewriteFilterNode(item);
        if (!result.ok) return fail(result.reason);
        rewrittenFilters.push(result.value);
      }
      verifiedCount += countLeaves(rewrittenFilters);
      next.filters = rewrittenFilters;
    } else {
      const rewrittenFilters = rewriteFilterNode(originalArgs.filters);
      if (!rewrittenFilters.ok) return fail(rewrittenFilters.reason);
      const count = countLeaves(rewrittenFilters.value);
      if (count === 0) return fail("no_fields");
      verifiedCount += count;
      next.filters = rewrittenFilters.value;
    }
  }

  // order_by / orderBy
  for (const key of ["order_by", "orderBy"] as const) {
    const order = originalArgs[key];
    if (order === undefined) continue;
    if (!Array.isArray(order)) return fail("complex_expression");
    const rewrittenOrder: unknown[] = [];
    for (const item of order) {
      if (typeof item === "string") {
        const field = item.trim();
        if (!field) return fail("complex_expression");
        if (isUniqueAlias(field)) {
          rewrittenOrder.push(item);
          verifiedCount += 1;
          continue;
        }
        const result = resolveColumnOrMeasure(item);
        if (!result.ok) return fail(result.reason);
        rewrittenOrder.push(result.value);
        verifiedCount += 1;
        continue;
      }
      const object = asRecord(item);
      if (!object) return fail("complex_expression");
      if (Object.keys(object).some((entry) => entry !== "field" && entry !== "direction")) {
        return fail("complex_expression");
      }
      if (typeof object.field !== "string" || !object.field.trim()) {
        return fail("complex_expression");
      }
      let direction: "asc" | "desc" | undefined;
      if (object.direction !== undefined) {
        if (object.direction !== "asc" && object.direction !== "desc") {
          return fail("complex_expression");
        }
        direction = object.direction;
      }
      const field = object.field.trim();
      if (isUniqueAlias(field)) {
        const rewritten: Record<string, unknown> = { field: object.field };
        if (direction !== undefined) rewritten.direction = direction;
        rewrittenOrder.push(rewritten);
        verifiedCount += 1;
        continue;
      }
      const result = resolveColumnOrMeasure(object.field);
      if (!result.ok) return fail(result.reason);
      const rewritten: Record<string, unknown> = { field: result.value };
      if (direction !== undefined) rewritten.direction = direction;
      rewrittenOrder.push(rewritten);
      verifiedCount += 1;
    }
    next[key] = rewrittenOrder;
  }

  if (verifiedCount === 0) return { ok: false, reason: "no_fields" };
  return { ok: true, args: next, corrections, verifiedCount };
}

export function planVerifiedDenialQueryExamples(input: {
  originalArgs: Record<string, unknown>;
  candidates: readonly QuerySourceRef[];
  factsBySource: ReadonlyMap<string, SourceFieldFacts>;
  exclusionsBySource?: ReadonlyMap<string, ReadonlySet<string> | "unavailable">;
}): {
  examples: Array<DenialExample & { corrections: FieldCorrection[] }>;
  notes: string[];
  failedCandidates: number;
  complex: boolean;
} {
  const examples: Array<DenialExample & { corrections: FieldCorrection[] }> = [];
  const notes: string[] = [];
  let failedCandidates = 0;
  let complex = false;
  for (const candidate of input.candidates) {
    const key = sourceFactKey(candidate);
    const facts = input.factsBySource.get(key);
    const exclusions = input.exclusionsBySource?.get(key) ?? "unavailable";
    const verification = verifyCandidateQueryArgs({
      originalArgs: input.originalArgs,
      candidate,
      facts,
      excluded: exclusions
    });
    if (!verification.ok) {
      failedCandidates += 1;
      if (verification.reason === "complex_expression") complex = true;
      continue;
    }
    examples.push({
      source: candidate.sourceName,
      args: verification.args,
      corrections: verification.corrections
    });
    for (const correction of verification.corrections) {
      notes.push(
        `来源「${candidate.sourceName}」中「${correction.from}」应按声明写作「${correction.to}」（区分大小写）。`
      );
    }
  }
  return { examples, notes, failedCandidates, complex };
}

export async function createVerifiedDenialQueryExamples(input: {
  originalArgs: Record<string, unknown>;
  candidates: readonly QuerySourceRef[];
}): Promise<ReturnType<typeof planVerifiedDenialQueryExamples>> {
  const unavailableExclusions = (): Map<string, ReadonlySet<string> | "unavailable"> =>
    new Map(input.candidates.map((candidate) => [sourceFactKey(candidate), "unavailable" as const]));
  const [factsBySource, exclusionsBySource] = await Promise.all([
    loadSourceFieldFacts(input.candidates).catch(() => new Map<string, SourceFieldFacts>()),
    loadSourceExposureExclusions(input.candidates).catch(unavailableExclusions)
  ]);
  return planVerifiedDenialQueryExamples({
    originalArgs: input.originalArgs,
    candidates: input.candidates,
    factsBySource,
    exclusionsBySource
  });
}

// ─── Verified upstream failure recovery across visible sources ──────────────

type RecoverySourceContext = {
  ref: QuerySourceRef;
  facts: SourceFieldFacts;
  exclusions: ReadonlySet<string>;
};

type RecoveryRefSuccess = {
  ok: true;
  value: string;
  ctx: RecoverySourceContext;
  name: string;
  corrections: FieldCorrection[];
};

type RecoveryRefFailure = {
  ok: false;
  reason: "complex_expression" | "unverified_field" | "exposure";
  ambiguous?: boolean;
};

type RecoveryRefResult = RecoveryRefSuccess | RecoveryRefFailure;

export type VerifiedRecoveryQueryExample = {
  source: string;
  sources: string[];
  args: Record<string, unknown>;
  corrections: FieldCorrection[];
};

function resolveRecoverySourcePrefix(
  prefix: string,
  refs: readonly QuerySourceRef[]
): { ref: QuerySourceRef; prefix: string } | "ambiguous" | undefined {
  const seen = new Set<string>();
  const matches: Array<{ ref: QuerySourceRef; prefix: string }> = [];
  for (const ref of refs) {
    const key = sourceFactKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    const canonical = canonicalSourcePrefix(prefix, ref);
    if (canonical) matches.push({ ref, prefix: canonical });
  }
  if (matches.length === 0) return undefined;
  if (matches.length > 1) return "ambiguous";
  return matches[0];
}

function declaredNamesForContext(ctx: RecoverySourceContext, kind: RefKind): readonly string[] {
  return kind === "column"
    ? ctx.facts.columns
    : kind === "measure"
      ? ctx.facts.measures
      : ctx.facts.segments;
}

function resolveLeafAcrossContexts(
  leaf: string,
  kind: RefKind,
  contexts: readonly RecoverySourceContext[]
): { ok: true; ctx: RecoverySourceContext; name: string; correction?: FieldCorrection }
  | { ok: false; ambiguous: boolean } {
  const matches: Array<{ ctx: RecoverySourceContext; name: string; correction?: FieldCorrection }> = [];
  let ambiguous = false;
  for (const ctx of contexts) {
    const declared = declaredNamesForContext(ctx, kind);
    const resolved = resolveDeclaredName(leaf, declared);
    if (resolved) {
      matches.push({ ctx, name: resolved.name, correction: resolved.correction });
      continue;
    }
    if (IDENTIFIER.test(leaf) && !declared.includes(leaf)) {
      const loose = [...new Set(declared.filter((name) => name.toLowerCase() === leaf.toLowerCase()))];
      if (loose.length > 1) ambiguous = true;
    }
  }
  if (ambiguous || matches.length !== 1) {
    return { ok: false, ambiguous: ambiguous || matches.length > 1 };
  }
  const only = matches[0]!;
  return { ok: true, ctx: only.ctx, name: only.name, correction: only.correction };
}

function sourceNameUniquelyResolves(
  ctx: RecoverySourceContext,
  contexts: readonly RecoverySourceContext[]
): boolean {
  const match = resolveRecoverySourcePrefix(ctx.ref.sourceName, contexts.map((item) => item.ref));
  return Boolean(match && match !== "ambiguous" && sourceFactKey(match.ref) === sourceFactKey(ctx.ref));
}

function rewriteRecoveryFieldRef(
  raw: string,
  kind: RefKind,
  contexts: readonly RecoverySourceContext[]
): RecoveryRefResult {
  const value = raw.trim();
  if (!value) return { ok: false, reason: "unverified_field" };
  if (!isSimpleRef(value)) return { ok: false, reason: "complex_expression" };
  const lastDot = value.lastIndexOf(".");
  const leaf = lastDot > 0 ? value.slice(lastDot + 1) : value;
  if (!IDENTIFIER.test(leaf)) return { ok: false, reason: "complex_expression" };
  if (lastDot <= 0) {
    const resolved = resolveLeafAcrossContexts(leaf, kind, contexts);
    if (!resolved.ok) {
      return {
        ok: false,
        reason: "unverified_field",
        ...(resolved.ambiguous ? { ambiguous: true } : {})
      };
    }
    if (!sourceNameUniquelyResolves(resolved.ctx, contexts)) {
      return { ok: false, reason: "unverified_field", ambiguous: true };
    }
    if (isExcluded(resolved.name, resolved.ctx.exclusions)) {
      return { ok: false, reason: "exposure" };
    }
    const corrections: FieldCorrection[] = [];
    if (resolved.correction) corrections.push(resolved.correction);
    return {
      ok: true,
      value: `${resolved.ctx.ref.sourceName}.${resolved.name}`,
      ctx: resolved.ctx,
      name: resolved.name,
      corrections
    };
  }
  const rawPrefix = value.slice(0, lastDot);
  const prefixMatch = resolveRecoverySourcePrefix(rawPrefix, contexts.map((item) => item.ref));
  if (!prefixMatch || prefixMatch === "ambiguous") {
    return {
      ok: false,
      reason: "unverified_field",
      ...(prefixMatch === "ambiguous" ? { ambiguous: true } : {})
    };
  }
  const ctx = contexts.find((item) => sourceFactKey(item.ref) === sourceFactKey(prefixMatch.ref));
  if (!ctx) return { ok: false, reason: "unverified_field" };
  const resolved = resolveDeclaredName(leaf, declaredNamesForContext(ctx, kind));
  if (!resolved) return { ok: false, reason: "unverified_field" };
  if (isExcluded(resolved.name, ctx.exclusions)) return { ok: false, reason: "exposure" };
  const corrections: FieldCorrection[] = [];
  if (prefixMatch.prefix !== rawPrefix) {
    corrections.push({ from: rawPrefix, to: prefixMatch.prefix });
  }
  if (resolved.correction) corrections.push(resolved.correction);
  return {
    ok: true,
    value: `${prefixMatch.prefix}.${resolved.name}`,
    ctx,
    name: resolved.name,
    corrections
  };
}

function rewriteRecoveryAggregateColumn(
  rawInner: string,
  requireNumeric: boolean,
  contexts: readonly RecoverySourceContext[]
): RecoveryRefResult {
  const value = rawInner.trim();
  if (!isSimpleRef(value)) return { ok: false, reason: "complex_expression" };
  const result = rewriteRecoveryFieldRef(value, "column", contexts);
  if (!result.ok) return result;
  if (requireNumeric && !(result.ctx.facts.numericColumns ?? []).includes(result.name)) {
    return { ok: false, reason: "unverified_field" };
  }
  return result;
}

function rewriteRecoveryMeasureExpr(
  raw: string,
  contexts: readonly RecoverySourceContext[]
): RecoveryRefResult {
  const value = raw.trim();
  if (!value) return { ok: false, reason: "unverified_field" };
  if (isSimpleRef(value)) return rewriteRecoveryFieldRef(value, "measure", contexts);
  const sumMatch = /^SUM\s*\(([^()]*)\)$/i.exec(value);
  if (sumMatch) {
    const inner = sumMatch[1]!.trim();
    if (!inner) return { ok: false, reason: "complex_expression" };
    const column = rewriteRecoveryAggregateColumn(inner, true, contexts);
    if (!column.ok) return column;
    return { ...column, value: `SUM(${column.value})` };
  }
  const countMatch = /^COUNT\s*\(([^()]*)\)$/i.exec(value);
  if (countMatch) {
    const inner = countMatch[1]!.trim();
    if (!inner) return { ok: false, reason: "complex_expression" };
    const distinct = /^DISTINCT\s+([\s\S]+)$/i.exec(inner);
    if (distinct) {
      const ref = distinct[1]!.trim();
      if (!isSimpleRef(ref)) return { ok: false, reason: "complex_expression" };
      const column = rewriteRecoveryAggregateColumn(ref, false, contexts);
      if (!column.ok) return column;
      return { ...column, value: `COUNT(DISTINCT ${column.value})` };
    }
    if (inner === "*" || /\s/.test(inner)) return { ok: false, reason: "complex_expression" };
    const column = rewriteRecoveryAggregateColumn(inner, false, contexts);
    if (!column.ok) return column;
    return { ...column, value: `COUNT(${column.value})` };
  }
  return { ok: false, reason: "complex_expression" };
}

function resolveRecoveryColumnOrMeasure(
  raw: string,
  contexts: readonly RecoverySourceContext[]
): RecoveryRefResult {
  const column = rewriteRecoveryFieldRef(raw, "column", contexts);
  if (column.ok) return column;
  if (column.reason === "exposure" || column.reason === "complex_expression" || column.ambiguous) {
    return column;
  }
  return rewriteRecoveryFieldRef(raw, "measure", contexts);
}

function simpleRefPrefix(value: string): string | undefined {
  const trimmed = value.trim();
  if (!isSimpleRef(trimmed)) return undefined;
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0) return undefined;
  return trimmed.slice(0, dot);
}

function expressionRefPrefix(raw: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  if (isSimpleRef(value)) return simpleRefPrefix(value);
  const sumMatch = /^SUM\s*\(([^()]*)\)$/i.exec(value);
  if (sumMatch) return simpleRefPrefix(sumMatch[1]!);
  const countMatch = /^COUNT\s*\(([^()]*)\)$/i.exec(value);
  if (countMatch) {
    let inner = countMatch[1]!.trim();
    const distinct = /^DISTINCT\s+([\s\S]+)$/i.exec(inner);
    if (distinct) inner = distinct[1]!.trim();
    if (!inner || inner === "*" || /\s/.test(inner)) return undefined;
    return simpleRefPrefix(inner);
  }
  return undefined;
}

function collectReferencedPrefixes(args: Record<string, unknown>): string[] {
  const prefixes: string[] = [];
  const push = (prefix: string | undefined): void => {
    if (prefix && !prefixes.includes(prefix)) prefixes.push(prefix);
  };
  const collectList = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (typeof item === "string") {
        push(simpleRefPrefix(item));
        continue;
      }
      const record = asRecord(item);
      if (record && typeof record.field === "string") push(simpleRefPrefix(record.field));
    }
  };
  if (Array.isArray(args.measures)) {
    for (const measure of args.measures) {
      if (typeof measure === "string") {
        push(expressionRefPrefix(measure));
        continue;
      }
      const record = asRecord(measure);
      if (record && typeof record.expr === "string") push(expressionRefPrefix(record.expr));
    }
  }
  collectList(args.dimensions);
  collectList(args.segments);
  collectList(args.order_by);
  collectList(args.orderBy);
  if (args.filters !== undefined) {
    const walk = (node: unknown): void => {
      const record = asRecord(node);
      if (!record) return;
      if (Array.isArray(record.and)) for (const child of record.and) walk(child);
      if (Array.isArray(record.or)) for (const child of record.or) walk(child);
      if (typeof record.field === "string") push(simpleRefPrefix(record.field));
    };
    if (Array.isArray(args.filters)) {
      for (const item of args.filters) walk(item);
    } else {
      walk(args.filters);
    }
  }
  return prefixes;
}

/**
 * Select the exact visible source combination a request can safely be
 * repaired against. Explicit source constraints bind one source; otherwise
 * only qualified references identify targets. Ambiguous or unknown prefixes,
 * and multiple candidates with only bare fields, fail closed (no guessing).
 */
export function selectRecoverySourceCombination(input: {
  originalArgs: Record<string, unknown>;
  candidates: readonly QuerySourceRef[];
}): QuerySourceRef[] | undefined {
  const originalArgs = asRecord(input.originalArgs);
  if (!originalArgs) return undefined;
  const seen = new Set<string>();
  const usable: QuerySourceRef[] = [];
  for (const candidate of input.candidates) {
    if (!candidate
      || typeof candidate.connectionId !== "string" || !candidate.connectionId.trim()
      || typeof candidate.sourceName !== "string" || !candidate.sourceName.trim()) {
      continue;
    }
    const key = sourceFactKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    usable.push({
      connectionId: candidate.connectionId,
      ...(candidate.schema !== undefined ? { schema: candidate.schema } : {}),
      sourceName: candidate.sourceName
    });
  }
  if (usable.length === 0) return undefined;

  let requestedConnection: string | undefined;
  for (const key of CONNECTION_KEYS) {
    const value = originalArgs[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (!trimmed) continue;
    const normalized = normalizeSourceRef(trimmed);
    if (requestedConnection === undefined) requestedConnection = normalized;
    else if (requestedConnection !== normalized) return undefined;
  }
  const connected = requestedConnection
    ? usable.filter((candidate) => normalizeSourceRef(candidate.connectionId) === requestedConnection)
    : usable;
  if (connected.length === 0) return undefined;

  const sourceValues: string[] = [];
  for (const key of SOURCE_KEYS) {
    const value = originalArgs[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (trimmed) sourceValues.push(trimmed);
  }
  let explicitSource: QuerySourceRef | undefined;
  for (const value of sourceValues) {
    const match = resolveRecoverySourcePrefix(value, connected);
    if (!match || match === "ambiguous") return undefined;
    if (explicitSource && sourceFactKey(explicitSource) !== sourceFactKey(match.ref)) return undefined;
    explicitSource = match.ref;
  }
  if (explicitSource) return [explicitSource];

  const referenced = collectReferencedPrefixes(originalArgs);
  const chosenKeys = new Set<string>();
  for (const prefix of referenced) {
    const match = resolveRecoverySourcePrefix(prefix, connected);
    if (!match || match === "ambiguous") return undefined;
    chosenKeys.add(sourceFactKey(match.ref));
  }
  if (referenced.length === 0) {
    return connected.length === 1 ? [connected[0]!] : undefined;
  }
  const combination = connected.filter((candidate) => chosenKeys.has(sourceFactKey(candidate)));
  if (combination.length === 0) return undefined;
  const connectionKeys = new Set(combination.map((candidate) => normalizeSourceRef(candidate.connectionId)));
  if (connectionKeys.size !== 1) return undefined;
  return combination;
}

function verifyArgsForContexts(
  originalArgs: Record<string, unknown>,
  contexts: readonly RecoverySourceContext[]
): CandidateVerification {
  if (!originalArgs || typeof originalArgs !== "object" || Array.isArray(originalArgs)) {
    return { ok: false, reason: "complex_expression" };
  }
  if (contexts.length === 0) return { ok: false, reason: "exposure" };
  for (const ctx of contexts) {
    if (ctx.facts.columns.length === 0 && ctx.facts.measures.length === 0 && ctx.facts.segments.length === 0) {
      return { ok: false, reason: "fact_unknown" };
    }
  }
  const fail = (reason: VerificationFailureReason): CandidateVerification => ({
    ok: false,
    reason
  });

  for (const key of Object.keys(originalArgs)) {
    if (!ALLOWED_ARG_KEYS.has(key)) return fail("complex_expression");
  }
  for (const key of UNVERIFIABLE_ARG_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(originalArgs, key)) continue;
    const value = originalArgs[key];
    const nonEmpty = typeof value === "string"
      ? value.trim().length > 0
      : Array.isArray(value)
        ? value.length > 0
        : Boolean(value);
    if (nonEmpty) return fail("complex_expression");
  }
  const limit = originalArgs.limit;
  if (limit !== undefined
    && (typeof limit !== "number" || !Number.isFinite(limit) || !Number.isInteger(limit) || limit <= 0)) {
    return fail("complex_expression");
  }
  const includeEmpty = originalArgs.include_empty;
  if (includeEmpty !== undefined && typeof includeEmpty !== "boolean") {
    return fail("complex_expression");
  }

  const canonicalConnection = contexts[0]!.ref.connectionId;
  for (const ctx of contexts) {
    if (normalizeSourceRef(ctx.ref.connectionId) !== normalizeSourceRef(canonicalConnection)) {
      return fail("source_conflict");
    }
  }
  for (const key of CONNECTION_KEYS) {
    const value = originalArgs[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return fail("source_conflict");
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (normalizeSourceRef(trimmed) !== normalizeSourceRef(canonicalConnection)) {
      return fail("source_conflict");
    }
  }
  for (const key of SOURCE_KEYS) {
    const value = originalArgs[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return fail("source_conflict");
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (contexts.length !== 1) return fail("source_conflict");
    if (!canonicalSourcePrefix(trimmed, contexts[0]!.ref)) return fail("source_conflict");
  }
  if (
    originalArgs.order_by !== undefined
    && originalArgs.orderBy !== undefined
    && !isDeepStrictEqual(originalArgs.order_by, originalArgs.orderBy)
  ) {
    return fail("complex_expression");
  }

  const corrections: FieldCorrection[] = [];
  const addCorrection = (correction: FieldCorrection | undefined) => {
    if (!correction || correction.from === correction.to) return;
    if (!corrections.some((item) => item.from === correction.from && item.to === correction.to)) {
      corrections.push(correction);
    }
  };
  const addCorrections = (items: readonly FieldCorrection[]) => {
    for (const item of items) addCorrection(item);
  };
  let verifiedCount = 0;

  const declaredAliases = new Map<string, number>();
  const recordAlias = (name: unknown): void => {
    if (typeof name !== "string") return;
    const trimmed = name.trim();
    if (!trimmed || trimmed.includes(".")) return;
    declaredAliases.set(trimmed, (declaredAliases.get(trimmed) ?? 0) + 1);
  };
  const isUniqueAlias = (field: string): boolean => declaredAliases.get(field) === 1;

  const next: Record<string, unknown> = { connectionId: canonicalConnection };
  if (contexts.length === 1) next.sourceName = contexts[0]!.ref.sourceName;
  if (limit !== undefined) next.limit = limit;
  if (includeEmpty !== undefined) next.include_empty = includeEmpty;

  if (originalArgs.measures !== undefined) {
    if (!Array.isArray(originalArgs.measures)) return fail("complex_expression");
    const rewrittenMeasures: unknown[] = [];
    for (const item of originalArgs.measures) {
      if (typeof item === "string") {
        const result = rewriteRecoveryMeasureExpr(item, contexts);
        if (!result.ok) return fail(result.reason);
        addCorrections(result.corrections);
        rewrittenMeasures.push(result.value);
        verifiedCount += 1;
        continue;
      }
      const object = asRecord(item);
      if (!object) return fail("complex_expression");
      if (Object.keys(object).some((key) => key !== "expr" && key !== "name")) {
        return fail("complex_expression");
      }
      if (typeof object.expr !== "string" || !object.expr.trim()) {
        return fail("complex_expression");
      }
      let name: string | undefined;
      if (object.name !== undefined) {
        if (!isSafeAliasName(object.name)) return fail("complex_expression");
        name = object.name;
      }
      const result = rewriteRecoveryMeasureExpr(object.expr, contexts);
      if (!result.ok) return fail(result.reason);
      addCorrections(result.corrections);
      const rewritten: Record<string, unknown> = { expr: result.value };
      if (name !== undefined) rewritten.name = name;
      recordAlias(name);
      rewrittenMeasures.push(rewritten);
      verifiedCount += 1;
    }
    next.measures = rewrittenMeasures;
  }

  if (originalArgs.dimensions !== undefined) {
    if (!Array.isArray(originalArgs.dimensions)) return fail("complex_expression");
    const rewrittenDimensions: unknown[] = [];
    for (const item of originalArgs.dimensions) {
      if (typeof item === "string") {
        const result = rewriteRecoveryFieldRef(item, "column", contexts);
        if (!result.ok) return fail(result.reason);
        addCorrections(result.corrections);
        rewrittenDimensions.push(result.value);
        verifiedCount += 1;
        continue;
      }
      const object = asRecord(item);
      if (!object) return fail("complex_expression");
      if (Object.keys(object).some((key) => key !== "field" && key !== "name" && key !== "granularity")) {
        return fail("complex_expression");
      }
      if (typeof object.field !== "string" || !object.field.trim()) return fail("complex_expression");
      let granularity: string | undefined;
      if (object.granularity !== undefined) {
        if (!isSafeAliasName(object.granularity)) return fail("complex_expression");
        granularity = object.granularity;
      }
      let name: string | undefined;
      if (object.name !== undefined) {
        if (!isSafeAliasName(object.name)) return fail("complex_expression");
        name = object.name;
      }
      const result = rewriteRecoveryFieldRef(object.field, "column", contexts);
      if (!result.ok) return fail(result.reason);
      addCorrections(result.corrections);
      const rewritten: Record<string, unknown> = { field: result.value };
      if (granularity !== undefined) rewritten.granularity = granularity;
      if (name !== undefined) rewritten.name = name;
      if (name !== undefined && !(granularity ?? "").trim()) recordAlias(name);
      rewrittenDimensions.push(rewritten);
      verifiedCount += 1;
    }
    next.dimensions = rewrittenDimensions;
  }

  if (originalArgs.segments !== undefined) {
    if (!Array.isArray(originalArgs.segments)) return fail("complex_expression");
    const rewrittenSegments: unknown[] = [];
    for (const item of originalArgs.segments) {
      if (typeof item !== "string") return fail("complex_expression");
      const result = rewriteRecoveryFieldRef(item, "segment", contexts);
      if (!result.ok) return fail(result.reason);
      addCorrections(result.corrections);
      rewrittenSegments.push(result.value);
      verifiedCount += 1;
    }
    next.segments = rewrittenSegments;
  }

  if (originalArgs.filters !== undefined) {
    const rewriteFilterNode = (
      node: unknown
    ): { ok: true; value: unknown } | RecoveryRefFailure => {
      const object = asRecord(node);
      if (!object) return { ok: false, reason: "complex_expression" };
      const keys = Object.keys(object);
      const hasAnd = keys.includes("and");
      const hasOr = keys.includes("or");
      if (hasAnd || hasOr) {
        if (keys.length !== 1) return { ok: false, reason: "complex_expression" };
        const key = hasAnd ? "and" : "or";
        const children = object[key];
        if (!Array.isArray(children) || children.length === 0) {
          return { ok: false, reason: "complex_expression" };
        }
        const rewrittenChildren: unknown[] = [];
        for (const child of children) {
          const result = rewriteFilterNode(child);
          if (!result.ok) return result;
          rewrittenChildren.push(result.value);
        }
        return { ok: true, value: { [key]: rewrittenChildren } };
      }
      for (const key of keys) {
        if (key !== "field" && key !== "op" && key !== "value" && key !== "values") {
          return { ok: false, reason: "complex_expression" };
        }
      }
      if (typeof object.field !== "string") return { ok: false, reason: "complex_expression" };
      const result = resolveRecoveryColumnOrMeasure(object.field, contexts);
      if (!result.ok) return result;
      addCorrections(result.corrections);
      const rewritten: Record<string, unknown> = { field: result.value };
      if (object.op !== undefined) {
        if (typeof object.op !== "string") return { ok: false, reason: "complex_expression" };
        const op = object.op.trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
        if (!FILTER_OP_ALIASES.has(op)) return { ok: false, reason: "complex_expression" };
        rewritten.op = object.op;
      }
      const hasValue = Object.prototype.hasOwnProperty.call(object, "value");
      const hasValues = Object.prototype.hasOwnProperty.call(object, "values");
      if (hasValue && hasValues) return { ok: false, reason: "complex_expression" };
      if (hasValue) {
        if (object.value === undefined) return { ok: false, reason: "complex_expression" };
        rewritten.value = object.value;
      }
      if (hasValues) {
        if (object.values === undefined) return { ok: false, reason: "complex_expression" };
        rewritten.values = object.values;
      }
      return { ok: true, value: rewritten };
    };
    const countLeaves = (value: unknown): number => {
      if (Array.isArray(value)) return value.reduce((sum, item) => sum + countLeaves(item), 0);
      const object = asRecord(value);
      if (!object) return 0;
      if (object.and !== undefined) return countLeaves(object.and);
      if (object.or !== undefined) return countLeaves(object.or);
      return typeof object.field === "string" ? 1 : 0;
    };
    if (Array.isArray(originalArgs.filters)) {
      const rewrittenFilters: unknown[] = [];
      for (const item of originalArgs.filters) {
        const result = rewriteFilterNode(item);
        if (!result.ok) return fail(result.reason);
        rewrittenFilters.push(result.value);
      }
      verifiedCount += countLeaves(rewrittenFilters);
      next.filters = rewrittenFilters;
    } else {
      const rewrittenFilters = rewriteFilterNode(originalArgs.filters);
      if (!rewrittenFilters.ok) return fail(rewrittenFilters.reason);
      const count = countLeaves(rewrittenFilters.value);
      if (count === 0) return fail("no_fields");
      verifiedCount += count;
      next.filters = rewrittenFilters.value;
    }
  }

  for (const key of ["order_by", "orderBy"] as const) {
    const order = originalArgs[key];
    if (order === undefined) continue;
    if (!Array.isArray(order)) return fail("complex_expression");
    const rewrittenOrder: unknown[] = [];
    for (const item of order) {
      if (typeof item === "string") {
        const field = item.trim();
        if (!field) return fail("complex_expression");
        if (isUniqueAlias(field)) {
          rewrittenOrder.push(item);
          verifiedCount += 1;
          continue;
        }
        const result = resolveRecoveryColumnOrMeasure(item, contexts);
        if (!result.ok) return fail(result.reason);
        addCorrections(result.corrections);
        rewrittenOrder.push(result.value);
        verifiedCount += 1;
        continue;
      }
      const object = asRecord(item);
      if (!object) return fail("complex_expression");
      if (Object.keys(object).some((entry) => entry !== "field" && entry !== "direction")) {
        return fail("complex_expression");
      }
      if (typeof object.field !== "string" || !object.field.trim()) {
        return fail("complex_expression");
      }
      let direction: "asc" | "desc" | undefined;
      if (object.direction !== undefined) {
        if (object.direction !== "asc" && object.direction !== "desc") {
          return fail("complex_expression");
        }
        direction = object.direction;
      }
      const field = object.field.trim();
      if (isUniqueAlias(field)) {
        const rewritten: Record<string, unknown> = { field: object.field };
        if (direction !== undefined) rewritten.direction = direction;
        rewrittenOrder.push(rewritten);
        verifiedCount += 1;
        continue;
      }
      const result = resolveRecoveryColumnOrMeasure(object.field, contexts);
      if (!result.ok) return fail(result.reason);
      addCorrections(result.corrections);
      const rewritten: Record<string, unknown> = { field: result.value };
      if (direction !== undefined) rewritten.direction = direction;
      rewrittenOrder.push(rewritten);
      verifiedCount += 1;
    }
    next[key] = rewrittenOrder;
  }

  if (verifiedCount === 0) return { ok: false, reason: "no_fields" };
  return { ok: true, args: next, corrections, verifiedCount };
}

export function planVerifiedQueryRecoveryExamples(input: {
  originalArgs: Record<string, unknown>;
  candidates: readonly QuerySourceRef[];
  factsBySource: ReadonlyMap<string, SourceFieldFacts>;
  exclusionsBySource: ReadonlyMap<string, ReadonlySet<string> | "unavailable">;
}): { examples: VerifiedRecoveryQueryExample[]; notes: string[]; complex: boolean } {
  const combination = selectRecoverySourceCombination({
    originalArgs: input.originalArgs,
    candidates: input.candidates
  });
  if (!combination) return { examples: [], notes: [], complex: false };
  const contexts: RecoverySourceContext[] = [];
  for (const ref of combination) {
    const key = sourceFactKey(ref);
    const facts = input.factsBySource.get(key);
    const exclusions = input.exclusionsBySource.get(key);
    if (!facts || !exclusions || exclusions === "unavailable") {
      return { examples: [], notes: [], complex: false };
    }
    contexts.push({ ref, facts, exclusions });
  }
  const verification = verifyArgsForContexts(input.originalArgs, contexts);
  if (!verification.ok) {
    return { examples: [], notes: [], complex: verification.reason === "complex_expression" };
  }
  const sources = combination.map((ref) => ref.sourceName);
  const source = sources.length === 1 ? sources[0]! : sources.join("+");
  const notes = verification.corrections.map((correction) =>
    `来源「${sources.join("、")}」中「${correction.from}」应按声明写作「${correction.to}」（区分大小写）。`
  );
  return {
    examples: [{
      source,
      sources,
      args: verification.args,
      corrections: verification.corrections
    }],
    notes,
    complex: false
  };
}

export async function createVerifiedQueryRecoveryExamples(input: {
  originalArgs: Record<string, unknown>;
  candidates: readonly QuerySourceRef[];
}): Promise<ReturnType<typeof planVerifiedQueryRecoveryExamples>> {
  const combination = selectRecoverySourceCombination(input);
  if (!combination) return { examples: [], notes: [], complex: false };
  const unavailable = new Map<string, ReadonlySet<string> | "unavailable">(
    combination.map((ref) => [sourceFactKey(ref), "unavailable" as const])
  );
  const [factsBySource, exclusionsBySource] = await Promise.all([
    loadSourceFieldFacts(combination).catch(() => new Map<string, SourceFieldFacts>()),
    loadSourceExposureExclusions(combination).catch(() => unavailable)
  ]);
  return planVerifiedQueryRecoveryExamples({
    originalArgs: input.originalArgs,
    candidates: combination,
    factsBySource,
    exclusionsBySource
  });
}

/**
 * Guard examples actually emitted in a response: never echo filter literal
 * values, free-text/dangerous aliases or invalid limits. Callers degrade to
 * no example instead of silently dropping filter conditions.
 */
export function isRecoveryExampleSafeForResponse(args: Record<string, unknown>): boolean {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  for (const key of Object.keys(args)) {
    if (!ALLOWED_ARG_KEYS.has(key)) return false;
  }
  const limit = args.limit;
  if (limit !== undefined
    && (typeof limit !== "number" || !Number.isFinite(limit) || !Number.isInteger(limit) || limit <= 0)) {
    return false;
  }
  if (args.include_empty !== undefined && typeof args.include_empty !== "boolean") return false;
  for (const key of ["connectionId", "sourceName"] as const) {
    const value = args[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || !value.trim() || value.length > 128 || /[\s\0]/.test(value)) {
      return false;
    }
  }
  const filterNodeSafe = (node: unknown): boolean => {
    const record = asRecord(node);
    if (!record) return false;
    const keys = Object.keys(record);
    const hasAnd = keys.includes("and");
    const hasOr = keys.includes("or");
    if (hasAnd || hasOr) {
      if (keys.length !== 1) return false;
      const key = hasAnd ? "and" : "or";
      const children = record[key];
      return Array.isArray(children) && children.length > 0 && children.every(filterNodeSafe);
    }
    if (keys.some((key) => key !== "field" && key !== "op" && key !== "value" && key !== "values")) {
      return false;
    }
    if (typeof record.field !== "string") return false;
    if (
      Object.prototype.hasOwnProperty.call(record, "value")
      || Object.prototype.hasOwnProperty.call(record, "values")
    ) {
      return false;
    }
    if (record.op !== undefined) {
      if (typeof record.op !== "string" || record.op.length > 64 || !/^[A-Za-z_<>=! -]+$/.test(record.op)) {
        return false;
      }
    }
    return true;
  };
  if (args.filters !== undefined) {
    if (Array.isArray(args.filters)) {
      if (!args.filters.every(filterNodeSafe)) return false;
    } else if (!filterNodeSafe(args.filters)) {
      return false;
    }
  }
  if (args.measures !== undefined) {
    if (!Array.isArray(args.measures)) return false;
    for (const item of args.measures) {
      if (typeof item === "string") continue;
      const record = asRecord(item);
      if (!record || typeof record.expr !== "string") return false;
      if (record.name !== undefined && !isSafeAliasName(record.name)) return false;
    }
  }
  if (args.dimensions !== undefined) {
    if (!Array.isArray(args.dimensions)) return false;
    for (const item of args.dimensions) {
      if (typeof item === "string") continue;
      const record = asRecord(item);
      if (!record || typeof record.field !== "string") return false;
      if (record.name !== undefined && !isSafeAliasName(record.name)) return false;
      if (record.granularity !== undefined && !isSafeAliasName(record.granularity)) return false;
    }
  }
  return true;
}

type FixedAggregateRef = {
  fn: "sum" | "count";
  distinct: boolean;
  ref: string;
};

function fixedAggregateRef(expr: string): FixedAggregateRef | undefined {
  const value = expr.trim();
  const sumMatch = /^SUM\s*\(([^()]*)\)$/i.exec(value);
  if (sumMatch) {
    const inner = sumMatch[1]!.trim();
    if (!inner || !isSimpleRef(inner)) return undefined;
    return { fn: "sum", distinct: false, ref: inner };
  }
  const countMatch = /^COUNT\s*\(([^()]*)\)$/i.exec(value);
  if (countMatch) {
    let inner = countMatch[1]!.trim();
    let distinct = false;
    const distinctMatch = /^DISTINCT\s+([\s\S]+)$/i.exec(inner);
    if (distinctMatch) {
      distinct = true;
      inner = distinctMatch[1]!.trim();
    }
    if (!inner || inner === "*" || /\s/.test(inner) || !isSimpleRef(inner)) return undefined;
    return { fn: "count", distinct, ref: inner };
  }
  return undefined;
}

function measureExprOf(item: unknown): string | undefined {
  if (typeof item === "string") return item;
  const record = asRecord(item);
  return record && typeof record.expr === "string" ? record.expr : undefined;
}

/**
 * True only when a request contains a bare segment or a fixed aggregate over
 * a bare field that the verifier actually completed to a qualified reference.
 * Used to allow opaque/unknown upstream failures to recover without treating
 * source-name fill, formatting or guesses as proof of an input error.
 */
export function hasProvableRecoveryCompletion(
  originalArgs: Record<string, unknown>,
  verifiedArgs?: Record<string, unknown>
): boolean {
  const original = asRecord(originalArgs);
  if (!original) return false;
  const verified = verifiedArgs === undefined ? undefined : asRecord(verifiedArgs);
  if (verifiedArgs !== undefined && !verified) return false;

  if (Array.isArray(original.segments)) {
    const verifiedSegments = verified && Array.isArray(verified.segments) ? verified.segments : undefined;
    for (let index = 0; index < original.segments.length; index += 1) {
      const raw = original.segments[index];
      if (typeof raw !== "string") continue;
      const value = raw.trim();
      if (!value || value.includes(".") || !IDENTIFIER.test(value)) continue;
      if (verified === undefined) return true;
      const next = verifiedSegments?.[index];
      if (typeof next !== "string") continue;
      const nextValue = next.trim();
      if (!nextValue.includes(".") || nextValue === value) continue;
      const leaf = nextValue.slice(nextValue.lastIndexOf(".") + 1);
      if (leaf.toLowerCase() === value.toLowerCase()) return true;
    }
  }

  if (Array.isArray(original.measures)) {
    const verifiedMeasures = verified && Array.isArray(verified.measures) ? verified.measures : undefined;
    for (let index = 0; index < original.measures.length; index += 1) {
      const originalExpr = measureExprOf(original.measures[index]);
      const originalAgg = originalExpr ? fixedAggregateRef(originalExpr) : undefined;
      if (!originalAgg) continue;
      if (originalAgg.ref.includes(".") || !IDENTIFIER.test(originalAgg.ref)) continue;
      if (verified === undefined) return true;
      const nextExpr = measureExprOf(verifiedMeasures?.[index]);
      const nextAgg = nextExpr ? fixedAggregateRef(nextExpr) : undefined;
      if (!nextAgg || nextAgg.fn !== originalAgg.fn || nextAgg.distinct !== originalAgg.distinct) continue;
      if (!nextAgg.ref.includes(".")) continue;
      const leaf = nextAgg.ref.slice(nextAgg.ref.lastIndexOf(".") + 1);
      if (leaf.toLowerCase() === originalAgg.ref.toLowerCase()) return true;
    }
  }
  return false;
}

/**
 * True when the recommended args are the same submitted query (ignoring JSON
 * key order and source/connection binding aliases). Such examples must never
 * be emitted as a correction for a deterministic input failure.
 */
export function isSameVerifiedQuerySubmission(
  originalArgs: Record<string, unknown>,
  exampleArgs: Record<string, unknown>
): boolean {
  const original = asRecord(originalArgs);
  const example = asRecord(exampleArgs);
  if (!original || !example) return false;
  if (isDeepStrictEqual(original, example)) return true;
  const queryKeys = [
    "measures",
    "dimensions",
    "segments",
    "filters",
    "order_by",
    "orderBy",
    "limit",
    "include_empty"
  ];
  const allowed = new Set<string>([...SOURCE_KEYS, ...CONNECTION_KEYS, ...queryKeys]);
  for (const key of Object.keys(original)) {
    if (!allowed.has(key)) return false;
  }
  for (const key of Object.keys(example)) {
    if (!allowed.has(key)) return false;
  }
  for (const key of queryKeys) {
    if (!isDeepStrictEqual(original[key], example[key])) return false;
  }
  const exampleConnection = typeof example.connectionId === "string" ? example.connectionId : "";
  const exampleSource = typeof example.sourceName === "string" ? example.sourceName : "";
  if (!exampleConnection || !exampleSource) return false;
  let sawSource = false;
  for (const key of SOURCE_KEYS) {
    const value = original[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return false;
    const trimmed = value.trim();
    if (!trimmed) continue;
    sawSource = true;
    const matched = canonicalSourcePrefix(trimmed, {
      connectionId: exampleConnection,
      sourceName: exampleSource
    });
    if (!matched) {
      const normalized = normalizeSourceRef(trimmed);
      const lowerSource = normalizeSourceRef(exampleSource);
      if (
        normalized !== lowerSource
        && normalized !== normalizeSourceRef(`${exampleConnection}.${exampleSource}`)
        && !normalized.endsWith(`.${lowerSource}`)
      ) {
        return false;
      }
    }
  }
  for (const key of CONNECTION_KEYS) {
    const value = original[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return false;
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (normalizeSourceRef(trimmed) !== normalizeSourceRef(exampleConnection)) return false;
  }
  return sawSource;
}

// ─── Upstream query failure classification ──────────────────────────────────

export type UpstreamQueryFailureKind = "input" | "transient" | "authorization" | "governance" | "unknown";

export const UPSTREAM_QUERY_INPUT_GUIDANCE =
  "本次查询的字段、指标或聚合写法未被数据源接受，查询未返回数据结果。"
  + "请核对字段名与大小写、指标名称及聚合写法，先通过可见目录或来源确认后再重新发起查询；不要原样重复提交同一请求。";

const AUTHORIZATION_PATTERNS: readonly RegExp[] = [
  /\bfield_not_exposed\b/i,
  /\brow_policy(?:_[a-z0-9_]+)?\b/i,
  /\bacl_denied\b/i,
  /\baccess denied\b/i,
  /\bpermission denied\b/i,
  /\bnot authorized\b/i,
  /\bunauthorized\b/i,
  /\bforbidden\b/i,
  /权限拒绝|无权限|未授权|越权/
];

const GOVERNANCE_PATTERNS: readonly RegExp[] = [
  /\bfield_exposure_unavailable\b/i,
  /\bsemantic_execution_stale\b/i,
  /\b(?:ops_evidence_)?governance_(?:unready|snapshot_unready|snapshot_filter_forbidden|source_unresolved|source_conflict|multi_source_unsupported)\b/i,
  /\bgovernance_snapshot\b/i,
  /\b(?:caliber|snapshot)_[a-z0-9_]*(?:unready|unavailable|stale|forbidden|missing)\b/i,
  /治理(?:快照)?[^\n]{0,20}(?:未就绪|不可用|禁止|冲突|已过期)/
];

const INPUT_ERROR_PATTERNS: readonly RegExp[] = [
  /\bunknown column\b/i,
  /\bunknown field\b/i,
  /\bunknown identifier\b/i,
  /\bunknown (?:measure|metric|dimension)\b/i,
  /\b(?:column|field|measure|metric|dimension)\b[^\n]{0,120}\b(?:does not exist|doesn't exist|not found|is not defined|unknown|invalid)\b/i,
  /\binvalid (?:column|field|measure|metric|dimension|aggregate|aggregation|expression|group by|order by|sort)\b/i,
  /\bincorrect (?:column|field|measure|metric|dimension)\b/i,
  /\b(?:ER_BAD_FIELD_ERROR|42S22|42703)\b/,
  /\bnot a group by expression\b/i,
  /\bnot in group by\b/i,
  /\b(?:invalid use of group function|aggregate function calls cannot be nested|nested aggregate|can't group on)\b/i,
  /\b(?:invalid|unsupported|nested)\b[^\n]{0,40}\b(?:aggregate|aggregation)\b/i,
  /\b(?:aggregate|aggregation)\b[^\n]{0,40}\b(?:invalid|unsupported|not allowed|nested)\b/i,
  /\b(?:unknown function|function\b[^\n]{0,80}\bdoes not exist)\b/i,
  /(?:字段|列|指标|度量|维度)[^\n]{0,40}(?:不存在|未找到|未定义|无效)/,
  /(?:无效的?聚合|聚合函数[^\n]{0,20}(?:嵌套|无效))/
];

const TRANSIENT_ERROR_PATTERNS: readonly RegExp[] = [
  /\b(?:timeout|timed out|time out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EPIPE|EHOSTUNREACH)\b/i,
  /\bconnection (?:refused|reset|closed|terminated|lost)\b/i,
  /\b(?:deadlock|lock wait timeout|too many connections|server has gone away|lost connection)\b/i,
  /\b(?:service unavailable|temporarily unavailable|try again later|rate limit|too many requests|overloaded|busy|concurrency)\b/i,
  /\b(?:source_timeout|response_timeout|upstream_unavailable|source_circuit_open|query_concurrency_exceeded|meta_concurrency_exceeded|service_draining)\b/i,
  /超时|连接(?:被)?(?:拒绝|重置|中断)|死锁|服务暂不可用|并发|稍后重试|限流/
];

function extractTexts(value: unknown, out: string[], depth = 0): void {
  if (depth > 8 || out.length >= 80) return;
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) extractTexts(item, out, depth + 1);
    return;
  }
  const record = asRecord(value);
  if (!record) return;
  for (const key of ["message", "text", "detail", "error", "msg"]) {
    if (key in record) extractTexts(record[key], out, depth + 1);
  }
  if (Array.isArray(record.content)) extractTexts(record.content, out, depth + 1);
  if (isFailureEnvelopeLike(record)) {
    if (record.data !== undefined) extractTexts(record.data, out, depth + 1);
  }
}

function isFailureEnvelopeLike(record: Record<string, unknown>): boolean {
  const error = asRecord(record.error);
  if (error) return true;
  if (record.isError === true) return true;
  const result = asRecord(record.result);
  return Boolean(result && result.isError === true);
}

/**
 * Extract harmless concatenated error text from an upstream JSON-RPC payload
 * for deterministic classification. The text is never echoed to callers.
 */
export function upstreamFailureText(payload: unknown): string {
  const out: string[] = [];
  if (typeof payload === "string") return payload;
  const envelope = asRecord(payload);
  if (!envelope) return "";
  if (isFailureEnvelopeLike(envelope)) {
    const error = asRecord(envelope.error);
    if (error) extractTexts(error, out);
    const result = asRecord(envelope.result);
    if (result) {
      extractTexts(result.content, out);
      if (isFailureEnvelopeLike(envelope)) extractTexts(result.data, out);
    }
  }
  return out.join("\n");
}

export function classifyUpstreamQueryFailure(input: {
  payload: unknown;
  upstreamStatus?: number;
}): UpstreamQueryFailureKind | undefined {
  const payload = input.payload;
  const envelope = asRecord(payload);
  if (payload === undefined || payload === null) {
    // An unreadable truncated/unanswered reply is not a deterministic input
    // error; keep the existing unconfirmed/transient handling.
    return "transient";
  }
  if (envelope && !isFailureEnvelopeLike(envelope)) {
    // A parsed successful payload is not a failure at all.
    if ("result" in envelope) return undefined;
  }
  const status = input.upstreamStatus ?? 200;
  // Explicit HTTP denials and server/rate-limit statuses always win over
  // error text, so no correction example can be injected.
  if (status === 401 || status === 403) return "authorization";
  const text = upstreamFailureText(payload);
  if (text) {
    if (AUTHORIZATION_PATTERNS.some((pattern) => pattern.test(text))) return "authorization";
    if (GOVERNANCE_PATTERNS.some((pattern) => pattern.test(text))) return "governance";
    if (status === 429 || status >= 500) return "transient";
    if (TRANSIENT_ERROR_PATTERNS.some((pattern) => pattern.test(text))) return "transient";
    if (INPUT_ERROR_PATTERNS.some((pattern) => pattern.test(text))) return "input";
  }
  if (status === 429 || status >= 500) return "transient";
  return "unknown";
}
