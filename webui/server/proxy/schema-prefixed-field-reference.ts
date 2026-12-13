import { committedSourceMap, resolveCanonicalSourceKey, type SourceMapState } from "./acl.js";
import { parseFilterStringField } from "./caliber-binding.js";

/**
 * REQ-0263 —— `schema.table.column` 钉选式字段引用的受控规范化。
 *
 * 仅当 schema 前缀与权威 sourceMap 中该来源的 canonical schema 完全一致时，
 * 才把引用改写为 `table.column`；解析失败、前缀不一致、来源不存在或形状
 * 超界一律 `unresolvable`，调用方沿用既有 `field_reference_format_unsupported`
 * 显式拒绝，绝不静默放宽。
 */
export type SchemaPrefixedFieldRefNormalization = {
  args: Record<string, unknown>;
  normalizedCount: number;
  unresolvable: boolean;
};

const IDENTIFIER_PART = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function splitLastDot(field: string): { source: string; column: string } | null {
  const trimmed = field.trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0 || dot >= trimmed.length - 1) return null;
  const source = trimmed.slice(0, dot).trim();
  const column = trimmed.slice(dot + 1).trim();
  if (!source || !column) return null;
  return { source, column };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

type RefRewrite = { rewritten: string | null; unresolvable: boolean };

function makeRewriter(
  connectionId: string,
  sourceMap: SourceMapState | undefined
): (field: string) => Promise<RefRewrite> {
  const resolved = new Map<string, { schema: string } | null>();
  return async (field) => {
    const parts = splitLastDot(field);
    if (!parts) return { rewritten: null, unresolvable: false };
    if (!parts.source.includes(".")) return { rewritten: null, unresolvable: false };
    const segments = parts.source.split(".");
    // 仅支持 schema.table 两段前缀；catalog.schema.table.column 形状不放宽。
    if (segments.length !== 2 || segments.some((part) => !IDENTIFIER_PART.test(part))) {
      return { rewritten: null, unresolvable: true };
    }
    const [schemaPrefix, tableName] = segments;
    const cacheKey = `${schemaPrefix.toLowerCase()}\0${tableName.toLowerCase()}`;
    if (!resolved.has(cacheKey)) {
      const key = await resolveCanonicalSourceKey(connectionId, tableName, { sourceMap })
        .catch(() => null);
      resolved.set(cacheKey, key ? { schema: key.schema } : null);
    }
    const key = resolved.get(cacheKey)!;
    if (!key) return { rewritten: null, unresolvable: true };
    if (key.schema.toLowerCase() !== schemaPrefix.toLowerCase()) {
      return { rewritten: null, unresolvable: true };
    }
    return { rewritten: `${tableName}.${parts.column}`, unresolvable: false };
  };
}

async function rewriteObjectFieldItems(
  items: unknown[],
  rewrite: (field: string) => Promise<RefRewrite>
): Promise<{ changed: boolean; unresolvable: boolean }> {
  let changed = false;
  let unresolvable = false;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!isPlainRecord(item) || typeof item.field !== "string") continue;
    const outcome = await rewrite(item.field);
    if (outcome.unresolvable) unresolvable = true;
    if (outcome.rewritten === null) continue;
    items[i] = { ...item, field: outcome.rewritten };
    changed = true;
  }
  return { changed, unresolvable };
}

async function rewriteStringFilterItems(
  items: unknown[],
  rewrite: (field: string) => Promise<RefRewrite>
): Promise<{ changed: boolean; unresolvable: boolean }> {
  let changed = false;
  let unresolvable = false;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (typeof item !== "string") continue;
    const fieldText = parseFilterStringField(item, true);
    if (!fieldText || !fieldText.includes(".")) continue;
    const outcome = await rewrite(fieldText);
    if (outcome.unresolvable) unresolvable = true;
    if (outcome.rewritten === null || outcome.rewritten === fieldText) continue;
    items[i] = outcome.rewritten + item.slice(fieldText.length);
    changed = true;
  }
  return { changed, unresolvable };
}

export function isFormedDetailQuery(record: Record<string, unknown>): boolean {
  const formed = (value: unknown): boolean => Array.isArray(value) && value.length > 0;
  return formed(record.dimensions) || formed(record.filters) || formed(record.segments);
}

/**
 * 改写 `schema.table.column` 为 `table.column`。任何无法安全解析的钉选前缀
 * 均报告 `unresolvable`；聚合查询（带业务 measures）遇不可解析前缀时保持
 * 原样，交给上游既有行为，不在此新增拒绝。
 */
export async function normalizeSchemaPrefixedFieldRefs(
  args: unknown,
  connectionId: string | undefined,
  options: { sourceMap?: SourceMapState } = {}
): Promise<SchemaPrefixedFieldRefNormalization> {
  const original = isPlainRecord(args) ? (args as Record<string, unknown>) : null;
  if (!original || !connectionId) {
    return { args: isPlainRecord(args) ? args : {}, normalizedCount: 0, unresolvable: false };
  }
  const record: Record<string, unknown> = structuredClone(original);
  const sourceMap = options.sourceMap ?? await committedSourceMap().catch(() => undefined);
  const rewrite = makeRewriter(connectionId, sourceMap);
  let normalizedCount = 0;
  let unresolvable = false;

  const applyObjectFields = async (key: string) => {
    if (!Array.isArray(record[key])) return;
    const outcome = await rewriteObjectFieldItems(record[key] as unknown[], rewrite);
    if (outcome.changed) normalizedCount += 1;
    if (outcome.unresolvable) unresolvable = true;
  };
  await applyObjectFields("dimensions");
  await applyObjectFields("order_by");
  await applyObjectFields("orderBy");
  if (record.filters !== undefined) {
    const items = Array.isArray(record.filters) ? record.filters as unknown[] : [record.filters];
    const objectOutcome = await rewriteObjectFieldItems(items, rewrite);
    const stringOutcome = await rewriteStringFilterItems(items, rewrite);
    if (objectOutcome.changed || stringOutcome.changed) {
      normalizedCount += 1;
      record.filters = Array.isArray(record.filters) ? items : items[0]!;
    }
    if (objectOutcome.unresolvable || stringOutcome.unresolvable) unresolvable = true;
  }
  if (Array.isArray(record.segments)) {
    const items = record.segments as unknown[];
    let changed = false;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (typeof item !== "string") continue;
      const outcome = await rewrite(item);
      if (outcome.unresolvable) unresolvable = true;
      if (outcome.rewritten === null) continue;
      items[i] = outcome.rewritten;
      changed = true;
    }
    if (changed) normalizedCount += 1;
  }

  // 聚合查询遇不可解析前缀：不改写也不拒绝，交由上游既有行为。
  const measures = record.measures;
  if (unresolvable && Array.isArray(measures) && measures.length > 0) {
    return { args: original, normalizedCount: 0, unresolvable: false };
  }
  return { args: unresolvable ? original : record, normalizedCount, unresolvable };
}
