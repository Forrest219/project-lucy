/**
 * WO-202610-15 — builtin measures, field disambiguation, and physical-name
 * aliases on the lucy_query / lucy_read_source path.
 *
 * The proxy calls `applyLucyCallGuard` before it forwards. Customer YAML is
 * read from the published semantic layer at runtime and is not committed.
 */
import { fieldDiscoveryAction } from "./field-discovery-action.js";
import { scanDottedIdentifiers } from "./filter-lexical-scanner.js";
import { glob, realpath } from "node:fs/promises";
import path from "node:path";
import { hasPlainCatalogSlot, readCatalogYaml } from "../catalog-yaml-cache.js";
import { loadContentPaths } from "../paths.js";
import { resolveProjectRoot } from "../project.js";
import { normalizeSourceRef } from "../source-name-registry.js";
import {
  buildCanonicalExecArgs,
  buildCatalogFactIndex,
  buildExactSourceEscapeHints,
  collectReadSourceCandidates,
  indexedAggregatedMeasureNames,
  indexedAmbiguousFieldHint,
  resolveIndexedSourceAlias,
  sourceVisibleInGrant,
  visibleSourceGrantFromNames,
  type AmbiguityCandidateInput,
  type CatalogFactIndex,
  type SourceAlias,
  type VisibleSourceGrant
} from "./source-ambiguity.js";
import { compileBuiltinMeasure, rowCountRepairHint } from "./question-experience.js";

// REQ-0173 T01 — re-export the deterministic scan counters so guard-level
// tests assert indexed lookups without touching module internals.
export {
  buildVisibleSourceGrant,
  readAmbiguityScanCounters,
  resetAmbiguityScanCounters,
  visibleSourceGrantFromNames,
  type VisibleSourceGrant
} from "./source-ambiguity.js";

export type AggregatedMeasure = { source?: string; name: string };

export type AmbiguityCatalog = {
  sources: AmbiguityCandidateInput[];
  aliases: SourceAlias[];
  aggregatedMeasures: AggregatedMeasure[];
  /**
   * REQ-0282 §3.2.2 — set when the published catalog itself cannot be
   * coherently compiled (same connection declaring one semantic name in two
   * schemas). Table-touching tools fail closed on this value.
   */
  compileError?: string;
};

export function queryGuardrailsEnabled(): boolean {
  return process.env.LUCY_QUERY_GUARDRAILS !== "off";
}

export type LucyCallFailureDimension = "用法与语义" | "参数不合法" | "系统可用性";

export type LucyCallGuard =
  | { action: "allow"; args: Record<string, unknown> }
  | {
      action: "stop";
      reason: string;
      repair: string;
      failureDimension: LucyCallFailureDimension;
      /** REQ-0282 §3.5 — authorized machine-readable repair data only. */
      data?: Record<string, unknown>;
    };

const EMPTY_CATALOG: AmbiguityCatalog = { sources: [], aliases: [], aggregatedMeasures: [] };
const CATALOG_TTL_MS = 60_000;

let cachedCatalog: { at: number; dir: string; catalog: AmbiguityCatalog } | null = null;

const EMPTY_FACT_INDEX: CatalogFactIndex = {
  byField: new Map(),
  aliasByPhysical: new Map(),
  measuresBySource: new Map(),
  publishedBySourceName: new Map(),
  aliasesByPhysical: new Map()
};

// Built once per catalog object; each strict (per-request) catalog build gets
// its own, and a proof-shared catalog reuses one index across its subscribers.
// The index carries no authorization: every request filters through its own
// current grant.
const catalogIndexMemo = new WeakMap<AmbiguityCatalog, CatalogFactIndex>();

function indexForCatalog(catalog: AmbiguityCatalog): CatalogFactIndex {
  const memoized = catalogIndexMemo.get(catalog);
  if (memoized) return memoized;
  const index = buildCatalogFactIndex(catalog);
  catalogIndexMemo.set(catalog, index);
  return index;
}

type SourceYamlColumn = {
  name?: string;
  type?: string;
  role?: string;
  expr?: string;
};

type SourceYaml = {
  name?: string;
  columns?: Array<SourceYamlColumn | string>;
  measures?: Array<{ name?: string; expr?: string } | string>;
  segments?: Array<{ name?: string; expr?: string } | string>;
};

type SchemaTableDef = {
  table?: string;
  columns?: SourceYaml["columns"];
  measures?: SourceYaml["measures"];
  segments?: SourceYaml["segments"];
};

type SchemaYaml = {
  /** `_schema/<schema>.yaml` tables are a map keyed by source name, not an array. */
  tables?: Record<string, SchemaTableDef>;
};

function namesOf(items: Array<{ name?: string } | string> | undefined): string[] {
  const names: string[] = [];
  for (const item of items ?? []) {
    if (typeof item === "string" && item.trim()) names.push(item.trim());
    else if (item && typeof item === "object" && item.name?.trim()) names.push(item.name.trim());
  }
  return names;
}

type CatalogColumnFact = {
  name: string;
  type?: string;
  role?: string;
  expr?: string;
};

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function columnsOf(items: SourceYaml["columns"]): CatalogColumnFact[] {
  const columns: CatalogColumnFact[] = [];
  for (const item of items ?? []) {
    if (typeof item === "string") {
      if (item.trim()) columns.push({ name: item.trim() });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const name = nonEmptyText(item.name);
    if (!name) continue;
    const type = nonEmptyText(item.type);
    const role = nonEmptyText(item.role);
    const expr = nonEmptyText(item.expr);
    columns.push({
      name,
      ...(type ? { type } : {}),
      ...(role ? { role } : {}),
      ...(expr ? { expr } : {})
    });
  }
  return columns;
}

function mergeColumnFacts(base: CatalogColumnFact, next: CatalogColumnFact): CatalogColumnFact {
  return {
    name: base.name,
    ...(next.type ?? base.type ? { type: next.type ?? base.type } : {}),
    ...(next.role ?? base.role ? { role: next.role ?? base.role } : {}),
    ...(next.expr ?? base.expr ? { expr: next.expr ?? base.expr } : {})
  };
}

function isAggregateExpr(expr: string | undefined): boolean {
  return Boolean(expr && /^\s*(sum|avg|min|max|count)\s*\(/i.test(expr));
}

/**
 * REQ-0173 T01 — one catalog build's fact assembly. Both producers feed this:
 * the strict current read (`loadAmbiguityCatalogFromDir`) and the shared
 * digest-verified build in `ambiguity-catalog-share.ts`. `relative` is the
 * `/`-separated path under the semantic-layer root; `parsed` is the raw YAML
 * value (anything unusable is skipped exactly like a broken file).
 */
export type ParsedCatalogEntry = { relative: string; parsed: unknown };

type PublishedRecord = {
  connectionId: string;
  schema: string;
  sourceName: string;
  physicalTable?: string;
  columns: CatalogColumnFact[];
  measures: string[];
  segments: string[];
};

function recordKeyOf(record: Pick<PublishedRecord, "connectionId" | "sourceName">): string {
  return `${normalizeSourceRef(record.connectionId)}\0${normalizeSourceRef(record.sourceName)}`;
}

function mergePublishedRecords(
  records: readonly PublishedRecord[],
  origin: "manifest" | "overlay" | "merged"
): AmbiguityCandidateInput {
  const columns = new Map<string, CatalogColumnFact>();
  const measures = new Set<string>();
  const segments = new Set<string>();
  for (const record of records) {
    for (const column of record.columns) {
      const existing = columns.get(column.name);
      // columnsOf already projected a fresh fact for this build. Merges return
      // new objects, so neither the YAML nor another caller owns these facts.
      columns.set(column.name, existing ? mergeColumnFacts(existing, column) : column);
    }
    for (const measure of record.measures) measures.add(measure);
    for (const segment of record.segments) segments.add(segment);
  }
  const first = records[0]!;
  const physicalTable = records.map((record) => record.physicalTable).find(Boolean);
  return {
    connectionId: first.connectionId,
    ...(first.schema ? { schema: first.schema } : {}),
    sourceName: first.sourceName,
    ...(physicalTable ? { physicalTable } : {}),
    origin,
    columns: [...columns.keys()].map((name) => ({ name })),
    columnSemantics: [...columns.values()].filter(column => column.type || column.role || column.expr),
    measures: [...measures].map((name) => ({ name })),
    segments: [...segments].map((name) => ({ name }))
  };
}

/**
 * REQ-0282 §3.2.2 — collect every published source (including manifests with
 * no columns/measures and overlay-only sources), merge manifest + overlay
 * records of one `(connection, sourceName)` and surface a duplicate-name
 * compile error instead of silently picking a schema.
 */
export function collectAmbiguityFacts(entries: readonly ParsedCatalogEntry[]): AmbiguityCatalog {
  const manifests = new Map<string, PublishedRecord[]>();
  const overlays = new Map<string, PublishedRecord[]>();
  const aliases: SourceAlias[] = [];
  const aggregatedMeasures: AggregatedMeasure[] = [];
  let compileError: string | undefined;

  const pushRecord = (bucket: Map<string, PublishedRecord[]>, record: PublishedRecord): void => {
    const key = recordKeyOf(record);
    const list = bucket.get(key);
    if (list) list.push(record);
    else bucket.set(key, [record]);
  };
  const collectAggregates = (sourceName: string, measures: SourceYaml["measures"]): void => {
    for (const measure of measures ?? []) {
      if (!measure || typeof measure !== "object" || !measure.name) continue;
      if (isAggregateExpr(measure.expr)) {
        aggregatedMeasures.push({ source: sourceName, name: measure.name.trim() });
      }
    }
  };

  for (const entry of entries) {
    const relative = entry.relative;
    const parsed = entry.parsed as SourceYaml & SchemaYaml;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const parts = relative.split("/");
    const connectionId = parts[0] ?? "";
    const isSchema = parts.includes("_schema");

    if (isSchema) {
      if (!parsed.tables || typeof parsed.tables !== "object" || Array.isArray(parsed.tables)) continue;
      const schema = path.basename(relative, ".yaml");
      for (const [sourceName, tableDef] of Object.entries(parsed.tables)) {
        if (!sourceName.trim() || !tableDef || typeof tableDef !== "object") continue;
        const physical = typeof tableDef.table === "string" ? tableDef.table.trim() : "";
        if (physical) {
          aliases.push({
            physicalTable: physical,
            sourceName,
            connectionId,
            schema
          });
        }
        pushRecord(manifests, {
          connectionId,
          schema,
          sourceName,
          ...(physical ? { physicalTable: physical } : {}),
          columns: columnsOf(tableDef.columns),
          measures: namesOf(tableDef.measures),
          segments: namesOf(tableDef.segments)
        });
        collectAggregates(sourceName, tableDef.measures);
      }
      continue;
    }

    const sourceName = (parsed.name ?? path.basename(relative, ".yaml")).trim();
    if (!sourceName || sourceName.startsWith("_")) continue;
    pushRecord(overlays, {
      connectionId,
      schema: "",
      sourceName,
      columns: columnsOf(parsed.columns),
      measures: namesOf(parsed.measures),
      segments: namesOf(parsed.segments)
    });
    collectAggregates(sourceName, parsed.measures);
  }

  const sources: AmbiguityCandidateInput[] = [];
  for (const [key, records] of manifests) {
    const schemas = new Set(records.map((record) => normalizeSourceRef(record.schema)));
    if (schemas.size > 1) {
      const first = records[0]!;
      compileError ??= `duplicate_source_name:${normalizeSourceRef(first.connectionId)}:${normalizeSourceRef(first.sourceName)}`;
    }
    const overlay = overlays.get(key);
    sources.push(mergePublishedRecords(overlay ? [...records, ...overlay] : records, overlay ? "merged" : "manifest"));
  }
  for (const [key, records] of overlays) {
    if (manifests.has(key)) continue;
    sources.push(mergePublishedRecords(records, "overlay"));
  }

  return {
    sources,
    aliases,
    aggregatedMeasures,
    ...(compileError ? { compileError } : {})
  };
}

/** REQ-0282 §3.2.3 — a partial/unreadable catalog is never silently empty. */
export class AmbiguityCatalogLoadError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(`ambiguity catalog unavailable: ${detail}`);
    this.name = "AmbiguityCatalogLoadError";
    this.detail = detail;
  }
}

export async function loadAmbiguityCatalogFromDir(semanticLayerDir: string): Promise<AmbiguityCatalog> {
  let files: string[] = [];
  try {
    for await (const entry of glob("**/*.yaml", { cwd: semanticLayerDir })) {
      files.push(entry);
    }
  } catch {
    throw new AmbiguityCatalogLoadError("catalog_listing_failed");
  }
  files = files.filter((file) => !file.split(path.sep).includes("node_modules")).sort();

  // Visit potentially resident files before misses can evict them in a
  // sequential scan larger than the LRU. Still verify every revision through
  // readCatalogYaml and preserve lexical precedence for the guard compiler.
  const entries = new Array<ParsedCatalogEntry>(files.length);
  const present: number[] = [];
  const absent: number[] = [];
  const hintRoot = await realpath(semanticLayerDir).catch(() => semanticLayerDir);
  for (let i = 0; i < files.length; i++) {
    const absolute = path.join(hintRoot, files[i]!);
    (hasPlainCatalogSlot(absolute) ? present : absent).push(i);
  }
  const readEntry = async (index: number) => {
    const relative = files[index]!;
    const normalizedRelative = relative.split(path.sep).join("/");
    const absolute = path.join(semanticLayerDir, relative);
    let parsed: unknown;
    try {
      parsed = await readCatalogYaml(absolute);
    } catch {
      throw new AmbiguityCatalogLoadError(`catalog_partial_load_error:${normalizedRelative}`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new AmbiguityCatalogLoadError(`catalog_partial_load_error:${normalizedRelative}`);
    }
    entries[index] = { relative: normalizedRelative, parsed };
  };
  // Bound filesystem work and drain each batch before reporting the first
  // failure in scan order. Assembly still follows sorted path precedence.
  const order = present.concat(absent);
  const width = 32;
  for (let i = 0; i < order.length; i += width) {
    const batch = await Promise.allSettled(order.slice(i, i + width).map(readEntry));
    for (const result of batch) if (result.status === "rejected") throw result.reason;
  }
  return collectAmbiguityFacts(entries);
}

/**
 * LEGACY, non-authoritative: the 60 s TTL read predates REQ-0173 T01 and is
 * NEVER a publish authority. The MCP request path no longer consumes it; it
 * remains for directly-named test seams only. New code must route through
 * `resolveAmbiguityCatalogForGuard` (proof + fence) or the strict current
 * read (`loadAmbiguityCatalogFromDir`).
 */
export async function loadPublishedAmbiguityCatalog(): Promise<AmbiguityCatalog> {
  const projectRoot = await resolveProjectRoot();
  const paths = await loadContentPaths();
  const semanticLayerDir = path.resolve(projectRoot, paths.semanticLayer);
  const now = Date.now();
  if (cachedCatalog && cachedCatalog.dir === semanticLayerDir && now - cachedCatalog.at < CATALOG_TTL_MS) {
    return cachedCatalog.catalog;
  }
  const catalog = await loadAmbiguityCatalogFromDir(semanticLayerDir);
  cachedCatalog = { at: now, dir: semanticLayerDir, catalog };
  return catalog;
}

export function resetAmbiguityCatalogCache(): void {
  cachedCatalog = null;
}

function asRecord(args: unknown): Record<string, unknown> | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  return args as Record<string, unknown>;
}

function stringField(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function sourceOf(record: Record<string, unknown>): string | undefined {
  return stringField(record, ["sourceName", "source_name", "source", "table"]);
}

function unqualifiedFields(record: Record<string, unknown>): Array<{ kind: "column" | "measure"; field: string }> {
  const found: Array<{ kind: "column" | "measure"; field: string }> = [];
  const push = (kind: "column" | "measure", value: unknown) => {
    if (typeof value !== "string") return;
    const field = value.trim();
    if (!field || field.includes(".")) return;
    if (field.includes("(")) return;
    found.push({ kind, field });
  };
  const measures = record.measures;
  if (Array.isArray(measures)) {
    for (const item of measures) {
      if (typeof item === "string") push("measure", item);
      else if (item && typeof item === "object" && "name" in item) push("measure", (item as { name?: unknown }).name);
    }
  }
  for (const key of ["dimensions", "order_by", "orderBy"]) {
    const items = record[key];
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (item && typeof item === "object" && "field" in item) push("column", (item as { field?: unknown }).field);
    }
  }
  const filters = record.filters;
  const filterItems = Array.isArray(filters) ? filters : filters ? [filters] : [];
  for (const item of filterItems) {
    if (item && typeof item === "object" && "field" in item) push("column", (item as { field?: unknown }).field);
  }
  return found;
}

/**
 * REQ-0232 B — the one source qualified by `source.field` references in the request
 * (dimensions / filters / order_by / measure expressions), or undefined when there is
 * none or more than one. Used only to fill the repair example, never for routing.
 */
function uniqueQualifiedSource(record: Record<string, unknown>): string | undefined {
  const found = new Set<string>();
  const scan = (value: unknown) => {
    if (typeof value !== "string") return;
    for (const match of value.matchAll(/(?:^|[^\p{L}\p{N}_.])([\p{L}_][\p{L}\p{N}_]*)\.[\p{L}_][\p{L}\p{N}_]*/gu)) {
      found.add(match[1]);
    }
  };
  const fieldOf = (item: unknown) => (item && typeof item === "object" ? (item as { field?: unknown }).field : item);
  for (const key of ["dimensions", "order_by", "orderBy"]) {
    const items = record[key];
    if (Array.isArray(items)) for (const item of items) scan(fieldOf(item));
  }
  const filters = record.filters;
  for (const item of Array.isArray(filters) ? filters : filters ? [filters] : []) scan(fieldOf(item));
  return found.size === 1 ? [...found][0] : undefined;
}

/**
 * `guardMeasures` 只产出「stop」判别（repair / reject 都映射成 stop + 修复提示），
 * 永远不返回 allow 分支 —— 返回类型因此收窄到 stop 变体，调用方可直接读
 * `reason` / `repair` / `failureDimension`。
 */
function guardMeasures(
  record: Record<string, unknown>,
  index: CatalogFactIndex
): Extract<LucyCallGuard, { action: "stop" }> | null {
  const source = sourceOf(record);
  const measures = record.measures;
  if (!Array.isArray(measures)) return null;
  const namesForSource = indexedAggregatedMeasureNames(index, source);
  const denominator = stringField(record, ["completenessDenominator", "completeness_denominator"]);
  for (const item of measures) {
    const measure = typeof item === "string"
      ? item
      : item && typeof item === "object" && typeof (item as { expr?: unknown }).expr === "string"
        ? (item as { expr: string }).expr
        : "";
    if (!measure.trim()) continue;
    const itemDenominator = item && typeof item === "object"
      ? stringField(item as Record<string, unknown>, ["denominator", "completenessDenominator"])
      : undefined;
    const decision = compileBuiltinMeasure({
      measure,
      source,
      aggregatedMeasures: namesForSource,
      completenessDenominator: itemDenominator ?? denominator
    });
    if (decision.action === "repair") {
      const repair = decision.reason === "count_without_source"
        ? rowCountRepairHint(uniqueQualifiedSource(record))
        : decision.repair;
      return { action: "stop", reason: decision.reason, repair, failureDimension: "用法与语义" };
    }
    if (decision.action === "reject") {
      return { action: "stop", reason: decision.reason, repair: decision.message, failureDimension: "用法与语义" };
    }
  }
  return null;
}

/**
 * Spec 162 §7.8 — `count(*)` / `count(1)` with no source is a usage repair.
 * The proxy calls this before `aclCheck`, so the empty-source deny
 * `explicit_table_required:<empty>` does not replace the row_count hint.
 * A named source returns null and still goes through ACL, including
 * `explicit_table_required:<table>`. Other measure repairs stay on
 * `applyLucyCallGuard`.
 */
export function countWithoutSourceBeforeAcl(toolName: string, args: unknown): Extract<LucyCallGuard, { action: "stop" }> | null {
  if (toolName !== "lucy_query") return null;
  const record = asRecord(args);
  if (!record || sourceOf(record)) return null;
  const stop = guardMeasures(record, EMPTY_FACT_INDEX);
  if (!stop || stop.reason !== "count_without_source") return null;
  return stop;
}

function requestedSource(record: Record<string, unknown>): string | undefined {
  return stringField(record, ["sourceName", "source_name", "source", "table"]);
}

export const FILTER_FIELD_VALIDATION_REASONS = new Set([
  "invalid_filter_field",
  "filter_field_is_segment"
]);

/**
 * REQ-0307 / P1-01 — every deterministic query guard input reason routed
 * through `respondInvalidArguments` so feedback + recovery injection applies.
 */
export const QUERY_GUARD_INPUT_REASONS = new Set([
  "invalid_filter_field",
  "filter_field_is_segment",
  "granularity_type_mismatch",
  "invalid_measure_field",
  "invalid_dimension_field",
  "measures_expr_subquery_forbidden"
]);

type CollectedFilterField = {
  field: string;
  fromString: boolean;
};

function collectFilterFieldLeafs(value: unknown, out: CollectedFilterField[]): void {
  if (typeof value === "string") {
    for (const token of scanDottedIdentifiers(value)) {
      if (token.isFunctionCall) continue;
      if (token.segments.length !== 2) continue;
      out.push({ field: token.text, fromString: true });
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFilterFieldLeafs(item, out);
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (typeof record.field === "string" && record.field.trim()) {
    out.push({ field: record.field.trim(), fromString: false });
  }
  if (Array.isArray(record.and)) collectFilterFieldLeafs(record.and, out);
  if (Array.isArray(record.or)) collectFilterFieldLeafs(record.or, out);
}

function sourceFieldNames(source: AmbiguityCandidateInput): {
  columns: string[];
  measures: string[];
  segments: string[];
} {
  const names = (items: AmbiguityCandidateInput["columns"]): string[] =>
    (items ?? [])
      .map((item) => (typeof item === "string" ? item.trim() : (item?.name ?? "").trim()))
      .filter((name) => name.length > 0);
  return {
    columns: names(source.columns),
    measures: names(source.measures),
    segments: names(source.segments)
  };
}

function sourceMatchesRef(source: AmbiguityCandidateInput, normalizedRef: string): boolean {
  const candidates = [
    source.sourceName,
    source.schema ? `${source.schema}.${source.sourceName}` : "",
    source.physicalTable ?? "",
    source.connectionId ? `${source.connectionId}.${source.sourceName}` : "",
    source.connectionId && source.schema
      ? `${source.connectionId}.${source.schema}.${source.sourceName}`
      : ""
  ]
    .filter((value): value is string => Boolean(value && value.trim()))
    .map(normalizeSourceRef);
  return candidates.includes(normalizedRef);
}

/**
 * REQ-0291 / REQ-0279 / REQ-0372 — deterministic filter-field validation before any
 * upstream dispatch. Only acts when the referenced source is visible in the
 * caller's grant and the catalog actually declares columns for it (a source
 * whose columns are unknown is never rejected by guessing).
 *
 * REQ-0372 G3/M3:
 * - Accepts top-level single-string `filters` and lexically extracted 2-segment
 *   fields inside string filters (skipping string literals, comments, and `fn (...)`).
 * - Matches SQL string-filter identifiers case-insensitively.
 * - Uses `userFilters` (pre-`forced_filters` snapshot) when supplied so proxy-injected
 *   RLS predicates referencing hidden columns are never scanned here.
 */
function guardFilterFields(
  record: Record<string, unknown>,
  catalog: AmbiguityCatalog,
  grant: VisibleSourceGrant | null,
  userFiltersOverride?: { present: boolean; value: unknown }
): Extract<LucyCallGuard, { action: "stop" }> | null {
  if (!grant) return null;
  const filters = userFiltersOverride?.present ? userFiltersOverride.value : record.filters;
  if (typeof filters !== "string" && !Array.isArray(filters) && (!filters || typeof filters !== "object")) {
    return null;
  }
  const leafFields: CollectedFilterField[] = [];
  collectFilterFieldLeafs(filters, leafFields);
  if (leafFields.length === 0) return null;
  const connection = stringField(record, ["connectionId", "connection_id", "connection"]);
  const normalizedConnection = connection ? normalizeSourceRef(connection) : null;
  const visibleSources = catalog.sources.filter((source) =>
    (!normalizedConnection || normalizeSourceRef(source.connectionId ?? "") === normalizedConnection)
    && sourceVisibleForGuard(source, grant)
  );
  if (visibleSources.length === 0) return null;

  for (const entry of leafFields) {
    const field = entry.field;
    if (!entry.fromString && isAdHocSqlExpression(field)) continue;
    const lastDot = field.lastIndexOf(".");
    const column = field.slice(lastDot + 1).trim();
    const ref = lastDot > 0 ? field.slice(0, lastDot) : sourceOf(record);
    if (!ref || !column) continue;
    const normalized = normalizeSourceRef(ref);
    const candidates = visibleSources.filter((source) => sourceMatchesRef(source, normalized));
    // Never infer validity from the union of namesakes. Leave ambiguous
    // references to normal disambiguation and permission checks.
    if (candidates.length !== 1) continue;
    const source = candidates[0]!;
    const { columns, measures, segments } = sourceFieldNames(source);
    const hasName = (list: string[], target: string): boolean =>
      entry.fromString
        ? list.some((name) => name.toLowerCase() === target.toLowerCase())
        : list.includes(target);
    if (hasName(columns, column) || hasName(measures, column)) continue;
    if (hasName(segments, column)) {
      const canonicalSegment = segments.find((name) => name.toLowerCase() === column.toLowerCase()) ?? column;
      return {
        action: "stop",
        reason: "filter_field_is_segment",
        repair:
          `字段「${field}」是语义 segment（${source.sourceName}.${canonicalSegment}），不是过滤列；` +
          `请改用 segments: ["${source.sourceName}.${canonicalSegment}"] 参数。`,
        failureDimension: "用法与语义",
        data: {
          reason: "filter_field_is_segment",
          retryable: false,
          field,
          sourceName: source.sourceName,
          suggestedParameter: "segments"
        }
      };
    }
    // Only reject an unknown field when the catalog provides positive column
    // knowledge for the matched source; otherwise skip instead of guessing.
    if (columns.length === 0) continue;
    return {
      action: "stop",
      reason: "invalid_filter_field",
      repair:
        `字段「${field}」不在来源「${source.sourceName}」的可用列中；` +
        fieldDiscoveryAction("filters[].field"),
      failureDimension: "用法与语义",
      data: {
        reason: "invalid_filter_field",
        retryable: false,
        field,
        sourceName: source.sourceName
      }
    };
  }
  return null;
}

/**
 * REQ-0372 B2 — shared filter-field guard helper for `lucy_explain_query`
 * (unprotected path) so `explain` enforces the exact same string/structured
 * filter field checks as `lucy_query`.
 */
export function evaluateExplainFilterFieldGuard(input: {
  args: unknown;
  userFilters?: unknown;
  visibleGrant: VisibleSourceGrant | null;
  catalog: AmbiguityCatalog;
}): Extract<LucyCallGuard, { action: "stop" }> | null {
  const record = asRecord(input.args);
  if (!record) return null;
  return guardFilterFields(record, input.catalog, input.visibleGrant, {
    present: Object.prototype.hasOwnProperty.call(input, "userFilters"),
    value: input.userFilters
  });
}

/** REQ-0307 / P1-02 — ad-hoc SQL expression forms keep the existing path. */
function isAdHocSqlExpression(value: string): boolean {
  return value.includes("(") || /\s/.test(value);
}

/**
 * REQ-0307 / P1-03 — token-level SELECT detection for `measures[].expr`.
 * Skips single/double-quoted strings, backtick identifiers and SQL comments;
 * nested parentheses and non-token words such as `selection` never match.
 */
function containsSqlSelectToken(expr: string): boolean {
  let index = 0;
  const length = expr.length;
  while (index < length) {
    const char = expr[index]!;
    const next = expr[index + 1];
    if (char === "'" || char === '"' || char === "`") {
      const quote = char;
      index += 1;
      while (index < length) {
        if (expr[index] === "\\" && quote !== "`") {
          index += 2;
          continue;
        }
        if (expr[index] === quote) {
          if (quote !== "`" && expr[index + 1] === quote) {
            index += 2;
            continue;
          }
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }
    if (char === "-" && next === "-") {
      index += 2;
      while (index < length && expr[index] !== "\n" && expr[index] !== "\r") index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < length && !(expr[index] === "*" && expr[index + 1] === "/")) index += 1;
      if (index < length) index += 2;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      const start = index;
      index += 1;
      while (index < length && /[A-Za-z0-9_]/.test(expr[index]!)) index += 1;
      if (expr.slice(start, index).toLowerCase() === "select") return true;
      continue;
    }
    index += 1;
  }
  return false;
}

function sourceVisibleForGuard(source: AmbiguityCandidateInput, grant: VisibleSourceGrant): boolean {
  // grant.all already proves visibility; skip the scan counter there so
  // qualified-only requests keep zero visibility checks.
  return grant.all ? true : sourceVisibleInGrant(source, grant);
}

type SemanticRefMatch = {
  declaredName: string;
  candidates: AmbiguityCandidateInput[];
};

function resolveNamedSourceCandidates(
  record: Record<string, unknown>,
  catalog: AmbiguityCatalog,
  grant: VisibleSourceGrant
): AmbiguityCandidateInput[] | null {
  const namedSource = sourceOf(record);
  if (!namedSource) return null;
  const normalizedNamed = normalizeSourceRef(namedSource);
  const requestedConnectionId = stringField(record, ["connectionId", "connection_id", "connection"]);
  const normalizedConn = requestedConnectionId ? normalizeSourceRef(requestedConnectionId) : undefined;
  const candidates = catalog.sources.filter(
    (source) =>
      sourceMatchesRef(source, normalizedNamed)
      && (!normalizedConn || normalizeSourceRef(source.connectionId ?? "") === normalizedConn)
      && sourceVisibleForGuard(source, grant)
  );
  return candidates.length > 0 ? candidates : null;
}

/**
 * REQ-0307 / P1-02 — reuse guardFilterFields' normalization: skip SQL
 * expression forms, strip the last dot-prefixed segment, resolve the target
 * source(s) from the qualified prefix or the named request source, and only
 * return candidates when the source is visible in the caller's grant.
 */
function resolveSemanticRefCandidates(input: {
  record: Record<string, unknown>;
  catalog: AmbiguityCatalog;
  grant: VisibleSourceGrant;
  field: string;
}): SemanticRefMatch | null {
  const field = input.field.trim();
  if (!field || isAdHocSqlExpression(field)) return null;
  const lastDot = field.lastIndexOf(".");
  const declaredName = (lastDot >= 0 ? field.slice(lastDot + 1) : field).trim();
  if (!declaredName || !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(declaredName)) return null;
  if (lastDot <= 0) {
    const candidates = resolveNamedSourceCandidates(input.record, input.catalog, input.grant);
    return candidates ? { declaredName, candidates } : null;
  }
  const normalizedPrefix = normalizeSourceRef(field.slice(0, lastDot));
  const requestedConnectionId = stringField(input.record, ["connectionId", "connection_id", "connection"]);
  const normalizedConn = requestedConnectionId ? normalizeSourceRef(requestedConnectionId) : undefined;
  const candidates = input.catalog.sources.filter(
    (source) =>
      sourceMatchesRef(source, normalizedPrefix)
      && (!normalizedConn || normalizeSourceRef(source.connectionId ?? "") === normalizedConn)
      && sourceVisibleForGuard(source, input.grant)
  );
  return candidates.length > 0 ? { declaredName, candidates } : null;
}

function declaredFieldNames(
  candidates: readonly AmbiguityCandidateInput[],
  kind: "columns" | "measures"
): { names: Set<string>; sourceNames: string[] } {
  const names = new Set<string>();
  const sourceNames: string[] = [];
  for (const source of candidates) {
    const fields = sourceFieldNames(source);
    for (const name of fields[kind]) names.add(name);
    sourceNames.push(source.sourceName);
  }
  return { names, sourceNames: [...new Set(sourceNames)] };
}

function stopMeasureExprSubquery(): Extract<LucyCallGuard, { action: "stop" }> {
  return {
    action: "stop",
    reason: "measures_expr_subquery_forbidden",
    repair:
      "measures 中的自定义表达式（expr）包含子查询（SELECT），不允许在指标表达式中使用子查询；" +
      "请先调用 lucy_read_source 查看该来源已声明的指标名（measures），改用已声明指标名或改写为不含子查询的聚合表达式后重新发起 lucy_query。",
    failureDimension: "用法与语义",
    data: { reason: "measures_expr_subquery_forbidden", retryable: false }
  };
}

function guardDimensionFieldName(input: {
  record: Record<string, unknown>;
  catalog: AmbiguityCatalog;
  grant: VisibleSourceGrant;
  field: string;
}): Extract<LucyCallGuard, { action: "stop" }> | null {
  const match = resolveSemanticRefCandidates(input);
  if (!match) return null;
  const declared = declaredFieldNames(match.candidates, "columns");
  if (declared.names.size === 0) return null;
  if (declared.names.has(match.declaredName)) return null;
  const sourceLabel = declared.sourceNames.join(" / ");
  return {
    action: "stop",
    reason: "invalid_dimension_field",
    repair:
      `维度字段「${input.field}」不在来源「${sourceLabel}」的可用列中；` +
      fieldDiscoveryAction("dimensions[].field"),
    failureDimension: "用法与语义",
    data: {
      reason: "invalid_dimension_field",
      retryable: false,
      field: input.field,
      ...(match.candidates.length === 1 ? { sourceName: match.candidates[0]!.sourceName } : {})
    }
  };
}

function guardMeasureFieldName(input: {
  record: Record<string, unknown>;
  catalog: AmbiguityCatalog;
  grant: VisibleSourceGrant;
  measure: string;
}): Extract<LucyCallGuard, { action: "stop" }> | null {
  const match = resolveSemanticRefCandidates({
    record: input.record,
    catalog: input.catalog,
    grant: input.grant,
    field: input.measure
  });
  if (!match) return null;
  const declared = declaredFieldNames(match.candidates, "measures");
  if (declared.names.size === 0) return null;
  if (declared.names.has(match.declaredName)) return null;
  const sourceLabel = declared.sourceNames.join(" / ");
  return {
    action: "stop",
    reason: "invalid_measure_field",
    repair:
      `指标「${input.measure}」不在来源「${sourceLabel}」已声明的 measures 中；` +
      fieldDiscoveryAction("measures"),
    failureDimension: "用法与语义",
    data: {
      reason: "invalid_measure_field",
      retryable: false,
      measure: input.measure,
      ...(match.candidates.length === 1 ? { sourceName: match.candidates[0]!.sourceName } : {})
    }
  };
}

/**
 * REQ-0307 — local semantic-list existence validation for dimensions /
 * measures plus lexical subquery detection on measure expressions. Only acts
 * on positive catalog knowledge for a visible, resolvable source.
 */
function guardFieldRefsAndMeasureExprSubquery(
  record: Record<string, unknown>,
  catalog: AmbiguityCatalog,
  grant: VisibleSourceGrant | null
): Extract<LucyCallGuard, { action: "stop" }> | null {
  if (!grant) return null;

  const dimensions = record.dimensions;
  if (Array.isArray(dimensions)) {
    for (const item of dimensions) {
      const field = typeof item === "string"
        ? item.trim()
        : item && typeof item === "object" && !Array.isArray(item)
          ? nonEmptyText((item as Record<string, unknown>).field)
          : undefined;
      if (!field) continue;
      const stop = guardDimensionFieldName({ record, catalog, grant, field });
      if (stop) return stop;
    }
  }

  const measures = record.measures;
  if (Array.isArray(measures)) {
    for (const item of measures) {
      if (typeof item === "string") {
        const value = item.trim();
        if (!value) continue;
        if (isAdHocSqlExpression(value)) {
          if (containsSqlSelectToken(value) && resolveNamedSourceCandidates(record, catalog, grant)?.length === 1) {
            return stopMeasureExprSubquery();
          }
          continue;
        }
        const stop = guardMeasureFieldName({ record, catalog, grant, measure: value });
        if (stop) return stop;
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const itemRecord = item as Record<string, unknown>;
      const expr = nonEmptyText(itemRecord.expr);
      if (expr) {
        if (containsSqlSelectToken(expr) && resolveNamedSourceCandidates(record, catalog, grant)?.length === 1) {
          return stopMeasureExprSubquery();
        }
        continue;
      }
      const name = nonEmptyText(itemRecord.name);
      if (!name) continue;
      const stop = guardMeasureFieldName({ record, catalog, grant, measure: name });
      if (stop) return stop;
    }
  }
  return null;
}

const INTEGER_TEMPORAL_EXTRACT_EXPR =
  /^(?:(?:year|quarter|month|week|day|dayofmonth|dayofweek|dayofyear|hour|minute|second|datediff|timestampdiff)\s*\(|extract\s*\(\s*(?:year|quarter|month|week|day|hour|minute|second)\s+from\b|date_part\s*\(\s*'(?:year|quarter|month|week|day|hour|minute|second)'\s*,)/i;

/**
 * C-01 — integer temporal extraction (e.g. `YEAR(order_date)`) returns a
 * number, never a date/time value. Applying `granularity` on top makes KTX
 * emit `DATE(DATE_FORMAT((YEAR(...)), '%Y-01-01'))`, silently producing all
 * NULLs. Detect the expression independently of the declared type so both the
 * historical misdeclaration (`type: time`) and the corrected `number` column
 * are guarded.
 */
export function isIntegerTemporalExtractExpr(expr: string | undefined): boolean {
  if (!expr) return false;
  let normalized = expr.trim();
  while (normalized.startsWith("(") && normalized.endsWith(")")) {
    normalized = normalized.slice(1, -1).trim();
  }
  return INTEGER_TEMPORAL_EXTRACT_EXPR.test(normalized);
}

type GranularityColumnMatch = {
  source: AmbiguityCandidateInput;
  column: CatalogColumnFact;
};

function columnGranularityMismatch(column: CatalogColumnFact): "integer_temporal_extract" | "non_time_type" | null {
  if (isIntegerTemporalExtractExpr(column.expr)) return "integer_temporal_extract";
  const type = column.type?.trim().toLowerCase();
  if (type && type !== "time") return "non_time_type";
  const role = column.role?.trim().toLowerCase();
  // KTX authoring schema only allows `time` | `default`; `default` alone does
  // not prove a non-time column (type is authoritative when present).
  if (role && role !== "time" && role !== "default") return "non_time_type";
  return null;
}

function resolveGranularityColumnMatches(
  record: Record<string, unknown>,
  catalog: AmbiguityCatalog,
  grant: VisibleSourceGrant | null,
  field: string
): GranularityColumnMatch[] {
  const visibleSources = grant
    ? catalog.sources.filter((source) => sourceVisibleInGrant(source, grant))
    : catalog.sources;
  if (visibleSources.length === 0) return [];
  const lastDot = field.lastIndexOf(".");
  const columnName = (lastDot >= 0 ? field.slice(lastDot + 1) : field).trim();
  if (!columnName) return [];
  let candidates: AmbiguityCandidateInput[];
  if (lastDot > 0) {
    const prefix = field.slice(0, lastDot);
    candidates = visibleSources.filter((source) => sourceMatchesRef(source, normalizeSourceRef(prefix)));
  } else {
    const namedSource = sourceOf(record);
    if (namedSource) {
      const normalizedNamed = normalizeSourceRef(namedSource);
      candidates = visibleSources.filter(
        (source) =>
          normalizeSourceRef(source.sourceName) === normalizedNamed
          || sourceMatchesRef(source, normalizedNamed)
      );
    } else {
      candidates = visibleSources;
    }
  }
  const matches: GranularityColumnMatch[] = [];
  for (const source of candidates) {
    for (const semantic of source.columnSemantics ?? []) {
      const name = semantic.name.trim();
      if (!name) continue;
      if (name !== columnName && name.toLowerCase() !== columnName.toLowerCase()) continue;
      matches.push({
        source,
        column: {
          name,
          ...(nonEmptyText(semantic.type) ? { type: nonEmptyText(semantic.type) } : {}),
          ...(nonEmptyText(semantic.role) ? { role: nonEmptyText(semantic.role) } : {}),
          ...(nonEmptyText(semantic.expr) ? { expr: nonEmptyText(semantic.expr) } : {})
        }
      });
    }
  }
  return matches;
}

/**
 * C-01 runtime guard — reject `granularity` on a non-time column (including
 * integer projections such as `YEAR(order_date)`) before forwarding to KTX.
 */
function guardGranularityTypeMismatch(
  record: Record<string, unknown>,
  catalog: AmbiguityCatalog,
  grant: VisibleSourceGrant | null
): Extract<LucyCallGuard, { action: "stop" }> | null {
  const dimensions = record.dimensions;
  if (!Array.isArray(dimensions)) return null;
  for (const item of dimensions) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const dimension = item as Record<string, unknown>;
    const field = nonEmptyText(dimension.field);
    const granularity = nonEmptyText(dimension.granularity);
    if (!field || !granularity) continue;
    const matches = resolveGranularityColumnMatches(record, catalog, grant, field);
    if (matches.length === 0) continue;
    let mismatched: { match: GranularityColumnMatch; kind: "integer_temporal_extract" | "non_time_type" } | undefined;
    for (const match of matches) {
      const kind = columnGranularityMismatch(match.column);
      if (kind) {
        mismatched = { match, kind };
        break;
      }
    }
    if (!mismatched) continue;
    const { match, kind } = mismatched;
    const repair = kind === "integer_temporal_extract"
      ? `字段「${field}」是整型提取表达式（expr: ${match.column.expr ?? "整数时间提取"}），不是 time 类型列，不能叠加时间粒度 granularity「${granularity}」。请移除该维度的 granularity 直接按该字段分组，或改用原始时间列（如 order_date）并设置 granularity。`
      : `字段「${field}」的声明为 ${match.column.type ?? match.column.role ?? "非 time 类型"}，不是 time 类型列，不能叠加时间粒度 granularity「${granularity}」。请移除该维度的 granularity，或改用 time 类型列。`;
    return {
      action: "stop",
      reason: "granularity_type_mismatch",
      repair,
      failureDimension: "用法与语义",
      data: {
        reason: "granularity_type_mismatch",
        retryable: false,
        field,
        granularity,
        sourceName: match.source.sourceName,
        column: match.column.name,
        mismatchKind: kind,
        ...(match.column.type ? { columnType: match.column.type } : {}),
        ...(match.column.role ? { columnRole: match.column.role } : {}),
        ...(match.column.expr ? { columnExpr: match.column.expr } : {})
      }
    };
  }
  return null;
}

export function applyLucyCallGuard(input: {
  toolName: string;
  args: unknown;
  /** REQ-0372 M3 — pre-`forced_filters` user-supplied filters so RLS predicates are never scanned. */
  userFilters?: unknown;
  readableSourceNames?: ReadonlySet<string> | null;
  /**
   * REQ-0173 T01 — 逐请求的规范化授权视图（当前 `effectivePermissions` 快照）。
   * 提供时优先于 `readableSourceNames`；后者保留给既有直接传入裸名集合的调用方。
   * 两者均缺失（undefined／null）时按既有行为跳过字段消歧与别名检查，但度量护栏照常。
   */
  visibleGrant?: VisibleSourceGrant | null;
  catalog: AmbiguityCatalog;
}): LucyCallGuard {
  const record = asRecord(input.args);
  if (!record) {
    return {
      action: "allow",
      args: input.args && typeof input.args === "object" ? input.args as Record<string, unknown> : {}
    };
  }

  const grant = input.visibleGrant ?? (input.readableSourceNames
    ? visibleSourceGrantFromNames(input.readableSourceNames)
    : null);

  if (input.toolName === "lucy_query") {
    const measureStop = guardMeasures(record, indexForCatalog(input.catalog));
    if (measureStop) return measureStop;
    const granularityStop = guardGranularityTypeMismatch(record, input.catalog, grant);
    if (granularityStop) return granularityStop;
    const fieldRefStop = guardFieldRefsAndMeasureExprSubquery(record, input.catalog, grant);
    if (fieldRefStop) return fieldRefStop;
    const filterStop = guardFilterFields(record, input.catalog, grant, {
      present: Object.prototype.hasOwnProperty.call(input, "userFilters"),
      value: input.userFilters
    });
    if (filterStop) return filterStop;
    if (grant) {
      const fields = unqualifiedFields(record);
      // 全限定字段不再触发目录扫描：仅对每个未限定字段访问其候选集合。
      if (fields.length > 0) {
        const index = indexForCatalog(input.catalog);
        for (const field of fields) {
          const hint = indexedAmbiguousFieldHint({ kind: field.kind, field: field.field, index, grant });
          if (!hint) continue;
          return { action: "stop", reason: "ambiguous_field", repair: hint.repair, failureDimension: "用法与语义" };
        }
      }
    }
    return { action: "allow", args: record };
  }

  if (input.toolName === "lucy_read_source" && grant) {
    const requested = requestedSource(record);
    if (!requested) {
      return { action: "allow", args: record };
    }
    const connectionId = stringField(record, ["connectionId", "connection_id", "connection"]);
    // REQ-0282 §3.3.2 — resolution, never a readable-name short circuit: a
    // physical table / `conn.source` / wildcard grant must still normalize to
    // the standard semantic source name before forwarding.
    const candidates = collectReadSourceCandidates({
      connectionId: connectionId ?? "",
      schema: stringField(record, ["schema"]),
      requested,
      nameKind: undefined,
      index: indexForCatalog(input.catalog)
    }).filter((candidate) => sourceVisibleInGrant(candidate, grant));
    if (candidates.length === 1) {
      const canonical = buildCanonicalExecArgs(candidates[0]!);
      return {
        action: "allow",
        args: {
          ...record,
          connectionId: canonical.connectionId,
          sourceName: canonical.sourceName,
          ...(canonical.schema ? { schema: canonical.schema } : {})
        }
      };
    }
    if (candidates.length > 1) {
      const hints = buildExactSourceEscapeHints(candidates);
      return {
        action: "stop",
        reason: "ambiguous_source",
        repair: `来源 ${requested} 对应多个已授权语义来源。请改用 \`nameKind: "source"\` 并传入以下任一唯一参数重试：${hints.map((hint) => `{ connectionId: "${hint.connectionId}", sourceName: "${hint.sourceName}", nameKind: "source" }`).join("、")}。`,
        failureDimension: "用法与语义"
      };
    }
    return {
      action: "stop",
      reason: "source_not_found",
      repair: "未找到可用的语义来源，或当前角色无权访问。请先调用 lucy_catalog 查看当前角色已授权的来源后重试。",
      failureDimension: "用法与语义"
    };
  }

  return { action: "allow", args: record };
}
