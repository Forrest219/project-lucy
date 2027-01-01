/**
 * REQ-0377 — typed expected compile plan builder.
 *
 * Pure, server-side planning: consumes validated compile arguments, published
 * semantic source metadata, verified routing/evidence, the approved
 * disclosable row predicate and the effective query limit policy, and produces
 * an `ExpectedCompilePlan`.
 *
 * The plan is the ONLY source of truth for final SQL AST equivalence. It encodes
 * trusted client + system predicates into the supported filter tree handed to
 * the compile bridge (because the bridge strips `forced_filters`) while keeping
 * an independent typed predicate multiset (`expectedPredicates`) for the final
 * AST proof.
 */
import type { CompileBaseTableEvidence, CompilePartitionKeyEvidence } from "../object-types-sidecar.js";
import type { QueryLimitPolicy } from "../proxy/query-limit-policy.js";
import { parseCompileAclTargetArgs } from "./arguments.js";
import type { CompileDisclosableRowPredicate } from "./disclosure.js";
import type { CompileTargetRoutingResult } from "./evidence.js";
import {
  calendarDateSpanDays,
  containsBackslash,
  containsControlChars,
  isRestrictedIdentifier,
  isValidCalendarDate,
  MAX_SAFE_INTEGER_BIGINT,
  MIN_SAFE_INTEGER_BIGINT
} from "./literals.js";

export const MAX_COMPILE_MEASURES = 8;
export const MAX_COMPILE_DIMENSIONS = 8;
export const MAX_COMPILE_FILTERS = 16;
export const MAX_COMPILE_ORDER_BY = 16;
export const MAX_DATE_RANGE_DAYS = 31;

export type VerifiedCompileRouting = Extract<CompileTargetRoutingResult, { ok: true }>;

export type CompileTargetDialect = "doris" | "mysql";

// ─── Published semantic source metadata ──────────────────────────────────────

export interface CompileSemanticColumn {
  name: string;
  /**
   * Declared column type. Accepts BOTH the canonical published semantic-layer
   * types (`number` / `string` / `time` / `boolean`, enforced by the KTX
   * semantic contract) and explicit SQL types (`decimal(12,2)`, `int`, `date`,
   * `varchar(32)`).
   */
  type: string;
  visible: boolean;
  /** Present when the column is a formula/expression column rather than a base column. */
  expression?: string | null;
  /** Optional dependency list; every dependency must be a visible base column. */
  dependsOn?: readonly string[];
  hiddenDependencies?: readonly string[];
  kind?: "column" | "expression" | "formula" | string;
}

export interface CompileSemanticMeasure {
  name: string;
  aggregation: string;
  /** Direct physical column aggregated by SUM. */
  column?: string;
  /** Multi-column / expression forms are represented so they can be rejected. */
  columns?: readonly string[];
  distinct?: boolean;
  expression?: string | null;
  formula?: string | null;
  dependsOn?: readonly string[];
  hiddenDependencies?: readonly string[];
}

export interface CompileSemanticSource {
  name: string;
  sourceKind?: string;
  /** Published or derived non-empty grain used only for the KTX bridge source. */
  grain?: readonly string[];
  table?: {
    type?: string;
    customSql?: string | null;
    isView?: boolean;
    isExpression?: boolean;
  } | null;
  columns: readonly CompileSemanticColumn[];
  measures: readonly CompileSemanticMeasure[];
  partitionKeys?: readonly CompilePartitionKeyEvidence[];
}

// ─── Expected plan types ─────────────────────────────────────────────────────

export type CompileLiteralSqlKind = "string" | "number";
export type CompileLiteralValueType = "string" | "date" | "number";

export interface ExpectedCompileLiteral {
  sqlKind: CompileLiteralSqlKind;
  valueType: CompileLiteralValueType;
  value: string | number;
}

export interface ExpectedProjectionColumn {
  /** Full semantic key, e.g. `orders.amount_sum`. */
  ref: string;
  /** Semantic short name used as the SQL output alias. */
  alias: string;
  kind: "dimension" | "measure";
  /** Physical column name. */
  column: string;
  aggregation?: "SUM";
  declaredType: string;
  valueCategory: ColumnTypeCategory;
}

export type PredicateOrigin = "client" | "system_row" | "system";

export interface ExpectedCompilePredicate {
  ref: string;
  /** Physical column name (used by the final SQL AST proof). */
  field: string;
  op: "eq" | "gte" | "lt";
  literal: ExpectedCompileLiteral;
  origin: PredicateOrigin;
}

export interface ExpectedOrderByItem {
  ref: string;
  projectionIndex: number;
  alias: string;
  column: string;
  direction: "asc" | "desc";
}

export interface ExpectedCompilePlan {
  connectionId: string;
  sourceName: string;
  dialect: CompileTargetDialect;
  routing: VerifiedCompileRouting;
  physicalTable: string;
  segments: readonly string[];
  columns: readonly ExpectedProjectionColumn[];
  dimensions: readonly ExpectedProjectionColumn[];
  measures: readonly ExpectedProjectionColumn[];
  groupByColumns: readonly string[];
  /** Independent typed AND multiset: client predicates ∪ trusted system predicates. */
  expectedPredicates: readonly ExpectedCompilePredicate[];
  orderBy: readonly ExpectedOrderByItem[];
  limit: number;
  limitWasExplicit: boolean;
  partitionKey: { name: string; dateFormatProof: string } | null;
  rowPredicate: CompileDisclosableRowPredicate;
  /** Compiler request with trusted predicates encoded into the supported filter tree. */
  compileQuery: {
    measures: string[];
    dimensions: Array<{ field: string }>;
    filters: Array<{ field: string; op: "eq" | "gte" | "lt"; value: string | number }>;
    order_by?: Array<{ field: string; direction: "asc" | "desc" }>;
    limit: number;
  };
}

export interface CompileSystemPredicateInput {
  field: string;
  op: "eq" | "gte" | "lt";
  value: string | number;
}

export interface BuildExpectedCompilePlanInput {
  args: unknown;
  /** Raw JSON arguments text used for strict number lexical checks when available. */
  rawArgumentsJson?: string;
  source: CompileSemanticSource;
  routing: VerifiedCompileRouting;
  evidence: CompileBaseTableEvidence;
  rowPredicate: CompileDisclosableRowPredicate;
  limitPolicy: QueryLimitPolicy;
  /** Optional additional server-authoritative predicates (e.g. mandatory partition bounds). */
  systemPredicates?: readonly CompileSystemPredicateInput[];
  /** Existing partition governance decision; `allowed: false` denies external delivery. */
  partitionGovernance?: { allowed: boolean; reason?: string };
  literalPolicy?: { allowEmbeddedQuote?: boolean };
}

export type CompilePlanFailureReason = "invalid_arguments" | "compile_unsupported" | "compile_unavailable";

export type BuildExpectedCompilePlanResult =
  | { ok: true; plan: ExpectedCompilePlan }
  | { ok: false; reason: CompilePlanFailureReason; detail: string };

// ─── Type classification & numeric bounds ────────────────────────────────────

export type ColumnTypeCategory =
  | "int"
  | "decimal"
  | "date"
  | "string"
  | "boolean"
  | "numeric_other"
  | "unsupported";

export function classifyCompileColumnType(rawType: string): ColumnTypeCategory {
  const type = typeof rawType === "string" ? rawType.trim().toLowerCase().replace(/\s+/g, " ") : "";
  if (!type) return "unsupported";
  // Canonical semantic-layer contract types (published manifests/overlays may
  // only carry `string|number|time|boolean`). `number` maps to the exact
  // decimal category with safe-integer bounds (see parseNumericColumnBounds);
  // `time` is treated as a date-capable column just like `date`. Explicit SQL
  // types below remain supported for callers/fixtures that carry them.
  if (type === "number") return "decimal";
  if (type === "time") return "date";
  if (/^(tinyint|smallint|mediumint|int|integer|bigint)(\s*\(\s*\d+\s*\))?(\s+(unsigned|signed))*$/.test(type)) {
    return "int";
  }
  if (/^(decimal|numeric)(\s*\(\s*\d+\s*(,\s*\d+\s*)?\))?(\s+(unsigned|signed))*$/.test(type)) {
    return "decimal";
  }
  if (type === "date") return "date";
  if (/^(varchar|nvarchar|char|nchar|string|text|tinytext|mediumtext|longtext)(\s*\(\s*\d+\s*\))?$/.test(type)) {
    return "string";
  }
  if (/^(bool|boolean|bit)(\s*\(\s*\d+\s*\))?$/.test(type)) return "boolean";
  if (/^(float|double|real|double precision)(\s*\(\s*\d+\s*(,\s*\d+\s*)?\))?(\s+(unsigned|signed))*$/.test(type)) {
    return "numeric_other";
  }
  return "unsupported";
}

export interface NumericColumnBounds {
  category: "int" | "decimal";
  unsigned: boolean;
  min: bigint;
  max: bigint;
  precision?: number;
  scale?: number;
}

function clampToSafe(value: bigint): bigint {
  if (value > MAX_SAFE_INTEGER_BIGINT) return MAX_SAFE_INTEGER_BIGINT;
  if (value < MIN_SAFE_INTEGER_BIGINT) return MIN_SAFE_INTEGER_BIGINT;
  return value;
}

/** Exact integer bounds for INT / DECIMAL(p,s), clamped to the safe-integer contract. */
export function parseNumericColumnBounds(rawType: string): NumericColumnBounds | null {
  const type = typeof rawType === "string" ? rawType.trim().toLowerCase().replace(/\s+/g, " ") : "";
  // Canonical semantic `number` has no published SQL precision; conservatively
  // bound it by the full signed safe-integer range (DECIMAL(16,0) equivalent).
  if (type === "number") {
    return {
      category: "decimal",
      unsigned: false,
      precision: 16,
      scale: 0,
      min: MIN_SAFE_INTEGER_BIGINT,
      max: MAX_SAFE_INTEGER_BIGINT
    };
  }
  const intMatch = /^(tinyint|smallint|mediumint|int|integer|bigint)(\s*\(\s*\d+\s*\))?((\s+(unsigned|signed))*)$/.exec(type);
  if (intMatch) {
    const base = intMatch[1]!;
    const modifiers = intMatch[3] ?? "";
    const unsigned = /\bunsigned\b/.test(modifiers);
    const bits = base === "tinyint" ? 8 : base === "smallint" ? 16 : base === "mediumint" ? 24 : base === "bigint" ? 64 : 32;
    const limit = 1n << BigInt(bits);
    const rawMin = unsigned ? 0n : -(limit >> 1n);
    const rawMax = unsigned ? limit - 1n : (limit >> 1n) - 1n;
    return {
      category: "int",
      unsigned,
      min: clampToSafe(rawMin),
      max: clampToSafe(rawMax)
    };
  }
  const decimalMatch = /^(decimal|numeric)(?:\s*\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\))?((\s+(unsigned|signed))*)$/.exec(type);
  if (decimalMatch) {
    const precision = decimalMatch[2] ? Number(decimalMatch[2]) : 10;
    const scale = decimalMatch[3] ? Number(decimalMatch[3]) : 0;
    const unsigned = /\bunsigned\b/.test(decimalMatch[4] ?? "");
    if (!Number.isSafeInteger(precision) || !Number.isSafeInteger(scale)) return null;
    if (precision < 1 || precision > 65 || scale < 0 || scale > 30 || scale > precision) return null;
    const integerDigits = precision - scale;
    const maxAbs = integerDigits > 0 ? 10n ** BigInt(integerDigits) - 1n : 0n;
    const rawMin = unsigned ? 0n : -maxAbs;
    return {
      category: "decimal",
      unsigned,
      precision,
      scale,
      min: clampToSafe(rawMin),
      max: clampToSafe(maxAbs)
    };
  }
  return null;
}

function isSafeIntegerWithinBounds(value: unknown, bounds: NumericColumnBounds): boolean {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0)) return false;
  const bigintValue = BigInt(value);
  return bigintValue >= bounds.min && bigintValue <= bounds.max;
}

const PROVEN_DATE_PARTITION_PROOFS: ReadonlySet<string> = new Set([
  "date_type",
  "yyyy_mm_dd_string",
  "date",
  "yyyy-mm-dd",
  "yyyy_mm_dd",
  "fixed_yyyy_mm_dd_string"
]);

export function isProvenDateFormatProof(proof: string | undefined | null): boolean {
  return typeof proof === "string" && PROVEN_DATE_PARTITION_PROOFS.has(proof);
}

// ─── Raw JSON lexeme checks ──────────────────────────────────────────────────

interface RawJsonNumber {
  readonly rawNumber: true;
  readonly raw: string;
  readonly value: number;
}

type RawJsonValue = RawJsonNumber | string | boolean | null | RawJsonValue[] | { [key: string]: RawJsonValue };

function isRawJsonNumber(value: RawJsonValue | undefined): value is RawJsonNumber {
  return Boolean(value) && typeof value === "object" && (value as RawJsonNumber).rawNumber === true;
}

const JSON_NUMBER_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/;

class RawJsonParser {
  private index = 0;
  constructor(private readonly text: string) {}

  parse(): { ok: true; value: RawJsonValue } | { ok: false; detail: string } {
    try {
      this.skipWhitespace();
      const value = this.parseValue();
      this.skipWhitespace();
      if (this.index !== this.text.length) return { ok: false, detail: "raw_arguments_trailing" };
      return { ok: true, value };
    } catch {
      return { ok: false, detail: "raw_arguments_invalid" };
    }
  }

  private skipWhitespace(): void {
    while (this.index < this.text.length && /[ \t\n\r]/.test(this.text[this.index]!)) this.index += 1;
  }

  private peek(): string | undefined {
    return this.text[this.index];
  }

  private parseValue(): RawJsonValue {
    this.skipWhitespace();
    const ch = this.peek();
    if (ch === undefined) throw new Error("eof");
    if (ch === "{") return this.parseObject();
    if (ch === "[") return this.parseArray();
    if (ch === '"') return this.parseString();
    if (ch === "t") {
      this.expectLiteral("true");
      return true;
    }
    if (ch === "f") {
      this.expectLiteral("false");
      return false;
    }
    if (ch === "n") {
      this.expectLiteral("null");
      return null;
    }
    return this.parseNumber();
  }

  private expectLiteral(literal: string): void {
    if (this.text.slice(this.index, this.index + literal.length) !== literal) throw new Error("literal");
    this.index += literal.length;
  }

  private parseObject(): { [key: string]: RawJsonValue } {
    this.index += 1; // {
    this.skipWhitespace();
    const object: { [key: string]: RawJsonValue } = {};
    if (this.peek() === "}") {
      this.index += 1;
      return object;
    }
    for (;;) {
      this.skipWhitespace();
      if (this.peek() !== '"') throw new Error("key");
      const key = this.parseString();
      this.skipWhitespace();
      if (this.peek() !== ":") throw new Error("colon");
      this.index += 1;
      const value = this.parseValue();
      if (Object.hasOwn(object, key)) throw new Error("duplicate_key");
      object[key] = value;
      this.skipWhitespace();
      const next = this.peek();
      if (next === ",") {
        this.index += 1;
        continue;
      }
      if (next === "}") {
        this.index += 1;
        return object;
      }
      throw new Error("object");
    }
  }

  private parseArray(): RawJsonValue[] {
    this.index += 1; // [
    this.skipWhitespace();
    const array: RawJsonValue[] = [];
    if (this.peek() === "]") {
      this.index += 1;
      return array;
    }
    for (;;) {
      array.push(this.parseValue());
      this.skipWhitespace();
      const next = this.peek();
      if (next === ",") {
        this.index += 1;
        continue;
      }
      if (next === "]") {
        this.index += 1;
        return array;
      }
      throw new Error("array");
    }
  }

  private parseString(): string {
    if (this.peek() !== '"') throw new Error("string");
    const start = this.index;
    this.index += 1;
    while (this.index < this.text.length) {
      const ch = this.text[this.index]!;
      if (ch === '"') {
        this.index += 1;
        return JSON.parse(this.text.slice(start, this.index)) as string;
      }
      if (ch === "\\") {
        this.index += 2;
        continue;
      }
      if (ch.charCodeAt(0) < 0x20) throw new Error("string_control");
      this.index += 1;
    }
    throw new Error("string_unterminated");
  }

  private parseNumber(): RawJsonNumber {
    const match = JSON_NUMBER_RE.exec(this.text.slice(this.index));
    if (!match) throw new Error("number");
    const raw = match[0];
    this.index += raw.length;
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error("number_non_finite");
    return { rawNumber: true, raw, value };
  }
}

function parseRawJsonWithLexemes(rawText: string): { ok: true; value: RawJsonValue } | { ok: false; detail: string } {
  return new RawJsonParser(rawText).parse();
}

function validateRawJsonLexemes(rawText: string, args: Record<string, unknown>): string | null {
  const parsed = parseRawJsonWithLexemes(rawText);
  if (!parsed.ok) return parsed.detail;
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value) || isRawJsonNumber(parsed.value)) {
    return "raw_arguments_invalid";
  }
  const raw = parsed.value as Record<string, RawJsonValue>;

  if (Object.hasOwn(raw, "limit")) {
    const rawLimit = raw.limit;
    if (!isRawJsonNumber(rawLimit) || typeof args.limit !== "number") {
      return "limit_lexical_invalid";
    }
    if (!/^(0|[1-9][0-9]*)$/.test(rawLimit.raw)) return "limit_lexical_invalid";
    const bigintValue = BigInt(rawLimit.raw);
    if (bigintValue < 1n) return "limit_invalid";
    if (bigintValue > MAX_SAFE_INTEGER_BIGINT) return "limit_overflow";
    if (args.limit !== Number(bigintValue)) return "limit_raw_mismatch";
  }

  const rawFilters = raw.filters;
  if (rawFilters !== undefined) {
    if (!Array.isArray(rawFilters)) return "filters_lexical_invalid";
    const argsFilters = Array.isArray(args.filters) ? (args.filters as unknown[]) : [];
    if (rawFilters.length !== argsFilters.length) return "filters_raw_mismatch";
    for (let index = 0; index < rawFilters.length; index += 1) {
      const rawItem = rawFilters[index];
      const argsItem = argsFilters[index];
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem) || isRawJsonNumber(rawItem)) {
        return "filters_lexical_invalid";
      }
      const rawValue = (rawItem as Record<string, RawJsonValue>).value;
      const argsValue =
        argsItem && typeof argsItem === "object" && !Array.isArray(argsItem)
          ? (argsItem as { value?: unknown }).value
          : undefined;
      if (isRawJsonNumber(rawValue)) {
        if (!/^-?(?:0|[1-9][0-9]*)$/.test(rawValue.raw) || rawValue.raw === "-0") {
          return "numeric_literal_lexical_invalid";
        }
        const bigintValue = BigInt(rawValue.raw);
        if (bigintValue > MAX_SAFE_INTEGER_BIGINT || bigintValue < MIN_SAFE_INTEGER_BIGINT) {
          return "numeric_literal_overflow";
        }
        if (typeof argsValue !== "number" || argsValue !== Number(bigintValue)) {
          return "numeric_literal_raw_mismatch";
        }
      } else if (typeof argsValue === "number") {
        return "numeric_literal_raw_mismatch";
      }
    }
  }
  return null;
}

// ─── Internal resolution helpers ─────────────────────────────────────────────

interface ResolvedColumn {
  column: CompileSemanticColumn;
  category: ColumnTypeCategory;
  numericBounds: NumericColumnBounds | null;
  dateCapable: boolean;
  expressionColumn: boolean;
}

interface PlanContext {
  source: CompileSemanticSource;
  columns: Map<string, ResolvedColumn>;
  partitionKeys: Map<string, CompilePartitionKeyEvidence>;
  literalPolicy: { allowEmbeddedQuote?: boolean };
}

function sourceOfRef(ref: string): string {
  return ref.slice(0, ref.indexOf("."));
}

function shortNameOfRef(ref: string): string {
  return ref.slice(ref.indexOf(".") + 1);
}

function isExpressionColumn(column: CompileSemanticColumn): boolean {
  if (typeof column.kind === "string" && column.kind !== "column") return true;
  return typeof column.expression === "string" && column.expression.trim().length > 0;
}

function sourceShapeUnsupported(source: CompileSemanticSource): boolean {
  const kind = typeof source.sourceKind === "string" ? source.sourceKind.trim().toLowerCase() : "";
  if (["view", "materialized_view", "custom_sql", "expression", "sql", "subquery"].includes(kind)) return true;
  const table = source.table;
  if (!table) return false;
  if (table.isView === true || table.isExpression === true) return true;
  if (typeof table.customSql === "string" && table.customSql.trim().length > 0) return true;
  if (typeof table.type === "string" && /view/i.test(table.type)) return true;
  return false;
}

function resolveColumns(
  source: CompileSemanticSource,
  partitionKeys: readonly CompilePartitionKeyEvidence[]
): { ok: true; columns: Map<string, ResolvedColumn>; partitionMap: Map<string, CompilePartitionKeyEvidence> } | { ok: false; detail: string } {
  const partitionMap = new Map<string, CompilePartitionKeyEvidence>();
  for (const key of partitionKeys) {
    if (!key || typeof key.name !== "string") continue;
    const existing = partitionMap.get(key.name);
    if (!existing || (!isProvenDateFormatProof(existing.dateFormatProof) && isProvenDateFormatProof(key.dateFormatProof))) {
      partitionMap.set(key.name, key);
    }
  }
  const columns = new Map<string, ResolvedColumn>();
  const seenLower = new Map<string, string>();
  for (const column of source.columns ?? []) {
    if (!column || typeof column.name !== "string" || column.name.length === 0) {
      return { ok: false, detail: "source_column_invalid" };
    }
    if (columns.has(column.name)) return { ok: false, detail: "source_column_duplicate" };
    const lower = column.name.toLowerCase();
    const existing = seenLower.get(lower);
    if (existing !== undefined && existing !== column.name) {
      return { ok: false, detail: "source_column_case_collision" };
    }
    seenLower.set(lower, column.name);
    const category = classifyCompileColumnType(column.type);
    const proof = partitionMap.get(column.name);
    const dateCapable = category === "date" || (proof !== undefined && isProvenDateFormatProof(proof.dateFormatProof));
    columns.set(column.name, {
      column,
      category,
      numericBounds: category === "int" || category === "decimal" ? parseNumericColumnBounds(column.type) : null,
      dateCapable,
      expressionColumn: isExpressionColumn(column)
    });
  }
  return { ok: true, columns, partitionMap };
}

function validateColumnDependencies(
  deps: readonly string[] | undefined,
  columns: Map<string, ResolvedColumn>
): string | null {
  if (!deps || deps.length === 0) return null;
  for (const dep of deps) {
    const resolved = columns.get(dep);
    if (!resolved) return "hidden_dependency_missing";
    if (resolved.column.visible !== true) return "hidden_dependency_hidden";
    if (resolved.expressionColumn) return "hidden_dependency_expression";
  }
  return null;
}

function validateStringValue(
  value: unknown,
  policy: { allowEmbeddedQuote?: boolean }
): { ok: true; value: string } | { ok: false; reason: "invalid_arguments" | "compile_unsupported"; detail: string } {
  if (typeof value !== "string") return { ok: false, reason: "invalid_arguments", detail: "implicit_cast" };
  if (value.length < 1 || value.length > 256) {
    return { ok: false, reason: "invalid_arguments", detail: "string_literal_length" };
  }
  if (containsBackslash(value)) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_backslash_unsupported" };
  }
  if (containsControlChars(value)) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_control_character" };
  }
  if (value.includes("'") && policy.allowEmbeddedQuote === false) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_embedded_quote_disallowed" };
  }
  return { ok: true, value };
}

function validateDateValue(
  value: unknown
): { ok: true; value: string } | { ok: false; reason: "invalid_arguments"; detail: string } {
  if (typeof value !== "string") return { ok: false, reason: "invalid_arguments", detail: "implicit_cast" };
  if (!isValidCalendarDate(value)) return { ok: false, reason: "invalid_arguments", detail: "date_value_invalid" };
  return { ok: true, value };
}

function validateNumericValue(
  value: unknown,
  bounds: NumericColumnBounds | null
): { ok: true; value: number } | { ok: false; reason: "invalid_arguments" | "compile_unsupported"; detail: string } {
  if (typeof value !== "number") return { ok: false, reason: "invalid_arguments", detail: "implicit_cast" };
  if (!Number.isSafeInteger(value) || Object.is(value, -0)) {
    return { ok: false, reason: "invalid_arguments", detail: "numeric_literal_invalid" };
  }
  if (!bounds) return { ok: false, reason: "compile_unsupported", detail: "numeric_type_not_exact" };
  if (!isSafeIntegerWithinBounds(value, bounds)) {
    return { ok: false, reason: "invalid_arguments", detail: "numeric_out_of_range" };
  }
  return { ok: true, value };
}

interface ResolvedRawPredicate {
  ref: string;
  field: string;
  op: "eq" | "gte" | "lt";
  literal: ExpectedCompileLiteral;
  origin: PredicateOrigin;
}

function buildPredicateFromColumn(
  ctx: PlanContext,
  input: {
    ref: string;
    op: "eq" | "gte" | "lt";
    value: unknown;
    origin: PredicateOrigin;
    failureReason?: (detail: string) => "invalid_arguments" | "compile_unsupported";
  }
):
  | { ok: true; predicate: ResolvedRawPredicate }
  | { ok: false; reason: "invalid_arguments" | "compile_unsupported"; detail: string } {
  const remapReason = (reason: "invalid_arguments" | "compile_unsupported", detail: string) =>
    input.failureReason
      ? { ok: false as const, reason: input.failureReason(detail), detail }
      : { ok: false as const, reason, detail };
  if (sourceOfRef(input.ref) !== ctx.source.name) {
    return remapReason("compile_unsupported", "predicate_source_mismatch");
  }
  const columnName = shortNameOfRef(input.ref);
  const resolved = ctx.columns.get(columnName);
  if (!resolved) return remapReason("compile_unsupported", "filter_column_unknown");
  if (resolved.column.visible !== true) return remapReason("compile_unsupported", "filter_column_hidden");
  if (resolved.expressionColumn) return remapReason("compile_unsupported", "filter_column_expression");
  if (!isRestrictedIdentifier(columnName)) {
    return remapReason("compile_unsupported", "column_identifier_unsupported");
  }
  const dependencyError = validateColumnDependencies(resolved.column.dependsOn, ctx.columns)
    ?? validateColumnDependencies(resolved.column.hiddenDependencies, ctx.columns);
  if (dependencyError) return remapReason("compile_unsupported", `filter_${dependencyError}`);

  if (resolved.dateCapable) {
    const validated = validateDateValue(input.value);
    if (!validated.ok) return remapReason(validated.reason, validated.detail);
    return {
      ok: true,
      predicate: {
        ref: input.ref,
        field: columnName,
        op: input.op,
        literal: { sqlKind: "string", valueType: "date", value: validated.value },
        origin: input.origin
      }
    };
  }

  if (input.op !== "eq") {
    return remapReason("invalid_arguments", "range_on_non_date_field");
  }

  switch (resolved.category) {
    case "int":
    case "decimal": {
      const validated = validateNumericValue(input.value, resolved.numericBounds);
      if (!validated.ok) return remapReason(validated.reason, validated.detail);
      return {
        ok: true,
        predicate: {
          ref: input.ref,
          field: columnName,
          op: "eq",
          literal: { sqlKind: "number", valueType: "number", value: validated.value },
          origin: input.origin
        }
      };
    }
    case "string": {
      const validated = validateStringValue(input.value, ctx.literalPolicy);
      if (!validated.ok) return remapReason(validated.reason, validated.detail);
      return {
        ok: true,
        predicate: {
          ref: input.ref,
          field: columnName,
          op: "eq",
          literal: { sqlKind: "string", valueType: "string", value: validated.value },
          origin: input.origin
        }
      };
    }
    case "numeric_other":
      return remapReason("compile_unsupported", "numeric_type_not_exact");
    case "boolean":
      return remapReason("compile_unsupported", "boolean_filter_unsupported");
    default:
      return remapReason("compile_unsupported", "column_type_not_filterable");
  }
}

function predicateKey(predicate: ExpectedCompilePredicate): string {
  return JSON.stringify([predicate.field, predicate.op, predicate.literal.sqlKind, predicate.literal.value]);
}

function dedupePredicates(predicates: readonly ExpectedCompilePredicate[]): ExpectedCompilePredicate[] {
  const seen = new Set<string>();
  const out: ExpectedCompilePredicate[] = [];
  for (const predicate of predicates) {
    const key = predicateKey(predicate);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(predicate);
  }
  return out;
}

function validateCombinedPredicateConstraints(
  ctx: PlanContext,
  predicates: readonly ExpectedCompilePredicate[]
): { ok: true } | { ok: false; reason: "invalid_arguments"; detail: string } {
  const byField = new Map<string, ExpectedCompilePredicate[]>();
  for (const predicate of predicates) {
    const list = byField.get(predicate.field) ?? [];
    list.push(predicate);
    byField.set(predicate.field, list);
  }
  for (const [field, list] of byField) {
    const resolved = ctx.columns.get(field);
    const dateCapable = resolved?.dateCapable === true;
    if (!dateCapable) {
      if (list.length > 1) {
        return { ok: false, reason: "invalid_arguments", detail: "duplicate_field_filter" };
      }
      continue;
    }
    const eqs = list.filter((item) => item.op === "eq");
    const gtes = list.filter((item) => item.op === "gte");
    const lts = list.filter((item) => item.op === "lt");
    if (eqs.length > 0) {
      if (eqs.length > 1) {
        return { ok: false, reason: "invalid_arguments", detail: "duplicate_field_filter" };
      }
      if (gtes.length > 0 || lts.length > 0) {
        return { ok: false, reason: "invalid_arguments", detail: "date_filter_mixed" };
      }
      continue;
    }
    if (gtes.length === 0 && lts.length === 0) continue;
    if (gtes.length !== 1 || lts.length !== 1) {
      return { ok: false, reason: "invalid_arguments", detail: "date_range_incomplete" };
    }
    const start = gtes[0]!.literal.value;
    const end = lts[0]!.literal.value;
    if (typeof start !== "string" || typeof end !== "string") {
      return { ok: false, reason: "invalid_arguments", detail: "date_range_invalid" };
    }
    if (start >= end) {
      return { ok: false, reason: "invalid_arguments", detail: "date_range_invalid" };
    }
    const span = calendarDateSpanDays(start, end);
    if (span === null || span <= 0) {
      return { ok: false, reason: "invalid_arguments", detail: "date_range_invalid" };
    }
    if (span > MAX_DATE_RANGE_DAYS) {
      return { ok: false, reason: "invalid_arguments", detail: "date_range_span_exceeded" };
    }
  }
  return { ok: true };
}

interface ResolvedMeasure {
  name: string;
  column: ResolvedColumn;
  columnName: string;
}

function resolveMeasure(
  source: CompileSemanticSource,
  ctx: PlanContext,
  measureName: string
): { ok: true; measure: ResolvedMeasure } | { ok: false; reason: "compile_unsupported"; detail: string } {
  const candidates = (source.measures ?? []).filter((measure) => measure && measure.name === measureName);
  if (candidates.length === 0) return { ok: false, reason: "compile_unsupported", detail: "measure_unknown" };
  if (candidates.length > 1) return { ok: false, reason: "compile_unsupported", detail: "measure_ambiguous" };
  const definition = candidates[0]!;
  if (!isRestrictedIdentifier(measureName)) {
    return { ok: false, reason: "compile_unsupported", detail: "measure_identifier_unsupported" };
  }
  if (typeof definition.aggregation !== "string" || definition.aggregation.trim().toUpperCase() !== "SUM") {
    return { ok: false, reason: "compile_unsupported", detail: "measure_not_direct_sum" };
  }
  if (definition.distinct === true) {
    return { ok: false, reason: "compile_unsupported", detail: "measure_distinct_unsupported" };
  }
  if (Array.isArray(definition.columns)) {
    if (definition.columns.length !== 1) {
      return { ok: false, reason: "compile_unsupported", detail: "measure_multi_column_unsupported" };
    }
    if (typeof definition.column === "string" && definition.column !== definition.columns[0]) {
      return { ok: false, reason: "compile_unsupported", detail: "measure_definition_conflict" };
    }
  }
  const columnName =
    typeof definition.column === "string"
      ? definition.column
      : Array.isArray(definition.columns) && definition.columns.length === 1
        ? definition.columns[0]
        : undefined;
  if (!columnName || typeof columnName !== "string") {
    return { ok: false, reason: "compile_unsupported", detail: "measure_column_missing" };
  }
  for (const expression of [definition.expression, definition.formula]) {
    if (typeof expression === "string" && expression.trim().length > 0) {
      const match = /^sum\s*\(\s*([A-Za-z_][A-Za-z0-9_]{0,63})\s*\)$/i.exec(expression.trim());
      if (!match || match[1] !== columnName) {
        return { ok: false, reason: "compile_unsupported", detail: "measure_expression_unsupported" };
      }
    }
  }
  const column = ctx.columns.get(columnName);
  if (!column) return { ok: false, reason: "compile_unsupported", detail: "measure_column_unknown" };
  if (column.column.visible !== true) {
    return { ok: false, reason: "compile_unsupported", detail: "measure_column_hidden" };
  }
  if (column.expressionColumn) {
    return { ok: false, reason: "compile_unsupported", detail: "measure_column_expression" };
  }
  if (!isRestrictedIdentifier(columnName)) {
    return { ok: false, reason: "compile_unsupported", detail: "column_identifier_unsupported" };
  }
  const dependencyError = validateColumnDependencies(column.column.dependsOn, ctx.columns)
    ?? validateColumnDependencies(column.column.hiddenDependencies, ctx.columns);
  if (dependencyError) {
    return { ok: false, reason: "compile_unsupported", detail: `measure_${dependencyError}` };
  }
  for (const dependencyList of [definition.dependsOn, definition.hiddenDependencies]) {
    const error = validateColumnDependencies(dependencyList, ctx.columns);
    if (error) {
      return {
        ok: false,
        reason: "compile_unsupported",
        detail: error.includes("hidden") && !error.includes("missing") ? "measure_hidden_dependency" : `measure_${error}`
      };
    }
    if (dependencyList && dependencyList.some((dep) => dep !== columnName)) {
      return { ok: false, reason: "compile_unsupported", detail: "measure_multi_column_unsupported" };
    }
  }
  if (column.category !== "int" && column.category !== "decimal" && column.category !== "numeric_other") {
    return { ok: false, reason: "compile_unsupported", detail: "measure_non_numeric_column" };
  }
  return { ok: true, measure: { name: measureName, column, columnName } };
}

function validateEvidenceMatchesRouting(
  routing: VerifiedCompileRouting,
  evidence: CompileBaseTableEvidence,
  connectionId: string
): string | null {
  if (!evidence || typeof evidence !== "object") return "evidence_invalid";
  if (routing.connectionId !== connectionId) return "connection_mapping_conflict";
  if (routing.table !== evidence.table || routing.database !== evidence.schema) {
    return "evidence_routing_mismatch";
  }
  if (!routing.mappingFingerprint || routing.mappingFingerprint !== evidence.mappingFingerprint) {
    return "evidence_fingerprint_mismatch";
  }
  if (evidence.tableType !== "BASE TABLE") return "evidence_not_base_table";
  if (routing.dialect === "mysql") {
    if (evidence.evidenceKind !== "mysql_information_schema" || evidence.catalog !== "" || routing.catalog !== null) {
      return "evidence_routing_mismatch";
    }
    if (routing.segments.length !== 2 || routing.segments[0] !== evidence.schema || routing.segments[1] !== evidence.table) {
      return "routing_segments_invalid";
    }
  } else {
    if (routing.catalog === null) return "routing_segments_invalid";
    if (routing.segments.length !== 3) return "routing_segments_invalid";
    if (
      routing.segments[0] !== routing.catalog ||
      routing.segments[1] !== evidence.schema ||
      routing.segments[2] !== evidence.table
    ) {
      return "routing_segments_invalid";
    }
    if (evidence.evidenceKind === "doris_fe_internal") {
      if (evidence.catalog !== "internal" || routing.catalog !== "internal") return "evidence_routing_mismatch";
    } else if (evidence.evidenceKind === "doris_fe_hms_external") {
      if (!evidence.catalog || evidence.catalog === "internal" || routing.catalog !== evidence.catalog) {
        return "evidence_routing_mismatch";
      }
    } else {
      return "evidence_routing_mismatch";
    }
  }
  return null;
}

function resolveLimit(
  input: BuildExpectedCompilePlanInput
): { ok: true; limit: number; explicit: boolean } | { ok: false; reason: "invalid_arguments" | "compile_unavailable"; detail: string } {
  const policy = input.limitPolicy;
  if (
    !policy ||
    !Number.isSafeInteger(policy.defaultLimit) ||
    !Number.isSafeInteger(policy.maxLimit) ||
    policy.defaultLimit < 1 ||
    policy.maxLimit < 1 ||
    policy.defaultLimit > policy.maxLimit
  ) {
    return { ok: false, reason: "compile_unavailable", detail: "limit_policy_invalid" };
  }
  const args = input.args as Record<string, unknown>;
  if (args.limit === undefined) {
    return { ok: true, limit: policy.defaultLimit, explicit: false };
  }
  const limit = args.limit;
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || Object.is(limit, -0) || limit < 1) {
    return { ok: false, reason: "invalid_arguments", detail: "limit_invalid" };
  }
  if (limit > policy.maxLimit) {
    return { ok: false, reason: "invalid_arguments", detail: "limit_exceeds_max" };
  }
  return { ok: true, limit, explicit: true };
}

// ─── Public planner ──────────────────────────────────────────────────────────

export function buildExpectedCompilePlan(
  input: BuildExpectedCompilePlanInput
): BuildExpectedCompilePlanResult {
  const argsUnknown = input.args;

  // 1. Raw JSON lexical checks (before numeric coercion loses original lexemes).
  if (typeof input.rawArgumentsJson === "string") {
    if (!argsUnknown || typeof argsUnknown !== "object" || Array.isArray(argsUnknown)) {
      return { ok: false, reason: "invalid_arguments", detail: "arguments_must_be_object" };
    }
    const lexicalFailure = validateRawJsonLexemes(
      input.rawArgumentsJson,
      argsUnknown as Record<string, unknown>
    );
    if (lexicalFailure) return { ok: false, reason: "invalid_arguments", detail: lexicalFailure };
  }

  // 2. Shape / whitelist / duplicate / single-source validation.
  const parsedArgs = parseCompileAclTargetArgs(argsUnknown);
  if (!parsedArgs.ok) return { ok: false, reason: parsedArgs.reason, detail: parsedArgs.detail };
  const args = argsUnknown as {
    connection_id: string;
    measures: string[];
    dimensions?: Array<{ field: string }>;
    filters?: Array<{ field: string; op: "eq" | "gte" | "lt"; value: string | number }>;
    order_by?: Array<{ field: string; direction: "asc" | "desc" }>;
    limit?: number;
  };

  // 3. Limit policy & explicit limit (never truncate out-of-range values).
  const limited = resolveLimit(input);
  if (!limited.ok) return { ok: false, reason: limited.reason, detail: limited.detail };

  // 4. Routing / evidence consistency (no database probes).
  const routing = input.routing;
  if (!routing || (routing as { ok?: unknown }).ok === false) {
    return { ok: false, reason: "compile_unsupported", detail: "routing_unavailable" };
  }
  if (routing.dialect !== "doris" && routing.dialect !== "mysql") {
    return { ok: false, reason: "compile_unsupported", detail: "dialect_unsupported" };
  }
  const evidenceFailure = validateEvidenceMatchesRouting(routing, input.evidence, args.connection_id);
  if (evidenceFailure) return { ok: false, reason: "compile_unsupported", detail: evidenceFailure };
  if (parsedArgs.sourceName !== input.source?.name) {
    return { ok: false, reason: "compile_unsupported", detail: "source_mapping_conflict" };
  }
  if (sourceShapeUnsupported(input.source)) {
    return { ok: false, reason: "compile_unsupported", detail: "source_form_not_supported" };
  }

  // 5. Published column metadata + partition proofs.
  const combinedPartitionKeys: CompilePartitionKeyEvidence[] = [
    ...(input.evidence.partitionKeys ?? []),
    ...(input.source.partitionKeys ?? [])
  ];
  const resolvedColumns = resolveColumns(input.source, combinedPartitionKeys);
  if (!resolvedColumns.ok) {
    return { ok: false, reason: "compile_unsupported", detail: resolvedColumns.detail };
  }
  const ctx: PlanContext = {
    source: input.source,
    columns: resolvedColumns.columns,
    partitionKeys: resolvedColumns.partitionMap,
    literalPolicy: input.literalPolicy ?? {}
  };

  // 6. Measures (1..8 unique direct SUM over visible numeric base columns).
  const measures: ExpectedProjectionColumn[] = [];
  const projectedMeasureRefs = new Map<string, number>();
  const seenMeasureShort = new Set<string>();
  for (const ref of args.measures) {
    if (sourceOfRef(ref) !== input.source.name) {
      return { ok: false, reason: "compile_unsupported", detail: "measure_source_mismatch" };
    }
    const measureName = shortNameOfRef(ref);
    if (seenMeasureShort.has(measureName)) {
      return { ok: false, reason: "invalid_arguments", detail: "measures_duplicate" };
    }
    seenMeasureShort.add(measureName);
    const resolved = resolveMeasure(input.source, ctx, measureName);
    if (!resolved.ok) return { ok: false, reason: "compile_unsupported", detail: resolved.detail };
    const projection: ExpectedProjectionColumn = {
      ref,
      alias: measureName,
      kind: "measure",
      column: resolved.measure.columnName,
      aggregation: "SUM",
      declaredType: resolved.measure.column.column.type,
      valueCategory: resolved.measure.column.category
    };
    projectedMeasureRefs.set(ref, measures.length);
    measures.push(projection);
  }

  // 7. Dimensions (0..8 unique visible base columns, input order).
  const dimensions: ExpectedProjectionColumn[] = [];
  const projectedDimensionRefs = new Map<string, number>();
  const seenDimensionRefs = new Set<string>();
  for (const item of args.dimensions ?? []) {
    const ref = item.field;
    if (sourceOfRef(ref) !== input.source.name) {
      return { ok: false, reason: "compile_unsupported", detail: "dimension_source_mismatch" };
    }
    if (seenDimensionRefs.has(ref)) {
      return { ok: false, reason: "invalid_arguments", detail: "dimensions_duplicate" };
    }
    seenDimensionRefs.add(ref);
    const columnName = shortNameOfRef(ref);
    const resolved = ctx.columns.get(columnName);
    if (!resolved) return { ok: false, reason: "compile_unsupported", detail: "dimension_unknown" };
    if (resolved.column.visible !== true) {
      return { ok: false, reason: "compile_unsupported", detail: "dimension_column_hidden" };
    }
    if (resolved.expressionColumn) {
      return { ok: false, reason: "compile_unsupported", detail: "dimension_column_expression" };
    }
    if (!isRestrictedIdentifier(columnName)) {
      return { ok: false, reason: "compile_unsupported", detail: "column_identifier_unsupported" };
    }
    const dependencyError = validateColumnDependencies(resolved.column.dependsOn, ctx.columns)
      ?? validateColumnDependencies(resolved.column.hiddenDependencies, ctx.columns);
    if (dependencyError) return { ok: false, reason: "compile_unsupported", detail: `dimension_${dependencyError}` };
    const projection: ExpectedProjectionColumn = {
      ref,
      alias: columnName,
      kind: "dimension",
      column: columnName,
      declaredType: resolved.column.type,
      valueCategory: resolved.category
    };
    projectedDimensionRefs.set(ref, dimensions.length);
    dimensions.push(projection);
  }

  // 8. Alias collision check (exact and case-insensitive) across all projections.
  const columnsProjection: ExpectedProjectionColumn[] = [...dimensions, ...measures];
  const aliasLower = new Set<string>();
  const aliasExact = new Set<string>();
  for (const projection of columnsProjection) {
    if (aliasExact.has(projection.alias)) {
      return { ok: false, reason: "compile_unsupported", detail: "alias_collision" };
    }
    aliasExact.add(projection.alias);
    const lower = projection.alias.toLowerCase();
    if (aliasLower.has(lower)) {
      return { ok: false, reason: "compile_unsupported", detail: "alias_collision" };
    }
    aliasLower.add(lower);
  }

  // 9. Client filters.
  const rawPredicates: ExpectedCompilePredicate[] = [];
  for (const item of args.filters ?? []) {
    const resolved = buildPredicateFromColumn(ctx, {
      ref: item.field,
      op: item.op,
      value: item.value,
      origin: "client"
    });
    if (!resolved.ok) return { ok: false, reason: resolved.reason, detail: resolved.detail };
    rawPredicates.push({
      ...resolved.predicate
    });
  }

  // 10. Trusted row predicate (approved disclosable policy).
  if (input.rowPredicate.kind === "column_eq") {
    const columnName = input.rowPredicate.column;
    const ref = `${input.source.name}.${columnName}`;
    const value = input.rowPredicate.valueType === "string"
      ? input.rowPredicate.value
      : input.rowPredicate.value;
    // Re-validate approved predicate against the current published definition.
    const resolved = buildPredicateFromColumn(ctx, {
      ref,
      op: "eq",
      value,
      origin: "system_row",
      failureReason: () => "compile_unsupported"
    });
    if (!resolved.ok) {
      return { ok: false, reason: "compile_unsupported", detail: `row_predicate_${resolved.detail}` };
    }
    // Ensure the declared valueType is compatible with the resolved column type.
    const resolvedColumn = ctx.columns.get(columnName)!;
    if (input.rowPredicate.valueType === "boolean") {
      return { ok: false, reason: "compile_unsupported", detail: "row_predicate_value_type_unsupported" };
    }
    if (resolvedColumn.dateCapable && input.rowPredicate.valueType !== "string") {
      return { ok: false, reason: "compile_unsupported", detail: "row_predicate_value_type_unsupported" };
    }
    if (
      (resolvedColumn.category === "int" || resolvedColumn.category === "decimal") &&
      input.rowPredicate.valueType !== "number"
    ) {
      return { ok: false, reason: "compile_unsupported", detail: "row_predicate_value_type_unsupported" };
    }
    if (resolvedColumn.category === "string" && input.rowPredicate.valueType !== "string") {
      return { ok: false, reason: "compile_unsupported", detail: "row_predicate_value_type_unsupported" };
    }
    rawPredicates.push(resolved.predicate);
  } else if (input.rowPredicate.kind !== "full_row") {
    return { ok: false, reason: "compile_unsupported", detail: "row_predicate_unsupported" };
  }

  // 11. Additional server-authoritative system predicates.
  for (const item of input.systemPredicates ?? []) {
    if (!item || typeof item !== "object") {
      return { ok: false, reason: "compile_unsupported", detail: "system_predicate_invalid" };
    }
    const resolved = buildPredicateFromColumn(ctx, {
      ref: item.field,
      op: item.op,
      value: item.value,
      origin: "system",
      failureReason: () => "compile_unsupported"
    });
    if (!resolved.ok) {
      return { ok: false, reason: "compile_unsupported", detail: `system_predicate_${resolved.detail}` };
    }
    rawPredicates.push(resolved.predicate);
  }

  // 12. Dedupe exact duplicates (multiset union semantics) and validate constraints.
  const expectedPredicates = dedupePredicates(rawPredicates);
  const constraints = validateCombinedPredicateConstraints(ctx, expectedPredicates);
  if (!constraints.ok) {
    return { ok: false, reason: constraints.reason, detail: constraints.detail };
  }

  // 13. External catalog partition enforcement.
  const external = routing.dialect === "doris" && routing.routingMarker === "doris_external";
  let planPartitionKey: { name: string; dateFormatProof: string } | null = null;
  if (external) {
    if (input.partitionGovernance && input.partitionGovernance.allowed === false) {
      return { ok: false, reason: "compile_unsupported", detail: "partition_governance_denied" };
    }
    const evidencePartitions = input.evidence.partitionKeys ?? [];
    if (evidencePartitions.length !== 1) {
      return { ok: false, reason: "compile_unsupported", detail: "external_partition_key_required" };
    }
    const key = evidencePartitions[0]!;
    if (!isProvenDateFormatProof(key.dateFormatProof)) {
      return { ok: false, reason: "compile_unsupported", detail: "external_partition_key_unproven" };
    }
    const partitionColumn = ctx.columns.get(key.name);
    if (!partitionColumn) {
      return { ok: false, reason: "compile_unsupported", detail: "external_partition_column_unknown" };
    }
    if (partitionColumn.column.visible !== true) {
      return { ok: false, reason: "compile_unsupported", detail: "external_partition_column_hidden" };
    }
    if (partitionColumn.expressionColumn) {
      return { ok: false, reason: "compile_unsupported", detail: "external_partition_column_expression" };
    }
    if (!partitionColumn.dateCapable) {
      return { ok: false, reason: "compile_unsupported", detail: "external_partition_column_not_date" };
    }
    const keyPredicates = expectedPredicates.filter((predicate) => predicate.field === key.name);
    const hasEq = keyPredicates.some((predicate) => predicate.op === "eq");
    const hasGte = keyPredicates.some((predicate) => predicate.op === "gte");
    const hasLt = keyPredicates.some((predicate) => predicate.op === "lt");
    if (!hasEq && !(hasGte && hasLt)) {
      return { ok: false, reason: "compile_unsupported", detail: "external_partition_predicate_required" };
    }
    planPartitionKey = { name: key.name, dateFormatProof: key.dateFormatProof };
  } else {
    const keys = input.evidence.partitionKeys ?? [];
    if (keys.length === 1 && isProvenDateFormatProof(keys[0]!.dateFormatProof)) {
      planPartitionKey = { name: keys[0]!.name, dateFormatProof: keys[0]!.dateFormatProof };
    }
  }

  // 14. Order by resolution against the exact projected set.
  const orderBy: ExpectedOrderByItem[] = [];
  const seenOrderRefs = new Set<string>();
  for (const item of args.order_by ?? []) {
    const ref = item.field;
    if (seenOrderRefs.has(ref)) {
      return { ok: false, reason: "invalid_arguments", detail: "order_by_duplicate" };
    }
    seenOrderRefs.add(ref);
    let projectionIndex: number;
    let projection: ExpectedProjectionColumn;
    if (projectedDimensionRefs.has(ref)) {
      projectionIndex = projectedDimensionRefs.get(ref)!;
      projection = dimensions[projectionIndex]!;
    } else if (projectedMeasureRefs.has(ref)) {
      const measureIndex = projectedMeasureRefs.get(ref)!;
      projectionIndex = dimensions.length + measureIndex;
      projection = measures[measureIndex]!;
    } else {
      return { ok: false, reason: "invalid_arguments", detail: "order_by_unprojected" };
    }
    orderBy.push({
      ref,
      projectionIndex,
      alias: projection.alias,
      column: projection.column,
      direction: item.direction
    });
  }

  // 15. Build bridge compiler query with trusted predicates encoded in filters.
  const compileFilters = expectedPredicates.map((predicate) => ({
    field: predicate.ref,
    op: predicate.op,
    value: predicate.literal.value
  }));
  const compileQuery: ExpectedCompilePlan["compileQuery"] = {
    measures: args.measures,
    dimensions: (args.dimensions ?? []).map((item) => ({ field: item.field })),
    filters: compileFilters,
    limit: limited.limit,
    ...(orderBy.length > 0
      ? {
          order_by: orderBy.map((item) => ({
            field: item.ref,
            direction: item.direction
          }))
        }
      : {})
  };

  const plan: ExpectedCompilePlan = {
    connectionId: args.connection_id,
    sourceName: input.source.name,
    dialect: routing.dialect,
    routing,
    physicalTable: routing.physicalTable,
    segments: routing.segments,
    columns: columnsProjection,
    dimensions,
    measures,
    groupByColumns: dimensions.map((dimension) => dimension.column),
    expectedPredicates,
    orderBy,
    limit: limited.limit,
    limitWasExplicit: limited.explicit,
    partitionKey: planPartitionKey,
    rowPredicate: input.rowPredicate,
    compileQuery
  };
  return { ok: true, plan };
}

/** Format a typed expected literal as restricted SQL (single quotes / integer). */
export function renderExpectedLiteralSql(literal: ExpectedCompileLiteral): string {
  if (literal.sqlKind === "number") {
    if (typeof literal.value !== "number" || !Number.isSafeInteger(literal.value) || Object.is(literal.value, -0)) {
      throw new Error("invalid numeric literal");
    }
    return String(literal.value);
  }
  if (typeof literal.value !== "string") throw new Error("invalid string literal");
  return `'${literal.value.replace(/'/g, "''")}'`;
}
