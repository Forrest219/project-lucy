/**
 * REQ-0372 G5-A — Pure syntactic pre-ACL `op="between"` validation and central expansion.
 *
 * Runs AFTER `validateLucyToolArgs` and BEFORE `aclCheck` (zero catalog, zero ACL,
 * zero column-existence lookup — guarantees zero AUTH-03 hidden-column side-channel).
 *
 * Expansion rules (scheme A):
 * - Top-level single object `{ field, op: "between", value: [low, high] }`
 *   → `[{ field, op: "gte", value: low }, { field, op: "lte", value: high }]` (0 added depth)
 * - Top-level array / `{ and: [...] }`
 *   → splices `{ field, op: "gte", value: low }, { field, op: "lte", value: high }` in place (0 added depth)
 * - `{ or: [...] }` arm
 *   → `{ and: [{ field, op: "gte", value: low }, { field, op: "lte", value: high }] }` (+1 depth,
 *     enforced by existing `scoped-filter-guard` `MAX_SCOPED_FILTER_TREE_DEPTH = 3`)
 *
 * Uses canonical `"gte"` / `"lte"` ops accepted natively by mcp-proxy, scoped-filter-guard,
 * plain-mysql-detail-compile, detail-fetch-filters, and hive/row-policy.
 */

export const MAX_BETWEEN_BOUND_STRING_LENGTH = 512;
const MAX_FILTER_TREE_WALK_DEPTH = 12;

export type BetweenExpansionOutcome =
  | {
      ok: true;
      args: unknown;
      expandedCount: number;
      changed: boolean;
    }
  | {
      ok: false;
      reason: string;
    };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isValidBetweenScalar(value: unknown): value is string | number {
  if (typeof value === "string") {
    return value.trim().length > 0 && value.length <= MAX_BETWEEN_BOUND_STRING_LENGTH;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
  }
  return false;
}

function isBetweenOp(op: unknown): boolean {
  return typeof op === "string" && op.trim().toLowerCase() === "between";
}

function extractBetweenBounds(item: Record<string, unknown>): [string | number, string | number] | null {
  const hasValue = Object.prototype.hasOwnProperty.call(item, "value") && item.value !== undefined;
  const hasValues = Object.prototype.hasOwnProperty.call(item, "values") && item.values !== undefined;
  if (!hasValue && !hasValues) return null;

  const parsePair = (raw: unknown): [string | number, string | number] | null => {
    if (!Array.isArray(raw) || raw.length !== 2) return null;
    const [low, high] = raw;
    if (!isValidBetweenScalar(low) || !isValidBetweenScalar(high)) return null;
    return [low, high];
  };

  const fromValue = hasValue ? parsePair(item.value) : null;
  const fromValues = hasValues ? parsePair(item.values) : null;

  if (hasValue && !fromValue) return null;
  if (hasValues && !fromValues) return null;
  if (fromValue && fromValues) {
    if (fromValue[0] !== fromValues[0] || fromValue[1] !== fromValues[1]) return null;
  }
  return fromValue ?? fromValues;
}

function expandItemList(
  toolName: string,
  items: unknown[],
  mode: "and" | "or",
  depth: number
): { ok: true; items: unknown[]; expandedCount: number; changed: boolean } | { ok: false; reason: string } {
  if (depth > MAX_FILTER_TREE_WALK_DEPTH) {
    return { ok: true, items, expandedCount: 0, changed: false };
  }
  const out: unknown[] = [];
  let expandedCount = 0;
  let changed = false;

  for (const item of items) {
    if (!isPlainRecord(item)) {
      out.push(item);
      continue;
    }

    const hasAnd = Object.prototype.hasOwnProperty.call(item, "and");
    const hasOr = Object.prototype.hasOwnProperty.call(item, "or");
    if (hasAnd || hasOr) {
      let nextGroup = item;
      let groupChanged = false;
      for (const groupKey of ["and", "or"] as const) {
        if (!Array.isArray(item[groupKey])) continue;
        const childOutcome = expandItemList(toolName, item[groupKey] as unknown[], groupKey, depth + 1);
        if (!childOutcome.ok) return childOutcome;
        if (childOutcome.changed) {
          if (!groupChanged) {
            nextGroup = { ...item };
            groupChanged = true;
          }
          nextGroup[groupKey] = childOutcome.items;
          expandedCount += childOutcome.expandedCount;
          changed = true;
        }
      }
      out.push(nextGroup);
      continue;
    }

    if (isBetweenOp(item.op)) {
      const bounds = extractBetweenBounds(item);
      if (!bounds) {
        return { ok: false, reason: `invalid_arguments:${toolName}:filters_between_bounds_invalid` };
      }
      const field = typeof item.field === "string" ? item.field.trim() : item.field;
      const lowLeaf = { field, op: "gte", value: bounds[0] };
      const highLeaf = { field, op: "lte", value: bounds[1] };
      expandedCount += 1;
      changed = true;
      if (mode === "or") {
        out.push({ and: [lowLeaf, highLeaf] });
      } else {
        out.push(lowLeaf, highLeaf);
      }
      continue;
    }

    out.push(item);
  }

  return { ok: true, items: changed ? out : items, expandedCount, changed };
}

export function validateAndExpandBetweenFilters(toolName: string, args: unknown): BetweenExpansionOutcome {
  if (!isPlainRecord(args)) {
    return { ok: true, args, expandedCount: 0, changed: false };
  }
  const rawFilters = args.filters;
  if (rawFilters === undefined || rawFilters === null) {
    return { ok: true, args, expandedCount: 0, changed: false };
  }

  const isArray = Array.isArray(rawFilters);
  const inputList = isArray ? rawFilters : [rawFilters];
  const outcome = expandItemList(toolName, inputList, "and", 1);
  if (!outcome.ok) return outcome;
  if (!outcome.changed) {
    return { ok: true, args, expandedCount: 0, changed: false };
  }

  return {
    ok: true,
    args: {
      ...args,
      filters: outcome.items
    },
    expandedCount: outcome.expandedCount,
    changed: true
  };
}

/**
 * Returns true if `filters` (top-level or nested inside `{ and }` / `{ or }`)
 * contains any non-empty string filter expression.
 */
export function containsStringFilterItem(filters: unknown, depth = 1): boolean {
  if (depth > MAX_FILTER_TREE_WALK_DEPTH) return false;
  if (typeof filters === "string") return filters.trim().length > 0;
  if (Array.isArray(filters)) {
    return filters.some((item) => containsStringFilterItem(item, depth));
  }
  if (!isPlainRecord(filters)) return false;
  if (Array.isArray(filters.and) && containsStringFilterItem(filters.and, depth + 1)) return true;
  if (Array.isArray(filters.or) && containsStringFilterItem(filters.or, depth + 1)) return true;
  return false;
}
