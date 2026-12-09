/**
 * WO-202610-15 — builtin measures, field disambiguation, and physical-name
 * aliases on the lucy_query / lucy_read_source path.
 *
 * The proxy calls `applyLucyCallGuard` before it forwards. Customer YAML is
 * read from the published semantic layer at runtime and is not committed.
 */
import { glob } from "node:fs/promises";
import path from "node:path";
import { readCatalogYaml } from "../catalog-yaml-cache.js";
import { loadContentPaths } from "../paths.js";
import { resolveProjectRoot } from "../project.js";
import {
  buildCatalogFactIndex,
  indexedAggregatedMeasureNames,
  indexedAmbiguousFieldHint,
  resolveIndexedSourceAlias,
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
};

export function queryGuardrailsEnabled(): boolean {
  return process.env.LUCY_QUERY_GUARDRAILS !== "off";
}

export type LucyCallGuard =
  | { action: "allow"; args: Record<string, unknown> }
  | { action: "stop"; reason: string; repair: string; failureDimension: "用法与语义" };

const EMPTY_CATALOG: AmbiguityCatalog = { sources: [], aliases: [], aggregatedMeasures: [] };
const CATALOG_TTL_MS = 60_000;

let cachedCatalog: { at: number; dir: string; catalog: AmbiguityCatalog } | null = null;

const EMPTY_FACT_INDEX: CatalogFactIndex = {
  byField: new Map(),
  aliasByPhysical: new Map(),
  measuresBySource: new Map()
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

type SourceYaml = {
  name?: string;
  columns?: Array<{ name?: string } | string>;
  measures?: Array<{ name?: string; expr?: string } | string>;
};

type SchemaTableDef = {
  table?: string;
  columns?: SourceYaml["columns"];
  measures?: SourceYaml["measures"];
};

type SchemaYaml = {
  /** `_schema/<schema>.yaml` tables are a map keyed by source name, not an array. */
  tables?: Record<string, SchemaTableDef>;
};

function namesOf(items: SourceYaml["columns"]): string[] {
  const names: string[] = [];
  for (const item of items ?? []) {
    if (typeof item === "string" && item.trim()) names.push(item.trim());
    else if (item && typeof item === "object" && item.name?.trim()) names.push(item.name.trim());
  }
  return names;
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

export function collectAmbiguityFacts(entries: readonly ParsedCatalogEntry[]): AmbiguityCatalog {
  const sources: AmbiguityCandidateInput[] = [];
  const aliases: SourceAlias[] = [];
  const aggregatedMeasures: AggregatedMeasure[] = [];

  for (const entry of entries) {
    const relative = entry.relative;
    const parsed = entry.parsed as SourceYaml & SchemaYaml;
    if (!parsed || typeof parsed !== "object") continue;
    const parts = relative.split("/");
    const connectionId = parts[0] ?? "";
    const isSchema = parts.includes("_schema");

    if (isSchema && parsed.tables && typeof parsed.tables === "object" && !Array.isArray(parsed.tables)) {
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
        const columns = namesOf(tableDef.columns);
        const measureNames = namesOf(tableDef.measures);
        if (columns.length === 0 && measureNames.length === 0) continue;
        sources.push({
          connectionId,
          schema,
          sourceName,
          columns: columns.map((name) => ({ name })),
          measures: measureNames.map((name) => ({ name }))
        });
        for (const measure of tableDef.measures ?? []) {
          if (!measure || typeof measure !== "object" || !measure.name) continue;
          if (isAggregateExpr(measure.expr)) {
            aggregatedMeasures.push({ source: sourceName, name: measure.name.trim() });
          }
        }
      }
      continue;
    }

    const sourceName = (parsed.name ?? path.basename(relative, ".yaml")).trim();
    if (!sourceName || sourceName.startsWith("_")) continue;
    const columns = namesOf(parsed.columns);
    const measureNames = namesOf(parsed.measures);
    if (columns.length === 0 && measureNames.length === 0) continue;
    sources.push({
      connectionId,
      sourceName,
      columns: columns.map((name) => ({ name })),
      measures: measureNames.map((name) => ({ name }))
    });
    for (const measure of parsed.measures ?? []) {
      if (!measure || typeof measure !== "object" || !measure.name) continue;
      if (isAggregateExpr(measure.expr)) {
        aggregatedMeasures.push({ source: sourceName, name: measure.name.trim() });
      }
    }
  }

  return { sources, aliases, aggregatedMeasures };
}

export async function loadAmbiguityCatalogFromDir(semanticLayerDir: string): Promise<AmbiguityCatalog> {
  let files: string[] = [];
  try {
    for await (const entry of glob("**/*.yaml", { cwd: semanticLayerDir })) {
      files.push(entry);
    }
  } catch {
    return EMPTY_CATALOG;
  }
  files = files.filter((file) => !file.split(path.sep).includes("node_modules"));

  const entries: ParsedCatalogEntry[] = [];
  for (const relative of files) {
    const absolute = path.join(semanticLayerDir, relative);
    let parsed: unknown;
    try {
      parsed = await readCatalogYaml(absolute);
    } catch {
      continue;
    }
    entries.push({ relative: relative.split(path.sep).join("/"), parsed });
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

function isReadableName(name: string, readable: ReadonlySet<string>): boolean {
  if (readable.has("*") || readable.has(name)) return true;
  return [...readable].some((entry) => entry.endsWith(`.${name}`) || entry.endsWith(`/${name}`));
}

export function applyLucyCallGuard(input: {
  toolName: string;
  args: unknown;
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
    if (!requested || isReadableName(requested, grant.names)) {
      return { action: "allow", args: record };
    }
    const resolution = resolveIndexedSourceAlias(requested, indexForCatalog(input.catalog), grant);
    if (resolution.status === "resolved") {
      return {
        action: "allow",
        args: {
          ...record,
          sourceName: resolution.sourceName,
          ...(resolution.connectionId ? { connectionId: record.connectionId ?? resolution.connectionId } : {}),
          ...(resolution.schema ? { schema: record.schema ?? resolution.schema } : {})
        }
      };
    }
    return { action: "stop", reason: "source_not_found", repair: resolution.repair, failureDimension: "用法与语义" };
  }

  return { action: "allow", args: record };
}
