/**
 * REQ-0284 — Deterministic `order_by` dimension/measure alias binding & Stage 5.5 safety revalidation.
 *
 * Pure planning helpers (zero I/O, zero side effects, zero catalog lookups):
 * - Stage 3: `collectOrderByDeclarations(canonicalArgs)` — collects dimension aliases, measure aliases,
 *   and `dottedDeclarationNames` (only declared alias `name` containing `.`, never real `field`).
 * - Stage 5: `decideOrderByBindings(preNormalizedArgs, declarations)` — evaluates the frozen 8-row
 *   mutually exclusive, exhaustive decision table on Stage-4 normalized targets.
 * - Stage 5.5: `revalidateBoundOrderBy(args, toolName)` — verifies object shape, `isSafeSemanticFieldRef`,
 *   and lowercase `asc`/`desc` direction after alias binding so aliases never widen expression syntax.
 * - Fixed-point: `replanFromResolvedPlan(finalArgs, bindingPlan)` — server-internal idempotency check
 *   that preserves `boundFromAlias` bindings (Spec §2.2.3 E9).
 */

export interface DimensionAliasDeclaration {
  originalKey: string;
  originalField: string;
  granularity: string;
  index: number;
}

export interface MeasureAliasDeclaration {
  originalKey: string;
  originalExpr: string;
  index: number;
}

export interface OrderByDeclarations {
  dimensionAliases: Map<string, DimensionAliasDeclaration[]>;
  measureAliases: Map<string, MeasureAliasDeclaration[]>;
  /** Only declared alias `originalKey` containing `.` — real `field` values never enter this set. */
  dottedDeclarationNames: Set<string>;
}

export type OrderByBindingEntry =
  | {
      index: number;
      kind: "dimension_alias_bound";
      originalField: string;
      boundField: string;
      boundFromAlias: true;
      decisionRow: 3;
    }
  | {
      index: number;
      kind: "measure_result_alias";
      originalField: string;
      boundField: string;
      boundFromAlias: false;
      decisionRow: 6;
    }
  | {
      index: number;
      kind: "normal_field";
      originalField: string;
      boundField: string;
      boundFromAlias: false;
      decisionRow: 8;
    };

export interface OrderByBindingPlan {
  declarations: OrderByDeclarations;
  entries: OrderByBindingEntry[];
}

export type OrderByBindingRejectionReason =
  | "ambiguous_order_by_alias"
  | "unsupported_order_by_alias_granularity";

export type DecideOrderByBindingsResult =
  | {
      ok: true;
      boundUserArgs: Record<string, unknown>;
      bindingPlan: OrderByBindingPlan;
      changedCount: number;
    }
  | {
      ok: false;
      reason: OrderByBindingRejectionReason;
      decisionRow: 1 | 2 | 4 | 5 | 7;
      matchedAlias: string;
      repairHint: string;
    };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyTrimmed(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isSafeOrderByFieldRef(value: unknown): value is string {
  const trimmed = nonEmptyTrimmed(value);
  if (!trimmed) return false;
  return !/[^\p{L}\p{N}_.$]/u.test(trimmed);
}

/**
 * Stage 3 — Collect alias declarations from `canonicalArgs` (before Stage 4 bare-field qualification).
 * Preserves `originalKey` separately from Stage-4 normalized fields.
 */
export function collectOrderByDeclarations(canonicalArgs: Record<string, unknown>): OrderByDeclarations {
  const dimensionAliases = new Map<string, DimensionAliasDeclaration[]>();
  const measureAliases = new Map<string, MeasureAliasDeclaration[]>();
  const dottedDeclarationNames = new Set<string>();

  if (Array.isArray(canonicalArgs.dimensions)) {
    canonicalArgs.dimensions.forEach((item, index) => {
      if (!isPlainRecord(item)) return;
      const key = nonEmptyTrimmed(item.name);
      const field = nonEmptyTrimmed(item.field);
      if (!key || !field) return;
      const granularity = nonEmptyTrimmed(item.granularity) ?? "";
      if (key.includes(".")) {
        dottedDeclarationNames.add(key);
        return;
      }
      const list = dimensionAliases.get(key) ?? [];
      list.push({ originalKey: key, originalField: field, granularity, index });
      dimensionAliases.set(key, list);
    });
  }

  if (Array.isArray(canonicalArgs.measures)) {
    canonicalArgs.measures.forEach((item, index) => {
      // String measures are semantic keys, NEVER aliases.
      if (!isPlainRecord(item)) return;
      const key = nonEmptyTrimmed(item.name);
      const expr = nonEmptyTrimmed(item.expr);
      if (!key || !expr) return;
      if (key.includes(".")) {
        dottedDeclarationNames.add(key);
        return;
      }
      const list = measureAliases.get(key) ?? [];
      list.push({ originalKey: key, originalExpr: expr, index });
      measureAliases.set(key, list);
    });
  }

  return { dimensionAliases, measureAliases, dottedDeclarationNames };
}

/**
 * Helper for Stage 4 (`inferSingleSourceQueryArgs`): returns all declared alias keys
 * (both dimension & measure aliases, excluding dotted names) so bare-field qualification
 * does not rewrite an `order_by` alias into `sourceName.<alias>`.
 */
export function collectDeclaredOrderByAliasKeys(args: Record<string, unknown>): Set<string> {
  const decls = collectOrderByDeclarations(args);
  const keys = new Set<string>();
  for (const key of decls.dimensionAliases.keys()) keys.add(key);
  for (const key of decls.measureAliases.keys()) keys.add(key);
  return keys;
}

/**
 * Stage 5 — Mutually exclusive, exhaustive 8-row decision table evaluated on Stage-4 normalized targets.
 */
export function decideOrderByBindings(
  preNormalizedArgs: Record<string, unknown>,
  declarations: OrderByDeclarations
): DecideOrderByBindingsResult {
  const rawOrderBy = preNormalizedArgs.order_by;
  if (!Array.isArray(rawOrderBy) || rawOrderBy.length === 0) {
    return {
      ok: true,
      boundUserArgs: preNormalizedArgs,
      bindingPlan: { declarations, entries: [] },
      changedCount: 0
    };
  }

  const normalizedDims = Array.isArray(preNormalizedArgs.dimensions)
    ? preNormalizedArgs.dimensions
    : [];
  const normalizedMeasures = Array.isArray(preNormalizedArgs.measures)
    ? preNormalizedArgs.measures
    : [];

  const resolveNormalizedDimTarget = (decl: DimensionAliasDeclaration): { canonicalField: string; granularity: string } => {
    const item = normalizedDims[decl.index];
    if (isPlainRecord(item)) {
      const canonicalField = nonEmptyTrimmed(item.field) ?? decl.originalField;
      const granularity = nonEmptyTrimmed(item.granularity) ?? decl.granularity;
      return { canonicalField, granularity };
    }
    return { canonicalField: decl.originalField, granularity: decl.granularity };
  };

  const resolveNormalizedMeasureExpr = (decl: MeasureAliasDeclaration): string => {
    const item = normalizedMeasures[decl.index];
    if (isPlainRecord(item)) {
      return nonEmptyTrimmed(item.expr) ?? decl.originalExpr;
    }
    return decl.originalExpr;
  };

  const entries: OrderByBindingEntry[] = [];
  const nextOrderBy: unknown[] = [];
  let changedCount = 0;

  for (let i = 0; i < rawOrderBy.length; i += 1) {
    const item = rawOrderBy[i];
    if (!isPlainRecord(item)) {
      nextOrderBy.push(item);
      continue;
    }
    const fieldKey = nonEmptyTrimmed(item.field);
    if (!fieldKey) {
      nextOrderBy.push(item);
      continue;
    }

    const dimMatches = declarations.dimensionAliases.get(fieldKey) ?? [];
    const measureMatches = declarations.measureAliases.get(fieldKey) ?? [];
    const isDotted = declarations.dottedDeclarationNames.has(fieldKey);

    // Row 1: Both dimension and measure declare the same alias.
    if (dimMatches.length > 0 && measureMatches.length > 0) {
      return {
        ok: false,
        reason: "ambiguous_order_by_alias",
        decisionRow: 1,
        matchedAlias: fieldKey,
        repairHint: `排序别名「${fieldKey}」同时出现在维度与度量声明中，请重命名别名或改用完整规范字段（source.column）。`
      };
    }

    // Row 2: Dotted declaration collision (only declared alias `name` containing `.`).
    if (isDotted) {
      return {
        ok: false,
        reason: "ambiguous_order_by_alias",
        decisionRow: 2,
        matchedAlias: fieldKey,
        repairHint: `排序字段「${fieldKey}」命中含点号的声明别名，请重命名别名避免包含点号，或改用明确规范字段。`
      };
    }

    // Rows 3, 4, 5: Dimension alias match.
    if (dimMatches.length > 0) {
      const targets = dimMatches.map(resolveNormalizedDimTarget);
      const first = targets[0];
      const allSameTarget = targets.every(
        (t) => t.canonicalField === first.canonicalField && t.granularity === first.granularity
      );
      if (!allSameTarget) {
        // Row 5: Multiple dimension declarations with the same alias point to different targets/granularities.
        return {
          ok: false,
          reason: "ambiguous_order_by_alias",
          decisionRow: 5,
          matchedAlias: fieldKey,
          repairHint: `维度排序别名「${fieldKey}」对应多个不同的目标字段或时间粒度，请使用唯一别名或改用规范字段。`
        };
      }
      if (first.granularity !== "") {
        // Row 4: Dimension alias with granularity is rejected deterministically.
        return {
          ok: false,
          reason: "unsupported_order_by_alias_granularity",
          decisionRow: 4,
          matchedAlias: fieldKey,
          repairHint: `带时间粒度（${first.granularity}）的维度别名「${fieldKey}」不支持直接用于 order_by，请改用非粒度维度或移除该排序项。`
        };
      }
      // Row 3: Deterministic bind to canonical dimension field.
      changedCount += 1;
      entries.push({
        index: i,
        kind: "dimension_alias_bound",
        originalField: String(item.field),
        boundField: first.canonicalField,
        boundFromAlias: true,
        decisionRow: 3
      });
      nextOrderBy.push({ ...item, field: first.canonicalField });
      continue;
    }

    // Rows 6, 7: Measure alias match.
    if (measureMatches.length > 0) {
      const exprs = measureMatches.map(resolveNormalizedMeasureExpr);
      const firstExpr = exprs[0];
      const allSameExpr = exprs.every((e) => e === firstExpr);
      if (!allSameExpr) {
        // Row 7: Conflicting measure expressions under the same alias.
        return {
          ok: false,
          reason: "ambiguous_order_by_alias",
          decisionRow: 7,
          matchedAlias: fieldKey,
          repairHint: `度量排序别名「${fieldKey}」对应多个不同的表达式，请为各度量声明唯一别名。`
        };
      }
      // Row 6: Pass through measure result alias (expression dependencies still checked by ACL/exposure).
      entries.push({
        index: i,
        kind: "measure_result_alias",
        originalField: String(item.field),
        boundField: String(item.field),
        boundFromAlias: false,
        decisionRow: 6
      });
      nextOrderBy.push(item);
      continue;
    }

    // Row 8: Unmatched — keep normal field path.
    entries.push({
      index: i,
      kind: "normal_field",
      originalField: String(item.field),
      boundField: String(item.field),
      boundFromAlias: false,
      decisionRow: 8
    });
    nextOrderBy.push(item);
  }

  const boundUserArgs = changedCount > 0
    ? { ...preNormalizedArgs, order_by: nextOrderBy }
    : preNormalizedArgs;

  return {
    ok: true,
    boundUserArgs,
    bindingPlan: { declarations, entries },
    changedCount
  };
}

/**
 * Server-internal fixed-point replanning (Spec §2.1.1 / §2.2.3 E9).
 * Consumes `bindingPlan` so already-bound canonical fields (`boundFromAlias: true`)
 * are never re-interpreted as dotted alias declarations.
 */
export function replanFromResolvedPlan(
  finalArgs: Record<string, unknown>,
  bindingPlan: OrderByBindingPlan
): DecideOrderByBindingsResult {
  const rawOrderBy = finalArgs.order_by;
  if (!Array.isArray(rawOrderBy) || rawOrderBy.length === 0) {
    return { ok: true, boundUserArgs: finalArgs, bindingPlan, changedCount: 0 };
  }

  const boundByIndex = new Map<number, OrderByBindingEntry>();
  for (const entry of bindingPlan.entries) {
    if (entry.boundFromAlias) boundByIndex.set(entry.index, entry);
  }

  // Only re-evaluate non-bound entries; preserve `boundFromAlias` positions as-is.
  const entries: OrderByBindingEntry[] = [];
  const nextOrderBy: unknown[] = [];
  let changedCount = 0;

  for (let i = 0; i < rawOrderBy.length; i += 1) {
    const preserved = boundByIndex.get(i);
    if (preserved) {
      entries.push(preserved);
      nextOrderBy.push(rawOrderBy[i]);
      continue;
    }
    const single = decideOrderByBindings(
      { ...finalArgs, order_by: [rawOrderBy[i]] },
      bindingPlan.declarations
    );
    if (!single.ok) return single;
    const entry = single.bindingPlan.entries[0];
    if (entry) entries.push({ ...entry, index: i });
    const item = Array.isArray(single.boundUserArgs.order_by)
      ? single.boundUserArgs.order_by[0]
      : rawOrderBy[i];
    nextOrderBy.push(item);
    changedCount += single.changedCount;
  }

  return {
    ok: true,
    boundUserArgs: changedCount > 0 ? { ...finalArgs, order_by: nextOrderBy } : finalArgs,
    bindingPlan: { declarations: bindingPlan.declarations, entries },
    changedCount
  };
}

/**
 * Stage 5.5 — Final `order_by` safety revalidation after alias binding.
 * Ensures bound targets never bypass `isSafeSemanticFieldRef` or direction constraints.
 */
export function revalidateBoundOrderBy(
  args: Record<string, unknown>,
  toolName = "lucy_query"
): string | undefined {
  const value = args.order_by;
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    return `invalid_arguments:${toolName}:order_by_must_be_array`;
  }
  for (const item of value) {
    if (!isPlainRecord(item)) {
      return `invalid_arguments:${toolName}:order_by_items_must_be_objects`;
    }
    if (!nonEmptyTrimmed(item.field)) {
      return `invalid_arguments:${toolName}:order_by_field_required`;
    }
    if (!isSafeOrderByFieldRef(item.field)) {
      return `invalid_arguments:${toolName}:order_by_field_unsafe`;
    }
    if (
      item.direction !== undefined
      && (typeof item.direction !== "string" || (item.direction !== "asc" && item.direction !== "desc"))
    ) {
      return `invalid_arguments:${toolName}:order_by_direction_unsupported`;
    }
  }
  return undefined;
}

export const ORDER_GROUPING_DENIAL = {
  lucy_query: "invalid_arguments:lucy_query:order_by_grouping_unproven",
  lucy_explain_query: "invalid_arguments:lucy_explain_query:order_by_grouping_unproven"
} as const;

/** CanonicalSourceKeyDisplay includes connection, schema, source and physical table. */
export function orderedSourceIdentity(refs: readonly { sourceKey: string }[]): string {
  return JSON.stringify([...new Set(refs.map(ref => ref.sourceKey))].sort());
}

/** The existing single-source qualifier also preserves legacy inline AS names. */
export function inlineMeasureResultAlias(expr: string): string | undefined {
  return /(?:^|[\s)])as\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/i.exec(expr.trim())?.[1];
}

/**
 * REQ-0284 SC-11/12. Only inspect the authorized plan, after dimension
 * aliases and schema prefixes have been bound. Never infer a dependency from
 * row values, add a key to GROUP BY or manufacture an aggregate. Detail
 * projection injects a technical count later and must not enter this gate.
 */
export function hasUnprovenAggregateOrder(args: unknown): boolean {
  if (!isPlainRecord(args) || !Array.isArray(args.order_by) || !args.order_by.length
    || !Array.isArray(args.measures) || !args.measures.length) return false;

  const resultKeys = new Set<string>();
  if (Array.isArray(args.dimensions)) {
    for (const dimension of args.dimensions) {
      const field = isPlainRecord(dimension) && nonEmptyTrimmed(dimension.field);
      if (field) resultKeys.add(field);
    }
  }
  for (const measure of args.measures) {
    // A selected semantic key is an output in its own right. Expression
    // dependencies, e.g. amount in sum(orders.amount), are never outputs.
    const record = isPlainRecord(measure) ? measure : undefined;
    const expr = nonEmptyTrimmed(record ? record.expr : measure);
    const key = record ? nonEmptyTrimmed(record.name) : expr;
    if (key && isSafeOrderByFieldRef(key)) resultKeys.add(key);
    const inline = expr && inlineMeasureResultAlias(expr);
    if (inline) resultKeys.add(inline);
  }
  return args.order_by.some(item => isPlainRecord(item)
    && typeof item.field === "string" && !resultKeys.has(item.field.trim()));
}

/**
 * Exposure treats bare fields as unresolvable in a trimmed source. A bound
 * measure result is not a physical column. For a simple aggregate with one
 * provable dependency, check that dependency even for mixed row policies.
 * A scoped guard may not cover the source of the alias. Never change the
 * request that is sent to the engine or accept an opaque expression here.
 */
export function orderByExposureArgs(args: unknown): unknown {
  if (!isPlainRecord(args) || !Array.isArray(args.order_by) || !args.order_by.length
    || !Array.isArray(args.measures) || !args.measures.length) return args;
  const { measureAliases, dimensionAliases } = collectOrderByDeclarations(args);
  if (!measureAliases.size) return args;
  const order_by = args.order_by.map((item: unknown) => {
    const key = isPlainRecord(item) && nonEmptyTrimmed(item.field);
    if (!key || dimensionAliases.has(key)) return item;
    const declarations = measureAliases.get(key);
    if (!declarations || declarations.length !== 1) return item;
    const column = /^(?:min|max|sum|avg|count)\s*\(\s*(?:distinct\s+)?([\p{L}_][\p{L}\p{N}_]*\.[\p{L}_][\p{L}\p{N}_]*)\s*\)$/iu
      .exec(declarations[0]!.originalExpr)?.[1];
    if (!column) return item;
    return { field: column };
  });
  return { ...args, order_by };
}

export interface OrderByAuditSummary {
  originalOrderBy: string[] | string;
  canonicalOrderBy: string[] | string;
}

/**
 * Produces safe audit summaries for original & canonicalized `order_by`,
 * recording `unavailable:<stage>` when a request fails before normalization.
 */
export function summarizeOrderByAudit(
  originalArgs: unknown,
  canonicalArgs: unknown,
  unavailableStage?: string
): OrderByAuditSummary {
  const extract = (obj: unknown): string[] | undefined => {
    if (!isPlainRecord(obj)) return undefined;
    const raw = obj.order_by ?? obj.orderBy;
    if (!Array.isArray(raw)) return [];
    return raw.map((item) => {
      if (!isPlainRecord(item)) return "<non_object>";
      const field = nonEmptyTrimmed(item.field) ?? "<missing>";
      const dir = typeof item.direction === "string" ? item.direction : "asc";
      return `${field}:${dir}`;
    });
  };
  const fallback = unavailableStage ? `unavailable:${unavailableStage}` : "unavailable:unknown";
  return {
    originalOrderBy: extract(originalArgs) ?? fallback,
    canonicalOrderBy: extract(canonicalArgs) ?? fallback
  };
}
