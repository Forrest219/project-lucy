import { committedSourceMap, resolveCanonicalSourceKey, type SourceMapState } from "./acl.js";
import { applyLexicalReplacements, scanDottedIdentifiers } from "./filter-lexical-scanner.js";

/**
 * REQ-0263 + REQ-0372 —— `schema.table.column` 钉选式字段引用的受控规范化。
 *
 * 仅当 schema 前缀与权威 sourceMap 中该来源的 canonical schema 完全一致时，
 * 才把引用改写为 `table.column`；解析失败、前缀不一致、来源不存在或形状
 * 超界一律 `unresolvable`，调用方统一本地显式拒绝，绝不静默放宽或透传上游。
 *
 * REQ-0372 扩展：
 * - 字符串 `filters` 与 `measures[].expr` 采用独立 O(n) 词法扫描器（跳过单/双引号、
 *   反引号与 SQL 注释，保持 LUCY-004 字面量不变量），支持复合 AND/OR、括号与 BETWEEN 等；
 * - 纳入 `measures`（字符串与 `{ expr, name }`）及嵌套 `{ and }` / `{ or }` 过滤树；
 * - 取消聚合查询遇 `unresolvable` 静默原样放行；
 * - 保留 `normalizedCount`（按顶层节计数，兼容既有测试）并新增 `rewrittenRefCount`（按实际替换次数计数）。
 */
export type SchemaPrefixedFieldRefNormalization = {
  args: Record<string, unknown>;
  normalizedCount: number;
  rewrittenRefCount: number;
  unresolvable: boolean;
};

const IDENTIFIER_PART = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
// 权威 sourceMap 中允许带连字符的 schema 名（如 `probe-orders`、`mysql-aliyun`），
// 仅用于 segments[0] 且仍须与权威 sourceMap 的 canonical schema 完全一致。
const SCHEMA_PART = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;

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
    if (
      segments.length !== 2 ||
      !SCHEMA_PART.test(segments[0]!) ||
      !IDENTIFIER_PART.test(segments[1]!)
    ) {
      return { rewritten: null, unresolvable: true };
    }
    const [schemaPrefix, tableName] = segments;
    if (!IDENTIFIER_PART.test(parts.column)) {
      return { rewritten: null, unresolvable: true };
    }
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

async function rewriteExpressionText(
  text: string,
  rewrite: (field: string) => Promise<RefRewrite>
): Promise<{ text: string; changed: boolean; rewrittenRefs: number; unresolvable: boolean }> {
  if (!text.includes(".")) {
    return { text, changed: false, rewrittenRefs: 0, unresolvable: false };
  }
  const tokens = scanDottedIdentifiers(text);
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  let unresolvable = false;
  for (const token of tokens) {
    if (token.isFunctionCall) continue;
    if (token.segments.length < 3) continue;
    const outcome = await rewrite(token.text);
    if (outcome.unresolvable) {
      unresolvable = true;
      continue;
    }
    if (outcome.rewritten !== null && outcome.rewritten !== token.text) {
      edits.push({ start: token.start, end: token.end, replacement: outcome.rewritten });
    }
  }
  if (edits.length === 0) {
    return { text, changed: false, rewrittenRefs: 0, unresolvable };
  }
  return {
    text: applyLexicalReplacements(text, edits),
    changed: true,
    rewrittenRefs: edits.length,
    unresolvable
  };
}

async function rewriteObjectFieldItems(
  items: unknown[],
  rewrite: (field: string) => Promise<RefRewrite>
): Promise<{ changed: boolean; rewrittenRefs: number; unresolvable: boolean }> {
  let changed = false;
  let rewrittenRefs = 0;
  let unresolvable = false;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!isPlainRecord(item) || typeof item.field !== "string") continue;
    const outcome = await rewrite(item.field);
    if (outcome.unresolvable) unresolvable = true;
    if (outcome.rewritten === null) continue;
    items[i] = { ...item, field: outcome.rewritten };
    changed = true;
    rewrittenRefs += 1;
  }
  return { changed, rewrittenRefs, unresolvable };
}

async function rewriteFilterItem(
  item: unknown,
  rewrite: (field: string) => Promise<RefRewrite>,
  depth: number
): Promise<{ value: unknown; changed: boolean; rewrittenRefs: number; unresolvable: boolean }> {
  if (typeof item === "string") {
    const outcome = await rewriteExpressionText(item, rewrite);
    return {
      value: outcome.text,
      changed: outcome.changed,
      rewrittenRefs: outcome.rewrittenRefs,
      unresolvable: outcome.unresolvable
    };
  }
  if (!isPlainRecord(item) || depth > 12) {
    return { value: item, changed: false, rewrittenRefs: 0, unresolvable: false };
  }

  let changed = false;
  let rewrittenRefs = 0;
  let unresolvable = false;
  let copy: Record<string, unknown> | null = null;

  for (const groupKey of ["and", "or"] as const) {
    if (!Array.isArray(item[groupKey])) continue;
    const children = [...(item[groupKey] as unknown[])];
    let groupChanged = false;
    for (let i = 0; i < children.length; i += 1) {
      const res = await rewriteFilterItem(children[i], rewrite, depth + 1);
      if (res.unresolvable) unresolvable = true;
      if (res.changed) {
        children[i] = res.value;
        groupChanged = true;
        rewrittenRefs += res.rewrittenRefs;
      }
    }
    if (groupChanged) {
      copy = copy ?? { ...item };
      copy[groupKey] = children;
      changed = true;
    }
  }

  if (typeof item.field === "string") {
    const outcome = await rewrite(item.field);
    if (outcome.unresolvable) unresolvable = true;
    if (outcome.rewritten !== null) {
      copy = copy ?? { ...item };
      copy.field = outcome.rewritten;
      changed = true;
      rewrittenRefs += 1;
    }
  }

  return { value: copy ?? item, changed, rewrittenRefs, unresolvable };
}

const PLAIN_DOTTED_REF = /^[A-Za-z_$][A-Za-z0-9_$-]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)+$/;

async function rewriteMeasureItems(
  items: unknown[],
  rewrite: (field: string) => Promise<RefRewrite>
): Promise<{ changed: boolean; rewrittenRefs: number; unresolvable: boolean }> {
  let changed = false;
  let rewrittenRefs = 0;
  let unresolvable = false;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (typeof item === "string") {
      if (PLAIN_DOTTED_REF.test(item.trim())) {
        const outcome = await rewrite(item);
        if (outcome.unresolvable) unresolvable = true;
        if (outcome.rewritten !== null) {
          items[i] = outcome.rewritten;
          changed = true;
          rewrittenRefs += 1;
        }
      } else {
        const outcome = await rewriteExpressionText(item, rewrite);
        if (outcome.unresolvable) unresolvable = true;
        if (outcome.changed) {
          items[i] = outcome.text;
          changed = true;
          rewrittenRefs += outcome.rewrittenRefs;
        }
      }
      continue;
    }
    if (isPlainRecord(item) && typeof item.expr === "string") {
      const outcome = await rewriteExpressionText(item.expr, rewrite);
      if (outcome.unresolvable) unresolvable = true;
      if (outcome.changed) {
        items[i] = { ...item, expr: outcome.text };
        changed = true;
        rewrittenRefs += outcome.rewrittenRefs;
      }
    }
  }
  return { changed, rewrittenRefs, unresolvable };
}

export function isFormedDetailQuery(record: Record<string, unknown>): boolean {
  const formed = (value: unknown): boolean => Array.isArray(value) && value.length > 0;
  return formed(record.dimensions) || formed(record.filters) || formed(record.segments);
}

/**
 * 改写 `schema.table.column` 为 `table.column`。任何无法安全解析的钉选前缀
 * （含聚合查询与明细查询）均报告 `unresolvable`，由调用方统一本地拒错。
 */
export async function normalizeSchemaPrefixedFieldRefs(
  args: unknown,
  connectionId: string | undefined,
  options: { sourceMap?: SourceMapState } = {}
): Promise<SchemaPrefixedFieldRefNormalization> {
  const original = isPlainRecord(args) ? (args as Record<string, unknown>) : null;
  if (!original || !connectionId) {
    return {
      args: isPlainRecord(args) ? args : {},
      normalizedCount: 0,
      rewrittenRefCount: 0,
      unresolvable: false
    };
  }
  const record: Record<string, unknown> = structuredClone(original);
  const sourceMap = options.sourceMap ?? await committedSourceMap().catch(() => undefined);
  const rewrite = makeRewriter(connectionId, sourceMap);
  let normalizedCount = 0;
  let rewrittenRefCount = 0;
  let unresolvable = false;

  const applyObjectFields = async (key: string) => {
    if (!Array.isArray(record[key])) return;
    const outcome = await rewriteObjectFieldItems(record[key] as unknown[], rewrite);
    if (outcome.changed) normalizedCount += 1;
    rewrittenRefCount += outcome.rewrittenRefs;
    if (outcome.unresolvable) unresolvable = true;
  };
  await applyObjectFields("dimensions");
  await applyObjectFields("order_by");
  await applyObjectFields("orderBy");

  if (Array.isArray(record.measures)) {
    const outcome = await rewriteMeasureItems(record.measures as unknown[], rewrite);
    if (outcome.changed) normalizedCount += 1;
    rewrittenRefCount += outcome.rewrittenRefs;
    if (outcome.unresolvable) unresolvable = true;
  }

  if (record.filters !== undefined) {
    const isArray = Array.isArray(record.filters);
    const items = isArray ? [...(record.filters as unknown[])] : [record.filters];
    let filterChanged = false;
    for (let i = 0; i < items.length; i += 1) {
      const outcome = await rewriteFilterItem(items[i], rewrite, 1);
      if (outcome.unresolvable) unresolvable = true;
      if (outcome.changed) {
        items[i] = outcome.value;
        filterChanged = true;
        rewrittenRefCount += outcome.rewrittenRefs;
      }
    }
    if (filterChanged) {
      normalizedCount += 1;
      record.filters = isArray ? items : items[0]!;
    }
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
      rewrittenRefCount += 1;
    }
    if (changed) normalizedCount += 1;
  }

  return {
    args: unresolvable ? original : record,
    normalizedCount: unresolvable ? 0 : normalizedCount,
    rewrittenRefCount: unresolvable ? 0 : rewrittenRefCount,
    unresolvable
  };
}
