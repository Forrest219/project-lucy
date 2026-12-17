import { quoteMysqlIdent } from "../catalog-database.js";
import type { ForcedFiltersPayload } from "./row-policy.js";

export type PlainMysqlColumnType = "string" | "number" | "time" | "boolean";

export type PlainMysqlDetailSourceColumn = {
  name: string;
  type: PlainMysqlColumnType;
  rawType?: string;
  nullable?: boolean;
};

export type PlainMysqlDetailCompileSource = {
  name: string;
  table: string;
  grain: string[];
  columns: PlainMysqlDetailSourceColumn[];
  joins: unknown[];
  measures: unknown[];
};

type Scalar = string | number | boolean;

type ComparisonOp = "=" | "!=" | ">" | ">=" | "<" | "<=" | "LIKE" | "IN" | "NOT IN" | "IS NULL" | "IS NOT NULL";
type FilterOp = ComparisonOp | "contains" | "starts_with" | "ends_with";

export type PlainMysqlPredicate =
  | { kind: "leaf"; column: string; op: ComparisonOp; values: Scalar[] }
  | { kind: "and" | "or"; children: PlainMysqlPredicate[] };

export type PlainMysqlDetailPlan = {
  sourceName: string;
  physicalTable: string;
  alias: string;
  headers: string[];
  projection: Array<{ column: string; alias: string }>;
  predicates: PlainMysqlPredicate | null;
  orderBy: Array<{ column: string; direction: "asc" | "desc" }>;
  limit: number;
  sql: string;
  values: Scalar[];
  placeholderCount: number;
};

export type PlainMysqlDetailCompileResult =
  | { ok: true; plan: PlainMysqlDetailPlan }
  | { ok: false; cause: "compile_rejected" };

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const ALIAS = "t";

function isIdentifierStart(ch: string | undefined): boolean {
  return Boolean(ch) && /[A-Za-z_$]/.test(ch!);
}

function isIdentifierPart(ch: string | undefined): boolean {
  return Boolean(ch) && /[A-Za-z0-9_$]/.test(ch!);
}

/** Read a MySQL quoted literal, honoring doubled quotes and quote/backslash escapes. */
function readQuotedString(
  text: string,
  start: number,
  quote = "'"
): { value: string; end: number } | null {
  if (text[start] !== quote) return null;
  let value = "";
  let index = start + 1;
  while (index < text.length) {
    const current = text[index]!;
    if (current === "\\" && index + 1 < text.length) {
      const next = text[index + 1]!;
      if (next === quote || next === "\\") {
        value += next;
        index += 2;
        continue;
      }
    }
    if (current === quote) {
      if (text[index + 1] === quote) {
        value += quote;
        index += 2;
        continue;
      }
      return { value, end: index + 1 };
    }
    value += current;
    index += 1;
  }
  return null;
}

function stringFilterHasForeignReference(text: string, sourceName: string): boolean {
  let index = 0;
  while (index < text.length) {
    const ch = text[index]!;
    if (ch === "'" || ch === '"') {
      const literal = readQuotedString(text, index, ch);
      // Unparseable input stays on the compile-rejected path, never old grouping.
      if (!literal) return false;
      index = literal.end;
      continue;
    }
    if (isIdentifierStart(ch)) {
      let end = index + 1;
      while (end < text.length && isIdentifierPart(text[end])) end += 1;
      const first = text.slice(index, end);
      if (text[end] === "." && isIdentifierStart(text[end + 1])) {
        let secondEnd = end + 2;
        while (secondEnd < text.length && isIdentifierPart(text[secondEnd])) secondEnd += 1;
        if (first !== sourceName) return true;
        index = secondEnd;
        continue;
      }
      index = end;
      continue;
    }
    index += 1;
  }
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** Split a request field reference into its source name and column name. */
export function splitPlainMysqlFieldRef(field: unknown): { source: string; column: string } | null {
  if (typeof field !== "string") return null;
  const trimmed = field.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 2) return null;
  const [source, column] = parts;
  if (!source || !column || !IDENTIFIER.test(source) || !IDENTIFIER.test(column)) return null;
  return { source, column };
}

/** Request-shape gate: only explicit projected plain detail requests qualify. */
export function isPlainMysqlDetailRequestShape(record: Record<string, unknown>): boolean {
  if (Array.isArray(record.measures) && record.measures.length > 0) return false;
  if (!Array.isArray(record.dimensions) || record.dimensions.length === 0) return false;
  if (Array.isArray(record.segments) && record.segments.length > 0) return false;
  if (record.segments !== undefined && record.segments !== null && !Array.isArray(record.segments)) return false;
  const hasComplexValue = (value: unknown): boolean => {
    if (value === undefined || value === null || value === false) return false;
    if (typeof value === "string") return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    if (isPlainRecord(value)) return Object.keys(value).length > 0;
    return true;
  };
  for (const key of [
    "joins", "join", "leftJoin", "left_join", "subquery", "subqueries",
    "having", "from", "group_by", "groupBy", "distinct", "where", "sql", "query"
  ]) {
    if (hasComplexValue(record[key])) return false;
  }
  for (const dimension of record.dimensions) {
    if (!isPlainRecord(dimension)) return false;
    if (typeof dimension.field !== "string" || !dimension.field.trim()) return false;
    if (dimension.granularity !== undefined) return false;
    if (dimension.name !== undefined && (typeof dimension.name !== "string" || !dimension.name.trim())) return false;
  }
  return true;
}

/** True when explicit fields reference another source or a non-physical
 * expression; those complex/join semantics stay on their old semantic path. */
export function hasPlainMysqlComplexFieldReference(
  record: Record<string, unknown>,
  sourceName: string
): boolean {
  const foreignRef = (field: unknown): boolean => {
    const parts = splitPlainMysqlFieldRef(field);
    return Boolean(parts && parts.source !== sourceName);
  };
  const nonPhysicalExpression = (field: unknown): boolean => {
    if (typeof field !== "string") return false;
    return splitPlainMysqlFieldRef(field) === null;
  };
  if (Array.isArray(record.dimensions)) {
    for (const dimension of record.dimensions) {
      if (!isPlainRecord(dimension)) continue;
      if (nonPhysicalExpression(dimension.field) || foreignRef(dimension.field)) return true;
    }
  }
  const order = record.order_by ?? record.orderBy;
  if (Array.isArray(order)) {
    for (const item of order) {
      if (!isPlainRecord(item)) continue;
      if (nonPhysicalExpression(item.field) || foreignRef(item.field)) return true;
    }
  }
  const filters = record.filters === undefined || record.filters === null
    ? [] : Array.isArray(record.filters) ? record.filters : [record.filters];
  for (const filter of filters) {
    if (isPlainRecord(filter)) {
      if (nonPhysicalExpression(filter.field) || foreignRef(filter.field)) return true;
      continue;
    }
    if (typeof filter === "string") {
      if (stringFilterHasForeignReference(filter, sourceName)) return true;
    }
  }
  return false;
}

function normalizeOp(raw: unknown): string | null {
  if (raw === undefined) return "=";
  if (typeof raw !== "string") return null;
  const token = raw.trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  switch (token) {
    case "=":
    case "==":
    case "eq":
    case "equals":
    case "equal":
    case "is":
      return "=";
    case "!=":
    case "<>":
    case "ne":
    case "neq":
    case "not_equal":
    case "not_equals":
    case "is_not":
      return "!=";
    case ">":
    case "gt":
      return ">";
    case ">=":
    case "gte":
    case "ge":
      return ">=";
    case "<":
    case "lt":
      return "<";
    case "<=":
    case "lte":
    case "le":
      return "<=";
    case "in":
      return "IN";
    case "not_in":
    case "not in":
    case "notin":
      return "NOT IN";
    case "contains":
    case "include":
    case "includes":
    case "match":
    case "matches":
      return "contains";
    case "like":
      return "LIKE";
    case "starts_with":
    case "startswith":
    case "prefix":
      return "starts_with";
    case "ends_with":
    case "endswith":
    case "suffix":
      return "ends_with";
    case "is_null":
    case "isnull":
    case "null":
      return "IS NULL";
    case "is_not_null":
    case "isnotnull":
    case "not_null":
      return "IS NOT NULL";
    default:
      return null;
  }
}

function numericString(value: string): boolean {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim());
}

function validateScalar(column: PlainMysqlDetailSourceColumn, value: unknown): Scalar | null {
  if (typeof value === "string") {
    if (column.type === "number" && !numericString(value)) return null;
    if (column.type === "boolean" && !["true", "false", "0", "1"].includes(value.trim().toLowerCase())) {
      return null;
    }
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (column.type === "boolean" && value !== 0 && value !== 1) return null;
    if (column.type === "string") return null;
    return value;
  }
  if (typeof value === "boolean") {
    if (column.type !== "boolean" && column.type !== "string") return null;
    return value;
  }
  return null;
}

function columnLookup(source: PlainMysqlDetailCompileSource): Map<string, PlainMysqlDetailSourceColumn> {
  const map = new Map<string, PlainMysqlDetailSourceColumn>();
  for (const column of source.columns) map.set(column.name, column);
  return map;
}

function resolveColumn(
  field: unknown,
  source: PlainMysqlDetailCompileSource,
  columns: Map<string, PlainMysqlDetailSourceColumn>
): PlainMysqlDetailSourceColumn | null {
  const parts = splitPlainMysqlFieldRef(field);
  if (!parts || parts.source !== source.name) return null;
  return columns.get(parts.column) ?? null;
}

type LeafSpec = { column: string; op: ComparisonOp; values: Scalar[] };

function bindLeaf(
  column: PlainMysqlDetailSourceColumn,
  op: FilterOp,
  rawValues: unknown[]
): LeafSpec | null {
  const name = column.name;
  if (op === "IS NULL" || op === "IS NOT NULL") {
    return rawValues.length === 0 ? { column: name, op, values: [] } : null;
  }
  if (rawValues.length === 0) return null;
  if (op === "IN" || op === "NOT IN") {
    const values: Scalar[] = [];
    for (const raw of rawValues) {
      if (raw === null || raw === undefined) return null;
      const scalar = validateScalar(column, raw);
      if (scalar === null) return null;
      values.push(scalar);
    }
    return { column: name, op, values };
  }
  const raw = rawValues[0];
  if (raw === null || raw === undefined) {
    if (op === "=") return { column: name, op: "IS NULL", values: [] };
    if (op === "!=") return { column: name, op: "IS NOT NULL", values: [] };
    return null;
  }
  if (op === "LIKE" || op === "starts_with" || op === "ends_with" || op === "contains") {
    if (typeof raw !== "string") return null;
    const pattern =
      op === "contains" ? `%${raw}%`
        : op === "starts_with" ? `${raw}%`
          : op === "ends_with" ? `%${raw}`
            : raw;
    return { column: name, op: "LIKE", values: [pattern] };
  }
  const scalar = validateScalar(column, raw);
  if (scalar === null) return null;
  return { column: name, op, values: [scalar] };
}

/** Legacy form is exactly one qualified column, one operator and its literals.
 * Never pass any fragment of the caller's expression through to SQL. */
function parseStringFilter(text: string): {
  source: string; column: string; op: ComparisonOp; rawValues: Scalar[];
} | null {
  const field = /^\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*/.exec(text);
  if (!field) return null;
  const target = { source: field[1]!, column: field[2]! };
  const body = text.slice(field[0].length).trim();
  const nullTest = /^IS\s+(NOT\s+)?NULL$/i.exec(body);
  if (nullTest) return { ...target, op: nullTest[1] ? "IS NOT NULL" : "IS NULL", rawValues: [] };
  const operator = /^(IN\b|LIKE\b|!=|<>|>=|<=|=|>|<)\s*/i.exec(body);
  if (!operator) return null;
  const op = normalizeOp(operator[1]) as ComparisonOp;
  let index = operator[0].length;
  const skipSpace = () => {
    while (index < body.length && /\s/.test(body[index]!)) index++;
  };
  if (op === "IN") {
    if (body[index++] !== "(") return null;
    skipSpace();
  }
  const rawValues: Scalar[] = [];
  const scalar = /true|false|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/iy;
  for (;;) {
    if (body[index] === "'") {
      const literal = readQuotedString(body, index);
      if (!literal) return null;
      rawValues.push(literal.value);
      index = literal.end;
    } else {
      if (op === "LIKE") return null;
      scalar.lastIndex = index;
      const token = scalar.exec(body)?.[0].toLowerCase();
      if (!token) return null;
      const value = token === "true" ? true : token === "false" ? false : Number(token);
      if (typeof value === "number" && (!Number.isFinite(value)
        || (Number.isInteger(value) && !Number.isSafeInteger(value)))) return null;
      rawValues.push(value);
      index = scalar.lastIndex;
    }
    skipSpace();
    if (op !== "IN") break;
    const separator = body[index++];
    if (separator === ")") break;
    if (separator !== ",") return null;
    skipSpace();
  }
  return index === body.length ? { ...target, op, rawValues } : null;
}

function bindUserFilter(
  filter: unknown,
  source: PlainMysqlDetailCompileSource,
  columns: Map<string, PlainMysqlDetailSourceColumn>
): LeafSpec | null {
  if (typeof filter === "string") {
    const parsed = parseStringFilter(filter);
    if (!parsed || parsed.source !== source.name) return null;
    const column = columns.get(parsed.column);
    if (!column) return null;
    return bindLeaf(column, parsed.op, parsed.rawValues);
  }
  if (!isPlainRecord(filter)) return null;
  const column = resolveColumn(filter.field, source, columns);
  if (!column) return null;
  const op = normalizeOp(filter.op);
  if (!op) return null;
  if (op === "IS NULL" || op === "IS NOT NULL") {
    if (filter.value != null || filter.values != null) return null;
    return { column: column.name, op, values: [] };
  }
  if (op === "IN" || op === "NOT IN") {
    const values = Array.isArray(filter.values)
      ? filter.values
      : Array.isArray(filter.value) ? filter.value : null;
    if (!values || values.length === 0) return null;
    return bindLeaf(column, op, values);
  }
  const hasValue = hasOwn(filter, "value");
  const hasValues = Array.isArray(filter.values) && filter.values.length > 0;
  if (!hasValue && !hasValues) return null;
  const raw = hasValue ? filter.value : (filter.values as unknown[])[0];
  return bindLeaf(column, op as FilterOp, [raw]);
}

function bindForcedFilters(
  payload: ForcedFiltersPayload | undefined,
  hasForcedPolicy: boolean,
  source: PlainMysqlDetailCompileSource,
  columns: Map<string, PlainMysqlDetailSourceColumn>
): PlainMysqlPredicate | null | "invalid" {
  if (!hasForcedPolicy && !payload) return null;
  if (!payload || !Array.isArray(payload.or) || payload.or.length === 0) return "invalid";
  const arms: PlainMysqlPredicate[] = [];
  for (const arm of payload.or) {
    if (!arm || !Array.isArray(arm.and) || arm.and.length === 0) return "invalid";
    const leaves: PlainMysqlPredicate[] = [];
    for (const leaf of arm.and) {
      const column = resolveColumn(leaf?.field, source, columns);
      if (!column) return "invalid";
      const op = leaf.op === "eq" ? "=" : leaf.op === "in" ? "IN" : leaf.op === "not_in" ? "NOT IN" : null;
      if (!op) return "invalid";
      const rawValues = op === "IN" || op === "NOT IN"
        ? (Array.isArray(leaf.values) ? leaf.values : Array.isArray(leaf.value) ? leaf.value : [])
        : [leaf.value];
      if (op === "=" && leaf.value === undefined) return "invalid";
      const bound = bindLeaf(column, op, rawValues);
      if (!bound) return "invalid";
      leaves.push({ kind: "leaf", ...bound });
    }
    arms.push(leaves.length === 1 ? leaves[0]! : { kind: "and", children: leaves });
  }
  return arms.length === 1 ? arms[0]! : { kind: "or", children: arms };
}

function normalizePredicate(node: PlainMysqlPredicate): PlainMysqlPredicate {
  if (node.kind === "leaf") return node;
  const children = node.children.flatMap((child) => {
    const normalized = normalizePredicate(child);
    return normalized.kind === node.kind ? normalized.children : [normalized];
  });
  if (children.length === 1) return children[0]!;
  return { kind: node.kind, children };
}

function orderByList(record: Record<string, unknown>): unknown[] | null {
  const value = record.order_by ?? record.orderBy;
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : null;
}

function collectValues(predicate: PlainMysqlPredicate | null): Scalar[] {
  if (!predicate) return [];
  if (predicate.kind === "leaf") return [...predicate.values];
  return predicate.children.flatMap((child) => collectValues(child));
}

function emitPredicate(predicate: PlainMysqlPredicate): string {
  if (predicate.kind === "leaf") {
    const column = `${ALIAS}.${quoteMysqlIdent(predicate.column)}`;
    if (predicate.op === "IS NULL" || predicate.op === "IS NOT NULL") {
      return `${column} ${predicate.op}`;
    }
    if (predicate.op === "IN" || predicate.op === "NOT IN") {
      return `${column} ${predicate.op} (${predicate.values.map(() => "?").join(", ")})`;
    }
    return `${column} ${predicate.op} ?`;
  }
  const joiner = predicate.kind === "and" ? " AND " : " OR ";
  return `(${predicate.children.map(emitPredicate).join(joiner)})`;
}

/**
 * Compile a bounded, parameterized, single-table MySQL detail SELECT from the
 * trusted published definition. Complex semantics, unknown fields and
 * inexact predicates fail closed with one allowlisted compile cause.
 */
export function compilePlainMysqlDetail(input: {
  source: PlainMysqlDetailCompileSource;
  request: Record<string, unknown>;
  maxLimit: number;
  hasForcedPolicy: boolean;
  forcedFilters?: ForcedFiltersPayload;
}): PlainMysqlDetailCompileResult {
  const columns = columnLookup(input.source);
  if (columns.size !== input.source.columns.length) {
    return { ok: false, cause: "compile_rejected" };
  }
  if (!isPlainMysqlDetailRequestShape(input.request)) {
    return { ok: false, cause: "compile_rejected" };
  }
  // Bind forced filters explicitly here so failures stay in the same
  // allowlisted compile-rejected result.
  const forced = bindForcedFilters(input.forcedFilters, input.hasForcedPolicy, input.source, columns);
  if (forced === "invalid") return { ok: false, cause: "compile_rejected" };
  const basePlan = buildPlanWithForced({
    source: input.source,
    record: input.request,
    maxLimit: input.maxLimit,
    columns
  }, forced);
  if (!basePlan) return { ok: false, cause: "compile_rejected" };
  return { ok: true, plan: basePlan };
}

function buildPlanWithForced(
  input: {
    source: PlainMysqlDetailCompileSource;
    record: Record<string, unknown>;
    maxLimit: number;
    columns: Map<string, PlainMysqlDetailSourceColumn>;
  },
  forced: PlainMysqlPredicate | null
): PlainMysqlDetailPlan | null {
  const { source, record, maxLimit, columns } = input;
  if (!Number.isSafeInteger(maxLimit) || maxLimit < 1) return null;
  const tableParts = source.table.split(".");
  if (tableParts.length !== 2 || tableParts.some((part) => !IDENTIFIER.test(part))) return null;
  if (!IDENTIFIER.test(source.name)) return null;

  const dimensions = record.dimensions;
  if (!Array.isArray(dimensions) || dimensions.length === 0) return null;
  const headers: string[] = [];
  const seenHeaders = new Set<string>();
  const projection: Array<{ column: string; alias: string }> = [];
  for (const raw of dimensions) {
    if (!isPlainRecord(raw) || typeof raw.field !== "string") return null;
    if (raw.granularity !== undefined) return null;
    const column = resolveColumn(raw.field, source, columns);
    if (!column) return null;
    const alias = raw.name === undefined ? column.name : typeof raw.name === "string" ? raw.name.trim() : "";
    if (!alias || Buffer.byteLength(alias, "utf8") > 256 || /[\0\r\n]/.test(alias)) return null;
    const normalizedAlias = alias.toLowerCase();
    if (seenHeaders.has(normalizedAlias)) return null;
    seenHeaders.add(normalizedAlias);
    headers.push(alias);
    projection.push({ column: column.name, alias });
  }

  const userFilters: PlainMysqlPredicate[] = [];
  const rawFilters = record.filters === undefined || record.filters === null
    ? [] : Array.isArray(record.filters) ? record.filters : [record.filters];
  for (const filter of rawFilters) {
    const bound = bindUserFilter(filter, source, columns);
    if (!bound) return null;
    userFilters.push({ kind: "leaf", ...bound });
  }

  const orderBy: Array<{ column: string; direction: "asc" | "desc" }> = [];
  const rawOrder = orderByList(record);
  if (!rawOrder) return null;
  for (const item of rawOrder) {
    if (!isPlainRecord(item)) return null;
    const column = resolveColumn(item.field, source, columns);
    if (!column) return null;
    const directionRaw = item.direction === undefined ? "asc" : item.direction;
    if (directionRaw !== "asc" && directionRaw !== "desc") return null;
    orderBy.push({ column: column.name, direction: directionRaw });
  }

  const children: PlainMysqlPredicate[] = [...userFilters];
  if (forced) children.push(forced);
  const predicate: PlainMysqlPredicate | null = children.length === 0
    ? null
    : children.length === 1 ? children[0]! : { kind: "and", children };
  const normalized = predicate ? normalizePredicate(predicate) : null;

  const selectItems = projection.map(({ column, alias }) =>
    `${ALIAS}.${quoteMysqlIdent(column)} AS ${quoteMysqlIdent(alias)}`);
  const tableSql = `${quoteMysqlIdent(tableParts[0]!)}.${quoteMysqlIdent(tableParts[1]!)}`;
  const orderSql = orderBy.length > 0
    ? ` ORDER BY ${orderBy.map(({ column, direction }) => `${ALIAS}.${quoteMysqlIdent(column)} ${direction.toUpperCase()}`).join(", ")}`
    : "";
  const whereSql = normalized ? ` WHERE ${emitPredicate(normalized)}` : "";
  const sql = `SELECT ${selectItems.join(", ")} FROM ${tableSql} AS ${ALIAS}${whereSql}${orderSql} LIMIT ${maxLimit}`;
  const values = collectValues(normalized);
  const placeholderCount = values.length;
  const plan: PlainMysqlDetailPlan = {
    sourceName: source.name,
    physicalTable: source.table,
    alias: ALIAS,
    headers,
    projection,
    predicates: normalized,
    orderBy,
    limit: maxLimit,
    sql,
    values,
    placeholderCount
  };
  return verifyPlainMysqlDetailPlan(plan) ? plan : null;
}

// ─── final SQL structural verification ──────────────────────────────────────

type SqlToken =
  | { kind: "keyword"; value: string }
  | { kind: "ident"; value: string }
  | { kind: "param" }
  | { kind: "number"; value: number }
  | { kind: "op"; value: string }
  | { kind: "punct"; value: string };

function tokenize(sql: string): SqlToken[] | null {
  const tokens: SqlToken[] = [];
  let index = 0;
  while (index < sql.length) {
    const ch = sql[index]!;
    if (/\s/.test(ch)) {
      index += 1;
      continue;
    }
    if (ch === "`") {
      index += 1;
      let value = "";
      let closed = false;
      while (index < sql.length) {
        const current = sql[index]!;
        if (current === "`") {
          if (sql[index + 1] === "`") {
            value += "`";
            index += 2;
            continue;
          }
          index += 1;
          closed = true;
          break;
        }
        value += current;
        index += 1;
      }
      if (!closed) return null;
      tokens.push({ kind: "ident", value });
      continue;
    }
    if (ch === "?") {
      tokens.push({ kind: "param" });
      index += 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let end = index;
      while (end < sql.length && /[0-9]/.test(sql[end]!)) end += 1;
      const value = Number(sql.slice(index, end));
      if (!Number.isSafeInteger(value)) return null;
      tokens.push({ kind: "number", value });
      index = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = index;
      while (end < sql.length && /[A-Za-z0-9_]/.test(sql[end]!)) end += 1;
      const value = sql.slice(index, end).toLowerCase();
      const keywords = new Set([
        "select", "from", "as", "where", "and", "or", "order", "by", "limit",
        "asc", "desc", "is", "not", "null", "in", "like"
      ]);
      if (keywords.has(value)) {
        tokens.push({ kind: "keyword", value });
      } else if (value === ALIAS) {
        tokens.push({ kind: "ident", value });
      } else {
        return null;
      }
      index = end;
      continue;
    }
    const two = sql.slice(index, index + 2);
    if (["<=", ">=", "!=", "<>"].includes(two)) {
      tokens.push({ kind: "op", value: two });
      index += 2;
      continue;
    }
    if ("=<>".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      index += 1;
      continue;
    }
    if ("(),.".includes(ch)) {
      tokens.push({ kind: "punct", value: ch });
      index += 1;
      continue;
    }
    return null;
  }
  return tokens;
}

type ParsedPredicate =
  | { kind: "leaf"; column: string; op: ComparisonOp; paramCount: number }
  | { kind: "and" | "or"; children: ParsedPredicate[] };

type ParsedSql = {
  projection: Array<{ column: string; alias: string }>;
  table: string;
  alias: string;
  predicates: ParsedPredicate | null;
  orderBy: Array<{ column: string; direction: "asc" | "desc" }>;
  limit: number;
  placeholders: number;
};

function parseSql(sql: string): ParsedSql | null {
  const tokens = tokenize(sql);
  if (!tokens) return null;
  let index = 0;
  const peek = () => tokens[index];
  const next = () => tokens[index++];
  const atWord = (word: string) => {
    const token = peek();
    return token?.kind === "keyword" && token.value === word;
  };
  const takeWord = (word: string): boolean => {
    if (!atWord(word)) return false;
    index += 1;
    return true;
  };
  const takePunct = (value: string): boolean => {
    const token = peek();
    if (token?.kind === "punct" && token.value === value) {
      index += 1;
      return true;
    }
    return false;
  };
  const takeIdent = (): string | null => {
    const token = peek();
    if (token?.kind !== "ident") return null;
    index += 1;
    return token.value;
  };
  const qualifiedColumn = (alias: string): string | null => {
    const qualifier = takeIdent();
    if (qualifier !== alias || !takePunct(".")) return null;
    return takeIdent();
  };

  if (!takeWord("select")) return null;
  const projection: Array<{ column: string; alias: string }> = [];
  while (true) {
    const column = qualifiedColumn(ALIAS);
    if (!column || !takeWord("as")) return null;
    const alias = takeIdent();
    if (!alias) return null;
    projection.push({ column, alias });
    if (!takePunct(",")) break;
  }
  if (!takeWord("from")) return null;
  const database = takeIdent();
  if (!database || !takePunct(".")) return null;
  const table = takeIdent();
  if (!table || !takeWord("as")) return null;
  const alias = takeIdent();
  if (!alias) return null;
  const parsedTable = `${database}.${table}`;
  if (alias !== ALIAS) return null;

  let placeholders = 0;
  const parsePrimary = (): ParsedPredicate | null => {
    if (takePunct("(")) {
      const inner = parseOr();
      if (!inner || !takePunct(")")) return null;
      return inner;
    }
    const column = qualifiedColumn(ALIAS);
    if (!column) return null;
    if (takeWord("is")) {
      const negated = takeWord("not");
      if (!takeWord("null")) return null;
      return { kind: "leaf", column, op: negated ? "IS NOT NULL" : "IS NULL", paramCount: 0 };
    }
    const negatedIn = takeWord("not");
    if (negatedIn ? takeWord("in") : takeWord("in")) {
      if (!takePunct("(")) return null;
      let count = 0;
      while (true) {
        const token = next();
        if (token?.kind !== "param") return null;
        count += 1;
        placeholders += 1;
        if (!takePunct(",")) break;
      }
      if (!takePunct(")")) return null;
      return { kind: "leaf", column, op: negatedIn ? "NOT IN" : "IN", paramCount: count };
    }
    if (negatedIn) return null;
    if (takeWord("like")) {
      const token = next();
      if (token?.kind !== "param") return null;
      placeholders += 1;
      return { kind: "leaf", column, op: "LIKE", paramCount: 1 };
    }
    const opToken = next();
    if (!opToken || opToken.kind !== "op" || !["=", "!=", "<>", ">", ">=", "<", "<="].includes(opToken.value)) {
      return null;
    }
    const param = next();
    if (param?.kind !== "param") return null;
    placeholders += 1;
    return {
      kind: "leaf",
      column,
      op: (opToken.value === "<>" ? "!=" : opToken.value) as ComparisonOp,
      paramCount: 1
    };
  };
  const parseAnd = (): ParsedPredicate | null => {
    const children: ParsedPredicate[] = [];
    const first = parsePrimary();
    if (!first) return null;
    children.push(first);
    while (takeWord("and")) {
      const nextNode = parsePrimary();
      if (!nextNode) return null;
      children.push(nextNode);
    }
    return children.length === 1 ? children[0]! : { kind: "and", children };
  };
  const parseOr = (): ParsedPredicate | null => {
    const children: ParsedPredicate[] = [];
    const first = parseAnd();
    if (!first) return null;
    children.push(first);
    while (takeWord("or")) {
      const nextNode = parseAnd();
      if (!nextNode) return null;
      children.push(nextNode);
    }
    return children.length === 1 ? children[0]! : { kind: "or", children };
  };

  let predicates: ParsedPredicate | null = null;
  if (takeWord("where")) {
    predicates = parseOr();
    if (!predicates) return null;
  }

  const orderBy: Array<{ column: string; direction: "asc" | "desc" }> = [];
  if (takeWord("order")) {
    if (!takeWord("by")) return null;
    while (true) {
      const column = qualifiedColumn(ALIAS);
      if (!column) return null;
      let direction: "asc" | "desc" = "asc";
      if (takeWord("asc")) direction = "asc";
      else if (takeWord("desc")) direction = "desc";
      orderBy.push({ column, direction });
      if (!takePunct(",")) break;
    }
  }
  if (!takeWord("limit")) return null;
  const limitToken = next();
  if (!limitToken || limitToken.kind !== "number") return null;
  if (index !== tokens.length) return null;
  return {
    projection,
    table: parsedTable,
    alias,
    predicates,
    orderBy,
    limit: limitToken.value,
    placeholders
  };
}

function predicateStructure(node: PlainMysqlPredicate | null): unknown {
  if (!node) return null;
  if (node.kind === "leaf") {
    return { kind: "leaf", column: node.column, op: node.op, paramCount: node.values.length };
  }
  return { kind: node.kind, children: node.children.map(predicateStructure) };
}

function parsedPredicateStructure(node: ParsedPredicate | null): unknown {
  if (!node) return null;
  if (node.kind === "leaf") {
    return { kind: "leaf", column: node.column, op: node.op, paramCount: node.paramCount };
  }
  return { kind: node.kind, children: node.children.map(parsedPredicateStructure) };
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Re-parse the emitted SQL and require exact structural equality to the plan. */
export function verifyPlainMysqlDetailPlan(plan: PlainMysqlDetailPlan): boolean {
  try {
    if (!Number.isSafeInteger(plan.limit) || plan.limit < 1) return false;
    if (!plan.headers.length || plan.headers.length !== plan.projection.length) return false;
    const parsed = parseSql(plan.sql);
    if (!parsed) return false;
    if (parsed.alias !== plan.alias || parsed.table !== plan.physicalTable) return false;
    if (!sameJson(parsed.projection, plan.projection)) return false;
    if (!sameJson(parsed.orderBy, plan.orderBy)) return false;
    if (parsed.limit !== plan.limit) return false;
    if (!sameJson(predicateStructure(plan.predicates), parsedPredicateStructure(parsed.predicates))) return false;
    if (parsed.placeholders !== plan.placeholderCount) return false;
    if (plan.values.length !== plan.placeholderCount) return false;
    const derivedValues = collectValues(plan.predicates);
    if (!sameJson(derivedValues, plan.values)) return false;
    return sameJson(plan.projection.map((item) => item.alias), plan.headers);
  } catch {
    return false;
  }
}
