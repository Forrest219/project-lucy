/**
 * REQ-0290 Wave A — role-scoped starter questions (Starter Questions).
 *
 * Single source for the three delivery channels:
 *   - `initialize` role-aware instructions section;
 *   - `lucy_catalog` / `kx_catalog` additive `starterQuestions` field;
 *   - fixed read-only MCP Prompt (`prompts/list` / `prompts/get`).
 *
 * Every item is derived only from inputs that are already ACL-filtered for the
 * caller (catalog sources, discoverable skills, certified visible metrics).
 * No hidden/unauthorized object name is ever read here.
 */

import path from "node:path";
import { resolveProjectRoot } from "../project.js";
import { loadContentPaths } from "../paths.js";
import { readCatalogYaml } from "../catalog-yaml-cache.js";
import { loadMetricCatalog } from "../metric-store.js";
import { getMetricHealthMap, hasBrokenLinkIssue } from "../metric-checks.js";
import { readSkillDiscovery, skillDiscoveryMetrics } from "../skills/discovery.js";
import { effectivePermissions, isStarterSensitiveTable, starterSensitiveTablePrefixes } from "./acl.js";
import { canAccessMetricWithPermissions, METRIC_SEARCH_ALIAS, METRIC_SEARCH_TOOL } from "./metric-tools.js";
import { filterAccessibleSkills } from "./skill-acl.js";
import {
  admitSourceForDiscovery,
  loadServingGeneration,
  normalizeColumnName,
  type ActivatedSnapshot
} from "./field-exposure.js";
import type { Identity } from "./identity.js";

export const MAX_STARTER_QUESTIONS = 5;
/** REQ-0290 v1.0 §8.2: single prompt ≤120 chars. */
export const MAX_STARTER_PROMPT_CHARS = 120;
/** REQ-0290 v1.0 §8.2: initialize starter section ≤600 chars (incl. heading/hint). */
export const MAX_STARTER_SECTION_CHARS = 600;
/** Bounded overlay metadata reads for starter generation (never scan all visible sources). */
export const MAX_STARTER_SOURCE_METADATA_READS = 8;

/** Independent soft budgets so starter I/O can never starve existing dynamic instructions / catalog main path. */
export const STARTER_INSTRUCTIONS_BUDGET_MS = 200;
export const STARTER_CATALOG_BUDGET_MS = 300;
export const STARTER_PROMPT_BUDGET_MS = 500;

/**
 * REQ-0252 v1.0 §8.2 fixed reserved Prompt name (canonical). Legacy profile
 * aliasing belongs to the REQ-0252 registry/alias bridge once that lands; this
 * candidate does not invent a second heuristic name source.
 */
export const STARTER_PROMPT_NAME = "data_starter_questions";
export const STARTER_PROMPT_DESCRIPTION = "获取当前账号可见数据范围内的可问示例";

/** Test hooks for timeout/deadline degradation tests. */
export const starterQuestionsTestHooks: {
  instructionsBudgetMs?: number;
  catalogBudgetMs?: number;
  promptBudgetMs?: number;
  beforeBuild?: (signal: AbortSignal) => Promise<void>;
  beforeReadMetadata?: (sourceName: string) => void;
} = {};

export type StarterQuestionBasis = "source_example" | "measure_template" | "metric" | "skill";

export interface StarterQuestionScopeRef {
  connection?: string;
  source?: string;
}

export interface StarterQuestion {
  prompt: string;
  basis: StarterQuestionBasis;
  scopeRef?: StarterQuestionScopeRef;
  title?: string;
}

export type StarterQuestionsReason = "ok" | "no_visible_scope" | "no_composable_material";

export interface StarterQuestionsResult {
  starterQuestions: StarterQuestion[];
  reason: StarterQuestionsReason;
}

export interface StarterSourceMetadata {
  measures: Array<{ name: string; label?: string }>;
  dimensions: Array<{ name: string; label?: string; role?: string }>;
  grain: string[];
}

export interface StarterSourceInput {
  connectionId?: string;
  schema?: string;
  sourceName: string;
  metadata?: StarterSourceMetadata;
  catalogExample?: { measure?: string; dimension?: string };
}

export interface StarterMetricInput {
  id: string;
  displayName: string;
  exampleQuestion?: string;
  scopeRef?: StarterQuestionScopeRef;
}

export interface StarterSkillInput {
  name: string;
  title: string;
}

export interface AssembleStarterQuestionsInput {
  sources: readonly StarterSourceInput[];
  metrics?: readonly StarterMetricInput[];
  skills?: readonly StarterSkillInput[];
}

interface CatalogSourceLike {
  connectionId?: string;
  schema?: string;
  sourceName: string;
  table?: string;
  grain?: string[];
}

const BASIS_ORDER: Record<StarterQuestionBasis, number> = {
  source_example: 0,
  measure_template: 1,
  metric: 2,
  skill: 3
};

const STARTER_PROMPT_ACCESS_TOOLS = [
  "lucy_catalog",
  "kx_catalog",
  "datacataloglist",
  "lucy_query",
  "data_query_run",
  "lucy_read_source",
  "data_read_source",
  "lucy_explain_query",
  "data_query_explain",
  METRIC_SEARCH_TOOL,
  METRIC_SEARCH_ALIAS
] as const;

export function isReservedStarterPromptName(name: string): boolean {
  return name === STARTER_PROMPT_NAME;
}

/** Tool-level visibility gate: never expose starter content to an identity without data/discovery tool access. */
export function hasStarterPromptAccess(visibleTools: ReadonlySet<string>): boolean {
  return STARTER_PROMPT_ACCESS_TOOLS.some((tool) => visibleTools.has(tool));
}

/**
 * REQ-0290 §3.1.2: starterQuestions only on the first top-level catalog page for
 * default/sources scope; omitted for `scope=connections` and cursor pages.
 */
export function starterQuestionsRequestAllowed(args: unknown): boolean {
  if (!args || typeof args !== "object" || Array.isArray(args)) return true;
  const record = args as Record<string, unknown>;
  if (typeof record.scope === "string" && record.scope.trim().toLowerCase() === "connections") {
    return false;
  }
  if (record.cursor !== undefined && record.cursor !== null && record.cursor !== "") {
    return false;
  }
  return true;
}

function clipCodepoints(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("");
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function normalizePromptKey(prompt: string): string {
  return collapseWhitespace(prompt).toLowerCase();
}

function cleanLabel(raw: unknown, max = 40): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = collapseWhitespace(raw).replace(/[。.；;，,]+$/u, "");
  if (!trimmed) return undefined;
  return clipCodepoints(trimmed, max);
}

function clipPrompt(raw: string): string {
  return clipCodepoints(collapseWhitespace(raw), MAX_STARTER_PROMPT_CHARS);
}

/** Never emit tool-JSON or legacy tool instructions as a user-facing prompt. */
function isSafeStarterPrompt(prompt: string): boolean {
  if (!prompt.trim()) return false;
  if (/lucy_[a-z0-9_]+/i.test(prompt)) return false;
  if (/[{}]/.test(prompt)) return false;
  return true;
}

function measureLabel(measure: { name: string; label?: string }): string {
  return measure.label ?? measure.name;
}

function composeSourceQuestion(
  sourceName: string,
  metadata: StarterSourceMetadata | undefined,
  explicitMeasure?: string,
  explicitDimension?: string
): string | undefined {
  const measures = metadata?.measures ?? [];
  const dimensions = metadata?.dimensions ?? [];

  const measure = explicitMeasure
    ? measures.find((item) => item.name === explicitMeasure) ?? { name: explicitMeasure }
    : measures[0];
  const dimension = explicitDimension
    ? dimensions.find((item) => item.name === explicitDimension) ?? { name: explicitDimension }
    : dimensions.find((item) => item.role === "time") ?? dimensions[0];

  if (measure) {
    const mLabel = measureLabel(measure);
    const dLabel = dimension ? measureLabel(dimension) : undefined;
    return clipPrompt(dLabel
      ? `看看 ${sourceName} 按${dLabel}的${mLabel}`
      : `看看 ${sourceName} 的${mLabel}`);
  }

  if (dimension) {
    return clipPrompt(`查看 ${sourceName} 按${measureLabel(dimension)}的汇总情况`);
  }

  if ((metadata?.grain.length ?? 0) > 0) {
    return clipPrompt(`查看 ${sourceName} 的明细记录`);
  }

  return undefined;
}

/**
 * Pure, deterministic assembly of starter questions from pre-filtered inputs.
 * Order: source_example → measure_template → metric → skill; same basis sorted
 * by source/skill/metric name. Deduplicated by normalized prompt and capped at 5.
 */
export function assembleStarterQuestions(input: AssembleStarterQuestionsInput): StarterQuestionsResult {
  const sources = [...input.sources].sort((a, b) => a.sourceName.localeCompare(b.sourceName));
  const metrics = [...(input.metrics ?? [])].sort(
    (a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id)
  );
  const skills = [...(input.skills ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  const candidates: Array<{ item: StarterQuestion; order: number; sourceKey: string; seq: number }> = [];
  let seq = 0;

  const push = (item: StarterQuestion, sourceKey = "") => {
    if (!isSafeStarterPrompt(item.prompt)) return;
    candidates.push({ item, order: BASIS_ORDER[item.basis], sourceKey, seq: seq++ });
  };

  // 1) source_example: only from catalog examples already filtered by field exposure.
  for (const source of sources) {
    if (!source.catalogExample) continue;
    const prompt = composeSourceQuestion(
      source.sourceName,
      source.metadata,
      source.catalogExample.measure,
      source.catalogExample.dimension
    );
    if (!prompt) continue;
    push({
      prompt,
      basis: "source_example",
      scopeRef: scopeRefOf(source)
    }, source.sourceName);
  }

  // 2) measure_template: metadata-driven, up to two questions per source.
  for (const source of sources) {
    const metadata = source.metadata;
    if (!metadata) continue;
    const measures = metadata.measures.slice(0, 2);
    for (const measure of measures) {
      const prompt = composeSourceQuestion(source.sourceName, metadata, measure.name);
      if (!prompt) continue;
      push({
        prompt,
        basis: "measure_template",
        scopeRef: scopeRefOf(source)
      }, source.sourceName);
    }
    if (measures.length === 0) {
      const hasComposable = metadata.dimensions.length > 0 || metadata.grain.length > 0;
      if (hasComposable) {
        const prompt = composeSourceQuestion(source.sourceName, metadata);
        if (prompt) {
          push({
            prompt,
            basis: "measure_template",
            scopeRef: scopeRefOf(source)
          }, source.sourceName);
        }
      }
    }
  }

  // 3) metric: certified, accessible metrics supplied by the caller.
  for (const metric of metrics) {
    const exampleLabel = cleanLabel(metric.exampleQuestion, MAX_STARTER_PROMPT_CHARS);
    const promptSource = exampleLabel && isSafeStarterPrompt(exampleLabel)
      ? exampleLabel
      : `看看指标「${metric.displayName}」`;
    push({
      prompt: clipPrompt(promptSource),
      basis: "metric",
      ...(metric.scopeRef ? { scopeRef: metric.scopeRef } : {})
    }, metric.displayName);
  }

  // 4) skill: entry-style prompt for discoverable published skills.
  for (const skill of skills) {
    const title = cleanLabel(skill.title, 60) ?? skill.name;
    push({
      prompt: clipPrompt(`按照《${title}》的规程，帮我分析一下相关数据`),
      basis: "skill"
    }, skill.name);
  }

  candidates.sort((a, b) => (a.order - b.order) || a.sourceKey.localeCompare(b.sourceKey) || (a.seq - b.seq));

  const seen = new Set<string>();
  const items: StarterQuestion[] = [];
  for (const { item } of candidates) {
    const key = normalizePromptKey(item.prompt);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length >= MAX_STARTER_QUESTIONS) break;
  }

  if (items.length > 0) return { starterQuestions: items, reason: "ok" };
  const hasVisibleScope = sources.length > 0 || metrics.length > 0 || skills.length > 0;
  return {
    starterQuestions: [],
    reason: hasVisibleScope ? "no_composable_material" : "no_visible_scope"
  };
}

function scopeRefOf(source: Pick<StarterSourceInput, "connectionId" | "sourceName">): StarterQuestionScopeRef {
  return {
    ...(source.connectionId ? { connection: source.connectionId } : {}),
    source: source.sourceName
  };
}


type RawOverlay = {
  measures?: Array<{ name?: unknown; description?: unknown }>;
  dimensions?: Array<{ name?: unknown; description?: unknown; role?: unknown }>;
  columns?: Array<{ name?: unknown; role?: unknown; descriptions?: { db?: unknown } }>;
  grain?: unknown;
};

function descriptionOf(value: unknown): string | undefined {
  if (typeof value === "string") return cleanLabel(value) ?? undefined;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const db = (value as { db?: unknown }).db;
    if (typeof db === "string") return cleanLabel(db) ?? undefined;
  }
  return undefined;
}

async function readSourceMetadata(
  source: CatalogSourceLike,
  semanticLayerRoot: string,
  excluded: ReadonlySet<string> | null
): Promise<StarterSourceMetadata | undefined> {
  if (!source.connectionId) return undefined;
  const root = path.join(semanticLayerRoot, source.connectionId);
  const files = [
    path.join(root, `${source.sourceName}.yaml`),
    ...(source.schema ? [path.join(root, source.schema, `${source.sourceName}.yaml`)] : [])
  ];
  for (const file of files) {
    let parsed: RawOverlay;
    try {
      parsed = await readCatalogYaml(file) as RawOverlay;
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;

    const isExcluded = (name: string) => Boolean(excluded?.has(normalizeColumnName(name)));
    const measures = (Array.isArray(parsed.measures) ? parsed.measures : [])
      .map((item) => {
        const name = typeof item?.name === "string" ? item.name.trim() : "";
        if (!name || isExcluded(name)) return undefined;
        return { name, label: descriptionOf(item.description) };
      })
      .filter((item): item is { name: string; label: string | undefined } => item !== undefined);

    const explicitDimensions = (Array.isArray(parsed.dimensions) ? parsed.dimensions : [])
      .map((item) => {
        const name = typeof item?.name === "string" ? item.name.trim() : "";
        if (!name || isExcluded(name)) return undefined;
        return {
          name,
          label: descriptionOf(item.description),
          ...(typeof item?.role === "string" ? { role: item.role } : {})
        };
      })
      .filter((item): item is { name: string; label: string | undefined; role?: string } => item !== undefined);

    const columnDimensions = explicitDimensions.length > 0
      ? []
      : (Array.isArray(parsed.columns) ? parsed.columns : [])
        .map((item) => {
          const name = typeof item?.name === "string" ? item.name.trim() : "";
          if (!name || isExcluded(name)) return undefined;
          return {
            name,
            label: descriptionOf(item.descriptions?.db),
            ...(typeof item?.role === "string" ? { role: item.role } : {})
          };
        })
        .filter((item): item is { name: string; label: string | undefined; role?: string } => item !== undefined);

    const dimensions = explicitDimensions.length > 0 ? explicitDimensions : columnDimensions;
    const grain = Array.isArray(parsed.grain)
      ? parsed.grain.filter((item): item is string => typeof item === "string" && item.trim() !== "" && !isExcluded(item.trim()))
      : Array.isArray(source.grain)
        ? source.grain.filter((item) => typeof item === "string" && item.trim() !== "" && !isExcluded(item.trim()))
        : [];

    return {
      measures,
      dimensions: dimensions.sort((a, b) => {
        const aTime = a.role === "time" ? 0 : 1;
        const bTime = b.role === "time" ? 0 : 1;
        return aTime - bTime || a.name.localeCompare(b.name);
      }),
      grain
    };
  }
  return undefined;
}

async function loadExcludedSetForSource(
  source: CatalogSourceLike,
  snapshot: ActivatedSnapshot | null
): Promise<{ blocked: boolean; excluded: Set<string> | null }> {
  // Fail-closed: without a usable serving generation we cannot prove column trim,
  // so do not compose metadata-derived prompts.
  if (!snapshot) return { blocked: true, excluded: null };
  if (!source.connectionId) return { blocked: false, excluded: null };
  try {
    const admitted = admitSourceForDiscovery({
      connectionId: source.connectionId,
      schema: source.schema ?? "",
      sourceName: source.sourceName
    }, snapshot, "lucy_catalog");
    if (!admitted.allow) return { blocked: true, excluded: null };
    if (admitted.decision.fullInventory) return { blocked: false, excluded: null };
    return { blocked: false, excluded: admitted.decision.excluded };
  } catch {
    return { blocked: true, excluded: null };
  }
}

async function loadVisibleMetricInputs(
  identity: Identity,
  visibleSourceKeys: ReadonlySet<string>,
  sensitiveSourceKeys: ReadonlySet<string>,
  signal?: AbortSignal
): Promise<StarterMetricInput[]> {
  signal?.throwIfAborted();
  const projectRoot = await resolveProjectRoot();
  const catalog = await loadMetricCatalog(projectRoot);
  signal?.throwIfAborted();
  if (!catalog.metrics.some((metric) => metric.governance.status === "certified")) return [];
  const resolved = await effectivePermissions(identity).catch(() => null);
  if (!resolved?.ok) return [];
  const healthMap = await getMetricHealthMap(projectRoot).catch(() => new Map());
  signal?.throwIfAborted();

  const inputs: StarterMetricInput[] = [];
  for (const metric of catalog.metrics) {
    if (metric.governance.status !== "certified") continue;
    if (!canAccessMetricWithPermissions(metric, resolved.permissions)) continue;
    if (hasBrokenLinkIssue(healthMap.get(metric.id))) continue;
    const bindingKey = metric.binding.status !== "unbound" && metric.binding.connection && metric.binding.source
      ? `${metric.binding.connection}\u0000${metric.binding.source}`
      : undefined;
    if (bindingKey && sensitiveSourceKeys.has(bindingKey)) continue;
    const example = metric.ai_context?.example_questions?.find((item) => typeof item === "string" && item.trim() !== "");
    const sourceRef = bindingKey && visibleSourceKeys.has(bindingKey)
      ? { connection: metric.binding.connection!, source: metric.binding.source! }
      : undefined;
    inputs.push({
      id: metric.id,
      displayName: metric.display_name,
      ...(example ? { exampleQuestion: example } : {}),
      ...(sourceRef ? { scopeRef: sourceRef } : {})
    });
  }
  return inputs;
}

async function loadAccessibleSkillInputs(identity: Identity): Promise<StarterSkillInput[]> {
  try {
    const paths = await loadContentPaths();
    const snapshot = await readSkillDiscovery(paths.skills, skillDiscoveryMetrics());
    const accessible = await filterAccessibleSkills(identity, snapshot.skills, "discover");
    return accessible.map((skill) => ({ name: skill.name, title: skill.title }));
  } catch {
    return [];
  }
}

export interface BuildStarterQuestionsOptions {
  catalog?: {
    sources?: readonly CatalogSourceLike[];
    examples?: readonly string[];
  };
  accessibleSkills?: readonly StarterSkillInput[];
  visibleTools?: ReadonlySet<string>;
  signal?: AbortSignal;
}

function countRoughCandidates(sources: readonly StarterSourceInput[]): number {
  let count = 0;
  for (const source of sources) {
    if (source.catalogExample) count += 1;
    const metadata = source.metadata;
    if (!metadata) continue;
    count += Math.min(2, metadata.measures.length);
    if (metadata.measures.length === 0 && (metadata.dimensions.length > 0 || metadata.grain.length > 0)) count += 1;
  }
  return count;
}

/**
 * Async entry used by all three channels. Inputs from `catalog` / `accessibleSkills`
 * must already be ACL-filtered for `identity`; this function only adds role-safe
 * metadata, metrics and (when needed) discoverable skills.
 */
export async function buildStarterQuestionsForIdentity(
  identity: Identity,
  options: BuildStarterQuestionsOptions = {}
): Promise<StarterQuestionsResult> {
  const signal = options.signal;
  signal?.throwIfAborted();

  let sensitivePrefixes: string[] = [];
  try {
    sensitivePrefixes = await starterSensitiveTablePrefixes();
  } catch {
    sensitivePrefixes = [];
  }
  const allCatalogSources = [...(options.catalog?.sources ?? [])];
  const sensitiveSourceKeys = new Set<string>();
  const rawSources = allCatalogSources.filter((source) => {
    const key = `${source.connectionId ?? ""}\u0000${source.sourceName}`;
    if (source.table && isStarterSensitiveTable(source.table, sensitivePrefixes)) {
      sensitiveSourceKeys.add(key);
      return false;
    }
    return true;
  });
  const sortedSources = rawSources.sort((a, b) => a.sourceName.localeCompare(b.sourceName));
  // Same primary source selection as catalog example generation (catalogExampleSources):
  // first non-sensitive source ordered by connectionId, then sourceName.
  const exampleSource = [...rawSources].sort(
    (a, b) => (a.connectionId ?? "").localeCompare(b.connectionId ?? "") || a.sourceName.localeCompare(b.sourceName)
  )[0];
  const exampleKey = exampleSource ? `${exampleSource.connectionId ?? ""}\u0000${exampleSource.sourceName}` : undefined;
  const exampleSources = sortedSources.filter((source) => `${source.connectionId ?? ""}\u0000${source.sourceName}` === exampleKey);
  const otherSources = sortedSources.filter((source) => `${source.connectionId ?? ""}\u0000${source.sourceName}` !== exampleKey);

  let semanticLayerRoot: string | undefined;
  let snapshot: ActivatedSnapshot | null = null;
  if (sortedSources.length > 0) {
    try {
      const paths = await loadContentPaths();
      semanticLayerRoot = paths.semanticLayer;
    } catch {
      semanticLayerRoot = undefined;
    }
    snapshot = await loadServingGeneration().catch(() => null);
  }

  const sourceInputs: StarterSourceInput[] = [];
  let metadataReads = 0;
  const loadSourceInput = async (source: CatalogSourceLike, withMetadata: boolean): Promise<StarterSourceInput> => {
    const isExampleSource = `${source.connectionId ?? ""}\u0000${source.sourceName}` === exampleKey;
    let metadata: StarterSourceMetadata | undefined;
    if (withMetadata && semanticLayerRoot) {
      signal?.throwIfAborted();
      const excluded = await loadExcludedSetForSource(source, snapshot);
      if (!excluded.blocked) {
        metadataReads += 1;
        starterQuestionsTestHooks.beforeReadMetadata?.(source.sourceName);
        metadata = await readSourceMetadata(source, semanticLayerRoot, excluded.excluded);
      }
    }
    return {
      connectionId: source.connectionId,
      schema: source.schema,
      sourceName: source.sourceName,
      metadata,
      // Structured primary example source: no longer depends on parsing catalog.examples prose.
      catalogExample: isExampleSource ? {} : undefined
    };
  };

  // Priority 1: primary source matching catalog example generation (source_example basis).
  for (const source of exampleSources) {
    sourceInputs.push(await loadSourceInput(source, true));
  }

  let rough = countRoughCandidates(sourceInputs);
  let otherIndex = 0;
  while (
    rough < MAX_STARTER_QUESTIONS
    && otherIndex < otherSources.length
    && metadataReads < MAX_STARTER_SOURCE_METADATA_READS
  ) {
    const loaded = await loadSourceInput(otherSources[otherIndex]!, true);
    otherIndex += 1;
    sourceInputs.push(loaded);
    rough += countRoughCandidates([loaded]);
  }
  // Remaining sources are still visible scope; keep them for accounting without paying file reads.
  for (const source of otherSources.slice(otherIndex)) {
    sourceInputs.push({ connectionId: source.connectionId, schema: source.schema, sourceName: source.sourceName });
  }

  const visibleTools = options.visibleTools ?? new Set<string>();
  const metricVisible = visibleTools.has(METRIC_SEARCH_TOOL) || visibleTools.has(METRIC_SEARCH_ALIAS);

  let metrics: StarterMetricInput[] = [];
  if (metricVisible && rough < MAX_STARTER_QUESTIONS) {
    const visibleSourceKeys = new Set(rawSources.map((source) => `${source.connectionId ?? ""}\u0000${source.sourceName}`));
    metrics = await loadVisibleMetricInputs(identity, visibleSourceKeys, sensitiveSourceKeys, signal).catch(() => []);
  }

  let skills: StarterSkillInput[];
  if (options.accessibleSkills !== undefined) {
    skills = [...options.accessibleSkills];
  } else if (rough + metrics.length < MAX_STARTER_QUESTIONS) {
    skills = await loadAccessibleSkillInputs(identity);
  } else {
    skills = [];
  }

  return assembleStarterQuestions({
    sources: sourceInputs,
    metrics,
    skills
  });
}

/**
 * Independent soft-budget wrapper: returns null on timeout/failure without
 * rejecting, so callers keep existing instructions/catalog/prompt behavior.
 */
export async function buildStarterQuestionsWithDeadline(
  identity: Identity,
  options: BuildStarterQuestionsOptions,
  budgetMs: number
): Promise<StarterQuestionsResult | null> {
  const parentSignal = options.signal;
  if (parentSignal?.aborted) return null;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, Math.max(1, budgetMs));
    });
    const work = (async () => {
      await starterQuestionsTestHooks.beforeBuild?.(controller.signal);
      return await buildStarterQuestionsForIdentity(identity, { ...options, signal: controller.signal });
    })().catch(() => null);
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

/** Compact initialize instructions section, bounded by MAX_STARTER_SECTION_CHARS. */
export function renderStarterInstructionsSection(result: StarterQuestionsResult): string[] {
  const header = ["## 首问示例（Starter Questions）", ""];
  if (result.reason === "no_visible_scope") {
    return [
      ...header,
      "- 当前账号没有可查询的数据范围，请联系管理员申请授权或切换到已授权实例。"
    ];
  }
  if (result.starterQuestions.length === 0) {
    return [
      ...header,
      "- 当前可见数据范围暂无可推荐的示例问法；可直接说明你想看的数据主题。"
    ];
  }
  const hint = "- 首次使用可直接复制下面任一问法；补充时间范围、指标或组织维度即可缩小范围：";
  const itemLines = result.starterQuestions.map((item) => `- ${item.prompt}`);
  const lines = [...header, hint];
  let length = lines.join("\n").length;
  for (const line of itemLines) {
    const nextLength = length + 1 + line.length;
    if (nextLength > MAX_STARTER_SECTION_CHARS) break;
    lines.push(line);
    length = nextLength;
  }
  if (lines.length === header.length + 1) {
    // Always keep at least one item when one exists (prompt itself is already <=120 chars + hint/header ~90).
    lines.push(itemLines[0]!);
  }
  return lines;
}

/** Plain-text template for the reserved fixed Prompt (`prompts/get`). */
export function renderStarterPromptText(result: StarterQuestionsResult): string {
  const lines: string[] = [];
  if (result.reason === "no_visible_scope") {
    lines.push("当前账号没有可查询的数据范围，请联系管理员申请授权或切换到已授权实例。");
  } else if (result.starterQuestions.length === 0) {
    lines.push("当前可见数据范围暂无可推荐的示例问法；可直接说明你想看的数据主题。");
  } else {
    lines.push("以下是当前账号可见数据范围内的可问示例，可直接复制给 Agent 提问：");
    lines.push("");
    for (const item of result.starterQuestions) lines.push(`- ${item.prompt}`);
    lines.push("");
    lines.push("提示：补充时间范围、指标或组织维度即可缩小范围。");
  }
  return lines.join("\n");
}
