import { tokenizeHiveSql } from "../hive/ast-check.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function addNormalizedColumnRef(refs: Set<string>, raw: unknown): void {
  if (typeof raw !== "string") return;
  const trimmed = raw.trim();
  if (!trimmed) return;
  const parts = trimmed.split(".").map((part) => part.trim().replace(/^`|`$/g, ""));
  const last = parts.at(-1);
  if (last && /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(last)) {
    refs.add(last.toLowerCase());
  }
}

function collectFilterRefs(
  value: unknown,
  refs: Set<string>,
  sqlExpressions: string[]
): void {
  if (value == null) return;
  if (typeof value === "string") {
    if (value.trim()) sqlExpressions.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFilterRefs(item, refs, sqlExpressions);
    return;
  }
  if (!isRecord(value)) return;
  if (typeof value.field === "string") addNormalizedColumnRef(refs, value.field);
  if (typeof value.expr === "string" && value.expr.trim()) sqlExpressions.push(value.expr);
  if (typeof value.sql === "string" && value.sql.trim()) sqlExpressions.push(value.sql);
  for (const nestedKey of ["and", "or", "conditions", "filters"]) {
    if (value[nestedKey] !== undefined) collectFilterRefs(value[nestedKey], refs, sqlExpressions);
  }
}

function scanSqlExpressionIdentifiers(expr: string, refs: Set<string>): boolean {
  const tokenized = tokenizeHiveSql(expr);
  if (!tokenized.ok) return false;
  const { tokens } = tokenized;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    // REQ-0299 — Keywords are included because Doris/MySQL filter predicates can use
    // reservation-listed words as column names (e.g. `date`, `timestamp`). Over-detecting
    // here is safe: it only drives the conservative fallback to `complex`.
    if (token.kind !== "identifier" && token.kind !== "quotedIdentifier" && token.kind !== "keyword") continue;
    // Skip function names like YEAR(dt) or COALESCE(a, b); still inspect arguments.
    if (tokens[i + 1]?.text === "(") continue;
    // For qualified chains like schema.source.col or source.col, record only the leaf column.
    const nextNextKind = tokens[i + 2]?.kind;
    if (tokens[i + 1]?.text === "."
      && (nextNextKind === "identifier" || nextNextKind === "quotedIdentifier" || nextNextKind === "keyword")) {
      continue;
    }
    if (token.value) refs.add(token.value.toLowerCase());
  }
  return true;
}

/**
 * REQ-0299 — Extract all lower-cased column names referenced by a detail query
 * across dimensions, order_by, structured/string filters, and forced predicates.
 * Returns `null` when any SQL expression cannot be lexed cleanly so callers
 * conservatively fall back to `complex`.
 */
export function extractPlainDetailReferencedColumns(input: {
  query: Record<string, unknown>;
  extraFields?: readonly string[];
  sqlExpressions?: readonly string[];
}): ReadonlySet<string> | null {
  const refs = new Set<string>();
  const expressions: string[] = [];

  if (Array.isArray(input.query.dimensions)) {
    for (const item of input.query.dimensions) {
      if (typeof item === "string") addNormalizedColumnRef(refs, item);
      else if (isRecord(item)) addNormalizedColumnRef(refs, item.field);
    }
  }
  for (const orderKey of ["order_by", "orderBy"]) {
    const order = input.query[orderKey];
    if (Array.isArray(order)) {
      for (const item of order) {
        if (typeof item === "string") addNormalizedColumnRef(refs, item);
        else if (isRecord(item)) addNormalizedColumnRef(refs, item.field);
      }
    }
  }
  collectFilterRefs(input.query.filters, refs, expressions);
  if (input.extraFields) {
    for (const field of input.extraFields) addNormalizedColumnRef(refs, field);
  }
  if (input.sqlExpressions) {
    for (const expr of input.sqlExpressions) {
      if (typeof expr === "string" && expr.trim()) expressions.push(expr);
    }
  }
  for (const expr of expressions) {
    if (!scanSqlExpressionIdentifiers(expr, refs)) return null;
  }
  return refs;
}
