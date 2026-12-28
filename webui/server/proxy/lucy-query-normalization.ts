import { isDeepStrictEqual } from "node:util";

export type CanonicalLucyQueryArgsResult =
  | { ok: true; args: unknown }
  | { ok: false; reason: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeMeasureItem(item: unknown): unknown {
  if (hasNonEmptyString(item)) return item;
  if (!isPlainRecord(item)) return item;
  if (hasNonEmptyString(item.expr)) return item;
  if (hasNonEmptyString(item.$text)) return item.$text.trim();
  if (hasNonEmptyString(item.name)) return item.name.trim();
  return item;
}

function serializedJsonCandidate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const first = value.trimStart()[0];
  return first === "[" || first === "{";
}

// Official Agent XML tool calls serialize arrays as { item: [...] }, including
// when that wrapper is nested inside an already-built filters array.
// Only unwrap that exact wrapper; mixed objects stay fail-closed.
function isXmlItemWrapper(value: unknown): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === "item";
}

function unwrapXmlItemList(value: unknown): unknown {
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const entry of value) {
      const unwrapped = unwrapXmlItemList(entry);
      if (isXmlItemWrapper(entry) && Array.isArray(unwrapped)) out.push(...unwrapped);
      else out.push(unwrapped);
    }
    return out;
  }
  if (!isXmlItemWrapper(value)) return value;
  const item = unwrapXmlItemList(value.item);
  if (Array.isArray(item)) return item;
  if (isPlainRecord(item)) return [item];
  return value;
}

/**
 * Canonicalize client-side compatibility aliases before audit, ACL, validation,
 * and upstream rewriting. Structural validation remains in mcp-proxy so all
 * Lucy tools retain the same stable invalid_arguments contract.
 */
/**
 * REQ-0137 §3.2.2 / §3.5.3 table note ② — `where` is a compatibility alias of
 * `filters`. It must be normalized AFTER `validateLucyToolArgs` and BEFORE the
 * ACL check so the protected-source guard judges `filters` (and `where` can
 * never be forwarded upstream as a raw SQL fragment). Callers that also run a
 * caliber-binding gate must keep the pre-normalization request keys for D12.
 */
export function normalizeWhereAliasToFilters(
  toolName: string,
  args: unknown
): CanonicalLucyQueryArgsResult {
  if (!isPlainRecord(args)) return { ok: true, args };
  const hasWhere = args.where !== undefined && args.where !== null;
  if (!hasWhere) return { ok: true, args };
  const hasFilters = args.filters !== undefined && args.filters !== null;
  if (hasFilters && !isDeepStrictEqual(args.filters, args.where)) {
    return { ok: false, reason: `invalid_arguments:${toolName}:where_filters_conflict` };
  }
  const out: Record<string, unknown> = { ...args };
  if (!hasFilters) out.filters = args.where;
  delete out.where;
  return { ok: true, args: out };
}

export function canonicalizeLucyQueryArgs(
  args: unknown,
  toolName = "lucy_query"
): CanonicalLucyQueryArgsResult {
  if (!isPlainRecord(args)) return { ok: true, args };

  const out: Record<string, unknown> = { ...args };
  if (Array.isArray(out.measures)) {
    out.measures = out.measures.map(normalizeMeasureItem);
  }

  if (serializedJsonCandidate(out.filters)) {
    try {
      out.filters = JSON.parse(out.filters);
    } catch {
      return {
        ok: false,
        reason: `invalid_arguments:${toolName}:filters_serialized_json_invalid`
      };
    }
  }
  if (out.filters !== undefined) out.filters = unwrapXmlItemList(out.filters);

  const hasSnakeOrder = out.order_by !== undefined;
  const hasCamelOrder = out.orderBy !== undefined;
  if (hasSnakeOrder && hasCamelOrder && !isDeepStrictEqual(out.order_by, out.orderBy)) {
    return {
      ok: false,
      reason: `invalid_arguments:${toolName}:order_by_conflict`
    };
  }
  if (!hasSnakeOrder && hasCamelOrder) {
    out.order_by = out.orderBy;
  }
  delete out.orderBy;

  return { ok: true, args: out };
}
