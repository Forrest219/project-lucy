import { servingSemanticDir, managedExecution, readView } from "../semantic-execution-root.js";
import { sourcePage, type PageContext, type PageInfo } from "./catalog-page.js";
import { frozenDetailConfigured } from "./detail-fetch-source-config.js";
import {
  CANONICAL_CONTEXT_TOOLS,
  CANONICAL_CONTROL_PLANE_TOOLS,
  CANONICAL_DATA_PLANE_TOOLS,
  CANONICAL_META_TOOLS,
  CANONICAL_TABLE_TOUCHING_TOOLS,
  SELF_IDENTITY_GET_TOOL,
  expandCanonicalGrantToLegacy,
  resolveToolOrAlias
} from "../mcp/tool-registry.js";
import {
  DATA_HANDOFF_PREPARE_TOOL,
  isDataModelingEnabled
} from "../modules/data-modeling/config.js";
import { DATA_QUERY_COMPILE_TOOL } from "../compile/constants.js";
import { parseCompileAclTargetArgs } from "../compile/arguments.js";
import {
  hasCertifiedMetricsForMcp,
  isMetricsMcpEnabled,
  METRIC_READ_ALIAS,
  METRIC_SEARCH_ALIAS,
  METRIC_SIDECAR_TOOLS
} from "./metric-tools.js";
import { buildHivePartitionProfile, unknownPartitionProfile, type HivePartitionProfile } from "../hive/partition-profile.js";
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";
import { glob } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { resolveProjectRoot, readConnections, readUnifiedConnections } from "../project.js";
import { isSqliteReadOnlySql } from "./sqlite-readonly-guard.js";
import { isSqlServerReadOnlySql } from "./sqlserver-readonly-guard.js";
import { isAnalyticalReadOnlySql } from "./analytical-readonly-guard.js";
import { loadContentPaths } from "../paths.js";
import { readCatalogYaml } from "../catalog-yaml-cache.js";
import { normalizeSourceRef } from "../source-name-registry.js";
import {
  enrichCatalogSources,
  type CatalogSourceEntry
} from "./source-descriptions.js";
import {
  OPS_EVIDENCE_CONNECTION_CONFLICT,
  OPS_EVIDENCE_CONNECTION_ID,
  OPS_EVIDENCE_RUNTIME_NOT_READY
} from "../ops-evidence/contract.js";
import {
  connectionIdsEquivalent,
  isCatalogExplorerRoleId,
  isTelemetryConnectionId
} from "../../src/lib/builtinIds.js";
import { isAccessRecoveryRequired, readAccessRecoveryMarkerState } from "../access-recovery.js";
import { sha256Hex, stableJson as canonicalStableJson } from "../config-digest.js";
import { countEntryPerf } from "../entry-performance-timing.js";
import {
  getAccessConfig,
  invalidateAccessConfigCache,
  parseAccessConfigText,
  primeAccessConfigCache,
  resolveAccessConfigPath
} from "./identity.js";
import type { Identity, PermissionModelVersion } from "./identity.js";
import { projectCurrentIdentityFromConfig, type CurrentIdentityProjection } from "./current-identity.js";
import {
  buildForcedFiltersPayload,
  buildMultiSourceForcedFiltersPayload,
  compileScopedRowGrant,
  formatRowPolicyAttribution,
  mergeRowGrants,
  rowGrantArmsDigest,
  rowGrantDigest,
  rowGrantIsAll,
  rowGrantSourceScopeKey,
  hasForbiddenQueryShapeKey,
  validateAndPrepareProtectedLucyQueryArgs,
  validateControlledMultiSourceJoin,
  type ForcedFiltersPayload,
  type RlsAnalyticalShapeMode,
  type RowGrant,
  type ResolvedRowPolicyPredicate
} from "./row-policy.js";
import { orderByExposureArgs } from "./order-by-alias.js";
import { buildRlsGuardContext } from "./rls-guard-context.js";
import { resolveRlsAnalyticalFlags, type NormalizedSqlDialect } from "./scoped-sql-literal.js";
import {
  compileAgentConstraints,
  compileFinalRowsBySource,
  constraintsSourceKey,
  lookupFinalRows,
  type CapabilitySourceRef
} from "./agent-constraints.js";
import { createRowPolicyCatalogPhase, type RowPolicyCatalogPhase } from "./row-policy-catalog.js";
import { UNSCOPED_METADATA_DENIAL, UNSCOPED_METADATA_GATE_TOOLS } from "./unscoped-metadata-denial.js";
import {
  expandRowPolicySelector as expandRowPolicyTemplateSelector,
  templateNameOf as rowPolicyTemplateNameOf,
  validateRowPolicyTemplateCatalog,
  type AccessConfigWithTemplates,
  type RowPolicyTemplateCatalog,
  type RowPolicyTemplateSelectorShape
} from "../admin/row-policy-templates.js";
// L25-16 — 控制面工具登记表（工具名单 / 适用域的唯一事实源）。
// 本模块不得反向 import `ops/*` 中除 `control-plane.js` 与 `ops-grants.js` 之外的文件：
// 那两个文件不依赖 acl.ts，导入不会形成循环。
import {
  CONTROL_PLANE_TOOL_NAMES,
  getOpsToolSpec,
  isControlPlaneTool
} from "../ops/control-plane.js";
import {
  collectOpsGrants,
  matchOpsGrantForTarget,
  normalizeOpsGrant,
  type OpsGrant
} from "../ops/ops-grants.js";
import {
  admitToolsCallEntry,
  afterAuthFieldExposureHook,
  exposureDecision,
  FIELD_EXPOSURE_UNAVAILABLE,
  isExpectedSetGenerationMismatch,
  isServingGenerationMismatch,
  loadExposureSet,
  loadServingGeneration,
  resolveInvolvedSources,
  SENSITIVE_META_PASSTHROUGH_TOOLS,
  snapshotHasAnyTrimmed,
  sourceKeyFromRef,
  TABLE_TOUCHING_PASSTHROUGH_TOOLS,
  validateQueryFieldsAgainstExposure,
  type ActivatedSnapshot,
  type SourceDeclaredFields,
  type SourceMapLookup
} from "./field-exposure.js";
import {
  buildPolicySnapshotFingerprint,
  deletePolicySnapshotFile,
  policySnapshotEnabled,
  tryLoadPolicySnapshot
} from "./policy-snapshot.js";
import { coldStartSliceSpent, pauseAfterStretch, setCompileSliceYieldHook, sortColdStartSliced, yieldCompileSlice, yieldToEventLoop } from "../admin/yield-slices.js";
import { recordCausalDiagnostic } from "../runtime/causal-diagnostics.js";
import { eventLoopDelaySnapshot } from "../runtime/event-loop-delay.js";
import {
  compileDiagnosticDue,
  createRoleCompileMemo,
  currentCandidate,
  currentAccessWriteCandidateOperationId,
  dependencyFingerprintMatches,
  AccessWriteCandidateChangedError,
  COMPILE_SLICE_MAX_MS,
  POLICY_PREPARE_WAIT_MS,
  rememberRoleArtifact,
  lookupRoleArtifact,
  storeCandidate,
  type AccessWriteRefusal,
  type AuthorizationRef,
  type CandidateMemoryEstimate,
  type DependencyFingerprint,
  type StoredRoleArtifact
} from "../runtime/authorization-write-liveness.js";
import { getPermissionGeneration } from "./epoch-counters.js";
import {
  ensureAgentCompiled,
  isAgentLazyPending,
  isWebUiListeningForPolicy,
  parsePolicySnapshotContent,
  persistStartupPolicySnapshot,
  registerWarmupAgents,
  selectActiveAgentIdsForWarmup
} from "./policy-warmup.js";
import { createPolicyCompileCoalescer } from "./policy-compile-coalescer.js";
import { recordPolicyCompileDegraded, recordPolicyCompileSuccess } from "./policy-sync-state.js";

export interface AclDecision {
  allowed: boolean;
  reason?: string; // 'tool_forbidden' | 'table_forbidden:<table>' | 'tool_forbidden_global' | 'tool_absolute_deny:<tool>' | 'tool_unclassified:<tool>' | 'agent_disabled' | 'raw_query_forbidden' | 'question_budget_concurrency_exceeded' | 'query_concurrency_exceeded'(历史) | 'explicit_table_required:<table>' | 'unscoped_metadata_requires_full_inventory' | 'unknown_or_forbidden_connection:<connection>' | 'role_resolution_failed:<role>' | 'source_map_compile_failed:<detail>' | 'policy_degraded_deny' | 'row_policy_*'
  /**
   * REQ-0218 D2 — 结构化拒绝阶段。当前只有「角色工具授予」这一步会带
   * `tool_grant`；原因码仍是 `tool_forbidden`。查无 Agent 同样返回
   * `tool_forbidden` 但不带此字段；通配授权下的真正未分类工具则在更早的
   * 分类门禁直接返回 `tool_unclassified:<tool>`（Q-13）。
   */
  denialStage?: "tool_grant";
  /** AC-P1 — set when lucy_query is allowed against a protected (scoped) source. */
  forcedFilters?: ForcedFiltersPayload;
  /**
   * REQ-0137 — set when a controlled analytical shape switch normalized `measures[].expr`
   * or `filters` into AST-rebuilt SQL / CanonicalFilterTree so Proxy forwards the
   * normalized payload instead of raw user strings.
   */
  normalizedArgs?: Record<string, unknown>;
  /**
   * REQ-0137 §3.5.5 — audit `shape_mode` label for allowed and denied decisions on
   * FinalRows-scoped queries (enum: RlsAnalyticalShapeMode).
   */
  shapeMode?: RlsAnalyticalShapeMode;
  /** REQ-0137 — true when at least one requested source resolved to FinalRows ≠ TRUE. */
  rowPolicyProtectedSource?: boolean;
  /** REQ-0137 §3.4.1 — SQL dialect of the involved connections (guard + compile). */
  rlsDialect?: NormalizedSqlDialect;
  /**
   * REQ-0278 §4.1 — set when lucy_read_source is allowed against a protected (scoped)
   * source (`FinalRows ≠ TRUE`), signaling the Proxy downlink & Hive diversion exits
   * to apply recursive typed-whitelist metadata projection (`projectScopedReadSourcePayload`).
   */
  rowPolicyScopedReadSource?: boolean;
  /**
   * REQ-0284 SC-09 / OAE-09 — internal classification for a
   * `field_exposure_unavailable` denial caused by a serving/expected-set
   * generation mismatch. Public envelopes map this to `detail_reason`; the
   * value itself must never become the public `reason`.
   */
  exposureDetailReason?: "generation_mismatch";
}

/** AC-P0 Spec 98 §4.3 — bumps with classification table changes; feeds policyVersion (WP-I5). */
export const TOOL_CLASSIFICATION_VERSION = "ac-p0-cls-1";

/**
 * L25-16 — `ControlPlane` 是第四类工具（Spec §3.1 / G1）。
 *
 * 控制面工具走**独立于数据面**的授权维度（`role.allow.ops`），既不要求数据面能力，
 * 也不能被 `allow.tools` 授予。
 */
export type ToolClass = "AbsoluteDeny" | "DataPlane" | "Meta" | "ControlPlane";

/** Spec 98 §4.2 AbsoluteDeny — code baseline; YAML cannot remove (U-DENY-01). */
export const ABSOLUTE_DENY_TOOLS = [
  "sl_query",
  "sl_read_source",
  "sql_execution",
  "sql_dialect_notes",
  "memory_ingest",
  "memory_ingest_status"
] as const;

/** Spec 98 §4.2 DataPlane + REQ-0252 canonical DataPlane tools */
export const DATA_PLANE_TOOLS = Array.from(new Set([
  "lucy_fetch_detail",
  "lucy_query",
  "lucy_read_source",
  "lucy_explain_query",
  "lucy_freshness",
  "entity_details",
  "sl_validate",
  ...CANONICAL_DATA_PLANE_TOOLS
]));

/** Spec 98 §4.2 Meta (incl. sensitive Meta) + REQ-0252 canonical Meta tools */
export const META_TOOLS = Array.from(new Set([
  "dictionary_search",
  "discover_data",
  "lucy_catalog",
  "kx_catalog",
  "connection_list",
  "wiki_search",
  "wiki_read",
  "lucy_begin_question",
  "lucy_continue_question",
  "lucy_skill_search",
  "lucy_skill_read",
  "metric_search",
  "metric_get",
  "lucy_metric_search",
  "lucy_metric_read",
  // Spec 162 §7.8 — certified route / template run through lucy_query's ACL.
  "lucy_certified_route",
  "lucy_report_template",
  ...CANONICAL_META_TOOLS
]));

const METRIC_SIDECAR_TOOL_SET = new Set<string>([
  ...METRIC_SIDECAR_TOOLS,
  METRIC_SEARCH_ALIAS,
  METRIC_READ_ALIAS
]);

function metricToolDenyNames(toolName: string): string[] {
  if (toolName === "metric_search") return [METRIC_SEARCH_ALIAS];
  if (toolName === "metric_get") return [METRIC_READ_ALIAS];
  if (toolName === METRIC_SEARCH_ALIAS) return ["metric_search"];
  if (toolName === METRIC_READ_ALIAS) return ["metric_get"];
  return [];
}

function isMetricToolDenied(policy: AclPolicy, toolName: string): boolean {
  return [toolName, ...metricToolDenyNames(toolName)].some((name) => policy.denyTools.has(name));
}

/** REQ-0252 §5.1 — canonical/legacy dual-track tool grant matcher (no sibling-alias expansion). */
function toolGrantMatches(grantedTools: readonly string[] | undefined, toolName: string): boolean {
  if (!grantedTools || grantedTools.length === 0) return false;
  if (grantedTools.includes("*") || grantedTools.includes(toolName)) return true;
  const resolved = resolveToolOrAlias(toolName);
  if (!resolved) return false;
  if (grantedTools.includes(resolved.entry.canonicalName)) {
    if (resolved.matchedAs === "canonical") return true;
    // REQ-0252 SC-02 / REQ-0282 SC-11 — a canonical `data_schema_get` grant is
    // the reader path only; `lucy_freshness` and `entity_details` must be granted independently.
    if (
      resolved.entry.canonicalName === "data_schema_get" &&
      (toolName === "lucy_freshness" || toolName === "entity_details")
    ) {
      return false;
    }
    return true;
  }
  if (resolved.matchedAs === "canonical") {
    // A legacy grant (lucy_read_source / lucy_freshness) still authorizes the
    // canonical tool name; the projection translates it to the concrete handler.
    return resolved.entry.minLegacyGrant.some((legacy) => grantedTools.includes(legacy));
  }
  return false;
}

/** REQ-0252 §5.1 — canonical/legacy dual-track control-plane grant matcher (no sibling-alias expansion). */
function opsToolGrantMatches(opsTools: readonly string[] | undefined, toolName: string): boolean {
  if (!opsTools || opsTools.length === 0) return false;
  if (opsTools.includes(toolName)) return true;
  const resolved = resolveToolOrAlias(toolName);
  if (!resolved || resolved.entry.toolClass !== "ControlPlane") return false;
  if (opsTools.includes(resolved.entry.canonicalName)) return true;
  if (resolved.matchedAs === "canonical") {
    return expandCanonicalGrantToLegacy(resolved.entry.canonicalName).some((legacy) => opsTools.includes(legacy));
  }
  return false;
}

const ABSOLUTE_DENY_TOOL_SET = new Set<string>(ABSOLUTE_DENY_TOOLS);
const DATA_PLANE_TOOL_SET = new Set<string>(DATA_PLANE_TOOLS);
const META_TOOL_SET = new Set<string>(META_TOOLS);
/** L25-16 + REQ-0252 — 控制面工具集合（与 `ops/control-plane.ts` + `tool-registry.ts` 同源）。 */
const CONTROL_PLANE_TOOL_SET = new Set<string>([
  ...CONTROL_PLANE_TOOL_NAMES,
  ...CANONICAL_CONTROL_PLANE_TOOLS
]);

/**
 * Business context tools (Wiki / Skill discover + read channels). Spec §4.2: a channel is
 * granted only by the formal Role that lists the tool; object ACL is decided separately
 * (`context-acl.ts`). No Agent receives these implicitly.
 */
export const CONTEXT_TOOLS = Array.from(new Set([
  "wiki_search",
  "wiki_read",
  "lucy_skill_search",
  "lucy_skill_read",
  ...CANONICAL_CONTEXT_TOOLS
]));
const CONTEXT_TOOL_SET = new Set<string>(CONTEXT_TOOLS);

export function classifyTool(toolName: string): ToolClass {
  if (ABSOLUTE_DENY_TOOL_SET.has(toolName)) return "AbsoluteDeny";
  // L25-16 — 控制面先于数据面判定：控制面工具不得被 `lucy_` 前缀分支误判为数据面。
  if (CONTROL_PLANE_TOOL_SET.has(toolName)) return "ControlPlane";
  if (DATA_PLANE_TOOL_SET.has(toolName)) return "DataPlane";
  if (META_TOOL_SET.has(toolName)) return "Meta";
  return "AbsoluteDeny"; // unclassified → fail-closed
}

/** Returns deny reason when tool is AbsoluteDeny baseline or unclassified; undefined if DataPlane/Meta/ControlPlane. */
export function absoluteDenyOrUnclassifiedReason(toolName: string): string | undefined {
  if (ABSOLUTE_DENY_TOOL_SET.has(toolName)) return `tool_absolute_deny:${toolName}`;
  // L25-16 — 控制面工具已登记，不是「未分类」。
  if (CONTROL_PLANE_TOOL_SET.has(toolName)) return undefined;
  if (!DATA_PLANE_TOOL_SET.has(toolName) && !META_TOOL_SET.has(toolName)) {
    return `tool_unclassified:${toolName}`;
  }
  return undefined;
}

const DEFAULT_DENY_TOOLS = [
  "sql_execution",
  "sql_dialect_notes",
  "memory_ingest",
  "memory_ingest_status",
  "sl_query",
  "sl_read_source"
] as const;

export const DEFAULT_KNOWN_TOOLS = Array.from(new Set([
  ...ABSOLUTE_DENY_TOOLS,
  ...DATA_PLANE_TOOLS,
  ...META_TOOLS,
  // L25-16 + REQ-0252 — 控制面工具同样是「已登记工具」，必须在 known_tools 里，
  // 否则 `allowedToolNames` 的 `policy.knownTools.has(tool)` 会把它们全部藏掉。
  ...CONTROL_PLANE_TOOL_NAMES,
  ...CANONICAL_CONTROL_PLANE_TOOLS
]));

const DEFAULT_TABLE_TOUCHING_TOOLS = Array.from(new Set([
  "lucy_query",
  "lucy_read_source",
  "lucy_explain_query",
  "lucy_freshness",
  "entity_details",
  "sl_validate",
  // historical extractors retained for deny-path argument diagnostics
  "sl_query",
  "sl_read_source",
  ...CANONICAL_TABLE_TOUCHING_TOOLS
]));
const DEFAULT_SENSITIVE_METADATA_TOOLS = ["dictionary_search", "discover_data"] as const;
const BUILT_IN_TABLE_EXTRACTORS = new Set([
  "sl_query",
  "sl_read_source",
  "sl_validate",
  "entity_details",
  "lucy_query",
  "lucy_read_source",
  "lucy_explain_query",
  "lucy_freshness",
  ...CANONICAL_TABLE_TOUCHING_TOOLS
]);
const MAX_ENTITY_REF_DEPTH = 5;

type AccessConfig = Awaited<ReturnType<typeof getAccessConfig>>;

interface AclPolicy {
  denyTools: Set<string>;
  knownTools: Set<string>;
  tableTouchingTools: Set<string>;
  sensitiveMetadataTools: Set<string>;
  sensitiveTablePrefixes: string[];
}

function configList(value: string[] | undefined, fallback: readonly string[], options: { normalize?: boolean } = {}): string[] {
  const source = Array.isArray(value) ? value : fallback;
  return source
    .filter((item): item is string => typeof item === "string")
    .map((item) => options.normalize ? normalizeRef(item) : item.trim())
    .filter(Boolean);
}

function mergedConfigList(value: string[] | undefined, fallback: readonly string[], options: { normalize?: boolean } = {}): string[] {
  return [...new Set([
    ...configList(undefined, fallback, options),
    ...configList(value, [], options)
  ])];
}

function aclPolicy(config: AccessConfig): AclPolicy {
  const defaults = config.defaults ?? {};
  return {
    denyTools: new Set(mergedConfigList(defaults.deny_tools, DEFAULT_DENY_TOOLS)),
    knownTools: new Set(mergedConfigList(defaults.known_tools, DEFAULT_KNOWN_TOOLS)),
    tableTouchingTools: new Set(mergedConfigList(defaults.table_touching_tools, DEFAULT_TABLE_TOUCHING_TOOLS)),
    sensitiveMetadataTools: new Set(mergedConfigList(defaults.sensitive_metadata_tools, DEFAULT_SENSITIVE_METADATA_TOOLS)),
    sensitiveTablePrefixes: configList(defaults.sensitive_table_prefixes, [], { normalize: true })
  };
}

// ─── L25-16 控制面授权维度（Spec §3.2.1 / §3.2.2） ─────────────────────────

/**
 * 读取一个角色的 `allow.ops` grant 列表。
 *
 * ⚠️ 只读 `role.allow.ops`。旧式 `user.allow` 直配（`hasLegacyDirectAllow`）
 * **不获得任何 ops 授权**（Spec §3.2.2 规则 3）。
 *
 * 非法 grant（`*` 通配、域词汇非法、连接域类型非法）**整条丢弃**而不是让整个角色编译失败：
 * 一条写错的 grant 只能让它自己不生效，不得连带关停该 Agent 的全部权限。
 */
function roleOpsGrants(role: { allow?: { ops?: unknown } } | undefined): OpsGrant[] {
  const raw = role?.allow?.ops;
  if (!Array.isArray(raw)) return [];
  const grants: OpsGrant[] = [];
  for (const item of raw) {
    const normalized = normalizeOpsGrant(item);
    if (!normalized.ok) continue;
    grants.push(normalized.value);
  }
  return grants;
}

/**
 * 角色上显式授予的控制面工具名（`allow.ops[].tools` 的并集）。
 *
 * REQ-0264 — 可见性与调用同源：`connectionScoped` 工具要求**同一条 grant** 同时覆盖
 * 工具名、适用域与至少一个 ktx.yaml 已配置实例连接（`configuredConnectionIds` 来自
 * `readUnifiedConnections`，兼容尚未启用任何表的新建连接）。`connections: ["*"]` 不视为
 * 覆盖任何具体连接；仍由 `matchOpsGrantForTarget` 逐目标复核。
 */
function roleOpsToolNames(
  role: { allow?: { ops?: unknown } } | undefined,
  configuredConnectionIds: readonly string[] = []
): string[] {
  const names = new Set<string>();
  for (const grant of roleOpsGrants(role)) {
    for (const tool of grant.tools) {
      // 只有登记在案的控制面工具才算授予；未知工具名一律忽略（fail-closed）。
      if (!isControlPlaneTool(tool)) continue;
      const spec = getOpsToolSpec(tool);
      if (!spec) continue;
      if (spec.connectionScoped) {
        if (configuredConnectionIds.length === 0) continue;
        const matched = configuredConnectionIds.some(
          (connectionId) => matchOpsGrantForTarget([grant], spec, connectionId).matched
        );
        if (!matched) continue;
        names.add(tool);
        continue;
      }
      // REQ-0228 A1.0 / REQ-0175：只读探针与 Wiki 控制面写工具的 `tools/list` 可见性与
      // 调用授权同一判定——工具名∈该条 grant.tools **且**域被同一条 grant 覆盖才算授予
      // （与 `matchOpsGrantForTarget` 同口径）。
      if (spec.delegatedAction && !matchOpsGrantForTarget([grant], spec, "").matched) continue;
      if ((spec.probe || spec.wikiScoped || spec.delegatedRead) && !spec.managedAssetKinds.every((kind) => grant.asset_kinds.includes(kind))) continue;
      // REQ-0175 — Wiki 工具可见性与调用授权同源：缺精确 Wiki 目标范围（或 ACL 工具缺
      // allowed_target_roles）的畸形 grant 不授予工具可见性（fail-closed）。
      if (spec.wikiScoped) {
        const hasTargets = (grant.wiki_keys?.length ?? 0) > 0 || (grant.wiki_path_prefixes?.length ?? 0) > 0;
        if (!hasTargets) continue;
        if (spec.accessRoleScoped && (grant.allowed_target_roles?.length ?? 0) === 0) continue;
      }
      names.add(tool);
    }
  }
  return [...names].sort();
}

// ─── Canonical Source Map: (connectionId, sourceName) / (connectionId, physicalTable) ─

export interface SourceMapEntry {
  physicalTable: string; // e.g. "dataforai.superstore_orders"
  connectionId: string;
  schema: string;
  /**
   * Lucy v0.25 (L25-14) — the schema name exactly as the Manifest file is named on
   * disk (`BIDM.yaml` → `BIDM`). Diagnostics and the Admin preview show this so an
   * operator can locate the file. It NEVER feeds a manifest path: the runtime keeps
   * using the normalized `schema`, which is what makes D-03 (G5) observable instead
   * of silently fixed.
   */
  schemaDisplay?: string;
  sourceName: string;
  hivePartition?: HivePartitionProfile;
}

export interface CanonicalSourceKey {
  connectionId: string;
  schema: string;
  sourceName: string;
  physicalTable: string;
}

export function canonicalSourceKeyDisplay(key: Pick<CanonicalSourceKey, "connectionId" | "schema" | "sourceName" | "physicalTable">): string {
  return `${key.connectionId}|${key.schema}|${key.sourceName}|${key.physicalTable}`;
}

function forwardSourceKey(connectionId: string, sourceName: string): string {
  return `${normalizeRef(connectionId)}\0${normalizeRef(sourceName)}`;
}

function reverseSourceKey(connectionId: string, physicalTable: string): string {
  return `${normalizeRef(connectionId)}\0${normalizeRef(physicalTable)}`;
}

interface SourceMapState {
  forward: Map<string, SourceMapEntry>;
  reverse: Map<string, SourceMapEntry>;
  version: string;
  loadedAt: number;
  /** Set when same connectionId has duplicate sourceName (U-KEY-02). */
  compileError?: string;
}

export type { SourceMapState };

let sourceMapState: SourceMapState = {
  forward: new Map(),
  reverse: new Map(),
  version: "",
  loadedAt: 0
};
const SOURCE_MAP_TTL = 60_000;

interface SchemaYaml {
  tables?: Record<string, { table?: string; partition_keys?: unknown }>;
}

export function emptySourceMapState(now: number, compileError?: string): SourceMapState {
  return {
    forward: new Map(),
    reverse: new Map(),
    version: "",
    loadedAt: now,
    compileError
  };
}

/** Test-only pause points inside the source map build. */
export const sourceMapBuildTestHooks: { beforeListing?: () => Promise<void>; beforeDigest?: () => Promise<void> } = {};

let sourceMapBuildSeq = 0;
let publishedSourceMapBuildSeq = 0;
let sourceMapBoot = "";
const executionMapBoots = new WeakMap<SourceMapState, string>();
async function servingMapRoot() {
  const {resolveProjectRoot}=await import("../project.js");
  return resolveProjectRoot();
}
/** Single catalog/semantic root resolution: published view in managed mode, draft content root otherwise. */
async function catalogSemanticRoot(paths: { semanticLayer: string }): Promise<string> {
  return managedExecution()
    ? await servingSemanticDir(await servingMapRoot(), paths.semanticLayer)
    : paths.semanticLayer;
}

export async function loadSourceMap(options: { fresh?: boolean } = {}): Promise<SourceMapState> {
  const now = Date.now();
  const boot=managedExecution() ? (await readView(await servingMapRoot())).boot : "";
  if (boot===sourceMapBoot && !options.fresh && sourceMapState.forward.size > 0 && now - sourceMapState.loadedAt < SOURCE_MAP_TTL) {
    return sourceMapState;
  }

  const buildSeq = ++sourceMapBuildSeq;
  const built = await buildSourceMapFromDisk(now);
  // Builds yield between slices; one that started earlier must not replace a newer published map.
  if (managedExecution()) {
    if (!built || boot !== (await readView(await servingMapRoot())).boot ||
        (buildSeq < publishedSourceMapBuildSeq && sourceMapBoot !== boot)) {
      throw new Error("execution_map_changed");
    }
    executionMapBoots.set(built, boot);
  }
  if (buildSeq < publishedSourceMapBuildSeq) return sourceMapState;
  sourceMapBoot = boot;
  if (!built) {
    // Keep last-known-good map on transient filesystem/glob failure (fail-closed for ACL).
    if (sourceMapState.forward.size > 0) {
      sourceMapState = { ...sourceMapState, loadedAt: now };
      return sourceMapState;
    }
    sourceMapState = emptySourceMapState(now);
    return sourceMapState;
  }
  publishedSourceMapBuildSeq = buildSeq;
  sourceMapState = built;
  return sourceMapState;
}

/**
 * Pure source-map build: reads Manifests, never touches the module-level
 * `sourceMapState`. Returns null when the Manifest tree cannot be listed.
 */
export async function buildSourceMapFromDisk(now: number): Promise<SourceMapState | null> {
  const paths = await loadContentPaths();
  const semanticLayerDir = await catalogSemanticRoot(paths);
  countEntryPerf("sourceMapBuilds");

  const schemaFiles: string[] = [];
  try {
    await sourceMapBuildTestHooks.beforeListing?.();
    for await (const entry of glob("**/_schema/*.yaml", { cwd: semanticLayerDir })) {
      schemaFiles.push(path.join(semanticLayerDir, entry));
    }
  } catch {
    return null;
  }

  const forward = new Map<string, SourceMapEntry>();
  const reverse = new Map<string, SourceMapEntry>();
  let compileError: string | undefined;
  let sliceStarted = performance.now();

  for (const schemaFile of schemaFiles) {
    // Outer-file yield: 20ms budget ensures warm-cache runs with many sources
    // break the microtask pile before /api/livez can be starved. The inner-loop
    // coldStartSliceSpent check (50ms) remains as a safety net for large files.
    if (performance.now() - sliceStarted >= 20) {
      await yieldToEventLoop();
      sliceStarted = performance.now();
    }
    try {
      const yaml = await readCatalogYaml(schemaFile) as SchemaYaml;
      if (!yaml?.tables) continue;
      const rel = path.relative(semanticLayerDir, schemaFile);
      const parts = rel.split(path.sep);
      const connectionId = normalizeRef(parts[0] ?? "");
      const schemaFileName = path.basename(schemaFile, ".yaml");
      const schema = normalizeRef(schemaFileName);
      for (const [sourceName, tableDef] of Object.entries(yaml.tables)) {
        if (coldStartSliceSpent(sliceStarted)) {
          await yieldToEventLoop();
          sliceStarted = performance.now();
        }
        if (!tableDef?.table) continue;
        const normalizedSource = normalizeRef(sourceName);
        const physicalTable = normalizeRef(tableDef.table);
        const entry: SourceMapEntry = {
          physicalTable,
          connectionId,
          schema,
          schemaDisplay: schemaFileName,
          sourceName: normalizedSource
        };
        if (Object.hasOwn(tableDef, "partition_keys")) {
          const profile = buildHivePartitionProfile(tableDef.partition_keys);
          entry.hivePartition = profile.ok ? profile.profile : unknownPartitionProfile();
        }
        const fKey = forwardSourceKey(connectionId, normalizedSource);
        if (forward.has(fKey)) {
          compileError = `duplicate_source_name:${connectionId}:${normalizedSource}`;
          continue;
        }
        forward.set(fKey, entry);
        reverse.set(reverseSourceKey(connectionId, physicalTable), entry);
      }
    } catch {
      // The shared TTL SourceMap keeps its historical tolerance (a broken file
      // never blocks `lucy_catalog`); the REQ-0282 coherent bundle builds from
      // its own strict read (`buildSourceMapFromParsed`) and fails closed.
    }
  }

  await sourceMapBuildTestHooks.beforeDigest?.();
  const version = await sourceMapDigestSliced(forward);

  return {
    forward,
    reverse,
    version,
    loadedAt: now,
    compileError
  };
}

export type ParsedSourceMapEntry = { relative: string; parsed: unknown };

/**
 * REQ-0282 §3.2.3 — build the canonical SourceMap from a batch of already
 * read/parsed manifest documents. The coherent read-source bundle derives the
 * SourceMap from exactly these in-memory bytes, so the catalog index, the
 * permission snapshot and the downlink projection can prove they share one
 * generation.
 *
 * Any unreadable or structurally invalid manifest sets `compileError`; no
 * per-file error is swallowed.
 */
export async function buildSourceMapFromParsed(
  entries: readonly ParsedSourceMapEntry[],
  now: number
): Promise<SourceMapState> {
  const forward = new Map<string, SourceMapEntry>();
  const reverse = new Map<string, SourceMapEntry>();
  let compileError: string | undefined;
  let sliceStarted = performance.now();

  const ordered = [...entries].sort((left, right) => left.relative.localeCompare(right.relative));
  for (const { relative, parsed } of ordered) {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      compileError ??= `catalog_partial_load_error:${relative}`;
      continue;
    }
    const yaml = parsed as SchemaYaml;
    if (!yaml.tables || typeof yaml.tables !== "object" || Array.isArray(yaml.tables)) continue;
    const parts = relative.split("/");
    const connectionId = normalizeRef(parts[0] ?? "");
    const schemaFileName = path.basename(relative, ".yaml");
    const schema = normalizeRef(schemaFileName);
    for (const [sourceName, tableDef] of Object.entries(yaml.tables)) {
      if (coldStartSliceSpent(sliceStarted)) {
        await yieldToEventLoop();
        sliceStarted = performance.now();
      }
      if (!tableDef?.table) continue;
      const normalizedSource = normalizeRef(sourceName);
      const physicalTable = normalizeRef(tableDef.table);
      const entry: SourceMapEntry = {
        physicalTable,
        connectionId,
        schema,
        schemaDisplay: schemaFileName,
        sourceName: normalizedSource
      };
      if (Object.hasOwn(tableDef, "partition_keys")) {
        const profile = buildHivePartitionProfile(tableDef.partition_keys);
        entry.hivePartition = profile.ok ? profile.profile : unknownPartitionProfile();
      }
      const fKey = forwardSourceKey(connectionId, normalizedSource);
      if (forward.has(fKey)) {
        compileError = `duplicate_source_name:${connectionId}:${normalizedSource}`;
        continue;
      }
      forward.set(fKey, entry);
      reverse.set(reverseSourceKey(connectionId, physicalTable), entry);
    }
  }

  await sourceMapBuildTestHooks.beforeDigest?.();
  const version = await sourceMapDigestSliced(forward);

  return {
    forward,
    reverse,
    version,
    loadedAt: now,
    compileError
  };
}

/**
 * REQ-0260 缺陷 B — 启动时预热 preview 的 source map 构建。
 *
 * `previewRolePermissionsForAdmin` 与 `buildAdminPermissionContext` 在调用方未
 * 显式传入 `sourceMap` 时直接 `buildSourceMapFromDisk`，绕过 `loadSourceMap`
 * 的 60s TTL 缓存：宽角色（5,000 表）首次预览要 glob 并读/解析 8,000 个
 * `_schema/*.yaml` 再算 digest，冷盘 2.6s、热盘 0.2s（AWL-08）。在监听前
 * 跑一次全量构建，把文件页与解析路径预热到热盘水位；不改变任何 preview 的
 * freshness 语义（preview 仍然自己构建，只是构建变快）。
 */
export async function warmPreviewSourceMap(): Promise<{ totalMs: number; tables: number; version: string }> {
  const startedAt = performance.now();
  // 走 `loadSourceMap` 而不是纯函数 `buildSourceMapFromDisk`：预热结果必须落进
  // 模块级 `sourceMapState`，save 路径的 `analyzeAccessWriteNarrowing` 才能
  // 通过 `loadSourceMap()` 复用，而不是再付一次全量构建。
  const built = await loadSourceMap({ fresh: true });
  const totalMs = Math.round(performance.now() - startedAt);
  const tables = built?.forward.size ?? 0;
  const version = built?.version ?? "";
  console.info(
    `[lucy-acl] preview source map warm in ${totalMs}ms (${tables} sources, version ${version.slice(0, 12)})`
  );
  return { totalMs, tables, version };
}

function sourceMapDigestPair(key: string, entry: SourceMapEntry): string {
  return JSON.stringify([
    key,
    {
      physicalTable: entry.physicalTable,
      connectionId: entry.connectionId,
      schema: entry.schema,
      sourceName: entry.sourceName,
      ...(entry.hivePartition ? { hivePartition: entry.hivePartition } : {})
    }
  ]);
}

function sourceMapDigest(forward: Map<string, SourceMapEntry>): string {
  // REQ-0173 — 流式摘要：逐项 update，不物化整表 pairs 数组与整串 JSON。
  // 输出与 `JSON.stringify(sorted pairs)` 逐字节一致（数组序列化 = "[" + join(",") + "]"）。
  const hash = createHash("sha256");
  hash.update("[");
  let first = true;
  for (const key of [...forward.keys()].sort((a, b) => a.localeCompare(b))) {
    if (!first) hash.update(",");
    first = false;
    hash.update(sourceMapDigestPair(key, forward.get(key)!));
  }
  hash.update("]");
  return hash.digest("hex").slice(0, 16);
}

/** {@link sourceMapDigest} with cold-start batching (REQ-0173 SC-10); same output. */
async function sourceMapDigestSliced(forward: Map<string, SourceMapEntry>): Promise<string> {
  const hash = createHash("sha256");
  hash.update("[");
  let first = true;
  let sliceStarted = performance.now();
  for (const key of await sortColdStartSliced([...forward.keys()], (a, b) => a.localeCompare(b))) {
    if (coldStartSliceSpent(sliceStarted)) {
      await yieldToEventLoop();
      sliceStarted = performance.now();
    }
    if (!first) hash.update(",");
    first = false;
    hash.update(sourceMapDigestPair(key, forward.get(key)!));
  }
  hash.update("]");
  return hash.digest("hex").slice(0, 16);
}

/** Test / Admin hook: current source map diagnostics (WP-I1). */
export async function getSourceMapDiagnostics(options: { fresh?: boolean } = {}): Promise<{
  sourceMapVersion: string;
  entryCount: number;
  compileError?: string;
  entries: SourceMapEntry[];
}> {
  const state = await loadSourceMap(options);
  return {
    sourceMapVersion: state.version,
    entryCount: state.forward.size,
    compileError: state.compileError,
    entries: [...state.forward.values()].sort((a, b) =>
      `${a.connectionId}:${a.sourceName}`.localeCompare(`${b.connectionId}:${b.sourceName}`)
    )
  };
}

/** Reuse connection-scoped sourceName normalize helper (P1-64); denial flow unchanged. */
function normalizeRef(value: string): string {
  return normalizeSourceRef(value);
}

/**
 * Resolve sourceName → SourceMapEntry using canonical keys.
 * Prefer (connectionId, sourceName). On a scoped miss, fall back to a
 * globally-unique sourceName match so sensitive-prefix ACL cannot be bypassed
 * by a bogus connectionId (fail-closed relative to pre-AC-P0 bare-key lookup).
 * Bare sourceName (no connectionId) only when globally unique.
 */
function resolveSourceEntry(
  sourceName: string,
  state: SourceMapState,
  connectionId?: string
): SourceMapEntry | undefined {
  const normalized = normalizeRef(sourceName);
  if (!normalized) return undefined;

  const uniqueBySourceName = (): SourceMapEntry | undefined => {
    const matches = [...state.forward.values()].filter((entry) => entry.sourceName === normalized);
    if (matches.length === 1) return matches[0];
    const byPhysical = [...state.forward.values()].filter((entry) => entry.physicalTable === normalized);
    if (byPhysical.length === 1) return byPhysical[0];
    return undefined;
  };

  if (connectionId) {
    const scoped = state.forward.get(forwardSourceKey(connectionId, normalized));
    if (scoped) return scoped;
    // Scoped miss: do not invent a cross-connection binding when ambiguous;
    // unique global match preserves sensitive-table resolution.
    return uniqueBySourceName();
  }
  return uniqueBySourceName();
}

function sourceNameToTable(sourceName: string, state: SourceMapState, connectionId?: string): string {
  const normalized = normalizeRef(sourceName);
  return resolveSourceEntry(normalized, state, connectionId)?.physicalTable ?? normalized;
}

function sourceMapEntries(state: SourceMapState): Array<{ source: string; physical: string; connectionId: string }> {
  return [...state.forward.values()].map((entry) => ({
    source: entry.sourceName,
    physical: entry.physicalTable,
    connectionId: entry.connectionId
  }));
}

function hasDelimitedRef(text: string, ref: string): boolean {
  if (!ref) return false;
  const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_])${escaped}(?=$|[^A-Za-z0-9_])`).test(normalizeRef(text));
}

function addTableRefsFromText(
  text: string,
  tables: Set<string>,
  state: SourceMapState,
  options: {
    fallbackUnknown?: boolean;
    connectionId?: string;
    /**
     * P0-3 §4.5／F-R2-04：当 `fallbackUnknown:false` 时仍把未知 dotted 引用
     * 保留进集合，供 `collectCanonicalSourceKeys` 记入 `unresolved`。
     * 默认 true（门闩／口径采集路径）；历史静默丢弃行为须显式关闭。
     */
    retainUnresolved?: boolean;
  } = {}
): void {
  const entries = sourceMapEntries(state);
  let matchedKnownRef = false;
  for (const { source, physical, connectionId } of entries) {
    if (options.connectionId && connectionId !== normalizeRef(options.connectionId)) continue;
    if (hasDelimitedRef(text, physical) || hasDelimitedRef(text, source)) {
      tables.add(physical);
      matchedKnownRef = true;
    }
  }

  if (matchedKnownRef) return;

  const dottedRef = normalizeRef(text).match(/[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)+/);
  if (!dottedRef?.[0]) return;
  const parts = dottedRef[0].split(".");
  const candidate = parts.length >= 3 ? `${parts[0]}.${parts[1]}` : parts[0];

  if (options.fallbackUnknown === false) {
    // P0-3／D9：未知字面**不得**进入 ACL 的 table 能力集合（否则会误判 table_forbidden）。
    // 保留到 unresolved 侧通道见 collectUnresolvedDottedRefs／collectCanonicalSourceKeys。
    return;
  }

  tables.add(sourceNameToTable(candidate, state, options.connectionId));
}

/**
 * REQ-0183 D-F1：识别结构化 filter／where 叶子。此类对象的 `value`／`values`
 * 是比较字面，不是来源引用位；不得按键名全局跳过任意名为 value 的字段。
 */
function isStructuredFilterOrWhereLeaf(obj: Record<string, unknown>): boolean {
  const hasField = "field" in obj || "column" in obj;
  const hasLiteral = "value" in obj || "values" in obj;
  return hasField && hasLiteral;
}

type QueryRefVisitMode = "generic" | "filter_or_where";

/**
 * LUCY-004：过滤／条件表达式中的 SQL 字符串字面量（如 `'other_table.col'`）
 * 是比较值，不是语法上的来源引用位。扫描来源引用前清空单引号字面量内容，
 * 仅保留表达式里的标识符部分；支持 `''` 与反斜杠转义，未闭合引号按字面量
 * 处理到文本末尾。双引号在 SQL 中可能是标识符，保持原样（fail-closed）。
 */
export function stripSqlStringLiterals(text: string): string {
  let out = "";
  let inSingleQuote = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (!inSingleQuote) {
      if (ch === "'") {
        inSingleQuote = true;
        out += " ";
      } else {
        out += ch;
      }
      continue;
    }
    if (ch === "\\" && i + 1 < text.length) {
      i += 1;
      continue;
    }
    if (ch === "'") {
      if (text[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingleQuote = false;
    }
  }
  return out;
}

function visitQueryRefContainer(
  value: unknown,
  onString: (text: string) => void,
  mode: QueryRefVisitMode
): void {
  if (typeof value === "string") {
    onString(mode === "filter_or_where" ? stripSqlStringLiterals(value) : value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) visitQueryRefContainer(item, onString, mode);
    return;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (mode === "filter_or_where" && isStructuredFilterOrWhereLeaf(obj)) {
      for (const [key, item] of Object.entries(obj)) {
        if (key === "value" || key === "values") continue;
        visitQueryRefContainer(item, onString, mode);
      }
      return;
    }
    for (const item of Object.values(obj)) visitQueryRefContainer(item, onString, mode);
  }
}

function collectTableRefs(
  value: unknown,
  tables: Set<string>,
  state: SourceMapState,
  connectionId?: string,
  mode: QueryRefVisitMode = "generic"
): void {
  visitQueryRefContainer(
    value,
    (text) => addTableRefsFromText(text, tables, state, { fallbackUnknown: false, connectionId }),
    mode
  );
}

function collectGenericToolTableRefs(value: unknown, tables: Set<string>, state: SourceMapState, connectionId?: string): void {
  collectTableRefs(value, tables, state, connectionId);
  collectMetricRefs(value, tables, state, connectionId);
}

function collectMetricRefs(value: unknown, tables: Set<string>, state: SourceMapState, connectionId?: string): void {
  if (typeof value === "string") {
    addTableRefsFromText(value, tables, state, { connectionId });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectMetricRefs(item, tables, state, connectionId);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) collectMetricRefs(item, tables, state, connectionId);
  }
}

function hasRawQueryArg(args: Record<string, unknown>): boolean {
  return ["query", "sql"].some((key) => typeof args[key] === "string" && String(args[key]).trim().length > 0);
}

/** REQ-0191 D6 — the first raw SQL string in the args (already shape-checked). */
function firstRawQueryArg(args: Record<string, unknown>): string | undefined {
  for (const key of ["query", "sql"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return undefined;
}

async function rawQueryViolationReason(
  connectionId: string | undefined,
  rawSql: string
): Promise<
  | "SQLITE_READONLY_VIOLATION"
  | "SQLSERVER_READONLY_VIOLATION"
  | "CLICKHOUSE_READONLY_VIOLATION"
  | "DUCKDB_READONLY_VIOLATION"
  | null
> {
  if (!connectionId) return null;
  try {
    const connections = await readConnections(await resolveProjectRoot());
    const conn = connections.find((item) => item.id === connectionId);
    const driver = (conn?.driver ?? "").toLowerCase();
    if (driver === "sqlite") {
      return isSqliteReadOnlySql(rawSql) ? null : "SQLITE_READONLY_VIOLATION";
    }
    if (driver === "sqlserver" || driver === "mssql") {
      return isSqlServerReadOnlySql(rawSql) ? null : "SQLSERVER_READONLY_VIOLATION";
    }
    if (driver === "clickhouse") {
      return isAnalyticalReadOnlySql("clickhouse", rawSql) ? null : "CLICKHOUSE_READONLY_VIOLATION";
    }
    if (driver === "duckdb") {
      return isAnalyticalReadOnlySql("duckdb", rawSql) ? null : "DUCKDB_READONLY_VIOLATION";
    }
    return null;
  } catch {
    return null;
  }
}

function addConnectionRef(value: unknown, connections: Set<string>): void {
  if (typeof value === "string" && value.trim()) {
    connections.add(normalizeRef(value));
  }
}

function collectConnectionRefs(value: unknown, connections: Set<string>, options: { depth?: number } = {}): void {
  const depth = options.depth ?? 0;
  if (depth > MAX_ENTITY_REF_DEPTH || !value) return;
  if (typeof value === "string") {
    addConnectionRef(value, connections);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectConnectionRefs(item, connections, { depth: depth + 1 });
    return;
  }
  if (typeof value !== "object") return;

  const record = value as Record<string, unknown>;
  for (const key of ["connectionId", "connection_id", "connection", "database"]) {
    addConnectionRef(record[key], connections);
  }
  for (const nested of Object.values(record)) {
    if (nested && typeof nested === "object") collectConnectionRefs(nested, connections, { depth: depth + 1 });
  }
}

function extractConnectionRefs(toolName: string, args: unknown): string[] {
  const a = args as Record<string, unknown> | undefined;
  if (!a || typeof a !== "object" || Array.isArray(a)) return [];

  const connections = new Set<string>();
  switch (toolName) {
    case "sl_query":
    case "lucy_query":
    case "lucy_explain_query":
    case "data_query_run":
    case "data_query_explain":
      for (const key of ["connectionId", "connection_id", "connection", "database"]) {
        addConnectionRef(a[key], connections);
      }
      for (const key of ["joins", "join"]) {
        collectConnectionRefs(a[key], connections);
      }
      break;
    case "sl_read_source":
    case "lucy_read_source":
    case "lucy_freshness":
    case "sl_validate":
    case "entity_details":
    case "data_schema_get":
    case "data_detail_fetch":
    case "data_template_run":
      for (const key of ["connectionId", "connection_id", "connection", "database"]) {
        addConnectionRef(a[key], connections);
      }
      collectConnectionRefs(a, connections);
      break;
    default:
      break;
  }
  return [...connections].filter(Boolean);
}

// ─── structured source resolution (for access_log_sources) ──────────────────

export interface SourceRef {
  connectionId?: string;
  schema?: string;
  sourceName?: string;
  physicalTable: string;
  extractionMethod: string; // 'args_source_name' | 'field_ref' | 'query_ref' | 'source_map_reverse' | 'unknown'
  confidence: "high" | "medium" | "low";
}

function lookupReverse(
  physicalTable: string,
  state: SourceMapState,
  connectionId?: string
): SourceMapEntry | undefined {
  const normalized = normalizeRef(physicalTable);
  if (connectionId) {
    const scoped = state.reverse.get(reverseSourceKey(connectionId, normalized));
    if (scoped) return scoped;
  }
  const matches = [...state.forward.values()].filter((entry) => entry.physicalTable === normalized);
  if (matches.length === 1) return matches[0];
  return undefined;
}

function toSourceRef(
  table: string,
  state: SourceMapState,
  method: string,
  confidence: "high" | "medium" | "low",
  connectionId?: string
): SourceRef {
  const entry = lookupReverse(table, state, connectionId);
  if (!entry) {
    return { physicalTable: table, extractionMethod: "source_map_reverse", confidence: "medium" };
  }
  return {
    connectionId: entry.connectionId,
    schema: entry.schema,
    sourceName: entry.sourceName,
    physicalTable: table,
    extractionMethod: method,
    confidence
  };
}

function structuredExtractionMethod(toolName: string): string {
  switch (toolName) {
    case "sl_read_source":
    case "lucy_read_source":
    case "lucy_freshness":
    case "sl_validate":
    case "data_schema_get":
      return "args_source_name";
    case "sl_query":
    case "lucy_query":
    case "lucy_explain_query":
    case "entity_details":
    case "data_query_run":
    case "data_query_explain":
    case "data_detail_fetch":
    case "data_template_run":
      return "field_ref";
    default:
      return "unknown";
  }
}

/**
 * Like extractTables, but returns structured {connectionId, schema, sourceName, physicalTable}
 * records with an extraction method/confidence, instead of collapsing to physical-table strings.
 */
export async function extractSourceRefs(
  toolName: string,
  args: unknown,
  options: { fresh?: boolean } = {}
): Promise<SourceRef[]> {
  const tables = await extractTables(toolName, args, options);
  if (tables.length === 0) return [];
  const state = await loadSourceMap(options);
  const argsRecord = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : undefined;
  const connectionId = firstString(argsRecord ?? {}, ["connectionId", "connection_id", "connection", "database"]);
  const method = structuredExtractionMethod(toolName);
  const confidence: "high" | "medium" = BUILT_IN_TABLE_EXTRACTORS.has(toolName) ? "high" : "medium";
  return tables.map((table) => toSourceRef(table, state, method, confidence, connectionId));
}

/**
 * Resolves a flat list of physical table names (e.g. from raw-query regex sniffing,
 * or from historical access_log.tables during backfill) into structured SourceRef records.
 * Callers own the extraction_method/confidence semantics for their use case; this defaults
 * to the raw-query best-effort tier ('query_ref' / 'low').
 * Reverse lookup keys by (connectionId, physicalTable); bare physicalTable only when unique.
 */
export async function resolveSourceRefsForTables(
  tables: string[],
  options: {
    fresh?: boolean;
    extractionMethod?: string;
    confidence?: "high" | "medium" | "low";
    connectionId?: string;
  } = {}
): Promise<SourceRef[]> {
  if (tables.length === 0) return [];
  const state = await loadSourceMap(options);
  const method = options.extractionMethod ?? "query_ref";
  const confidence = options.confidence ?? "low";
  return tables.map((table) => toSourceRef(table, state, method, confidence, options.connectionId));
}

function isSensitiveTable(table: string, prefixes: string[]): boolean {
  const normalized = normalizeRef(table);
  return prefixes.some((prefix) => normalized.startsWith(prefix));
}

/**
 * REQ-0290 — starter-question consumers reuse the same sensitive-table policy
 * as catalog example generation (`catalogExampleSources`).
 */
export async function starterSensitiveTablePrefixes(): Promise<string[]> {
  const runtime = await ensurePolicyRuntime();
  return aclPolicy(runtime.config).sensitiveTablePrefixes;
}

export function isStarterSensitiveTable(table: string, prefixes: readonly string[]): boolean {
  const normalized = normalizeRef(table);
  return prefixes.some((prefix) => normalized.startsWith(prefix));
}

function sensitiveTables(state: SourceMapState, prefixes: string[]): string[] {
  return [...new Set([...state.forward.values()].map((entry) => entry.physicalTable).filter((table) => isSensitiveTable(table, prefixes)))];
}

function enabledSourceKey(connectionId: string, physicalTable: string): string {
  return `${normalizeRef(connectionId)}\0${normalizeRef(physicalTable)}`;
}

/** Enabled non-ops sources pinned into the policy snapshot. Hot path must not re-read ktx.yaml. */
function computeEnabledSourceKeys(
  state: SourceMapState,
  enabledByConnection: Map<string, Set<string>>
): string[] {
  if (state.compileError) return [];
  const keys: string[] = [];
  for (const entry of state.forward.values()) {
    if (isOpsEvidenceConnection(entry.connectionId)) continue;
    if (!isInEnabledTableRange(entry, enabledByConnection)) continue;
    keys.push(enabledSourceKey(entry.connectionId, entry.physicalTable));
  }
  return uniqueSorted(keys);
}

export interface EffectiveSource {
  connectionId: string;
  schema: string;
  sourceName: string;
  table: string;
}

/** Spec 98 §5.1 / Spec 99 §4 — (tool, canonicalSourceKey, rowGrant). */
export interface EffectiveCapability {
  tool: string;
  connectionId: string;
  schema: string;
  sourceName: string;
  physicalTable: string;
  rowGrant: RowGrant;
}

/**
 * REQ-0377 — one explicit `(role, data_query_compile, concrete source)` binding.
 * Only populated from a formal Role that lists the canonical tool and concrete
 * explicit selectors (never from legacy allow blocks or wildcard expansion).
 */
export interface CompileGrantBinding {
  roleId: string;
  connectionId: string;
  schema: string;
  sourceName: string;
  physicalTable: string;
  rowGrant: RowGrant;
}

export interface EffectivePermissions {
  roleIds: string[];
  tools: string[];
  tables: string[];
  connections: string[];
  sources: EffectiveSource[];
  /** Spec 98 §5 EffectiveDataCapabilities — union of per-Role tuples, never a cartesian of unions. */
  capabilities: EffectiveCapability[];
  /**
   * REQ-0377 — explicit compile bindings per (role, concrete source). Discovery
   * and direct calls both check this tuple list; wildcard/legacy never fills it.
   */
  compileBindings?: CompileGrantBinding[];
  /** Spec 98 §5.1 EffectiveMetaTools */
  metaTools: string[];
  /**
   * L25-16 — 控制面工具授予集合（`role.allow.ops[].tools` 的并集）。
   *
   * 与数据面 `tools` **完全独立**：出现在这里不代表有数据面能力，反之亦然。
   * 旧式 `user.allow` 直配的用户恒为空集（Spec §3.2.2 规则 3）。
   */
  opsTools: string[];
  /**
   * L25-16 — 控制面 grant 全集（多角色并集）。
   *
   * 逐对象授权判定（Spec §3.2.2 规则 4）需要 grant 的**完整**三元组
   * （工具 / 域 / 连接），`opsTools` 只有工具名，不够用。
   */
  opsGrants: OpsGrant[];
  /** Per-role Meta grants, retained so Skill audience and channel grants cannot be stitched across Roles. */
  roleMetaTools?: Record<string, string[]>;
  /** Per-channel discovery projection from the same role as the data grant. */
  catalogAccess?: {sources: Record<string, number>; connections: string[]};
  capabilityDigest: string;
  sourceMapVersion: string;
  snapshotHash: string;
  rolesJson: unknown;
  resolvedJson: unknown;
  legacyAllow: boolean;
  /**
   * Spec 100 — AgentConstraints per source (connectionId\\0sourceName → AND preds).
   * Missing / empty ⇒ Constraints≡TRUE for all sources (AC-P1 behavior).
   */
  agentConstraintsBySource?: Record<string, ResolvedRowPolicyPredicate[]>;
  /**
   * Spec 100 — FinalRows per source after EffectiveRowGrant AND Constraints (DNF pruned).
   * Hot path / explain use this; capability.rowGrant remains EffectiveRowGrant (OR).
   */
  finalRowsBySource?: Record<string, RowGrant>;
  /**
   * REQ-0376 — bounded, generation-local authorization summary precomputed at
   * policy compile time for `self_identity_get`. Pure projection of the fields
   * above; never an authorization input and never part of `snapshotHash`.
   */
  selfIdentityScope?: SelfIdentityScopeSummary;
}

export type SelfIdentityQueryAccess = "allowed" | "denied" | "unknown";
export type SelfIdentityRowScope = "restricted" | "unrestricted" | "unknown";
export type SelfIdentityScopeState = "complete" | "partial" | "unavailable" | "not_granted";

export interface SelfIdentityScopeSource {
  connection: string;
  source: string;
  query_access: SelfIdentityQueryAccess;
  row_scope: SelfIdentityRowScope;
}

export interface SelfIdentityScopeSummary {
  scopeState: SelfIdentityScopeState;
  sources: SelfIdentityScopeSource[];
}

const SELF_IDENTITY_SCOPE_MAX_VISIBLE = 10;
const SELF_IDENTITY_QUERY_TOOLS = new Set(["lucy_query", "data_query_run"]);

function compareUnicodeCodePoints(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftPoint = left[index].codePointAt(0) ?? 0;
    const rightPoint = right[index].codePointAt(0) ?? 0;
    if (leftPoint !== rightPoint) return leftPoint - rightPoint;
  }
  return left.length - right.length;
}

/**
 * REQ-0376 C 批 — compile-time bounded source summary for self identity.
 *
 * Pure function of the already-compiled EffectivePermissions fields:
 * - no discovery grant (lucy_catalog / kx_catalog / data_catalog_list; connection_list alone does not count)
 *   → `not_granted` with an empty list;
 * - candidates are the complete (connectionId, schema, sourceName, table) quadruples visible in
 *   `capabilities`, filtered by the granted catalog channel mask and sorted by Unicode code point;
 * - a display key (connectionId, sourceName) matching multiple quadruples is omitted as ambiguous
 *   and marked `partial`;
 * - at most 10 entries are retained (11th candidate marks truncation/`partial`).
 */
export function computeSelfIdentityScope(
  input: Omit<EffectivePermissions, "snapshotHash">
): SelfIdentityScopeSummary {
  const metaTools = Array.isArray(input.metaTools) ? input.metaTools : undefined;
  if (!metaTools || !Array.isArray(input.capabilities) || !Array.isArray(input.tools)) {
    return { scopeState: "unavailable", sources: [] };
  }
  // Discovery requires an explicit source-discovery tool grant; `connection_list`
  // alone is not enough (and `toolGrantMatches` would treat it as legacy grant
  // for canonical data_catalog_list).
  const grantsCanonicalCatalog = metaTools.includes("data_catalog_list");
  const grantsLucyCatalog = metaTools.includes("lucy_catalog") || grantsCanonicalCatalog;
  const grantsKxCatalog = metaTools.includes("kx_catalog") || grantsCanonicalCatalog;
  if (!grantsLucyCatalog && !grantsKxCatalog) return { scopeState: "not_granted", sources: [] };

  let grantedMask = 0;
  if (grantsLucyCatalog) grantedMask |= 1;
  if (grantsKxCatalog) grantedMask |= 2;

  interface QuadCandidate {
    connectionId: string;
    schema: string;
    sourceName: string;
    table: string;
    capabilities: EffectiveCapability[];
  }
  const quadruples = new Map<string, QuadCandidate>();
  for (const capability of input.capabilities) {
    if (
      !capability
      || typeof capability.connectionId !== "string"
      || typeof capability.schema !== "string"
      || typeof capability.sourceName !== "string"
      || typeof capability.physicalTable !== "string"
    ) {
      return { scopeState: "unavailable", sources: [] };
    }
    const key = JSON.stringify([
      capability.connectionId,
      capability.schema,
      capability.sourceName,
      capability.physicalTable
    ]);
    let entry = quadruples.get(key);
    if (!entry) {
      entry = {
        connectionId: capability.connectionId,
        schema: capability.schema,
        sourceName: capability.sourceName,
        table: capability.physicalTable,
        capabilities: []
      };
      quadruples.set(key, entry);
    }
    entry.capabilities.push(capability);
  }

  const access = input.catalogAccess;
  const visible: QuadCandidate[] = [];
  for (const candidate of quadruples.values()) {
    if (grantedMask === 0) continue;
    if (access) {
      const mask = access.sources?.[
        JSON.stringify([candidate.connectionId, candidate.schema, candidate.sourceName, candidate.table])
      ] ?? 0;
      if ((mask & grantedMask) === 0) continue;
    }
    visible.push(candidate);
  }
  if (visible.length === 0) return { scopeState: "complete", sources: [] };

  visible.sort((a, b) =>
    compareUnicodeCodePoints(a.connectionId, b.connectionId)
    || compareUnicodeCodePoints(a.schema, b.schema)
    || compareUnicodeCodePoints(a.sourceName, b.sourceName)
    || compareUnicodeCodePoints(a.table, b.table)
  );

  const displayCounts = new Map<string, number>();
  for (const candidate of visible) {
    const displayKey = JSON.stringify([candidate.connectionId, candidate.sourceName]);
    displayCounts.set(displayKey, (displayCounts.get(displayKey) ?? 0) + 1);
  }
  const unambiguous = visible.filter((candidate) =>
    (displayCounts.get(JSON.stringify([candidate.connectionId, candidate.sourceName])) ?? 0) === 1
  );
  const ambiguousOmitted = unambiguous.length !== visible.length;
  const truncated = unambiguous.length > SELF_IDENTITY_SCOPE_MAX_VISIBLE;
  const partial = ambiguousOmitted || truncated;

  const legacyTools = input.legacyAllow ? input.tools : [];
  const legacyWildcardTables = input.legacyAllow === true
    && Array.isArray(input.tables)
    && input.tables.includes("*");
  const legacyHasQueryRight = legacyTools.includes("*")
    || legacyTools.includes("lucy_query")
    || legacyTools.includes("data_query_run");

  const sources: SelfIdentityScopeSource[] = [];
  for (const candidate of unambiguous.slice(0, SELF_IDENTITY_SCOPE_MAX_VISIBLE)) {
    const queryCapabilities = candidate.capabilities.filter((capability) =>
      SELF_IDENTITY_QUERY_TOOLS.has(capability.tool)
    );
    let queryAccess: SelfIdentityQueryAccess;
    if (queryCapabilities.length > 0) queryAccess = "allowed";
    else if (legacyWildcardTables && legacyHasQueryRight) queryAccess = "allowed";
    else queryAccess = "denied";

    let rowScope: SelfIdentityRowScope = "unknown";
    if (queryAccess === "allowed") {
      const finalGrant = input.finalRowsBySource?.[
        constraintsSourceKey(candidate.connectionId, candidate.sourceName)
      ];
      if (finalGrant) {
        rowScope = rowGrantIsAll(finalGrant) ? "unrestricted" : "restricted";
      } else {
        const grants = (queryCapabilities.length > 0 ? queryCapabilities : candidate.capabilities)
          .map((capability) => capability.rowGrant);
        if (grants.length > 0) {
          rowScope = grants.every((grant) => rowGrantIsAll(grant)) ? "unrestricted" : "restricted";
        }
      }
    }
    sources.push({
      connection: candidate.connectionId,
      source: candidate.sourceName,
      query_access: queryAccess,
      row_scope: rowScope
    });
  }
  return { scopeState: partial ? "partial" : "complete", sources };
}

// Spec 177 — structured role-compile diagnostic. The spec locks the field
// names: `RoleCompileStep`, `IdentityCompileDiagnostic`, `RoleCompileStatus`,
// and the `stage` enum. The diagnostic lives on the policy-runtime entry for
// every degraded Agent and is written to `access_log.compiler_reason` on a
// request-level denial; the outward MCP error text is unchanged.
export type RoleCompileStatus = "compiled" | "failed" | "not_run";
export type RoleCompileStage =
  | "selector_match"
  | "role_declaration"
  | "tool_classification"
  | "source_scope"
  | "row_grant"
  | "other";

export interface RoleCompileStep {
  roleId: string;
  ordinal: number;
  status: RoleCompileStatus;
  code?: string;
  stage?: RoleCompileStage;
  selectorIndex?: number;
  connectionId?: string;
  schema?: string;
  names?: string[];
  matchCount?: number;
  unmatchedNames?: string[];
}

export interface IdentityCompileDiagnostic {
  declaredRoleIds: string[];
  steps: RoleCompileStep[];
  failedRoleId?: string;
  contentRoot: string;
  contentRootSource: string;
  sourceMapVersion: string;
  sourceMapConnectionIds?: string[];
}

/** Spec 177 — admin/audit JSON for `access_log.compiler_reason`. Not an MCP client body. */
export function formatIdentityCompilerReason(diagnostic: IdentityCompileDiagnostic | undefined): string | undefined {
  if (!diagnostic) return undefined;
  try {
    const json = JSON.stringify(diagnostic);
    if (json.length <= 16_000) return json;
    return JSON.stringify({
      truncated: true,
      failedRoleId: diagnostic.failedRoleId,
      sample: json.slice(0, 16_000)
    });
  } catch {
    return JSON.stringify({ truncated: true, reason: "non_serializable" });
  }
}

export type RoleResolutionResult = {
  ok: true;
  permissions: EffectivePermissions;
  /** Spec 177 — diagnostic is always populated, success or failure. */
  diagnostic: IdentityCompileDiagnostic;
} | {
  ok: false;
  reason: string;
  diagnostic: IdentityCompileDiagnostic;
  failedRoleId?: string;
  /** REQ-0172 SC-02 — exact count + limit on `final_rows_limit_exceeded`; never predicate values. */
  detail?: Record<string, unknown>;
};

function allowedConnections(user: AccessConfig["users"][number]): string[] {
  const allow = user.allow as { connections?: string[] } | undefined;
  return configList(allow?.connections, [], { normalize: true });
}

function isWildcardList(value: string[] | undefined): boolean {
  return Array.isArray(value) && value.includes("*");
}

function stableJson(value: unknown): string {
  // Lucy v0.25 — one canonicalization for every digest in the system.
  return canonicalStableJson(value);
}

function makePermissions(input: Omit<EffectivePermissions, "snapshotHash">): EffectivePermissions {
  const hashInput = {
    roleIds: input.roleIds,
    tools: input.tools,
    tables: input.tables,
    connections: input.connections,
    sources: input.sources,
    capabilities: input.capabilities,
    sourceMapVersion: input.sourceMapVersion,
    rolesJson: input.rolesJson,
    resolvedJson: input.resolvedJson,
    legacyAllow: input.legacyAllow,
    roleMetaTools: input.roleMetaTools ?? null,
    agentConstraintsBySource: input.agentConstraintsBySource ?? null,
    finalRowsBySource: input.finalRowsBySource ?? null,
    compileBindings: input.compileBindings ?? [],
    // L25-16 — 控制面授予参与快照摘要：授予变化必须让快照失效。
    opsTools: input.opsTools ?? [],
    opsGrants: input.opsGrants ?? []
  };
  return {
    ...input,
    selfIdentityScope: computeSelfIdentityScope(input),
    snapshotHash: createHash("sha256").update(stableJson(hashInput)).digest("hex")
  };
}

function roleToolsTouchTables(tools: string[], policy: AclPolicy): boolean {
  return tools.some((tool) => policy.tableTouchingTools.has(tool));
}

export interface SelectorShape {
  connection?: string;
  schema?: string;
  prefix?: string;
  names?: string[];
  row_access?: string;
  row_policy?: unknown;
}

/**
 * REQ-0172 SC-01 — compile a selector's match predicates ONCE.
 *
 * A `names` selector previously re-normalized its whole name list for every
 * candidate source-map entry (`selectorMatches` ran `names.map(normalizeRef)`
 * per call → O(entries × names)). The hoisted matcher normalizes connection /
 * schema / prefix / names exactly once per selector and compares via a `Set`.
 *
 * Semantics are bit-for-bit unchanged: source-map entries store
 * `connectionId` / `schema` / `sourceName` / `physicalTable` already
 * normalized by the same `normalizeRef`, so the per-entry side needs no
 * work — SQL Server case-insensitive and mixed-case matching, and the
 * sourceName-or-physicalTable alias rule, keep their existing behavior.
 */
function compileSelectorMatcher(
  selector: SelectorShape
): (entry: SourceMapEntry) => boolean {
  const connection = selector.connection ? normalizeRef(selector.connection) : undefined;
  const schema = selector.schema ? normalizeRef(selector.schema) : undefined;
  // The same branch order as the legacy `selectorMatches`: when a malformed
  // selector carries both `prefix` and `names`, prefix wins — exactly as before.
  const prefix = selector.prefix ? normalizeRef(selector.prefix) : undefined;
  const names = Array.isArray(selector.names) ? new Set(selector.names.map(normalizeRef)) : undefined;
  return (entry) => {
    if (connection && !connectionIdsEquivalent(connection, entry.connectionId)) return false;
    if (schema && entry.schema !== schema) return false;
    if (prefix) return entry.sourceName.startsWith(prefix);
    if (names) return names.has(entry.sourceName) || names.has(entry.physicalTable);
    return false;
  };
}

function sourcesForTables(tables: string[], state: SourceMapState): EffectiveSource[] {
  const allowed = new Set(tables.map(normalizeRef));
  return [...state.forward.values()]
    .filter((entry) => allowed.has(entry.physicalTable))
    .map((entry) => ({
      connectionId: entry.connectionId,
      schema: entry.schema,
      sourceName: entry.sourceName,
      table: entry.physicalTable
    }))
    .sort((a, b) => a.sourceName.localeCompare(b.sourceName) || a.connectionId.localeCompare(b.connectionId));
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.map(normalizeRef).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

// ─── Capability algebra (Spec 98 §5) ─────────────────────────────────────────

/** Membership key for the gate: capability identity is (tool, connectionId, physicalTable). */
function capabilityIndexKey(tool: string, connectionId: string, physicalTable: string): string {
  return `${tool}\0${connectionId}\0${physicalTable}`;
}

function sourceIndexKey(connectionId: string, physicalTable: string): string {
  return `${connectionId}\0${physicalTable}`;
}

function grantDigestToken(grant: RowGrant): string {
  return grant.kind === "all" ? "TRUE" : grant.digest;
}

type CapabilityProjectionRole = {
  dataPlaneTools: string[];
  sources: EffectiveSource[];
  sourceGrants: Map<string, RowGrant>;
};

/**
 * REQ-0172 Day-0 / Batch-0 — project one compiled Role into source-grain refs
 * WITHOUT allocating the Tools×Sources `EffectiveCapability[]`.
 *
 * Must match the survivor set / order that
 * `dedupeCapabilities(buildCapabilities(...))` would feed the preview grant
 * index after the first tool's canonical walk:
 *   - zero DataPlane tools → no data grants (Meta／ops-only Roles stay empty);
 *   - fold by (connectionId, physicalTable): first identity wins, OR grants;
 *   - sort by `canonicalSourceKeyDisplay` (same secondary key as dedupe).
 */
function capabilitySourceRefsFromRole(role: CapabilityProjectionRole): CapabilitySourceRef[] {
  if (role.dataPlaneTools.length === 0) return [];
  type Acc = {
    connectionId: string;
    sourceName: string;
    schema: string;
    physicalTable: string;
    rowGrant: RowGrant;
  };
  const byPhysical = new Map<string, Acc>();
  for (const source of role.sources) {
    const physicalKey = sourceIndexKey(source.connectionId, source.table);
    const grant = role.sourceGrants.get(physicalKey) ?? { kind: "all" };
    const existing = byPhysical.get(physicalKey);
    if (!existing) {
      byPhysical.set(physicalKey, {
        connectionId: source.connectionId,
        sourceName: source.sourceName,
        schema: source.schema,
        physicalTable: source.table,
        rowGrant: grant
      });
      continue;
    }
    existing.rowGrant = mergeRowGrants(existing.rowGrant, grant);
  }
  return [...byPhysical.values()].sort((a, b) =>
    canonicalSourceKeyDisplay(a).localeCompare(canonicalSourceKeyDisplay(b))
  );
}

/**
 * Project a Role Set into one `CapabilitySourceRef` per FinalRows source key,
 * preserving:
 *   buildCapabilities → dedupeCapabilities (tool＋physical identity, OR grant)
 *   → tool／canonical sort → first survivor per (connection, sourceName).
 *
 * Avoids retaining the full `EffectiveCapability[]` for preview Agent resolution.
 * Intermediate merge is still keyed by (tool, physical) so alias collapse stays
 * identical to the runtime path (Codex B-01／B-02／B-03).
 */
function mergeCapabilitySourceRefs(roles: CapabilityProjectionRole[]): CapabilitySourceRef[] {
  type Acc = {
    tool: string;
    connectionId: string;
    sourceName: string;
    schema: string;
    physicalTable: string;
    rowGrant: RowGrant;
  };
  const merged = new Map<string, Acc>();
  for (const role of roles) {
    if (role.dataPlaneTools.length === 0) continue;
    for (const tool of role.dataPlaneTools) {
      for (const source of role.sources) {
        const grant = role.sourceGrants.get(sourceIndexKey(source.connectionId, source.table)) ?? { kind: "all" };
        const key = capabilityIndexKey(tool, source.connectionId, source.table);
        const existing = merged.get(key);
        if (!existing) {
          merged.set(key, {
            tool,
            connectionId: source.connectionId,
            sourceName: source.sourceName,
            schema: source.schema,
            physicalTable: source.table,
            rowGrant: grant
          });
          continue;
        }
        existing.rowGrant = mergeRowGrants(existing.rowGrant, grant);
      }
    }
  }
  const sorted = [...merged.values()].sort(
    (a, b) =>
      a.tool.localeCompare(b.tool) ||
      canonicalSourceKeyDisplay(a).localeCompare(canonicalSourceKeyDisplay(b))
  );
  // SC-14: one source keeps the union of every tool/role grant. Taking the
  // first tool after sort would drop a later tool that only one role holds.
  const bySource = new Map<string, CapabilitySourceRef>();
  for (const item of sorted) {
    const sourceKey = constraintsSourceKey(item.connectionId, item.sourceName);
    const existing = bySource.get(sourceKey);
    if (!existing) {
      bySource.set(sourceKey, {
        connectionId: item.connectionId,
        sourceName: item.sourceName,
        schema: item.schema,
        physicalTable: item.physicalTable,
        rowGrant: item.rowGrant
      });
      continue;
    }
    existing.rowGrant = mergeRowGrants(existing.rowGrant, item.rowGrant);
  }
  return [...bySource.values()];
}

/** RoleCapabilities(r) = (r.allow.tools ∩ DataPlane) \ AbsoluteDeny × SourcesGrantedBy(r). */
function buildCapabilities(
  dataPlaneTools: string[],
  sources: EffectiveSource[],
  sourceGrants?: Map<string, RowGrant>
): EffectiveCapability[] {
  const capabilities: EffectiveCapability[] = [];
  for (const tool of dataPlaneTools) {
    for (const source of sources) {
      const key = sourceIndexKey(source.connectionId, source.table);
      capabilities.push({
        tool,
        connectionId: source.connectionId,
        schema: source.schema,
        sourceName: source.sourceName,
        physicalTable: source.table,
        rowGrant: sourceGrants?.get(key) ?? { kind: "all" }
      });
    }
  }
  return capabilities;
}

/** Union capabilities across Roles; same (tool, source) merges rowGrant with OR. */
function dedupeCapabilities(capabilities: EffectiveCapability[]): EffectiveCapability[] {
  const merged = new Map<string, EffectiveCapability>();
  for (const capability of capabilities) {
    const key = capabilityIndexKey(capability.tool, capability.connectionId, capability.physicalTable);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, capability);
      continue;
    }
    merged.set(key, {
      ...existing,
      rowGrant: mergeRowGrants(existing.rowGrant, capability.rowGrant)
    });
  }
  return [...merged.values()].sort((a, b) =>
    a.tool.localeCompare(b.tool) || canonicalSourceKeyDisplay(a).localeCompare(canonicalSourceKeyDisplay(b))
  );
}

/** Classic build→dedupe→source-first oracle for Batch-0 projection tests. */
function classicMergedCapabilitySourceRefs(roles: CapabilityProjectionRole[]): CapabilitySourceRef[] {
  const capabilities = dedupeCapabilities(
    roles.flatMap((role) => buildCapabilities(role.dataPlaneTools, role.sources, role.sourceGrants))
  );
  const bySource = new Map<string, CapabilitySourceRef>();
  for (const capability of capabilities) {
    const sourceKey = constraintsSourceKey(capability.connectionId, capability.sourceName);
    const existing = bySource.get(sourceKey);
    if (!existing) {
      bySource.set(sourceKey, {
        connectionId: capability.connectionId,
        sourceName: capability.sourceName,
        schema: capability.schema,
        physicalTable: capability.physicalTable,
        rowGrant: capability.rowGrant
      });
      continue;
    }
    existing.rowGrant = mergeRowGrants(existing.rowGrant, capability.rowGrant);
  }
  return [...bySource.values()];
}

export function capabilitySourceRefsFromRoleForTests(role: CapabilityProjectionRole): CapabilitySourceRef[] {
  return capabilitySourceRefsFromRole(role);
}

export function mergeCapabilitySourceRefsForTests(roles: CapabilityProjectionRole[]): CapabilitySourceRef[] {
  return mergeCapabilitySourceRefs(roles);
}

export function classicMergedCapabilitySourceRefsForTests(
  roles: CapabilityProjectionRole[]
): CapabilitySourceRef[] {
  return classicMergedCapabilitySourceRefs(roles);
}

/**
 * Digest of a capability set.
 *
 * Exported so every Admin read surface (P1-2 授权摘要, P1-3 访问关系图) derives
 * the SAME digest from the SAME capabilities — the reconciliation contract
 * ("同源") is only true if the algorithm is literally one implementation.
 */
export function capabilityDigest(capabilities: EffectiveCapability[]): string {
  return createHash("sha256")
    .update(
      capabilities
        .map((capability) =>
          `${capability.tool}|${canonicalSourceKeyDisplay(capability)}|${grantDigestToken(capability.rowGrant)}`
        )
        .join("\n")
    )
    .digest("hex")
    .slice(0, 16);
}

function sourcesFromCapabilities(capabilities: EffectiveCapability[]): EffectiveSource[] {
  return [...new Map(capabilities.map((capability) => [
    `${capability.connectionId}:${capability.sourceName}`,
    {
      connectionId: capability.connectionId,
      schema: capability.schema,
      sourceName: capability.sourceName,
      table: capability.physicalTable
    }
  ])).values()].sort((a, b) => a.sourceName.localeCompare(b.sourceName) || a.connectionId.localeCompare(b.connectionId));
}

function classifyGrantedTools(tools: string[], policy: AclPolicy): { dataPlane: string[]; meta: string[]; denied: string[] } {
  const dataPlane: string[] = [];
  const meta: string[] = [];
  const denied: string[] = [];
  for (const tool of tools) {
    if (policy.denyTools.has(tool) || absoluteDenyOrUnclassifiedReason(tool)) {
      denied.push(tool);
      continue;
    }
    if (DATA_PLANE_TOOL_SET.has(tool)) dataPlane.push(tool);
    else if (META_TOOL_SET.has(tool)) meta.push(tool);
  }
  return { dataPlane, meta, denied };
}

// ─── Permission model version (Spec 98 §7 / ADR-AC-04) ──────────────────────

export type PermissionModelVersionResult =
  | { ok: true; version: PermissionModelVersion; assumed: boolean }
  | { ok: false; reason: string };

/**
 * Spec 98 §7 — a missing field is read as `1` for the migration window so
 * pre-AC-P0 `access.yaml` keeps resolving; `assumed` marks that soft path.
 * Admin writes always persist the field explicitly (WP-I4 migration).
 */
export function normalizePermissionModelVersion(
  role: { permission_model_version?: unknown } | undefined
): PermissionModelVersionResult {
  const raw = role?.permission_model_version;
  if (raw === undefined || raw === null) return { ok: true, version: 1, assumed: true };
  if (raw === 1 || raw === 2) return { ok: true, version: raw, assumed: false };
  return { ok: false, reason: "invalid_permission_model_version" };
}

/** Spec 98 §7 / Spec 99 §3 / §7 — selector legality for a given generation; undefined when legal. */
function selectorVersionFailure(version: PermissionModelVersion, selector: SelectorShape): string | undefined {
  const rowAccess = typeof selector.row_access === "string" ? normalizeRef(selector.row_access) : undefined;
  if (rowAccess !== undefined && rowAccess !== "all" && rowAccess !== "scoped") return "invalid_row_access";
  if (rowAccess !== "scoped" && selector.row_policy !== undefined) return "row_policy_on_all_forbidden";
  // Spec 99 §7 — generation 1 has no scoped / row_policy surface.
  if (version === 1) {
    if (rowAccess === "scoped" || selector.row_policy !== undefined) return "v1_scoped_forbidden";
    return undefined;
  }
  if (selector.prefix !== undefined) return "v2_prefix_forbidden";
  if (rowAccess === undefined) return "v2_row_access_required";
  return undefined;
}

/**
 * Admin hook (WP-I4): concrete sourceNames a selector currently matches.
 * Used to expand a v1 `prefix` selector into explicit `names` on save.
 */
export async function expandSelectorSourceNames(
  selector: SelectorShape,
  options: { fresh?: boolean } = {}
): Promise<string[]> {
  const state = await loadSourceMap({ fresh: options.fresh ?? true });
  const matches = compileSelectorMatcher(selector);
  return uniqueSorted(
    [...state.forward.values()]
      .filter((entry) => matches(entry))
      .map((entry) => entry.sourceName)
  );
}

interface CompiledRole {
  roleId: string;
  dataPlaneTools: string[];
  metaTools: string[];
  deniedTools: string[];
  /** L25-16 — 该角色通过 `allow.ops` 授予的控制面工具。 */
  opsTools: string[];
  /** L25-16 — 该角色的控制面 grant 全集（逐对象授权判定需要完整三元组）。 */
  opsGrants: OpsGrant[];
  /** REQ-0377 — explicit compile bindings for this Role (empty unless granted). */
  compileBindings: CompileGrantBinding[];
  sources: EffectiveSource[];
  /** Per (connectionId, physicalTable) row grant for this Role. */
  sourceGrants: Map<string, RowGrant>;
  declaredConnections: string[];
  hasSelectors: boolean;
}

type CompiledRoleResult =
  | { ok: true; role: CompiledRole; selectorTraces: RoleCompileStep[] }
  | { ok: false; reason: string; failureSteps?: readonly RoleCompileStep[] };

/**
 * REQ-0172 SC-01 — project one matched source's AND grant out of a
 * multi-source scoped grant. Bound arms are bucketed by canonical
 * (connection, schema, source) at compile time, so this is one key lookup per
 * match instead of a full rescan of `multiScoped.predicates` — and the key
 * choice makes same-named tables under another schema/connection unmixable.
 * A bucket miss means NO predicate was bound for this exact source: fail
 * closed with an empty DNF (zero OR arms → forced_filters empty → deny at the
 * gate), never widening to all rows and never falling back to a
 * sourceName-only scan (which is exactly the old mixing bug). Grants without
 * `bySource` (merged grants and legacy callers) keep the old filter path.
 */
export function scopedGrantForSource(
  multiSourceGrant: Extract<RowGrant, { kind: "scoped" }>,
  source: { connectionId: string; schema: string; sourceName: string }
): RowGrant {
  const bySourceArms = multiSourceGrant.bySourceArms;
  if (bySourceArms) {
    const arms = bySourceArms.get(rowGrantSourceScopeKey(source.connectionId, source.schema, source.sourceName));
    if (arms && arms.length > 0) {
      const flat = arms.flat();
      return {
        kind: "scoped",
        version: multiSourceGrant.version,
        digest: rowGrantArmsDigest(arms),
        predicates: flat,
        orArms: arms
      };
    }
    return {
      kind: "scoped",
      digest: rowGrantDigest([]),
      predicates: [],
      orArms: []
    };
  }
  const bySource = multiSourceGrant.bySource;
  if (bySource) {
    const arm = bySource.get(rowGrantSourceScopeKey(source.connectionId, source.schema, source.sourceName));
    if (arm) {
      return {
        kind: "scoped",
        digest: rowGrantDigest(arm),
        predicates: arm,
        orArms: [arm]
      };
    }
    return {
      kind: "scoped",
      digest: rowGrantDigest([]),
      predicates: [],
      orArms: []
    };
  }
  const predicates = multiSourceGrant.predicates.filter(
    (predicate) => normalizeRef(predicate.sourceName) === normalizeRef(source.sourceName)
  );
  return {
    kind: "scoped",
    digest: rowGrantDigest(predicates),
    predicates,
    orArms: [predicates]
  };
}

export async function loadEnabledTablesByConnection(): Promise<Map<string, Set<string>>> {
  countEntryPerf("enabledTableReads");
  const root = await resolveProjectRoot();
  const connections = await readUnifiedConnections(root);
  const map = new Map<string, Set<string>>();
  for (const conn of connections) {
    map.set(
      normalizeRef(conn.id),
      new Set((conn.enabledTables ?? []).map((table) => normalizeRef(table)).filter(Boolean))
    );
  }
  return map;
}

/**
 * lucy_admin (legacy) / system_catalog_explorer (canonical) follows every
 * configured connection, including ones added later (see `isCatalogExplorerRoleId`).
 */

/**
 * Spec 149 §6 / REQ-0262 — the telemetry connection (`lucy-ops` legacy,
 * `platform-telemetry` canonical) only accepts explicit connection grants.
 * `*` and `catalog_bound` never grant it implicitly. Both spellings share one
 * normalized check.
 */
function isOpsEvidenceConnection(connectionId: string): boolean {
  return isTelemetryConnectionId(normalizeRef(connectionId));
}

function declaredConnectionIncludes(declared: readonly string[], connectionId: string): boolean {
  return declared.some((id) => connectionIdsEquivalent(normalizeRef(id), connectionId));
}

/**
 * Spec 149 §6 / §8 — 运维问数连接的就绪门。
 *
 * 返回 `undefined` 表示放行；否则返回拒绝原因码：
 * - `conflict` → `OPS_EVIDENCE_CONNECTION_CONFLICT`
 * - 其它非 `current` → `OPS_EVIDENCE_RUNTIME_NOT_READY`
 *
 * 动态 import：`ops-evidence/readiness` 依赖 `project.js`，静态引入会形成
 * 模块初始化环。
 */
async function opsEvidenceReadinessDenial(): Promise<string | undefined> {
  const { readOpsEvidenceReadiness } = await import("../ops-evidence/readiness.js");
  const state = await readOpsEvidenceReadiness();
  if (state.readiness === "conflict") return OPS_EVIDENCE_CONNECTION_CONFLICT;
  if (state.readiness !== "current") return OPS_EVIDENCE_RUNTIME_NOT_READY;
  return undefined;
}

function resolveCatalogConnections(
  roleId: string,
  declaredConnections: string[],
  enabledByConnection: Map<string, Set<string>>
): { ok: true; connections: string[] } | { ok: false; reason: string } {
  const wildcard = declaredConnections.includes("*");
  if (wildcard && !isCatalogExplorerRoleId(roleId)) {
    return { ok: false, reason: `role_resolution_failed:${roleId}:catalog_bound_wildcard_forbidden` };
  }
  if (isCatalogExplorerRoleId(roleId)) {
    // Spec 149 §6 — `lucy-ops` 不随通配生效：运维问数连接只认显式列出的 Role。
    return {
      ok: true,
      connections: [...enabledByConnection.keys()].filter((id) => !isOpsEvidenceConnection(id))
    };
  }
  return { ok: true, connections: declaredConnections };
}

/**
 * Spec 182 — shared enabled-table-range membership check. Used by both the
 * `catalog_bound` path and the plain `tableSelectors` path so the two cannot
 * drift. A missing connection entry, an empty `enabled_tables` array, and an
 * absent ktx.yaml connection all collapse to "not in range" — never "all
 * sources on that connection".
 */
function isInEnabledTableRange(
  entry: Pick<SourceMapEntry, "connectionId" | "physicalTable">,
  enabledByConnection: Map<string, Set<string>>
): boolean {
  const enabled = enabledByConnection.get(entry.connectionId);
  if (!enabled) return false;
  return enabled.has(normalizeRef(entry.physicalTable));
}

function catalogBoundSources(
  declaredConnections: string[],
  state: SourceMapState,
  enabledByConnection: Map<string, Set<string>>
): EffectiveSource[] {
  const matches: EffectiveSource[] = [];
  for (const entry of state.forward.values()) {
    if (!declaredConnectionIncludes(declaredConnections, entry.connectionId)) continue;
    // Spec 149 §6 — `catalog_bound` 不构成对运维问数连接的显式授权。
    if (isOpsEvidenceConnection(entry.connectionId)) continue;
    if (!isInEnabledTableRange(entry, enabledByConnection)) continue;
    matches.push({
      connectionId: entry.connectionId,
      schema: entry.schema,
      sourceName: entry.sourceName,
      table: entry.physicalTable
    });
  }
  return [...new Map(matches.map((source) => [`${source.connectionId}:${source.sourceName}`, source])).values()];
}

/**
 * Lucy v0.25 P1 (L25-14 R1 §5.1) — the template catalog of a configuration.
 *
 * An invalid catalog yields an EMPTY catalog, so every reference fails closed
 * (`row_policy_template_not_found`) instead of silently matching nothing.
 */
function rowPolicyTemplateCatalogOf(config: AccessConfig): RowPolicyTemplateCatalog {
  return validateRowPolicyTemplateCatalog(
    (config as AccessConfigWithTemplates).row_policy_templates
  ).templates;
}

/**
 * Lucy v0.25 P1 (L25-14 R1 §5.1) — expand `row_policy.template` references into the
 * SAME `predicates` list an inline policy uses (P1-D2).
 *
 * Why the expansion happens HERE and not in the config loader:
 *
 *  - The existing compiler (`proxy/row-policy.ts` `parseRowPolicyShape`) accepts a
 *    `row_policy` object with exactly one key: `predicates`. A `row_policy.template`
 *    reference has to be expanded into that list before the parser sees it, otherwise
 *    the role fails closed with `row_policy_invalid_key` and the template never applies.
 *  - **The config object itself is never rewritten.** `accessConfigDigest` is the digest
 *    of the COMMITTED configuration, and `admin/access-config.ts` verifies a rollback by
 *    comparing the runtime digest against the digest of the raw file bytes. If the
 *    config were expanded before it was digested, those two would disagree for every
 *    configuration that uses a template, and a successful rollback would be misreported
 *    as 「回滚未验证」→ the recovery gate would degrade the runtime globally.
 *  - A selector that does NOT reference a template is passed through byte-identically.
 *    An existing configuration therefore keeps its current compile behaviour, including
 *    the reason code it reports for an invalid inline policy.
 */
async function expandTemplateSelectorsForCompile(
  roleId: string,
  selectors: SelectorShape[],
  templates: RowPolicyTemplateCatalog,
  permissionModelVersion: PermissionModelVersion
): Promise<{ ok: true; selectors: SelectorShape[] } | { ok: false; reason: string }> {
  if (!Array.isArray(selectors) || selectors.length === 0) return { ok: true, selectors: [] };
  let changed = false;
  const next: SelectorShape[] = [];
  for (let selectorIndex = 0; selectorIndex < selectors.length; selectorIndex += 1) {
    if (selectorIndex % 16 === 0 && selectorIndex > 0) await yieldToEventLoop();
    const selector = selectors[selectorIndex];
    if (!selector || typeof selector !== "object") {
      next.push(selector);
      continue;
    }
    const shaped = selector as RowPolicyTemplateSelectorShape;
    if (rowPolicyTemplateNameOf(shaped) === undefined) {
      // No template reference: the existing compiler owns this selector unchanged.
      next.push(selector);
      continue;
    }
    const expanded = expandRowPolicyTemplateSelector(shaped, templates, {
      roleId,
      permissionModelVersion
    });
    if (!expanded.ok) {
      // Fail closed: a reference that cannot be resolved never becomes 「全部行」.
      // The concrete issue code is kept so the operator sees WHY it was refused.
      return { ok: false, reason: expanded.issues[0]?.code ?? "row_policy_template_unresolved" };
    }
    if (!expanded.rowPolicy) {
      next.push(selector);
      continue;
    }
    changed = true;
    next.push({ ...shaped, row_policy: expanded.rowPolicy });
  }
  return { ok: true, selectors: changed ? next : selectors };
}

export type RoleCompileMemo = ReturnType<typeof createRoleCompileMemo<CompiledRoleResult>> & {
  /**
   * REQ-0172 Day-0 follow-up — the phase's OWN Schema Manifest read/parse
   * memo, attached ONLY to request-scoped preview memos created with
   * `createPreviewRoleCompileMemo(catalogPhase)`. A memo hit short-circuits
   * before any catalog I/O; on a MISS this steers the fresh reads of EVERY
   * compile through this memo — including callers that never thread an
   * explicit `catalogPhase` (e.g. the strict write path's
   * `resolveRoleForWrite` → `previewRolePermissionsForAdmin` →
   * `resolveEffectivePermissions` semantic validation) — so nothing can
   * populate the memo from the process-global stat/epoch display cache.
   * Seeded / candidate / summary memos never carry it.
   */
  readonly catalogPhase?: RowPolicyCatalogPhase;
};

/**
 * REQ-0172 W2a — a strictly REQUEST-SCOPED role-compile memo for preview phases.
 *
 * One preview phase (a standalone preview, or one strict recompute inside the
 * publish window) creates exactly one memo and drops it when the phase ends:
 * nothing is seeded from the committed policy index and nothing outlives the
 * request — no cross-request TTL and no authority fast path. Within the phase,
 * a role whose compile-input digest matches is compiled at most once and the
 * artifact is reused across tables and across Agents with the same effective
 * role combination; personal constraints, legacy handling and denial stay
 * per-Agent in `resolveEffectivePermissions`.
 *
 * `catalogPhase` (Day-0 follow-up): when the creating phase hands in its own
 * manifest read/parse memo, it rides on the returned object, so ANY compile
 * miss charged to this memo reads through that phase's fresh bytes — no
 * matter which entry point initiated the compile.
 */
export function createPreviewRoleCompileMemo(catalogPhase?: RowPolicyCatalogPhase): RoleCompileMemo {
  const memo = createRoleCompileMemo<CompiledRoleResult>();
  return catalogPhase ? { ...memo, catalogPhase } : memo;
}

/**
 * REQ-0171 T02（Spec §2）— 已提交的按角色不可变索引（`RolePolicyIndex` 第一片）。
 *
 * 角色编译工件（既有 `CompiledRoleResult`）以 `(roleId, inputDigest)` 指纹寻址，随
 * `EffectivePolicySnapshot` 原子提交；后续提交仅在指纹完全命中（归一化角色 ＋ defaults
 * ＋ 引用模板摘要 ＋ 启用表摘要 ＋ 工具分类版本 ＋ sourceMap 版本）时按引用复用，未命中
 * 即按现有路径重编。已验证、无行限制的工件可跨提交复用。有行限制的工件依赖字段清单与目录
 * 能力证明，每趟重新绑定。索引只是
 * 运行时结构：不回写 YAML／快照水合线格式。角色编译去重由本索引承担（SC-02）；
 * `AgentMetaIndex` 驱动唯一角色遍历；兼容提交路径（REQ-0171 T02／N-01）与拆分
 * 准备路径同样只编译角色，主体在请求时按代次组合。快照模式（REQ-0133 Phase A）
 * 保留活跃集预热物化，与其余路径的预热策略不同。
 */
type RolePolicyIndexEntry = Readonly<StoredRoleArtifact<CompiledRoleResult> & {
  reuseAcrossCommits: boolean;
}>;
type RolePolicyIndex = ReadonlyMap<string, RolePolicyIndexEntry>;

const EMPTY_ROLE_POLICY_INDEX: RolePolicyIndex = Object.freeze(
  new Map<string, RolePolicyIndexEntry>()
) as RolePolicyIndex;

/**
 * 冻结一条索引条目及其角色工件（编译期一次性产出，运行期只读）。Map 结构本身靠
 * 「每提交新建、旧图不再持有可变别名」保证不可变；对象与数组字段以 freeze 兜底。
 */
function freezeRolePolicyEntry(entry: StoredRoleArtifact<CompiledRoleResult>): RolePolicyIndexEntry {
  const artifact = entry.artifact;
  if (artifact.ok) {
    const role = artifact.role;
    Object.freeze(role.dataPlaneTools);
    Object.freeze(role.metaTools);
    Object.freeze(role.deniedTools);
    Object.freeze(role.opsTools);
    Object.freeze(role.opsGrants);
    Object.freeze(role.sources);
    Object.freeze(role.declaredConnections);
    Object.freeze(role.sourceGrants);
    for (const grant of role.sourceGrants.values()) {
      if (grant.kind === "scoped") {
        Object.freeze(grant.predicates);
        Object.freeze(grant.orArms);
      }
      Object.freeze(grant);
    }
    Object.freeze(role);
    Object.freeze(artifact.selectorTraces);
  } else if (artifact.failureSteps) {
    Object.freeze(artifact.failureSteps);
  }
  Object.freeze(artifact);
  // Scoped grants also depend on field manifests and server proof. Their
  // changes can leave the source mapping version unchanged.
  const reuseAcrossCommits = artifact.ok &&
    [...artifact.role.sourceGrants.values()].every((grant) => grant.kind === "all");
  return Object.freeze({ ...entry, reuseAcrossCommits });
}

/**
 * 一次编译趟（pass）的种子化角色编译 memo：先查本趟已编译，再读上一已提交索引
 * （仅指纹完全一致才命中），未命中照常编译并记入本趟。提交路径随后用
 * `commitRolePolicyIndex` 合并为新快照的不可变索引；只读路径（Admin 预览）不合并。
 *
 * `options.sameGeneration`：种子即**本代已提交索引**（REQ-0171 T02c.2 请求时路径）——
 * 同代内字段清单／目录能力证明与提交时逐字一致（字段绑定证明按代次钉住），故命中
 * 不再要求 `reuseAcrossCommits`；跨提交种子仍必须全部静默重绑（默认 false）。
 */
function createSeededRoleCompileMemo(seed: RolePolicyIndex, options: { sameGeneration?: boolean } = {}): {
  memo: RoleCompileMemo;
  touched: Map<string, StoredRoleArtifact<CompiledRoleResult>>;
} {
  const touched = new Map<string, StoredRoleArtifact<CompiledRoleResult>>();
  return {
    touched,
    memo: {
      get(roleId, inputDigest) {
        const local = touched.get(roleId);
        if (local && local.inputDigest === inputDigest) return local.artifact;
        const seeded = seed.get(roleId);
        if (seeded && seeded.inputDigest === inputDigest && (options.sameGeneration || seeded.reuseAcrossCommits)) {
          return seeded.artifact;
        }
        return undefined;
      },
      set(roleId, inputDigest, value) {
        touched.set(roleId, { roleId, inputDigest, artifact: value });
      },
      compileCount() {
        return touched.size;
      }
    }
  };
}

/** 合并上一已提交索引与本趟新编工件，裁剪到当前配置角色，产出新的不可变索引。 */
function commitRolePolicyIndex(
  seed: RolePolicyIndex,
  touched: Map<string, StoredRoleArtifact<CompiledRoleResult>>,
  config: AccessConfig
): RolePolicyIndex {
  const merged = new Map<string, RolePolicyIndexEntry>();
  for (const [roleId, entry] of seed) {
    if (config.roles && Object.hasOwn(config.roles, roleId)) merged.set(roleId, entry);
  }
  for (const [roleId, entry] of touched) {
    if (config.roles && Object.hasOwn(config.roles, roleId)) merged.set(roleId, freezeRolePolicyEntry(entry));
  }
  return Object.freeze(merged) as RolePolicyIndex;
}

/**
 * REQ-0171 T02b.1（Spec §2 `AgentMetaIndex` 第一片）— 按 Agent 的每代轻量元数据索引。
 *
 * 事实源是同一代 `config.users`：首个匹配 id 生效（与既有 `users.find` 同语义）；
 * `enabled` 保持「仅 `enabled === false` 为禁用」的既有口径；角色集合沿用
 * `resolveRoleIds` 的归一化结果／错误；旧式 `allow` 读授权与原始 `constraints` 按
 * 引用持有（同一代配置内不会产生陈旧派生别名）。Token 哈希仅按 `UserToken.hash`
 * 的类型形状登记字符串引用，本切片不消费。
 *
 * 索引只是每代配置的运行时结构：不改公开 API、不写 YAML／快照水合线格式；
 * 本索引负责主体遍历与唯一角色收集（REQ-0171 T02／N-01 后两条提交路径一致）。
 */
type AgentMetaRoleSet =
  | Readonly<{ ok: true; roleIds: readonly string[] }>
  | Readonly<{ ok: false; reason: string }>;

type AgentMetaIndexEntry = Readonly<{
  userId: string;
  /** Exact current semantics: disabled iff `enabled === false`. */
  enabled: boolean;
  /** Existing `resolveRoleIds` outcome, computed once at index build. */
  roleSet: AgentMetaRoleSet;
  /** Legacy read grant: raw `user.allow` reference, as configured. */
  allow: AccessConfig["users"][number]["allow"];
  /** Mirrors `hasOwnProperty(user, "constraints")`; `constraints` is the raw value. */
  hasConstraints: boolean;
  constraints: unknown;
  /** Token hash references (type-consulted only); not consumed in this slice. */
  tokenHashes: readonly string[];
  /** 首个匹配 id 的配置记录本体；仍是编译输入（如 `allowedConnections`）的唯一来源。 */
  user: AccessConfig["users"][number];
}>;
type AgentMetaIndex = ReadonlyMap<string, AgentMetaIndexEntry>;

const EMPTY_AGENT_META_INDEX: AgentMetaIndex = Object.freeze(
  new Map<string, AgentMetaIndexEntry>()
) as AgentMetaIndex;

/**
 * REQ-0172 Day-0 memory repair — also exported for the row-policy preview's
 * lean per-Agent FinalRows retention: the preview reuses THIS exact-ordered,
 * identity-independent meta builder + {@link unconstrainedRoleSetKey} so its
 * phase-scoped "same Role Set ⇒ same resolution" sharing follows the very
 * same eligibility rule the committed Admin batch display already proves
 * (enabled AND unconstrained AND resolved non-empty Role Set).
 */
export function buildAgentMeta(user: AccessConfig["users"][number]): AgentMetaIndexEntry {
  const roleSet = resolveRoleIds(user);
  return Object.freeze({
    userId: user.id,
    enabled: user.enabled !== false,
    roleSet: roleSet.ok
      ? Object.freeze({ ok: true as const, roleIds: Object.freeze([...roleSet.roleIds]) })
      : Object.freeze({ ok: false as const, reason: roleSet.reason }),
    allow: user.allow,
    hasConstraints: Object.hasOwn(user, "constraints"),
    constraints: (user as { constraints?: unknown }).constraints,
    tokenHashes: Object.freeze(
      (Array.isArray(user.tokens) ? user.tokens : [])
        .map((token) => (token && typeof token.hash === "string" ? token.hash : undefined))
        .filter((hash): hash is string => typeof hash === "string")
    ),
    user
  });
}

/** 构建属于本次策略提交的索引，保留同一 ID 首次出现的配置。 */
function createAgentMetaIndex(config: AccessConfig): AgentMetaIndex {
  const index = new Map<string, AgentMetaIndexEntry>();
  for (const user of config.users) {
    if (user?.id && !index.has(user.id)) {
      index.set(user.id, buildAgentMeta(user));
    }
  }
  return index;
}

export function unconstrainedRoleSetKey(agent: AgentMetaIndexEntry | undefined): string | undefined {
  const roleSet = agent?.roleSet;
  return agent?.enabled && !agent.hasConstraints && roleSet?.ok && roleSet.roleIds.length > 0
    ? JSON.stringify(roleSet.roleIds) : undefined;
}

type CompileSliceTracker = {
  sessionStartedMs: number;
  sliceStartedMs: number;
  sliceOverrun: boolean;
  maxObservedSliceMs: number;
  yieldCount: number;
};

const compileSlices = new AsyncLocalStorage<CompileSliceTracker>();
let policyRoleCompileInvocationCount = 0;
let policyRoleCompilePhysicalCount = 0;
let policyCompileGeneration = 0;

function closeCompileRoleSlice(): void {
  const tracker = compileSlices.getStore();
  if (!tracker) return;
  const elapsed = performance.now() - tracker.sliceStartedMs;
  tracker.maxObservedSliceMs = Math.max(tracker.maxObservedSliceMs, elapsed);
  if (elapsed > COMPILE_SLICE_MAX_MS) tracker.sliceOverrun = true;
  tracker.sliceStartedMs = performance.now();
}

function resumeCompileRoleSlice(): void {
  const tracker = compileSlices.getStore();
  if (!tracker) return;
  tracker.sliceStartedMs = performance.now();
}

setCompileSliceYieldHook(closeCompileRoleSlice, resumeCompileRoleSlice);

async function touchCompileRoleSlice(): Promise<void> {
  const tracker = compileSlices.getStore();
  if (!tracker) return;
  const elapsed = performance.now() - tracker.sliceStartedMs;
  tracker.maxObservedSliceMs = Math.max(tracker.maxObservedSliceMs, elapsed);
  if (elapsed > COMPILE_SLICE_MAX_MS) tracker.sliceOverrun = true;
  if (await yieldCompileSlice(elapsed)) {
    tracker.sliceStartedMs = performance.now();
    tracker.yieldCount += 1;
  }
}

function createCompileSliceTracker(): CompileSliceTracker {
  return {
    sessionStartedMs: performance.now(),
    sliceStartedMs: performance.now(),
    sliceOverrun: false,
    maxObservedSliceMs: 0,
    yieldCount: 0
  };
}

let lastCompileSliceMaxMs = 0;

export function readLastCompileSliceMaxMs(): number {
  return lastCompileSliceMaxMs;
}

function recordCompileSlices(tracker: CompileSliceTracker, origin: string, evidence: Record<string, unknown> = {}): void {
  const totalCompileMs = performance.now() - tracker.sessionStartedMs;
  const sliceOverrun = tracker.sliceOverrun;
  lastCompileSliceMaxMs = Math.max(lastCompileSliceMaxMs, tracker.maxObservedSliceMs);
  if (tracker.maxObservedSliceMs > 100) {
    console.warn(
      `[acl] policy compile maxSliceMs=${Math.round(tracker.maxObservedSliceMs)} exceeded 100ms origin=${origin}`
    );
  }
  if (!compileDiagnosticDue({ sliceOverrun, totalCompileMs })) return;
  const eventLoopP99Ms = eventLoopDelaySnapshot().p99Ms;
  console.warn(
    `[acl] policy compile diagnostic origin=${origin} compileMs=${Math.round(totalCompileMs)} eventLoopP99Ms=${Math.round(eventLoopP99Ms)} maxSliceMs=${Math.round(tracker.maxObservedSliceMs)}`
  );
  void recordCausalDiagnostic({
    kind: "policy_compile",
    faultDomain: "local_congestion",
    origin,
    outcome: "slice",
    timingsMs: { compileMs: totalCompileMs, eventLoopP99Ms, maxObservedSliceMs: tracker.maxObservedSliceMs, maxSliceMs: tracker.maxObservedSliceMs },
    evidence: { ...evidence, sliceOverrun, yielded: tracker.yieldCount > 0, yieldCount: tracker.yieldCount, maxSliceMs: tracker.maxObservedSliceMs }
  });
}

function referencedTemplateDigestForRole(
  role: NonNullable<AccessConfig["roles"]>[string] | undefined,
  catalog: RowPolicyTemplateCatalog
): string {
  const refs = new Set<string>();
  for (const selector of role?.allow?.tableSelectors ?? []) {
    const templateName = rowPolicyTemplateNameOf(selector as RowPolicyTemplateSelectorShape);
    if (templateName) refs.add(templateName);
  }
  const subset: Record<string, unknown> = {};
  for (const name of [...refs].sort((a, b) => a.localeCompare(b))) {
    if (name in catalog) subset[name] = catalog[name];
  }
  return createHash("sha256").update(stableJson(subset)).digest("hex");
}

export function computeRoleCompileInputDigest(input: {
  roleId: string;
  role: NonNullable<AccessConfig["roles"]>[string] | undefined;
  defaults: AccessConfig["defaults"];
  templatesDigest: string;
  enabledTablesDigest: string;
  toolClassificationVersion: string;
  sourceMapVersion: string;
}): string {
  return createHash("sha256")
    .update(stableJson({
      roleId: input.roleId,
      role: input.role ?? null,
      defaults: input.defaults ?? null,
      referencedTemplates: input.templatesDigest,
      enabledTablesDigest: input.enabledTablesDigest,
      toolClassificationVersion: input.toolClassificationVersion,
      sourceMapVersion: input.sourceMapVersion
    }))
    .digest("hex");
}

export function buildPolicyCompileDependencyFingerprint(input: {
  config: AccessConfig;
  sourceMapVersion: string;
  enabledTablesDigest: string;
  templatesDigest: string;
}): DependencyFingerprint {
  return {
    defaultsDigest: createHash("sha256").update(stableJson(input.config.defaults ?? null)).digest("hex"),
    referencedTemplateDigest: input.templatesDigest,
    catalogEnabledTablesDigest: input.enabledTablesDigest,
    toolClassificationVersion: TOOL_CLASSIFICATION_VERSION,
    sharedInputDigest: createHash("sha256")
      .update(`${input.sourceMapVersion}||${input.enabledTablesDigest}||${TOOL_CLASSIFICATION_VERSION}`)
      .digest("hex"),
    globalPermissionGeneration: getPermissionGeneration()
  };
}

function templatesDigestForConfig(config: AccessConfig): string {
  const catalog = rowPolicyTemplateCatalogOf(config);
  return createHash("sha256").update(stableJson(catalog)).digest("hex");
}

function estimateCandidateRoleMemory(artifacts: StoredRoleArtifact<CompiledRoleResult>[]): CandidateMemoryEstimate {
  let capabilityEntries = 0;
  let indexBytes = 0;
  let bufferBytes = 0;
  for (const record of artifacts) {
    if (!record.artifact.ok) continue;
    const role = record.artifact.role;
    capabilityEntries += role.sources.length * Math.max(1, role.dataPlaneTools.length);
    indexBytes += role.sourceGrants.size * 96;
    bufferBytes += stableJson({
      sources: role.sources,
      sourceGrants: [...role.sourceGrants.entries()],
      dataPlaneTools: role.dataPlaneTools
    }).length;
  }
  const estimatedBytes = capabilityEntries * 128 + indexBytes + bufferBytes;
  return { capabilityEntries, indexBytes, bufferBytes, estimatedBytes };
}

export function policyRoleCompileInvocationsForTests(): number {
  return policyRoleCompileInvocationCount;
}

/**
 * REQ-0316 test hook — 实际执行 compileRole（CPU 编译）的次数；与逻辑角色编译
 * 调用次数之差即语义定义缓存去重省下的编译量。
 */
export function policyRoleCompilePhysicalExecutionsForTests(): number {
  return policyRoleCompilePhysicalCount;
}

/** REQ-0171 T02 test hook — 当前已提交的按角色不可变编译索引。 */
export function policyRoleIndexForTests(): RolePolicyIndex | null {
  return effectivePolicyRef ? new Map(effectivePolicyRef.roleIndex) : null;
}

/** REQ-0171 T02b.1 test hook — 当前已提交的按 Agent 轻量元数据索引。 */
export function policyAgentIndexForTests(): AgentMetaIndex | null {
  return effectivePolicyRef ? new Map(effectivePolicyRef.agentIndex) : null;
}

/** REQ-0171 T02c.2 test hook — 本代请求时角色 memo 的 miss 记录数（随代次更换归零）。 */
export function policyRoleGenerationMemoSizeForTests(): number | null {
  return effectivePolicyRef?.roleCompileMemo.compileCount() ?? null;
}

/** REQ-0143 test hook — bounded wait when the listener is up but policy is not confirmed yet. */
export function acquirePolicyRuntimeForQueryForTests(): Promise<
  EffectivePolicySnapshot | "policy_runtime_preparing"
> {
  return acquirePolicyRuntimeForQuery();
}

/**
 * REQ-0316 S4.2 — pure display / metadata Role keys that never influence
 * `compileRole`'s output. `description` in particular is edited independently
 * of policy (a description-only PATCH changes no grant); including it in a
 * semantic definition key made every Role in a bulk fixture compile on its own.
 * `compileRole` reads only `permission_model_version`, `allow` (and rejects
 * `constraints`); everything outside this display set stays semantic.
 *
 * Shared by the commit pass (`compileRoleCached` definition cache) and the
 * row-policy preview (`compileCandidateRoles` definition cache) so both paths
 * agree on what 「同一角色定义」 means.
 */
const NON_SEMANTIC_ROLE_KEYS = new Set([
  "description",
  "displayName",
  "display_name",
  "name",
  "label",
  "note",
  "updatedAt",
  "createdAt",
  // REQ-0377 — server-managed disclosure confirmations bind definitions but do
  // not change the compiled grants themselves.
  "compileDisclosure"
]);

export function roleCompileDefinitionKey(role: Record<string, unknown>): string {
  const semantic: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(role)) {
    if (NON_SEMANTIC_ROLE_KEYS.has(key)) continue;
    semantic[key] = value;
  }
  return stableJson(semantic);
}

/**
 * `compileRole` consults the Role id for catalog-bound resolution and legacy
 * shapes. Anything that can observe the id keeps its own compile; plain
 * selector-based Roles share their compiled sourceRefs by definition.
 */
export function roleIdSensitiveRole(role: {
  allow?: {
    source_scope?: string;
    connections?: unknown;
    tables?: unknown;
    tableSelectors?: Array<{ row_policy?: { template?: unknown } | unknown }>;
  };
}): boolean {
  const allow = role.allow;
  if (!allow) return true;
  if (allow.source_scope === "catalog_bound") return true;
  if (Array.isArray(allow.connections) && allow.connections.includes("*")) return true;
  if (Array.isArray(allow.tables)) return true;
  return (allow.tableSelectors ?? []).some((selector) => {
    const policy = selector.row_policy;
    return Boolean(policy && typeof policy === "object" && "template" in (policy as Record<string, unknown>));
  });
}

/**
 * A Role's compiled artifact carries its own `roleId` (in the role body and the
 * per-selector traces). Definition-cache hits serve another Role id, so the
 * shared artifact is projected with the requesting id — every other field is
 * byte-identical by definition.
 */
function deriveCompiledRoleForRoleId(
  compiled: Extract<CompiledRoleResult, { ok: true }>,
  roleId: string
): Extract<CompiledRoleResult, { ok: true }> {
  return {
    ...compiled,
    role: { ...compiled.role, roleId },
    selectorTraces: compiled.selectorTraces.map((trace) => ({ ...trace, roleId }))
  };
}

async function compileRoleCached(
  roleId: string,
  role: NonNullable<AccessConfig["roles"]>[string] | undefined,
  policy: AclPolicy,
  state: SourceMapState,
  enabledTables: Map<string, Set<string>> | undefined,
  stepOut: RoleCompileStep[] | undefined,
  ordinal: number,
  templates: RowPolicyTemplateCatalog,
  options: {
    memo?: RoleCompileMemo;
    candidateOperationId?: string;
    verifyPreparedDependencies?: boolean;
    enabledTablesDigest: string;
    defaults?: AccessConfig["defaults"];
    /**
     * REQ-0172 Day-0 follow-up — the caller phase's manifest read/parse memo
     * (preview / strict save phases only). A memo hit short-circuits before
     * any catalog I/O, so this only steers MISSES: their fresh reads share the
     * phase's resolved-file memo instead of the process-global stat/epoch
     * display cache. The effective phase is `catalogPhase ??
     * memo?.catalogPhase`, so a phase-carrying memo stays fresh even when the
     * initiating caller (e.g. a strict-write semantic validation) never
     * threads an explicit phase.
     */
    catalogPhase?: RowPolicyCatalogPhase;
    /**
     * REQ-0316 — pass-local semantic definition cache (commit role pass only).
     * Roles whose semantic definition is identical (only display metadata such
     * as `description` differs) and that are not role-id-sensitive share one
     * compile result, projected onto each Role id. Never seeded across passes;
     * the resulting per-role artifacts are still recorded in `memo` under each
     * role's own `inputDigest`, so the committed RolePolicyIndex, generation
     * memo and request-time resolution stay per-role identical.
     */
    definitionCache?: Map<string, Extract<CompiledRoleResult, { ok: true }>>;
  }
): Promise<CompiledRoleResult> {
  const withDiagnostic = (result: CompiledRoleResult): CompiledRoleResult => {
    if (!result.ok && result.failureSteps && stepOut) {
      for (const step of result.failureSteps) stepOut.push({ ...step, ordinal });
    }
    return result;
  };
  const templatesDigest = referencedTemplateDigestForRole(role, templates);
  const inputDigest = computeRoleCompileInputDigest({
    roleId,
    role,
    defaults: options.defaults,
    templatesDigest,
    enabledTablesDigest: options.enabledTablesDigest,
    toolClassificationVersion: TOOL_CLASSIFICATION_VERSION,
    sourceMapVersion: state.version
  });
  if (options.candidateOperationId) {
    const candidateHit = lookupRoleArtifact<CompiledRoleResult>(options.candidateOperationId, roleId, inputDigest);
    if (candidateHit) return withDiagnostic(candidateHit);
    const candidate = options.verifyPreparedDependencies ? currentCandidate() : null;
    if (candidate?.operationId === options.candidateOperationId && candidate.artifacts.some((entry) => entry.roleId === roleId)) {
      const latest = buildPolicyCompileDependencyFingerprint({
        config: { users: [], defaults: options.defaults },
        sourceMapVersion: state.version,
        enabledTablesDigest: options.enabledTablesDigest,
        templatesDigest
      });
      if (!dependencyFingerprintMatches(candidate.fingerprint, latest)) {
        throw new AccessWriteCandidateChangedError();
      }
    }
  }
  const memo = options.memo;
  const memoHit = memo?.get(roleId, inputDigest);
  if (memoHit) return withDiagnostic(memoHit);
  const definitionCache = options.definitionCache;
  const definitionKey = definitionCache && role && !roleIdSensitiveRole(role)
    ? roleCompileDefinitionKey(role as Record<string, unknown>)
    : undefined;
  if (definitionCache && definitionKey) {
    const cached = definitionCache.get(definitionKey);
    if (cached) {
      // Logical per-role compile invocation: the role's definition was
      // resolved even though CPU compilation was reused from an identical
      // semantic definition (REQ-0316 bulk-role dedupe).
      policyRoleCompileInvocationCount += 1;
      const derived = deriveCompiledRoleForRoleId(cached, roleId);
      if (memo) memo.set(roleId, inputDigest, derived);
      return withDiagnostic(derived);
    }
  }
  policyRoleCompileInvocationCount += 1;
  policyRoleCompilePhysicalCount += 1;
  const failureSteps: RoleCompileStep[] = [];
  const compile = () => compileRole(roleId, role, policy, state, enabledTables, failureSteps, 0, templates, options.catalogPhase ?? memo?.catalogPhase);
  const tracker = compileSlices.getStore() ? undefined : createCompileSliceTracker();
  const compiled = tracker ? await compileSlices.run(tracker, compile) : await compile();
  if (tracker) recordCompileSlices(tracker, "compileRole", { roleId });
  const artifact = compiled.ok ? compiled : { ...compiled, failureSteps };
  if (memo) memo.set(roleId, inputDigest, artifact);
  if (definitionCache && definitionKey && compiled.ok) {
    definitionCache.set(definitionKey, compiled);
  }
  return withDiagnostic(artifact);
}

/**
 * REQ-0171 T02c.1（Spec §2）— 同一代次内共享的角色编译参数集：policy、source map、
 * 启用表、模板目录、defaults、候选操作 ID 与启用表摘要。commit 趟的角色索引预编与
 * 既有按主体解析路径都从同一份参数集发起 `compileRoleCached`，避免两处各自拼装串代；
 * 不属于参数集的逐主体量（stepOut 诊断、ordinal、memo）仍由调用方显式传入。
 */
type RoleCompileArgumentSet = Readonly<{
  policy: AclPolicy;
  state: SourceMapState;
  enabledTables: Map<string, Set<string>> | undefined;
  templates: RowPolicyTemplateCatalog;
  defaults: AccessConfig["defaults"];
  candidateOperationId?: string;
  verifyPreparedDependencies?: boolean;
  enabledTablesDigest: string;
  /**
   * REQ-0172 Day-0 follow-up — set ONLY by preview / strict save phases so
   * their compile misses read manifests through the phase memo; generation /
   * runtime argument sets leave it unset (legacy global display cache).
   * The one commit-side exception: the control-plane prepareRolesOnly pass
   * attaches a throwaway phase to its LOCAL argument set (dropped with the
   * pass, never published into the committed generation).
   */
  catalogPhase?: RowPolicyCatalogPhase;
  /**
   * REQ-0316 — pass-local semantic Role definition cache. Set ONLY on the
   * commit pass's local argument set (see `commitEffectivePolicyUnlocked`);
   * never published into a committed generation or request-time context.
   */
  definitionCache?: Map<string, Extract<CompiledRoleResult, { ok: true }>>;
}>;

function compileRoleFromArguments(
  args: RoleCompileArgumentSet,
  roleId: string,
  role: NonNullable<AccessConfig["roles"]>[string] | undefined,
  stepOut: RoleCompileStep[] | undefined,
  ordinal: number,
  memo?: RoleCompileMemo
): Promise<CompiledRoleResult> {
  return compileRoleCached(roleId, role, args.policy, args.state, args.enabledTables, stepOut, ordinal, args.templates, {
    memo,
    candidateOperationId: args.candidateOperationId,
    verifyPreparedDependencies: args.verifyPreparedDependencies,
    enabledTablesDigest: args.enabledTablesDigest,
    defaults: args.defaults,
    catalogPhase: args.catalogPhase,
    definitionCache: args.definitionCache
  });
}

/**
 * REQ-0171 T02c.2（Spec §2）— 请求时（`effectivePermissions` 兜底／懒编译／数据面
 * 兜底解析）的代次角色编译上下文。
 *
 * 参数集逐字取自本次提交捕获的输入：policy、确切 sourceMap、启用表 map/digest、
 * 模板目录、defaults，以及有行限制工件的字段绑定证明（行限制工件在本代内按代次
 * 复用，不再向清单能力／启用表发起新的来源查询）；请求侧永不携带候选操作 ID。
 * memo 以本代已提交索引为种子（`sameGeneration` 命中跳过 `reuseAcrossCommits`
 * 闸），miss 按同一 pinned 参数集编译并只记入本代 memo——memo 随快照对象原子
 * 更换被丢弃，绝不跨 revision。
 */
function createGenerationRoleCompileContext(input: {
  config: AccessConfig;
  state: SourceMapState;
  enabledTables: Map<string, Set<string>> | undefined;
  enabledTablesDigest: string;
  committedIndex: RolePolicyIndex;
}): { roleCompileArgs: RoleCompileArgumentSet; roleCompileMemo: RoleCompileMemo } {
  const roleCompileArgs: RoleCompileArgumentSet = {
    policy: aclPolicy(input.config),
    state: input.state,
    enabledTables: input.enabledTables,
    templates: rowPolicyTemplateCatalogOf(input.config),
    defaults: input.config.defaults,
    enabledTablesDigest: input.enabledTablesDigest
  };
  return {
    roleCompileArgs,
    roleCompileMemo: createSeededRoleCompileMemo(input.committedIndex, { sameGeneration: true }).memo
  };
}

/**
 * REQ-0171 T02c.1 — 从一份 AgentMetaIndex 去重收集有效引用角色 ID。
 * 纯遍历轻量元数据，不触发任何权限物化；`include` 过滤与调用方的主体组合趟
 * 跳过条件保持一致（如快照预热活跃集、增量重编译复用集）。
 * 导出作为 T02c.1 测试缝：证明唯一角色集合来自元数据遍历而非权限物化。
 */
export function collectReferencedRoleIds(
  agentIndex: AgentMetaIndex,
  include?: (agentId: string) => boolean
): Set<string> {
  const roleIds = new Set<string>();
  for (const [agentId, meta] of agentIndex) {
    if (!meta.enabled || !meta.roleSet.ok || (include && !include(agentId))) continue;
    for (const roleId of meta.roleSet.roleIds) roleIds.add(roleId);
  }
  return roleIds;
}

async function compileRole(
  roleId: string,
  role: NonNullable<AccessConfig["roles"]>[string] | undefined,
  policy: AclPolicy,
  state: SourceMapState,
  enabledTables: Map<string, Set<string>> | undefined,
  stepOut: RoleCompileStep[] | undefined,
  ordinal: number,
  templates: RowPolicyTemplateCatalog,
  catalogPhase?: RowPolicyCatalogPhase
): Promise<CompiledRoleResult> {
  const recordStep = (step: Omit<RoleCompileStep, "roleId" | "ordinal">) => {
    if (stepOut) stepOut.push({ roleId, ordinal, ...step });
  };
  const selectorTraces: RoleCompileStep[] = [];
  const failed: CompiledRoleResult = { ok: false, reason: `role_resolution_failed:${roleId}` };
  if (!role?.allow) {
    recordStep({ status: "failed", code: "role_resolution_failed", stage: "role_declaration" });
    return failed;
  }
  if (Object.prototype.hasOwnProperty.call(role, "constraints")) {
    recordStep({ status: "failed", code: "constraints_forbidden_on_role", stage: "role_declaration" });
    return { ok: false, reason: "constraints_forbidden_on_role" };
  }

  const modelVersion = normalizePermissionModelVersion(role);
  if (!modelVersion.ok) {
    recordStep({ status: "failed", code: `role_resolution_failed:${modelVersion.reason}`, stage: "role_declaration" });
    return { ok: false, reason: `role_resolution_failed:${roleId}:${modelVersion.reason}` };
  }

  const roleTools = configList(role.allow.tools, []);
  // L25-16 — 控制面维度与数据面维度相互独立：只声明 `allow.ops` 的**纯控制面角色**
  // 必须能编译成功（`allow.tools` 为空是合法的）。两个维度都为空才是无效声明。
  const hasOpsDimension = Array.isArray(role.allow.ops) && role.allow.ops.length > 0;
  if ((roleTools.length === 0 && !hasOpsDimension) || roleTools.includes("*")) {
    recordStep({ status: "failed", code: "role_resolution_failed", stage: "role_declaration" });
    return failed;
  }
  for (const tool of roleTools) {
    if (!policy.knownTools.has(tool)) {
      recordStep({ status: "failed", code: "role_resolution_failed", stage: "tool_classification" });
      return failed;
    }
    // L25-16 — 控制面工具**只能**由 `allow.ops` 授予；写进 `allow.tools` 是两个平面的
    // 混用，必须 fail-closed（否则 `allow.tools` 会被当成控制面授权的旁路）。
    if (isControlPlaneTool(tool)) {
      recordStep({ status: "failed", code: "role_resolution_failed:control_plane_tool_in_allow_tools", stage: "tool_classification" });
      return { ok: false, reason: `role_resolution_failed:${roleId}:control_plane_tool_in_allow_tools` };
    }
    const absoluteOrUnclassified = absoluteDenyOrUnclassifiedReason(tool);
    if (absoluteOrUnclassified) {
      recordStep({ status: "failed", code: `role_resolution_failed:${absoluteOrUnclassified}`, stage: "tool_classification" });
      return { ok: false, reason: `role_resolution_failed:${roleId}:${absoluteOrUnclassified}` };
    }
  }

  const rawScope = typeof role.allow.source_scope === "string" ? normalizeRef(role.allow.source_scope) : undefined;
  const catalogBound = rawScope === "catalog_bound";
  if (rawScope !== undefined && !catalogBound) {
    recordStep({ status: "failed", code: "role_resolution_failed:invalid_source_scope", stage: "source_scope" });
    return { ok: false, reason: `role_resolution_failed:${roleId}:invalid_source_scope` };
  }
  if (catalogBound && modelVersion.version !== 2) {
    recordStep({ status: "failed", code: "role_resolution_failed:catalog_bound_requires_v2", stage: "source_scope" });
    return { ok: false, reason: `role_resolution_failed:${roleId}:catalog_bound_requires_v2` };
  }

  // Lucy v0.25 P1 (L25-14 R1 §5.1) — a `row_policy.template` reference is expanded
  // into the same `predicates` list an inline policy uses, right before the existing
  // compiler reads the selectors. The configuration object is NOT rewritten here.
  await touchCompileRoleSlice();
  closeCompileRoleSlice();
  const templateExpansion = await expandTemplateSelectorsForCompile(
    roleId,
    Array.isArray(role.allow.tableSelectors) ? role.allow.tableSelectors : [],
    templates,
    modelVersion.version
  );
  resumeCompileRoleSlice();
  if (!templateExpansion.ok) {
    recordStep({ status: "failed", code: `role_resolution_failed:${templateExpansion.reason}`, stage: "row_grant" });
    return { ok: false, reason: `role_resolution_failed:${roleId}:${templateExpansion.reason}` };
  }
  const selectors = templateExpansion.selectors;
  const declaredConnections = configList(role.allow.connections, [], { normalize: true });
  if (catalogBound && selectors.length > 0) {
    recordStep({ status: "failed", code: "role_resolution_failed:catalog_bound_selectors_forbidden", stage: "source_scope" });
    return { ok: false, reason: `role_resolution_failed:${roleId}:catalog_bound_selectors_forbidden` };
  }
  const adminFollowsAll = catalogBound && isCatalogExplorerRoleId(roleId);
  if ((catalogBound || selectors.length > 0 || roleToolsTouchTables(roleTools, policy)) && declaredConnections.length === 0 && !adminFollowsAll) {
    recordStep({ status: "failed", code: "role_resolution_failed", stage: "source_scope" });
    return failed;
  }

  // REQ-0377 — `data_query_compile` requires concrete, explicitly enumerated
  // sources. Reject catalog_bound / prefix / whole-schema / wildcard / mixed
  // selectors. Ordinary roles without compile keep their existing rules.
  const grantsCompile = roleTools.includes(DATA_QUERY_COMPILE_TOOL);
  if (grantsCompile) {
    const compileFail = (detail: string): CompiledRoleResult => {
      recordStep({ status: "failed", code: `role_resolution_failed:${detail}`, stage: "source_scope" });
      return { ok: false, reason: `role_resolution_failed:${roleId}:${detail}` };
    };
    if (catalogBound) return compileFail("compile_requires_explicit_sources");
    if (declaredConnections.length === 0 || declaredConnections.includes("*")) {
      return compileFail("compile_requires_explicit_connections");
    }
    if (selectors.length === 0) return compileFail("compile_requires_explicit_sources");
    for (const selector of selectors) {
      if (typeof selector.connection !== "string" || !selector.connection.trim() || selector.connection === "*") {
        return compileFail("compile_selector_requires_connection");
      }
      if (selector.prefix !== undefined) return compileFail("compile_selector_forbids_prefix");
      if (!Array.isArray(selector.names) || selector.names.length === 0) {
        return compileFail("compile_selector_requires_names");
      }
      if (selector.names.some((name) => !name.trim() || name.includes("*"))) {
        return compileFail("compile_selector_forbids_wildcard");
      }
    }
  }

  const sourceMatches: EffectiveSource[] = [];
  const sourceGrants = new Map<string, RowGrant>();
  let effectiveConnections = declaredConnections;

  // Spec 182 — load enabled_tables for both `catalog_bound` and plain
  // `tableSelectors` paths so the membership check uses the same input.
  closeCompileRoleSlice();
  const enabledByConnection = enabledTables ?? (selectors.length > 0 || catalogBound
    ? await loadEnabledTablesByConnection()
    : new Map<string, Set<string>>());
  resumeCompileRoleSlice();

  if (catalogBound) {
    await touchCompileRoleSlice();
    const resolvedConnections = resolveCatalogConnections(roleId, declaredConnections, enabledByConnection);
    if (!resolvedConnections.ok) {
      recordStep({ status: "failed", code: `role_resolution_failed:${resolvedConnections.reason}`, stage: "source_scope" });
      return { ok: false, reason: resolvedConnections.reason };
    }
    effectiveConnections = resolvedConnections.connections;
    const matches = catalogBoundSources(effectiveConnections, state, enabledByConnection);
    if (matches.length === 0) {
      recordStep({ status: "failed", code: "selector_zero_match", stage: "selector_match", matchCount: 0 });
      return failed;
    }
    for (const entry of matches) {
      const key = sourceIndexKey(entry.connectionId, entry.table);
      sourceGrants.set(key, { kind: "all" });
      sourceMatches.push(entry);
    }
  } else {
    for (let selectorIndex = 0; selectorIndex < selectors.length; selectorIndex += 1) {
      await touchCompileRoleSlice();
      const selector = selectors[selectorIndex];
      const versionFailure = selectorVersionFailure(modelVersion.version, selector);
      if (versionFailure) {
        recordStep({ status: "failed", code: `role_resolution_failed:${versionFailure}`, stage: "selector_match", selectorIndex });
        return { ok: false, reason: `role_resolution_failed:${roleId}:${versionFailure}` };
      }
      // REQ-0172 SC-01 — normalize the selector's names/alias ONCE per
      // selector, then intersect the (pre-normalized) source map entries;
      // the enabled-table intersection below is unchanged.
      const selectorMatcher = compileSelectorMatcher(selector);
      const rawMatches: SourceMapEntry[] = [];
      for (const entry of state.forward.values()) {
        await touchCompileRoleSlice();
        if (selectorMatcher(entry)) rawMatches.push(entry);
      }
      // Spec 182 — intersect with enabled_tables AFTER selectorMatches and
      // BEFORE the zero-match check. Source-map hit but not in
      // `enabled_tables` of the matching connection is filtered out here.
      const matches: typeof rawMatches = [];
      for (const entry of rawMatches) {
        await touchCompileRoleSlice();
        if (isInEnabledTableRange(entry, enabledByConnection)) matches.push(entry);
      }
      // Spec 177 — record per-selector details so a partial match can be reviewed
      // without leaking the role's whole selector shape. unmatchedNames covers
      // both names absent from the source map and names filtered out by the
      // enabled-table intersection (Spec 182) so the diagnostic does not
      // silently swallow them.
      const declaredNames = Array.isArray(selector.names) ? selector.names.map((n) => normalizeRef(n)) : undefined;
      const matchedNames = new Set(matches.map((entry) => normalizeRef(entry.sourceName)));
      const matchedPhysical = new Set(matches.map((entry) => normalizeRef(entry.physicalTable)));
      const unmatchedNames = declaredNames && declaredNames.length > 0
        ? declaredNames.filter((name) => !matchedNames.has(name) && !matchedPhysical.has(name))
        : undefined;
      if (matches.length === 0) {
        recordStep({
          status: "failed",
          code: "selector_zero_match",
          stage: "selector_match",
          selectorIndex,
          connectionId: typeof selector.connection === "string" ? normalizeRef(selector.connection) : undefined,
          schema: typeof selector.schema === "string" ? normalizeRef(selector.schema) : undefined,
          names: declaredNames,
          matchCount: 0,
          unmatchedNames
        });
        return failed;
      }

      const rowAccess = typeof selector.row_access === "string" ? normalizeRef(selector.row_access) : "all";
      let multiScoped: Extract<RowGrant, { kind: "scoped" }> | undefined;
      if (rowAccess === "scoped") {
        closeCompileRoleSlice();
        const compiled = await compileScopedRowGrant(
          selector.row_policy,
          matches.map((entry) => ({
            connectionId: entry.connectionId,
            sourceName: entry.sourceName,
            schema: entry.schema,
            schemaDisplay: entry.schemaDisplay
          })),
          catalogPhase ? { catalogPhase } : undefined
        );
        resumeCompileRoleSlice();
        if (!compiled.ok) {
          // Lucy v0.25 (L25-14 §3.5) — the failure reason carries the four-tuple
          // (connection / schema / table / field) and the R5 attribution code, so an
          // operator can tell 「字段不存在」 from 「清单不可用」 / 「目录能力未知」.
          const detail = compiled.attribution
            ? `:row_policy_attribution:${formatRowPolicyAttribution(compiled.attribution)}`
            : "";
          const reason = `${compiled.reason}${detail}`;
          recordStep({ status: "failed", code: `role_resolution_failed:${reason}`, stage: "row_grant", selectorIndex });
          return { ok: false, reason: `role_resolution_failed:${roleId}:${reason}` };
        }
        if (compiled.grant.kind !== "scoped") {
          recordStep({ status: "failed", code: "role_resolution_failed:row_policy_invalid", stage: "row_grant", selectorIndex });
          return { ok: false, reason: `role_resolution_failed:${roleId}:row_policy_invalid` };
        }
        multiScoped = compiled.grant;
      }

      let selectorHadUndeclaredConnection = false;
      for (const entry of matches) {
        await touchCompileRoleSlice();
        // U-CAP-04: a capability source on an undeclared connection is a compile failure.
        // REQ-0262 — telemetry connection old/new spellings compare equivalent.
        if (!declaredConnectionIncludes(declaredConnections, entry.connectionId)) {
          selectorHadUndeclaredConnection = true;
          break;
        }
        const grant: RowGrant = multiScoped
          ? scopedGrantForSource(multiScoped, {
              connectionId: entry.connectionId,
              schema: entry.schema,
              sourceName: entry.sourceName
            })
          : { kind: "all" };
        const key = sourceIndexKey(entry.connectionId, entry.physicalTable);
        const existing = sourceGrants.get(key);
        if (existing && grantDigestToken(existing) !== grantDigestToken(grant)) {
          recordStep({ status: "failed", code: "role_resolution_failed:row_grant_conflict", stage: "row_grant", selectorIndex });
          return { ok: false, reason: `role_resolution_failed:${roleId}:row_grant_conflict` };
        }
        sourceGrants.set(key, grant);
        sourceMatches.push({
          connectionId: entry.connectionId,
          schema: entry.schema,
          sourceName: entry.sourceName,
          table: entry.physicalTable
        });
      }
      if (selectorHadUndeclaredConnection) {
        recordStep({
          status: "failed",
          code: "role_resolution_failed:undeclared_connection",
          stage: "selector_match",
          selectorIndex,
          connectionId: typeof selector.connection === "string" ? normalizeRef(selector.connection) : undefined,
          schema: typeof selector.schema === "string" ? normalizeRef(selector.schema) : undefined,
          names: declaredNames,
          matchCount: matches.length,
          unmatchedNames
        });
        return failed;
      }
      // Spec 177 — even on the success path, record a per-selector trace so a
      // partial match (some names hit, some don't) is reviewable from the
      // diagnostic. The compiled-role step pushed by the caller still carries
      // the role-level status; this entry is the per-selector detail.
      selectorTraces.push({
        roleId,
        ordinal,
        status: "compiled",
        stage: "selector_match",
        selectorIndex,
        connectionId: typeof selector.connection === "string" ? normalizeRef(selector.connection) : undefined,
        schema: typeof selector.schema === "string" ? normalizeRef(selector.schema) : undefined,
        names: declaredNames,
        matchCount: matches.length,
        ...(unmatchedNames && unmatchedNames.length > 0 ? { unmatchedNames } : {})
      });
    }
  }

  const { dataPlane, meta, denied } = classifyGrantedTools(roleTools, policy);
  // REQ-0264 — connectionScoped ops 工具可见性以 ktx.yaml 已配置连接为权威来源。
  const opsGrants = roleOpsGrants(role);
  let opsConfiguredConnectionIds: string[] = [];
  if (
    opsGrants.some((grant) =>
      grant.tools.some((tool) => getOpsToolSpec(tool)?.connectionScoped === true)
    )
  ) {
    try {
      const root = await resolveProjectRoot();
      const configured = await readUnifiedConnections(root);
      opsConfiguredConnectionIds = [
        ...new Set(configured.map((connection) => connection.id))
      ];
    } catch {
      // ktx.yaml 不可读 → 无可确认的已配置连接，fail-closed（不列出 connectionScoped 工具）。
      opsConfiguredConnectionIds = [];
    }
  }
  const roleSources = [...new Map(sourceMatches.map((source) => [`${source.connectionId}:${source.sourceName}`, source])).values()];
  const compileBindings: CompileGrantBinding[] = grantsCompile
    ? roleSources.map((source) => ({
        roleId,
        connectionId: source.connectionId,
        schema: source.schema,
        sourceName: source.sourceName,
        physicalTable: source.table,
        rowGrant: sourceGrants.get(sourceIndexKey(source.connectionId, source.table)) ?? { kind: "all" }
      }))
    : [];
  return {
    ok: true,
    role: {
      roleId,
      dataPlaneTools: dataPlane,
      metaTools: meta,
      deniedTools: denied,
      opsTools: roleOpsToolNames(role, opsConfiguredConnectionIds),
      opsGrants,
      compileBindings,
      sources: roleSources,
      sourceGrants,
      declaredConnections: catalogBound ? effectiveConnections : declaredConnections,
      hasSelectors: catalogBound || selectors.length > 0
    },
    selectorTraces
  };
}

/** Role Set resolution: legacy `role: x` ≡ `roles: [x]`; declaring both is fail-closed. Spec 168. */
export function resolveRoleIds(user: { role?: string | null; roles?: unknown }): { ok: true; roleIds: string[] } | { ok: false; reason: string } {
  const singleRole = typeof user.role === "string" && user.role.trim() ? user.role.trim() : undefined;
  const roleList = Array.isArray(user.roles)
    ? user.roles.filter((role): role is string => typeof role === "string").map((role) => role.trim()).filter(Boolean)
    : undefined;

  if (singleRole && roleList && roleList.length > 0) {
    return { ok: false, reason: "role_resolution_failed:role_and_roles" };
  }
  if (Array.isArray(user.roles) && (roleList?.length ?? 0) === 0 && !singleRole) {
    return { ok: true, roleIds: [] };
  }
  if (roleList && roleList.length > 0) return { ok: true, roleIds: [...new Set(roleList)] };
  return { ok: true, roleIds: singleRole ? [singleRole] : [] };
}

async function buildContentRootDiagnostic(): Promise<{ contentRoot: string; contentRootSource: string }> {
  try {
    const paths = await loadContentPaths();
    return { contentRoot: paths.configDir, contentRootSource: paths.source };
  } catch {
    return { contentRoot: "", contentRootSource: "default" };
  }
}

async function resolveEffectivePermissions(
  identity: Identity,
  config: AccessConfig,
  policy: AclPolicy,
  options: {
    freshSourceMap?: boolean;
    sourceMap?: SourceMapState;
    enabledTables?: Map<string, Set<string>>;
    roleCompileMemo?: RoleCompileMemo;
    candidateOperationId?: string;
    verifyPreparedDependencies?: boolean;
    enabledTablesDigest?: string;
    /**
     * REQ-0171 T02b.1 — 调用方提供的 `AgentMetaIndex` 为权威主体查询；
     * 独立预览省略时仅从传入的 `config` 计算被请求的主体。
     */
    agentIndex?: AgentMetaIndex;
    /**
     * REQ-0171 T02c.2 — 调用方提供的代次钉住角色编译参数集；省略时按上述
     * 逐项输入现场拼装（Admin 预览／独立解析路径的既有行为不变）。
     */
    roleCompileArgs?: RoleCompileArgumentSet;
  } = {}
): Promise<RoleResolutionResult> {
  const previewUser = options.agentIndex ? undefined : config.users.find((user) => user.id === identity.userId);
  const selected = options.agentIndex
    ? options.agentIndex.get(identity.userId)
    : previewUser && buildAgentMeta(previewUser);
  const { contentRoot, contentRootSource } = await buildContentRootDiagnostic();
  if (!selected) {
    return {
      ok: false,
      reason: "tool_forbidden",
      diagnostic: {
        declaredRoleIds: [],
        steps: [],
        contentRoot,
        contentRootSource,
        sourceMapVersion: ""
      }
    };
  }
  if (!selected.enabled) {
    return {
      ok: false,
      reason: "agent_disabled",
      diagnostic: {
        declaredRoleIds: [],
        steps: [],
        contentRoot,
        contentRootSource,
        sourceMapVersion: ""
      }
    };
  }
  const user = selected.user;
  const state = options.sourceMap ?? await loadSourceMap({ fresh: options.freshSourceMap ?? true });
  const sourceMapVersion = state.version;
  const sourceMapConnectionIds = uniqueSorted([...state.forward.values()].map((entry) => entry.connectionId));
  const baseDiagnostic = {
    declaredRoleIds: [] as string[],
    steps: [] as RoleCompileStep[],
    contentRoot,
    contentRootSource,
    sourceMapVersion,
    sourceMapConnectionIds
  };
  if (state.compileError) {
    return {
      ok: false,
      reason: `source_map_compile_failed:${state.compileError}`,
      diagnostic: baseDiagnostic
    };
  }
  const roleSet = selected.roleSet;
  if (!roleSet.ok) {
    return { ok: false, reason: roleSet.reason, diagnostic: baseDiagnostic };
  }

  if (roleSet.roleIds.length === 0) {
    if (selected.hasConstraints) {
      // Spec 100: constraints require DataPlane capability sources from Role Set.
      return { ok: false, reason: "constraints_source_not_in_capability", diagnostic: baseDiagnostic };
    }
    const rawTools = configList(selected.allow?.tools, []).filter(
      (tool) => tool === "*" || !absoluteDenyOrUnclassifiedReason(tool)
    );
    // REQ-0377 — a legacy role-less allow block never yields data_query_compile:
    // neither an explicit same-name text nor tool wildcard expansion.
    const tools = rawTools.filter((tool) => tool !== DATA_QUERY_COMPILE_TOOL);
    const tables = configList(selected.allow?.tables, [], { normalize: true });
    const connections = allowedConnections(user);
    const grantedSources = isWildcardList(tables) ? [] : sourcesForTables(tables, state);
    // Legacy single allow block: capabilities are the same cartesian the table allowlist already implied.
    const expandedTools = (tools.includes("*") ? [...policy.knownTools] : tools)
      .filter((tool) => tool !== DATA_QUERY_COMPILE_TOOL);
    const { dataPlane, meta } = classifyGrantedTools(expandedTools, policy);
    const capabilities = dedupeCapabilities(buildCapabilities(dataPlane, grantedSources));
    const sources = sourcesFromCapabilities(capabilities);
    const resolvedJson = { tools, tables, connections, sources, capabilities, sourceMapVersion };
    return {
      ok: true,
      permissions: makePermissions({
        roleIds: [],
        tools,
        tables,
        connections,
        sources,
        capabilities,
        metaTools: uniqueSorted(meta),
        roleMetaTools: { __legacy__: uniqueSorted(meta) },
        // L25-16 — 旧式 `user.allow` 直配**不获得任何 ops 授权**（Spec §3.2.2 规则 3）。
        opsTools: [],
        opsGrants: [],
        capabilityDigest: capabilityDigest(capabilities),
        sourceMapVersion,
        rolesJson: null,
        resolvedJson,
        legacyAllow: true
      }),
      diagnostic: baseDiagnostic
    };
  }

  const compiledRoles: CompiledRole[] = [];
  const steps: RoleCompileStep[] = [];
  const roleTemplates = rowPolicyTemplateCatalogOf(config);
  const enabledTablesDigest = options.enabledTablesDigest
    ?? computeEnabledTablesDigest(options.enabledTables ?? new Map());
  const roleCompileArgs: RoleCompileArgumentSet = options.roleCompileArgs ?? {
    policy,
    state,
    enabledTables: options.enabledTables,
    templates: roleTemplates,
    defaults: config.defaults,
    candidateOperationId: options.candidateOperationId,
    verifyPreparedDependencies: options.verifyPreparedDependencies,
    enabledTablesDigest
  };
  const subjectMergeStarted = performance.now();
  for (let ordinal = 0; ordinal < roleSet.roleIds.length; ordinal += 1) {
    await touchCompileRoleSlice();
    const roleId = roleSet.roleIds[ordinal];
    const compiled = await compileRoleFromArguments(
      roleCompileArgs,
      roleId,
      config.roles?.[roleId],
      steps,
      ordinal,
      options.roleCompileMemo
    );
    if (!compiled.ok) {
      // Spec 177 — failed role's step is already appended by compileRole with
      // status="failed"; every subsequent declared role is "not_run".
      for (let i = ordinal + 1; i < roleSet.roleIds.length; i += 1) {
        steps.push({ roleId: roleSet.roleIds[i], ordinal: i, status: "not_run" });
      }
      return {
        ok: false,
        reason: compiled.reason,
        failedRoleId: roleId,
        diagnostic: {
          declaredRoleIds: [...roleSet.roleIds],
          steps,
          failedRoleId: roleId,
          contentRoot,
          contentRootSource,
          sourceMapVersion,
          sourceMapConnectionIds
        }
      };
    }
    compiledRoles.push(compiled.role);
    // Per-selector traces precede the role-level "compiled" step so a partial
    // match (some names hit, some don't) is reviewable from the diagnostic.
    for (const trace of compiled.selectorTraces) {
      steps.push({ ...trace, ordinal });
    }
    steps.push({ roleId, ordinal, status: "compiled" });
  }

  await touchCompileRoleSlice();
  const capabilities = dedupeCapabilities(
    compiledRoles.flatMap((role) => buildCapabilities(role.dataPlaneTools, role.sources, role.sourceGrants))
  );
  await touchCompileRoleSlice();

  let agentConstraintsBySource: Record<string, ResolvedRowPolicyPredicate[]> | undefined;
  let constraintsMap: Map<string, ResolvedRowPolicyPredicate[]> | undefined;
  const capabilityRefs = capabilities.map((capability) => ({
    connectionId: capability.connectionId,
    sourceName: capability.sourceName,
    schema: capability.schema,
    physicalTable: capability.physicalTable,
    rowGrant: capability.rowGrant
  }));

  if (selected.hasConstraints) {
    const compiledConstraints = await compileAgentConstraints(
      selected.constraints,
      capabilityRefs,
      options.roleCompileMemo?.catalogPhase
    );
    if (!compiledConstraints.ok) {
      return {
        ok: false,
        reason: compiledConstraints.reason,
        diagnostic: {
          declaredRoleIds: [...roleSet.roleIds],
          steps,
          contentRoot,
          contentRootSource,
          sourceMapVersion,
          sourceMapConnectionIds
        }
      };
    }
    constraintsMap = compiledConstraints.constraints.bySource;
    agentConstraintsBySource = Object.fromEntries(constraintsMap.entries());
  }

  // Spec 100 §5 — FinalRows AND (DNF prune) for every capability source.
  const compiledFinalRows = compileFinalRowsBySource(capabilityRefs, constraintsMap);
  if (!compiledFinalRows.ok) {
    return {
      ok: false,
      reason: compiledFinalRows.reason,
      ...(compiledFinalRows.detail ? { detail: compiledFinalRows.detail } : {}),
      diagnostic: {
        declaredRoleIds: [...roleSet.roleIds],
        steps,
        contentRoot,
        contentRootSource,
        sourceMapVersion,
        sourceMapConnectionIds
      }
    };
  }
  const finalRowsBySource = compiledFinalRows.finalRowsBySource;

  const capabilityTools = new Set(capabilities.map((capability) => capability.tool));
  const metaTools = uniqueSorted(compiledRoles.flatMap((role) => role.metaTools));
  const roleMetaTools = Object.fromEntries(
    compiledRoles.map((role) => [role.roleId, uniqueSorted(role.metaTools)])
  );
  // L25-16 — 多角色的 ops grant 取并集（与数据面工具的多角色语义一致）。
  const opsTools = uniqueSorted(compiledRoles.flatMap((role) => role.opsTools));
  // L25-16 — 多角色的 ops grant 取并集；判定仍逐条 grant、逐个对象进行（禁止跨 grant 拼接）。
  const opsGrants = compiledRoles.flatMap((role) => role.opsGrants);
  const tools = uniqueSorted([...capabilityTools, ...metaTools]);
  const sources = sourcesFromCapabilities(capabilities);
  const tables = uniqueSorted(sources.map((source) => source.table));
  // Roles with selectors derive their connections from capabilities; pure Meta Roles use the declared list.
  //
  // Spec 149 §6 — 这里**不**按就绪状态剔除 `lucy-ops`：查询门要靠它在
  // `connections.length > 0` 分支里触发就绪判定（`OPS_EVIDENCE_RUNTIME_NOT_READY`）。
  // 目录侧的不列出由 `lucyCatalog` / `connectionList` 负责。
  const connections = uniqueSorted([
    ...capabilities.map((capability) => capability.connectionId),
    ...compiledRoles.filter((role) => !role.hasSelectors).flatMap((role) => role.declaredConnections)
  ]);
  const discovery: Record<string, number> = Object.create(null);
  const connectionGrants = new Set<string>();
  for (const role of compiledRoles) {
    const mask = (toolGrantMatches(role.metaTools, "lucy_catalog") ? 1 : 0)
      | (toolGrantMatches(role.metaTools, "kx_catalog") ? 2 : 0);
    const list = toolGrantMatches(role.metaTools, "connection_list");
    if (list && !role.hasSelectors) role.declaredConnections.forEach(id => connectionGrants.add(id));
    if ((!list && !mask) || !role.dataPlaneTools.length) continue;
    for (const source of role.sources) {
      if (list) connectionGrants.add(source.connectionId);
      if (mask) {
        const key = discoveryKey(source);
        discovery[key] = (discovery[key] ?? 0) | mask;
      }
    }
  }
  const deniedTools = uniqueSorted(compiledRoles.flatMap((role) => role.deniedTools));
  const compileBindings = compiledRoles.flatMap((role) => role.compileBindings ?? []);
  const rolesJson = Object.fromEntries(roleSet.roleIds.map((roleId) => [roleId, config.roles?.[roleId]]));
  const resolvedJson = {
    tools,
    deniedTools,
    connections,
    tables,
    sources,
    capabilities,
    roleMetaTools,
    // L25-16 — 控制面授予在解析结果里可见（管理面可核对「授了什么」）。
    opsTools,
    opsGrants,
    compileBindings,
    sourceMapVersion,
    agentConstraintsBySource: agentConstraintsBySource ?? null,
    finalRowsBySource
  };
  if (performance.now() - subjectMergeStarted >= COMPILE_SLICE_MAX_MS) {
    await yieldCompileSlice(performance.now() - subjectMergeStarted);
  }

  return {
    ok: true,
    permissions: makePermissions({
      roleIds: [...roleSet.roleIds],
      tools,
      tables,
      connections,
      sources,
      capabilities,
      compileBindings,
      metaTools,
      roleMetaTools,
      catalogAccess: {sources: discovery, connections: [...connectionGrants]},
      opsTools,
      opsGrants,
      capabilityDigest: capabilityDigest(capabilities),
      sourceMapVersion,
      rolesJson,
      resolvedJson,
      legacyAllow: false,
      agentConstraintsBySource,
      finalRowsBySource
    }),
    diagnostic: {
      declaredRoleIds: [...roleSet.roleIds],
      steps,
      contentRoot,
      contentRootSource,
      sourceMapVersion,
      sourceMapConnectionIds
    }
  };
}

function firstString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

function addEntityDetailRef(value: unknown, tables: Set<string>, state: SourceMapState, options: { depth?: number; directString?: boolean; connectionId?: string } = {}): void {
  const depth = options.depth ?? 0;
  if (depth > MAX_ENTITY_REF_DEPTH || !value) return;
  if (typeof value === "string") {
    if (options.directString) tables.add(sourceNameToTable(value, state, options.connectionId));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) addEntityDetailRef(item, tables, state, { depth: depth + 1, directString: true, connectionId: options.connectionId });
    return;
  }
  if (typeof value !== "object") return;

  const record = value as Record<string, unknown>;
  const nestedConnection = firstString(record, ["connectionId", "connection_id", "connection", "database"]) ?? options.connectionId;

  const directRef = firstString(record, [
    "table",
    "sourceName",
    "source",
    "source_name",
    "tableName",
    "table_name",
    "qualifiedName",
    "qualified_name",
    "ref"
  ]);
  if (directRef) tables.add(sourceNameToTable(directRef, state, nestedConnection));

  const schema = firstString(record, ["schema", "schemaName", "schema_name"]);
  const name = firstString(record, ["name", "entityName", "entity_name", "tableName", "table_name"]);
  if (schema && name) tables.add(sourceNameToTable(`${schema}.${name}`, state, nestedConnection));

  const kind = firstString(record, ["type", "kind", "entityType", "entity_type"]);
  const typedName = firstString(record, ["name", "id", "entityId", "entity_id"]);
  if (typedName && kind && ["source", "table", "semantic_source", "physical_table"].includes(normalizeRef(kind))) {
    tables.add(sourceNameToTable(typedName, state, nestedConnection));
  }

  for (const nested of Object.values(record)) {
    if (nested && typeof nested === "object") {
      addEntityDetailRef(nested, tables, state, { depth: depth + 1, connectionId: nestedConnection });
    }
  }
}

export async function extractTables(
  toolName: string,
  args: unknown,
  options: { fresh?: boolean; sourceMap?: SourceMapState } = {}
): Promise<string[]> {
  const a = args as Record<string, unknown> | undefined;
  if (!a || typeof a !== "object" || Array.isArray(a)) return [];

  // Prefer a pinned EffectivePolicy source map (Spec 98 §8.1 / §8.2); never silently rebuild on hot path.
  const state = options.sourceMap ?? await loadSourceMap(options);
  const connectionId = firstString(a, ["connectionId", "connection_id", "connection", "database"]);
  const tables = new Set<string>();

  switch (toolName) {
    case "sl_query":
    case "lucy_query":
    case "lucy_explain_query":
    case "data_query_run":
    case "data_query_explain": {
      const sourceName = (a.sourceName ?? a.source_name ?? a.source ?? a.table) as string | undefined;
      if (sourceName) tables.add(sourceNameToTable(sourceName, state, connectionId));
      collectMetricRefs(a.measures, tables, state, connectionId);
      for (const d of (a.dimensions as Array<{ field?: string }> | undefined) ?? []) {
        if (d?.field) addTableRefsFromText(d.field, tables, state, { connectionId });
      }
      // REQ-0183：filters／where 跳过结构化叶子的 value／values；其余容器仍全量扫描。
      for (const key of ["filters", "where"]) {
        collectTableRefs(a[key], tables, state, connectionId, "filter_or_where");
      }
      for (const key of ["segments", "joins", "join", "orderBy", "order_by", "sort", "sorts", "having", "groupBy", "group_by"]) {
        collectTableRefs(a[key], tables, state, connectionId, "generic");
      }
      break;
    }
    case "sl_read_source":
    case "lucy_read_source":
    case "lucy_freshness":
    case "data_schema_get": {
      // Accept the same alias set as mcp-proxy validateLucyToolArgs / upstream rewrite.
      const sourceName = (a.sourceName ?? a.source_name ?? a.source ?? a.table) as string | undefined;
      if (sourceName) tables.add(sourceNameToTable(sourceName, state, connectionId));
      if (Array.isArray(a.sources)) {
        for (const item of a.sources) {
          if (typeof item === "string" && item.trim()) {
            tables.add(sourceNameToTable(item, state, connectionId));
          }
        }
      }
      break;
    }
    case "sl_validate": {
      const sourceName = (a.sourceName ?? a.source ?? a.table) as string | undefined;
      if (sourceName) tables.add(sourceNameToTable(sourceName, state, connectionId));
      break;
    }
    case "entity_details": {
      addEntityDetailRef(a, tables, state, { connectionId });
      addEntityDetailRef(a.entities, tables, state, { directString: true, connectionId });
      break;
    }
    default:
      collectGenericToolTableRefs(a, tables, state, connectionId);
      break;
  }

  return [...tables].filter(Boolean);
}

/**
 * P0-1（Spec D3／D7）— 把 `(connectionId, sourceName)` 解析成不可变的
 * `CanonicalSourceKey`。
 *
 * **严格作用域**：只接受同一连接上的 sourceName。资产侧的 `boundKey` 由这条
 * 路径解析（D3「`connectionId`＋`source` 必须能解析为唯一 `boundKey`」）；
 * 跨连接同名 logical source 不会被这里的全局唯一回退掩盖 —— 那会让
 * 「另一连接上的同名 source」被当成命中（SC-07 要求 violation）。
 */
export async function resolveCanonicalSourceKey(
  connectionId: string,
  sourceName: string,
  options: { fresh?: boolean; sourceMap?: SourceMapState } = {}
): Promise<CanonicalSourceKey | null> {
  const state = options.sourceMap ?? await loadSourceMap(options);
  const normalizedConnection = normalizeRef(connectionId);
  const normalizedSource = normalizeRef(sourceName);
  if (!normalizedConnection || !normalizedSource) return null;
  const entry = state.forward.get(forwardSourceKey(normalizedConnection, normalizedSource));
  if (!entry) return null;
  return {
    connectionId: entry.connectionId,
    schema: entry.schema,
    sourceName: entry.sourceName,
    physicalTable: entry.physicalTable
  };
}

/**
 * P0-1 —— 与 ACL 裁决**同一份**已提交 sourceMap。
 *
 * 口径绑定的请求侧键采集必须与 ACL 用同一份，否则两侧会对「哪个 source 是
 * 哪个」产生分歧（SC-07 的双连接同名 logical source）。
 */
export async function committedSourceMap(): Promise<SourceMapState> {
  const runtime = await ensurePolicyRuntime();
  return runtime.sourceMap;
}

/**
 * REQ-0183 D-G5：明细 grain／dimensions 展开后、访问上游前，按同代暴露快照复核最终字段引用。
 */
export type QueryFieldExposureView = { sourceMap: SourceMapState; exposureSnapshot: ActivatedSnapshot };

export async function recheckQueryFieldExposureAfterAdaptation(
  args: unknown,
  options: { view: QueryFieldExposureView; userFilters: unknown; forcedFilters?: ForcedFiltersPayload }
): Promise<{ denyReason: string | null }> {
  // The policy compiler already owns a typed predicate. Never parse its emitted SQL literals
  // as column names (e.g. tenant='tenant.example'). Check all final fields and typed predicates.
  const filters = options.userFilters === undefined ? []
    : Array.isArray(options.userFilters) ? options.userFilters : [options.userFilters];
  const finalArgs = args && typeof args === "object" && !Array.isArray(args)
    ? { ...args as Record<string, unknown>, filters: [...filters, ...(options.forcedFilters?.or.flat() ?? [])] }
    : args;
  const exposureArgs = orderByExposureArgs(finalArgs);
  const declared = await loadDeclaredFieldsForTrimmedExposure(
    exposureArgs,
    options.view.sourceMap,
    options.view.exposureSnapshot
  );
  const verdict = validateQueryFieldsAgainstExposure(
    exposureArgs,
    sourceMapLookup(options.view.sourceMap, declared),
    options.view.exposureSnapshot
  );
  return { denyReason: verdict.denyReason };
}

/**
 * P0-1（Spec D7②）— 请求侧的规范源键采集。
 *
 * 采集集与 ACL 对 query／explain 的键集**同源**（复用 `extractTables`），
 * 禁止在口径绑定模块里另写一套前缀拼接。解析不到的引用（既不是已知
 * sourceName 也不是已知物理表）进 `unresolved`，由调用方按 fail-closed 处理。
 */
/**
 * P0-3 §4.5：从 filters／order_by 等字段采集未知 dotted 字面，供门闩 unresolved deny。
 * 与 ACL extractTables 分离，避免改写 table_forbidden 裁决。
 */
function collectUnresolvedDottedRefs(
  toolName: string,
  args: unknown,
  state: SourceMapState
): string[] {
  if (
    toolName !== "lucy_query" &&
    toolName !== "lucy_explain_query" &&
    toolName !== "sl_query" &&
    toolName !== "data_query_run" &&
    toolName !== "data_query_explain"
  ) {
    return [];
  }
  const a = args && typeof args === "object" && !Array.isArray(args)
    ? args as Record<string, unknown>
    : undefined;
  if (!a) return [];
  const connectionId = firstString(a, ["connectionId", "connection_id", "connection", "database"]);
  const unresolved = new Set<string>();
  const onString = (value: string): void => {
    const entries = sourceMapEntries(state);
    let matchedKnownRef = false;
    for (const { source, physical, connectionId: entryConnection } of entries) {
      if (connectionId && entryConnection !== normalizeRef(connectionId)) continue;
      if (hasDelimitedRef(value, physical) || hasDelimitedRef(value, source)) {
        matchedKnownRef = true;
        break;
      }
    }
    if (matchedKnownRef) return;
    const dottedRef = normalizeRef(value).match(/[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)+/);
    if (dottedRef?.[0]) unresolved.add(dottedRef[0]);
  };
  // REQ-0183：与 extractTables／collectTableRefs 共用引用位规则。
  for (const key of ["filters", "where"]) {
    visitQueryRefContainer(a[key], onString, "filter_or_where");
  }
  for (const key of ["segments", "joins", "join", "orderBy", "order_by", "sort", "sorts", "having", "groupBy", "group_by"]) {
    visitQueryRefContainer(a[key], onString, "generic");
  }
  return [...unresolved];
}

export async function collectCanonicalSourceKeys(
  toolName: string,
  args: unknown,
  options: { fresh?: boolean } = {}
): Promise<{ keys: CanonicalSourceKey[]; unresolved: string[] }> {
  const state = options.fresh ? await loadSourceMap(options) : await committedSourceMap();
  const tables = await extractTables(toolName, args, { sourceMap: state });
  const argsRecord = args && typeof args === "object" && !Array.isArray(args)
    ? args as Record<string, unknown>
    : undefined;
  const requestConnectionId = firstString(argsRecord ?? {}, ["connectionId", "connection_id", "connection", "database"]);
  const keys: CanonicalSourceKey[] = [];
  const unresolved: string[] = [];
  const seen = new Set<string>();
  for (const table of tables) {
    const entry = lookupReverse(table, state, requestConnectionId);
    if (!entry) {
      if (!unresolved.includes(table)) unresolved.push(table);
      continue;
    }
    const key: CanonicalSourceKey = {
      connectionId: entry.connectionId,
      schema: entry.schema,
      sourceName: entry.sourceName,
      physicalTable: entry.physicalTable
    };
    const id = canonicalSourceKeyDisplay(key);
    if (seen.has(id)) continue;
    seen.add(id);
    keys.push(key);
  }
  for (const ref of collectUnresolvedDottedRefs(toolName, args, state)) {
    if (!unresolved.includes(ref)) unresolved.push(ref);
  }
  return { keys, unresolved };
}

/** P0-1 — 两个规范源键是否指向同一个 (connection, source, physical table)。 */
export function canonicalSourceKeyEquals(a: CanonicalSourceKey, b: CanonicalSourceKey): boolean {
  return canonicalSourceKeyDisplay(a) === canonicalSourceKeyDisplay(b);
}

/**
 * P0-1 —— 当前 sourceMap 版本。绑定资产的 `boundKey` 由 sourceMap 解析，sourceMap
 * 漂移必须让已提交注册表失效（O1 §4.1⑤「解析依赖的完整核验」）。
 */
export async function currentSourceMapVersion(options: { fresh?: boolean; sourceMap?: SourceMapState } = {}): Promise<string> {
  const state = options.sourceMap ?? await loadSourceMap(options);
  return state.version;
}

/** P0-1 —— sourceMap 编译错误。存在即不可用（fail-closed）。 */
export async function currentSourceMapCompileError(options: { fresh?: boolean; sourceMap?: SourceMapState } = {}): Promise<string | undefined> {
  const state = options.sourceMap ?? await loadSourceMap(options);
  return state.compileError;
}

/**
 * P0-1 —— 读取 sourceMap 快照。调用方可在一次装载里复用同一份，避免重复重建。
 */
export async function loadSourceMapSnapshot(options: { fresh?: boolean } = {}): Promise<SourceMapState> {
  return loadSourceMap(options);
}

function discoveryKey(s: EffectiveSource) {
  return JSON.stringify([s.connectionId,s.schema,s.sourceName,s.table]);
}

export interface LucyCatalogOptions {
  channel?: "lucy_catalog" | "kx_catalog" | "canonical";
  page?: PageContext;
  /**
   * P1-75 §2.2 — 默认 true。握手只消费四元组与示例，不消费描述／grain，
   * 传 false 则不扫描 Manifest／Overlay（描述全部 missing）。独立 `lucy_catalog` 不传此项。
   */
  enrichDescriptions?: boolean;
  /** P1-75 §2.2 — 取消信号：在各异步阶段之间检查，已取消则抛出 AbortError。 */
  signal?: AbortSignal;
  /** P1-75 增量 B — 只加观测：调用方传入则写入各阶段毫秒数（permission_ms／enrich_ms／examples_ms）。 */
  timings?: Record<string, number>;
}

function catalogExampleSources(sources: CatalogSourceEntry[], prefixes: string[]): CatalogSourceEntry[] {
  return sources
    .filter((source) => !isSensitiveTable(source.table, prefixes))
    .sort((a, b) => a.connectionId.localeCompare(b.connectionId) || a.sourceName.localeCompare(b.sourceName));
}

function readSourceGuide(source: CatalogSourceEntry): string {
  return `Call lucy_read_source with ${JSON.stringify({ connectionId: source.connectionId, sourceName: source.sourceName })} before choosing fields.`;
}

async function readCatalogQueryFields(source: CatalogSourceEntry): Promise<{ measure?: string; dimension?: string }> {
  const paths = await loadContentPaths();
  const root = path.join(await catalogSemanticRoot(paths), source.connectionId);
  const files = [
    path.join(root, `${source.sourceName}.yaml`),
    path.join(root, source.schema, `${source.sourceName}.yaml`)
  ];
  for (const file of files) {
    try {
      const parsed = parse(await readFile(file, "utf8")) as {
        measures?: Array<{ name?: unknown }>;
        dimensions?: Array<{ name?: unknown }>;
        columns?: Array<{ name?: unknown; role?: unknown }>;
      };
      const measure = parsed.measures?.map((item) => item.name).find((name): name is string => typeof name === "string" && name.trim() !== "");
      if (!measure) continue;
      const namedDimension = parsed.dimensions?.map((item) => item.name).find((name): name is string => typeof name === "string" && name.trim() !== "");
      const timeColumn = parsed.columns?.find((item) => item.role === "time" && typeof item.name === "string")?.name;
      return { measure, dimension: namedDimension ?? (typeof timeColumn === "string" ? timeColumn : undefined) };
    } catch {
      // The next candidate layout may hold the source.
    }
  }
  return {};
}

async function buildCatalogExamples(
  sources: CatalogSourceEntry[],
  prefixes: string[],
  enrichDescriptions: boolean
): Promise<string[]> {
  const picked = catalogExampleSources(sources, prefixes)[0];
  if (!picked) return [];
  // Handshake path must not open source files. A missing measure also stays on this guide.
  if (!enrichDescriptions) return [readSourceGuide(picked)];
  const fields = await readCatalogQueryFields(picked);
  if (!fields.measure) return [readSourceGuide(picked)];
  const example: Record<string, unknown> = {
    connectionId: picked.connectionId,
    measures: [`${picked.sourceName}.${fields.measure}`],
    limit: 20
  };
  if (fields.dimension) example.dimensions = [{ field: `${picked.sourceName}.${fields.dimension}` }];
  return [
    `For questions about ${picked.sourceName}, call lucy_query with exactly this shape: ${JSON.stringify(example)}.`,
    "Do not rewrite semantic keys to short names; ACL requires explicit source-qualified keys."
  ];
}

export async function lucyCatalog(identity: Identity, options: LucyCatalogOptions = {}): Promise<Partial<PageInfo> & {
  connections: string[];
  sources: CatalogSourceEntry[];
  examples: string[];
}> {
  const signal = options.signal;
  const timings = options.timings;
  let stageStart = performance.now();
  const markStage = (name: string): void => {
    const now = performance.now();
    if (timings) timings[name] = Math.round((now - stageStart) * 10) / 10;
    stageStart = now;
  };
  // Spec 98 §8.2 / §8.5 — committed policy only; under global degrade Meta catalog is empty.
  const runtime = await ensurePolicyRuntime();
  signal?.throwIfAborted();
  if (runtime.degradedGlobal) {
    return { connections: [], sources: [], examples: [] };
  }
  const resolved = await effectivePermissions(identity);
  signal?.throwIfAborted();
  if (!resolved.ok) {
    return { connections: [], sources: [], examples: [] };
  }
  // Spec 149 §6 — 连接未就绪时，目录里既不出现连接，也不出现它的 source。
  const opsEvidenceHidden = resolved.permissions.connections.some((id) => isOpsEvidenceConnection(id))
    ? (await opsEvidenceReadinessDenial()) !== undefined
    : false;
  signal?.throwIfAborted();
  const connections = opsEvidenceHidden
    ? resolved.permissions.connections.filter((id) => !isOpsEvidenceConnection(id))
    : resolved.permissions.connections;
  // D0：先得到与现行相同的最终可返回集合，再增补描述／grain（D10）。
  const mask = options.channel === "kx_catalog" ? 2 : options.channel === "lucy_catalog" ? 1 : 3;
  const access = resolved.permissions.catalogAccess;
  const finalSources = resolved.permissions.sources
    .filter(source => !access || !options.channel || (access.sources[discoveryKey(source)] & mask) !== 0)
    .filter((source) => !(opsEvidenceHidden && isOpsEvidenceConnection(source.connectionId)))
    .map((source) => ({
      connectionId: source.connectionId,
      schema: source.schema,
      sourceName: source.sourceName,
      table: source.table
    }))
    .sort((a, b) => a.sourceName.localeCompare(b.sourceName));

  markStage("permission_ms");
  let sources: CatalogSourceEntry[] = finalSources.map((source) => ({
    ...source,
    description: null,
    descriptionState: "missing" as const
  }));
  let page: PageInfo | undefined;
  let listedConnections = connections;
  if (options.page) {
    const paths = await loadContentPaths();
    const result = await sourcePage(finalSources, await catalogSemanticRoot(paths), options.page);
    sources = result.sources;
    listedConnections = result.connections;
    page = {has_more:result.has_more, ...("next_cursor" in result ? {next_cursor:result.next_cursor} : {})};
  } else if (options.enrichDescriptions !== false) {
    try {
      const paths = await loadContentPaths();
      // D4a：索引扫盘范围 ⊆ 最终可见连接。legacy allow.tables 可能 connections=[]
      // 但仍有 sources——此时以 finalSources 的 connectionId 为准，避免空 scope 漏装描述。
      const connectionScope = uniqueSorted([
        ...(options.channel ? [] : connections),
        ...finalSources.map((source) => source.connectionId)
      ]);
      sources = await enrichCatalogSources(finalSources, {
        semanticLayerRoot: await catalogSemanticRoot(paths),
        connectionScope,
        timings
      });
    } catch {
      // 整根装载失败：目录本体仍返回，描述全部 missing（SC-09）
    }
  }

  sources = sources.map((source) => {
    const profile = runtime.sourceMap.forward.get(forwardSourceKey(source.connectionId, source.sourceName))?.hivePartition;
    return profile ? { ...source, partitionStatus: profile.status, partitionKeys: profile.keys } : source;
  });

  markStage("enrich_ms");
  const policy = aclPolicy(runtime.config);
  const rawExamples = await buildCatalogExamples(
    sources,
    policy.sensitiveTablePrefixes,
    options.enrichDescriptions !== false
  );

  // REQ-030-012 / SC-21 — examples／initialize 同源裁剪未暴露列名。
  const { rewriteCatalogExamplesForExposure } = await import("./field-exposure-discovery.js");
  const examples = await rewriteCatalogExamplesForExposure(rawExamples);
  signal?.throwIfAborted();
  markStage("examples_ms");

  if (!page && access && options.channel) {
    const visibleConnections = new Set(finalSources.map(source => source.connectionId));
    listedConnections = connections.filter(id => visibleConnections.has(id));
  }
  return {
    ...page,
    connections: listedConnections,
    sources,
    examples
  };
}

export async function kxCatalog(identity: Identity): Promise<{
  connections: string[];
  sources: Array<{ connectionId?: string; schema?: string; sourceName: string; table: string }>;
  examples: string[];
}> {
  // REQ-030-012 / SC-21 — examples 与 lucyCatalog 同源，已经过 rewriteCatalogExamplesForExposure。
  const catalog = await lucyCatalog(identity, {channel:"kx_catalog"});
  return {
    connections: catalog.connections,
    sources: catalog.sources,
    examples: catalog.examples
  };
}

export async function effectivePermissions(identity: Identity): Promise<RoleResolutionResult> {
  const runtime = await ensurePolicyRuntime();
  // Spec 98 §8.5 — under global degrade keep LKG permissions for Wiki Meta / identity;
  // DataPlane is still blocked in authorizeAndRewrite via degradedGlobal.
  if (runtime.degradedGlobal) {
    const lkg = runtime.byUserId.get(identity.userId);
    if (lkg) return lkg;
    // REQ-0171 T02（N-01）— 懒生成代次的 LKG：降级快照携带的 config／sourceMap／
    // 角色索引／编译参数集都是上一已提交代次的钉住输入，按需组合复现最后一代
    // 权限；不重读 access.yaml、不重载 source map。DataPlane 仍在
    // authorizeAndRewrite 里被 degradedGlobal 拦截。
    return resolvePinnedAgent(runtime, identity);
  }
  const cached = runtime.byUserId.get(identity.userId);
  if (cached) return cached;
  return resolvePinnedAgent(runtime, identity);
}

const MAX_LAZY_AGENT_RESULTS = 128;

function resolvePinnedAgent(runtime: EffectivePolicySnapshot, identity: Identity): Promise<RoleResolutionResult> {
  const subject = runtime.subjectResults;
  const sharedKey = subject && unconstrainedRoleSetKey(runtime.agentIndex.get(identity.userId));
  const cacheKey = sharedKey === undefined ? `subject:${identity.userId}` : `roles:${sharedKey}`;
  const cached = subject?.get(cacheKey);
  if (cached) {
    subject?.delete(cacheKey);
    subject?.set(cacheKey, cached);
    return cached;
  }
  const policy = aclPolicy(runtime.config);
  const resolving = resolveEffectivePermissions(identity, runtime.config, policy, {
    sourceMap: runtime.sourceMap,
    agentIndex: runtime.agentIndex,
    // REQ-0171 T02c.2 — 复用本代钉住的参数集与已提交角色索引；角色 miss
    // 只记入本代 memo，既不重读 live config 也不发起新的来源查询。
    roleCompileArgs: runtime.roleCompileArgs,
    roleCompileMemo: runtime.roleCompileMemo
  });
  if (subject) {
    if (subject.size >= MAX_LAZY_AGENT_RESULTS) {
      const oldest = subject.keys().next().value;
      if (oldest !== undefined) subject.delete(oldest);
    }
    subject.set(cacheKey, resolving);
    void resolving.catch(() => { if (subject.get(cacheKey) === resolving) subject.delete(cacheKey); });
  }
  return resolving;
}

export async function permissionSnapshot(identity: Identity): Promise<{
  roleIds: string[];
  hash: string;
  effectiveTablesCount: number;
  rolesJson: unknown;
  resolvedJson: unknown;
  capabilityDigest: string;
  toolClassificationVersion: string;
  policyVersion: string;
} | undefined> {
  const resolved = await effectivePermissions(identity);
  if (!resolved.ok) return undefined;
  const runtime = await ensurePolicyRuntime();
  return {
    roleIds: resolved.permissions.roleIds,
    hash: resolved.permissions.snapshotHash,
    effectiveTablesCount: resolved.permissions.tables.length,
    rolesJson: resolved.permissions.rolesJson,
    resolvedJson: resolved.permissions.resolvedJson,
    capabilityDigest: resolved.permissions.capabilityDigest,
    toolClassificationVersion: TOOL_CLASSIFICATION_VERSION,
    policyVersion: runtime.policyVersion
  };
}

export async function resolveEffectivePermissionsForAdmin(
  userId: string,
  options: { freshSourceMap?: boolean } = {}
): Promise<RoleResolutionResult> {
  const config = await getAccessConfig({ fresh: true });
  const policy = aclPolicy(config);
  return resolveEffectivePermissions({ userId, tokenLabel: "admin-preview", tokenHashPrefix: "admin-preview" }, config, policy, {
    freshSourceMap: options.freshSourceMap ?? true
  });
}

export async function previewRolePermissionsForAdmin(
  roleId: string,
  options: {
    freshSourceMap?: boolean;
    sourceMap?: SourceMapState;
    enabledTables?: Map<string, Set<string>>;
    role?: NonNullable<AccessConfig["roles"]>[string];
    /**
     * REQ-0171 T09 — the caller's OWN verified authority config. Supplied by the
     * split-WAL test profile writes so the preview never re-reads the legacy
     * access.yaml; legacy callers leave it unset and keep the file-based read.
     */
    config?: AccessConfig;
    /**
     * Reuse only the existing role compilation facts from this write window.
     * REQ-0172 Day-0 follow-up — when omitted, this call compiles through ONE
     * fresh `createPreviewRoleCompileMemo(createRowPolicyCatalogPhase())`
     * created below; an explicitly supplied memo is forwarded verbatim.
     */
    roleCompileMemo?: RoleCompileMemo;
  } = {}
): Promise<RoleResolutionResult> {
  const config = options.config ?? await getAccessConfig({ fresh: true });
  const policy = aclPolicy(config);
  const previewUserId = "__role_preview__";
  const candidateOperationId = currentAccessWriteCandidateOperationId();
  const enabledTables = options.enabledTables ?? (candidateOperationId ? await loadEnabledTablesByConnection() : undefined);
  const previewConfig: AccessConfig = {
    ...config,
    roles: options.role
      ? {
          ...(config.roles ?? {}),
          [roleId]: options.role
        }
      : config.roles,
    users: [
      ...config.users.filter((user) => user.id !== previewUserId),
      { id: previewUserId, role: roleId, enabled: true, tokens: [] }
    ]
  };
  // REQ-0172 Day-0 follow-up — a standalone call without an explicit memo
  // (the Role detail read path, the strict write path's semantic validation)
  // still compiles through ONE request-scoped preview memo carrying its own
  // catalogPhase: scoped selectors of this one call share a single fresh
  // Schema Manifest read/parse per resolved file instead of per-table whole
  // catalog reads against the process-global stat/epoch display cache (the
  // 3,200-table / 655MiB control-plane blow-up of the GET detail path). The
  // memo is created fresh per call and dropped with it: it is NEVER seeded
  // from the committed role index and crosses neither requests nor
  // generations, so the compilation stays an independent observation of the
  // current configuration. The candidate pre-application verification is
  // unaffected — `compileRoleCached` checks the candidate digest BEFORE any
  // memo lookup, so a stale candidate still fails closed.
  const roleCompileMemo = options.roleCompileMemo
    ?? createPreviewRoleCompileMemo(createRowPolicyCatalogPhase());
  return resolveEffectivePermissions({ userId: previewUserId, tokenLabel: "admin-preview", tokenHashPrefix: "admin-preview" }, previewConfig, policy, {
    freshSourceMap: options.freshSourceMap ?? true,
    candidateOperationId,
    verifyPreparedDependencies: true,
    ...(options.sourceMap ? { sourceMap: options.sourceMap } : {}),
    enabledTables,
    roleCompileMemo
  });
}

/**
 * Spec 100 / Spec 14 §0.0a — Admin dryRun / save preview for a candidate Agent
 * (including `constraints`) without writing access.yaml.
 */
export async function previewAgentPermissionsForAdmin(
  user: AccessConfig["users"][number],
  options: {
    freshSourceMap?: boolean;
    roleOverrides?: AccessConfig["roles"];
    /**
     * REQ-0172 C1（WRC-01 第二峰收敛）— 调用方共享的请求级编译上下文：
     * 单请求内 `buildSourceMapFromDisk` 与 `loadEnabledTablesByConnection` 各至多一次，
     * 宽 Role 编译按 `roleCompileMemo`（按角色集 digest 键控）复用。
     * 不传时保持既有独立构建行为（不破坏既有调用契约）。
     */
    sourceMap?: SourceMapState;
    enabledTables?: Map<string, Set<string>>;
    roleCompileMemo?: RoleCompileMemo;
  } = {}
): Promise<RoleResolutionResult> {
  const config = await getAccessConfig({ fresh: true });
  const policy = aclPolicy(config);
  const previewConfig: AccessConfig = {
    ...config,
    roles: options.roleOverrides
      ? {
          ...(config.roles ?? {}),
          ...options.roleOverrides
        }
      : config.roles,
    users: [
      ...config.users.filter((existing) => existing.id !== user.id),
      user
    ]
  };
  // REQ-0172 v1.2 T5 — like `previewRolePermissionsForAdmin`, a standalone
  // Agent preview compiles through ONE request-scoped phase memo, so every
  // scoped table of a wide Role shares a single Schema Manifest read/parse
  // instead of one whole-file parse per table.
  return resolveEffectivePermissions(
    { userId: user.id, tokenLabel: "admin-preview", tokenHashPrefix: "admin-preview" },
    previewConfig,
    policy,
    {
      freshSourceMap: options.freshSourceMap ?? true,
      sourceMap: options.sourceMap,
      enabledTables: options.enabledTables,
      roleCompileMemo: options.roleCompileMemo ?? createPreviewRoleCompileMemo(createRowPolicyCatalogPhase())
    }
  );
}

/**
 * Lucy v0.25 (L25-14 §3.2) — does a source-map entry match the table identity the
 * Admin asked for?
 *
 * The comparison is case-insensitive on the schema, exactly like the runtime's
 * selector matching: the source map lower-cases the schema name when it reads the
 * Manifest file names, so a requested `BIDM` must still find the entry that carries
 * `bidm`. The entry's `schemaDisplay` keeps the on-disk case for diagnostics.
 */
export function sourceMapEntryMatchesTable(
  entry: SourceMapEntry,
  table: { connection: string; schema: string; name: string }
): boolean {
  const connection = normalizeRef(table.connection);
  const schema = normalizeRef(table.schema);
  const name = normalizeRef(table.name);
  if (entry.connectionId !== connection) return false;
  if (entry.schema !== schema) return false;
  return entry.sourceName === name || entry.physicalTable === name;
}

/**
 * Lucy v0.25 (L25-14 §3.2 / §5.3) — read-only preview entry point.
 *
 * Resolves ONE subject against an in-memory CANDIDATE configuration through the
 * runtime's own compile path (`resolveEffectivePermissions`). Nothing is written,
 * the committed policy is not swapped in, and no second permission algebra is
 * introduced: the preview and the runtime share this exact function.
 *
 * The candidate is built by the caller (draft overlaid on the current config) and
 * is never read back from disk, so a preview can never describe a stale baseline.
 */
export async function previewSubjectPermissionsForCandidate(
  candidate: AccessConfig,
  subject: {
    userId: string;
    name?: string;
    enabled?: boolean;
    role?: string;
    roles?: string[];
    constraints?: unknown;
  },
  options: {
    freshSourceMap?: boolean;
    sourceMap?: SourceMapState;
    enabledTables?: Map<string, Set<string>>;
    /** Caller-provided digest of `enabledTables`; recomputed when omitted. */
    enabledTablesDigest?: string;
    /**
     * REQ-0172 W2a — optional request-scoped role-compile memo. When supplied,
     * role compilations with an identical input digest within the same preview
     * phase are performed once and reused. The caller owns the memo lifecycle;
     * omitting it keeps the historical per-call independent compilation.
     */
    roleCompileMemo?: RoleCompileMemo;
  } = {}
): Promise<RoleResolutionResult> {
  const policy = aclPolicy(candidate);
  previewFullSubjectMergeCount += 1;
  const previewUser = {
    id: subject.userId,
    name: subject.name ?? subject.userId,
    enabled: subject.enabled ?? true,
    ...(subject.role !== undefined ? { role: subject.role } : {}),
    ...(subject.roles !== undefined ? { roles: subject.roles } : {}),
    ...(subject.constraints !== undefined ? { constraints: subject.constraints } : {}),
    tokens: []
  } as AccessConfig["users"][number];
  const previewConfig: AccessConfig = {
    ...candidate,
    users: [...candidate.users.filter((user) => user.id !== subject.userId), previewUser]
  };
  return resolveEffectivePermissions(
    { userId: subject.userId, tokenLabel: "admin-preview", tokenHashPrefix: "admin-preview" },
    previewConfig,
    policy,
    {
      freshSourceMap: options.freshSourceMap ?? true,
      sourceMap: options.sourceMap,
      enabledTables: options.enabledTables,
      enabledTablesDigest: options.enabledTablesDigest,
      roleCompileMemo: options.roleCompileMemo
    }
  );
}

/**
 * REQ-0172 Day-0 — preview-phase allocation evidence counters (test seam).
 *
 * `previewFullSubjectMergeCount`: full runtime subject merges triggered through
 * `previewSubjectPermissionsForCandidate` (capabilities materialization +
 * snapshot hash + resolvedJson + per-Agent diagnostic steps). The row-policy
 * preview must NOT consume this path any more (its per-Agent product is final
 * rows only); other Admin surfaces still may.
 *
 * `previewFinalRowsOnlyResolutionCount`: lean per-Agent final-rows resolutions
 * performed by `resolvePreviewAgentFinalRows`.
 */
let previewFullSubjectMergeCount = 0;
let previewFinalRowsOnlyResolutionCount = 0;

export function previewFullSubjectMergeCountForTests(): number {
  return previewFullSubjectMergeCount;
}

export function previewFinalRowsOnlyResolutionCountForTests(): number {
  return previewFinalRowsOnlyResolutionCount;
}

/**
 * REQ-0172 Day-0 — the row-policy preview's LEAN per-Agent resolution.
 *
 * The preview needs, per affected Agent, exactly two observables: the failure
 * reason (fail-closed) and `finalRowsBySource`. The historical implementation
 * ran the FULL runtime subject merge per Agent (`resolveEffectivePermissions`
 * via `previewSubjectPermissionsForCandidate`): it materializes Tool×Source
 * capability tuples, computes the `makePermissions` snapshot hash (a stable-JSON
 * serialization of the whole capability array + resolvedJson, hashed), builds
 * `resolvedJson` / `rolesJson` / per-Agent copies of every Role's selector
 * traces, clones the candidate's users array per call and re-scans it — then the
 * preview session RETAINED that whole tree per Agent until the phase ended.
 * At Day-0 scale (≈2,800 sources × ≈500 cohort Agents) this retention alone
 * pushed the control-plane process past the supervised RSS replacement
 * threshold; two legitimate overlapping editor previews doubled it.
 *
 * This function runs the IDENTICAL permission algebra through the IDENTICAL
 * helpers, in the IDENTICAL branch order, as `resolveEffectivePermissions`:
 *   enabled → source-map compile error → role-set shape → legacy / role loop
 *   (same memoized `compileRoleFromArguments`) → capability build + dedupe →
 *   personal constraints compile → per-source final rows + limit enforcement.
 * Only the final product is returned; every intermediate (capabilities, refs,
 * diagnostics) becomes collectable garbage instead of session-retained
 * structure. Nothing crosses requests; the caller-owned role-compile memo and
 * key interner are phase-scoped.
 */
export type PreviewAgentFinalRowsResolution =
  | { ok: true; finalRowsBySource: Record<string, RowGrant> | undefined }
  | { ok: false; reason: string };

export async function resolvePreviewAgentFinalRows(input: {
  /** The candidate configuration the preview runs on. */
  config: AccessConfig;
  /**
   * The Agent's record in `config.users` — the same record
   * `resolveEffectivePermissions` would select for this subject.
   */
  user: AccessConfig["users"][number];
  context: AdminPermissionContext;
  roleCompileMemo?: RoleCompileMemo;
  /** Phase-scoped key interner (see compileFinalRowsBySource). */
  internSourceKey?: (key: string) => string;
  /**
   * REQ-0172 Day-0 follow-up — the phase's manifest read/parse memo,
   * forwarded to role-compile misses and to the personal-constraints compile,
   * so this resolution never leans on the process-global stat/epoch cache.
   */
  catalogPhase?: RowPolicyCatalogPhase;
}): Promise<PreviewAgentFinalRowsResolution> {
  previewFinalRowsOnlyResolutionCount += 1;
  const { config, user, context } = input;
  const selected = buildAgentMeta(user);
  if (!selected.enabled) return { ok: false, reason: "agent_disabled" };
  const state = context.sourceMap;
  if (state.compileError) {
    return { ok: false, reason: `source_map_compile_failed:${state.compileError}` };
  }
  const roleSet = selected.roleSet;
  if (!roleSet.ok) return { ok: false, reason: roleSet.reason };
  if (roleSet.roleIds.length === 0) {
    if (selected.hasConstraints) {
      // Spec 100: constraints require DataPlane capability sources from Role Set.
      return { ok: false, reason: "constraints_source_not_in_capability" };
    }
    // Legacy single-`allow` Agents carry no role-based FinalRows — the runtime
    // merge returns permissions WITHOUT `finalRowsBySource`; mirror exactly
    // that absence (the preview fails closed per table through
    // `row_policy_no_applicable_grant`, unchanged).
    return { ok: true, finalRowsBySource: undefined };
  }

  const roleCompileArgs: RoleCompileArgumentSet = {
    policy: aclPolicy(config),
    state,
    enabledTables: context.enabledTables,
    templates: rowPolicyTemplateCatalogOf(config),
    defaults: config.defaults,
    enabledTablesDigest: context.enabledTablesDigest,
    catalogPhase: input.catalogPhase
  };
  const compiledRoles: CompiledRole[] = [];
  for (let ordinal = 0; ordinal < roleSet.roleIds.length; ordinal += 1) {
    await touchCompileRoleSlice();
    const roleId = roleSet.roleIds[ordinal];
    const compiled = await compileRoleFromArguments(
      roleCompileArgs,
      roleId,
      config.roles?.[roleId],
      undefined,
      ordinal,
      input.roleCompileMemo
    );
    if (!compiled.ok) return { ok: false, reason: compiled.reason };
    compiledRoles.push(compiled.role);
  }
  await touchCompileRoleSlice();
  // REQ-0172 Day-0 / Batch-0 — FinalRows are source-keyed. Building the
  // Tools×Sources capability cartesian here (then immediately collapsing it
  // with `seen.has(key)` inside `compileFinalRowsBySource`) only amplified
  // peak RSS on wide Roles (≈2,800 sources × N tools) and pushed the
  // control-plane process past the supervised replacement threshold. OR-merge
  // row grants across the Role Set at source grain — identical algebra to
  // `dedupeCapabilities` + per-source collapse, without the cartesian.
  const capabilityRefs = mergeCapabilitySourceRefs(compiledRoles);
  await touchCompileRoleSlice();
  let constraintsMap: Map<string, ResolvedRowPolicyPredicate[]> | undefined;
  if (selected.hasConstraints) {
    const compiledConstraints = await compileAgentConstraints(selected.constraints, capabilityRefs, input.catalogPhase);
    if (!compiledConstraints.ok) return { ok: false, reason: compiledConstraints.reason };
    constraintsMap = compiledConstraints.constraints.bySource;
  }
  const compiledFinalRows = compileFinalRowsBySource(capabilityRefs, constraintsMap, input.internSourceKey);
  if (!compiledFinalRows.ok) return { ok: false, reason: compiledFinalRows.reason };
  return { ok: true, finalRowsBySource: compiledFinalRows.finalRowsBySource };
}

/**
 * REQ-0172 Day-0 — one candidate Role compiled for the PREVIEW impact surface.
 *
 * The preview previously compiled each candidate Role through a full synthetic
 * SUBJECT merge (it built a synthetic user holding that Role and ran the whole
 * per-subject pipeline, diagnostics and snapshot hash included) only to read
 * `permissions.capabilities` off the result. This is the same compile through
 * the runtime's own `compileRoleCached` (same memo, same invocation counting),
 * returning the Role's capabilities directly — no synthetic subject, no
 * diagnostic fan-out, and NEVER bound to an ambient write candidate (same as
 * the historical preview path, which did not forward a candidate operation).
 */
export interface PreviewRoleCompilation {
  compiled: CompiledRoleResult;
  /**
   * REQ-0172 Day-0 / Batch-0 — source-keyed row grants for the preview impact
   * surface and per-table attribution. Intentionally NOT the Tools×Sources
   * capability cartesian: preview grant lookup and final-rows limit checks are
   * source-keyed, and retaining `tools × sources` per candidate Role pushed
   * wide-Role preview phases past the control-plane RSS budget.
   */
  sourceRefs?: CapabilitySourceRef[];
}

export async function compileRoleForPreview(
  roleId: string,
  context: AdminPermissionContext,
  roleCompileMemo?: RoleCompileMemo,
  /**
   * The configuration the role definition is read from. Defaults to the
   * context's config; preview sessions pass their CANDIDATE (draft overlaid on
   * the baseline), exactly like the historical synthetic-subject path read the
   * role from its candidate config.
   */
  config: AccessConfig = context.config,
  /**
   * REQ-0172 Day-0 follow-up — the preview phase's manifest read/parse memo,
   * steering compile misses to fresh phase reads instead of the process-global
   * stat/epoch display cache.
   */
  catalogPhase?: RowPolicyCatalogPhase
): Promise<PreviewRoleCompilation> {
  const compiled = await compileRoleCached(
    roleId,
    config.roles?.[roleId],
    aclPolicy(config),
    context.sourceMap,
    context.enabledTables,
    undefined,
    0,
    rowPolicyTemplateCatalogOf(config),
    {
      defaults: config.defaults,
      enabledTablesDigest: context.enabledTablesDigest,
      memo: roleCompileMemo,
      catalogPhase
    }
  );
  if (!compiled.ok) return { compiled };
  return {
    compiled,
    // Source-grain projection of the same compiled Role `buildCapabilities`
    // would expand — one entry per granted source, identical rowGrant per
    // physical/source alias attribution downstream.
    sourceRefs: capabilitySourceRefsFromRole(compiled.role)
  };
}

/**
 * Spec 174 §3.1 — read-only inputs for one Admin display batch. Built from
 * pure reads: it never updates the identity config cache, `sourceMapState`
 * or the committed EffectivePolicy, so display preparation cannot change
 * runtime authorization.
 */
export interface AdminPermissionContext {
  config: AccessConfig;
  sourceMap: SourceMapState;
  enabledTables: Map<string, Set<string>>;
  accessConfigDigest: string;
  sourceMapVersion: string;
  enabledTablesDigest: string;
  toolClassificationVersion: string;
}

export async function buildAdminPermissionContext(
  config: AccessConfig,
  options: { sourceMap?: SourceMapState; enabledTables?: Map<string, Set<string>> } = {}
): Promise<AdminPermissionContext> {
  const [built, enabledTables] = await Promise.all([
    options.sourceMap ? Promise.resolve(options.sourceMap) : buildSourceMapFromDisk(Date.now()),
    options.enabledTables ? Promise.resolve(options.enabledTables) : loadEnabledTablesByConnection()
  ]);
  const sourceMap = built ?? emptySourceMapState(Date.now(), "source_map_unavailable");
  return {
    config,
    sourceMap,
    enabledTables,
    accessConfigDigest: computeAccessConfigDigest(config),
    sourceMapVersion: sourceMap.version,
    enabledTablesDigest: computeEnabledTablesDigest(enabledTables),
    toolClassificationVersion: TOOL_CLASSIFICATION_VERSION
  };
}

/**
 * REQ-0172 W3（Spec §4 授权摘要）— 单次授权摘要请求内共享的角色编译 memo。
 *
 * 种子与 `resolveEffectivePermissionsBatchForAdmin` 的历史内部 memo 完全一致：
 * 以当前已提交按角色索引为种子（输入摘要错配即 miss，跨提交命中仍受
 * `reuseAcrossCommits` 闸约束）。本趟 miss 只记入这个实例，请求结束随引用一起
 * 丢弃，绝不回写已提交索引，也没有跨请求 TTL。同一请求内的主体解析
 * （`resolveEffectivePermissionsBatchForAdmin`／`previewSubjectPermissionsForCandidate`）
 * 与逐角色贡献编译（`compileRoleForAdmin`）持同一实例时，同一角色在完全相同
 * 的编译输入下实际编译至多一次——消除授权摘要 CR-05 的双编译。
 */
export function createAdminSummaryRoleCompileMemo(): RoleCompileMemo {
  return createSeededRoleCompileMemo(effectivePolicyRef?.roleIndex ?? EMPTY_ROLE_POLICY_INDEX).memo;
}

/** Spec 174 §3.1 — one context, the existing per-Agent resolver for every id. */
export async function resolveEffectivePermissionsBatchForAdmin(
  userIds: string[],
  context: AdminPermissionContext,
  options: { reusePreparedRoles?: boolean; roleCompileMemo?: RoleCompileMemo } = {}
): Promise<Map<string, RoleResolutionResult>> {
  const policy = aclPolicy(context.config);
  const results = new Map<string, RoleResolutionResult>();
  const agentIndex = createAgentMetaIndex(context.config);
  const byRoleSet = new Map<string, RoleResolutionResult>();
  // REQ-0171 T02 — Admin 展示趟同样以已提交角色索引为种子（指纹错配即未命中，
  // 候选购件仍在 memo 之前优先）；展示结果只读，不合并回已提交索引。
  // REQ-0172 W3 — 调用方可共享一个请求级 memo（与上方 helper 同一种子）；
  // 省略时保持本函数既有行为：每趟自建独立种子 memo。
  const roleCompileMemo = options.roleCompileMemo ?? createSeededRoleCompileMemo(
    effectivePolicyRef?.roleIndex ?? EMPTY_ROLE_POLICY_INDEX
  ).memo;
  const candidateOperationId = options.reusePreparedRoles ? currentAccessWriteCandidateOperationId() : undefined;
  for (const userId of userIds) {
    // Enabled Agents with the same ordered Roles and no personal constraints
    // have the same permissions and diagnostic ordinals in this batch.
    const key = unconstrainedRoleSetKey(agentIndex.get(userId));
    const cached = key === undefined ? undefined : byRoleSet.get(key);
    const result = cached ?? await resolveEffectivePermissions(
      { userId, tokenLabel: "admin-preview", tokenHashPrefix: "admin-preview" },
      context.config,
      policy,
      {
        sourceMap: context.sourceMap, enabledTables: context.enabledTables, enabledTablesDigest: context.enabledTablesDigest,
        roleCompileMemo, candidateOperationId, agentIndex
      }
    );
    if (key !== undefined && cached === undefined) byRoleSet.set(key, result);
    results.set(userId, result);
  }
  return results;
}

/**
 * One Role compiled ON ITS OWN.
 *
 * The merged `EffectivePermissions.sources` of an Agent is a UNION over its
 * Roles, and a union loses "which table came from which Role". Any surface
 * that needs per-Role attribution must therefore compile each Role
 * separately — it may not take the merged result and try to split it.
 *
 * P1-3 §4.3 makes this normative ("不得复用合并结果再尝试拆分"), and P1-2 §2.2
 * needs the same thing for its role-source column.
 */
export interface PerRoleCompilation {
  roleId: string;
  ok: boolean;
  /** Failure reason; present only when `ok` is false. */
  reason?: string;
  /** This Role's own capabilities (tool × source × rowGrant). Never merged with other Roles. */
  capabilities?: EffectiveCapability[];
  /** This Role's own granted sources. */
  sources?: EffectiveSource[];
  /** This Role's own data-plane tools. */
  dataPlaneTools?: string[];
  /** This Role's own meta tools. */
  metaTools?: string[];
}

/**
 * Compile a single Role against an existing admin context.
 *
 * Shares the exact compiler the runtime uses, so the contribution shown in the
 * Admin surfaces is the contribution the runtime enforces.
 *
 * REQ-0172 W3 — `options.roleCompileMemo` 让调用方在同一请求内共享角色编译；
 * 省略时保持既有行为（每次调用独立编译，不读任何 memo）。
 */
export async function compileRoleForAdmin(
  roleId: string,
  context: AdminPermissionContext,
  options: { roleCompileMemo?: RoleCompileMemo } = {}
): Promise<PerRoleCompilation> {
  const policy = aclPolicy(context.config);
  const compiled = await compileRoleCached(
    roleId,
    context.config.roles?.[roleId],
    policy,
    context.sourceMap,
    context.enabledTables,
    undefined,
    0,
    rowPolicyTemplateCatalogOf(context.config),
    {
      defaults: context.config.defaults,
      enabledTablesDigest: context.enabledTablesDigest,
      candidateOperationId: currentAccessWriteCandidateOperationId(),
      memo: options.roleCompileMemo
    }
  );
  if (!compiled.ok) return { roleId, ok: false, reason: compiled.reason };
  return {
    roleId,
    ok: true,
    capabilities: buildCapabilities(compiled.role.dataPlaneTools, compiled.role.sources, compiled.role.sourceGrants),
    sources: compiled.role.sources,
    dataPlaneTools: compiled.role.dataPlaneTools,
    metaTools: compiled.role.metaTools
  };
}

/** P1-59: fresh, target-scoped compiler inputs, never a display-cache version.
 * Use the compiler's own template expansion and selector predicate. In particular,
 * a new matching source or enabled membership changes this closure, whereas an
 * unrelated source outside an explicit selector does not invalidate a preview.
 */
export async function roleCompileInputClosureForAdmin(
  roleId: string,
  context: AdminPermissionContext,
  /** REQ-0172 W2b — optional request/window-scoped role-compile memo (see compileRoleForAdmin). */
  roleCompileMemo?: RoleCompileMemo
): Promise<unknown> {
  const role = context.config.roles?.[roleId];
  const model = normalizePermissionModelVersion(role);
  const expansion = await expandTemplateSelectorsForCompile(
    roleId, role?.allow?.tableSelectors ?? [], rowPolicyTemplateCatalogOf(context.config),
    model.ok ? model.version : 2
  );
  const declared = configList(role?.allow?.connections, [], { normalize: true });
  const catalogBound = role?.allow?.source_scope === "catalog_bound";
  const connections = catalogBound
    ? resolveCatalogConnections(roleId, declared, context.enabledTables)
    : { ok: true as const, connections: declared };
  const selectorMatchers = !catalogBound && expansion.ok
    ? expansion.selectors.map((selector) => compileSelectorMatcher(selector))
    : [];
  const entries = [...context.sourceMap.forward.values()].filter((entry) =>
    catalogBound
      ? connections.ok && connections.connections.includes(entry.connectionId)
      : expansion.ok && selectorMatchers.some((matches) => matches(entry))
  ).map((entry) => ({ ...entry, enabled: isInEnabledTableRange(entry, context.enabledTables) }))
    .sort((a, b) => canonicalSourceKeyDisplay({ ...a, physicalTable: a.physicalTable }).localeCompare(
      canonicalSourceKeyDisplay({ ...b, physicalTable: b.physicalTable })
    ));
  return {
    classification: context.toolClassificationVersion,
    sourceCompileError: context.sourceMap.compileError ?? null,
    connections, entries,
    compiled: fingerprintCompiledRole(await compileRoleForAdmin(roleId, context, { roleCompileMemo }))
  };
}

/**
 * REQ-0172 C2（WRC-01 stableJson 尖刺消除）— 编译结果摘要化：
 * 以编译输出的确定性指纹（`snapshotHash`＋`capabilityDigest`＋sources 计数）代替完整
 * compiled 对象参与 `sha256Hex(stableJson(...))`，消掉对 2,800+ 项 sources 数组的递归
 * 字符串化分配峰值。判别语义不退化：同一角色集与 manifest 的编译输入产生同一 fingerprint，
 * 不同输入产生不同 fingerprint（`snapshotHash` 本身已经是 compiled 内容 hash）。
 */
function fingerprintCompiledRole(compiled: PerRoleCompilation):
  | { ok: true; sourceDigest: string; capabilityCount: number; sourceCount: number }
  | { ok: false; reason: string } {
  if (!compiled.ok) {
    return { ok: false, reason: compiled.reason ?? "unknown" };
  }
  return {
    ok: true,
    sourceDigest: sha256Hex(stableJson(
      (compiled.sources ?? [])
        .map((source) => `${source.connectionId}:${source.schema}:${source.sourceName}`)
        .sort()
    )),
    capabilityCount: Array.isArray(compiled.capabilities) ? compiled.capabilities.length : 0,
    sourceCount: Array.isArray(compiled.sources) ? compiled.sources.length : 0
  };
}

/** Spec 174 §3.3 — the compile inputs a display permission result was derived from. */
export type DisplayPolicyInputs = Pick<
  AdminPermissionContext,
  "accessConfigDigest" | "sourceMapVersion" | "enabledTablesDigest" | "toolClassificationVersion"
>;

export function displayPolicyInputsOf(context: AdminPermissionContext): DisplayPolicyInputs {
  return {
    accessConfigDigest: context.accessConfigDigest,
    sourceMapVersion: context.sourceMapVersion,
    enabledTablesDigest: context.enabledTablesDigest,
    toolClassificationVersion: context.toolClassificationVersion
  };
}

/**
 * Spec 174 §3.3 — whether the *currently* committed runtime policy was
 * compiled from the same access / source map / enabled tables / classifier
 * inputs and is not degraded. Read-only (never commits); evaluated at each
 * response so cached display results follow runtime commits and degrades.
 */
export function runtimeConsistencyForInputs(inputs: DisplayPolicyInputs | null): "matched" | "unconfirmed" {
  if (!inputs) return "unconfirmed";
  const status = getPolicyRuntimeStatus();
  const matched = status.policyVersion !== ""
    && !status.degradedGlobal
    && status.degradedAgents.length === 0
    && status.accessConfigDigest === inputs.accessConfigDigest
    && status.sourceMapVersion === inputs.sourceMapVersion
    && status.enabledTablesDigest === inputs.enabledTablesDigest
    && effectivePolicyRef?.toolClassificationVersion === inputs.toolClassificationVersion;
  return matched ? "matched" : "unconfirmed";
}

function coversAllEnabledConnections(connections: string[], enabledSourceKeys: string[]): boolean {
  if (connections.includes("*")) return true;
  const required = new Set(enabledSourceKeys.map((key) => key.split("\0")[0]).filter(Boolean));
  if (required.size === 0) return false;
  const granted = new Set(connections.map((id) => normalizeRef(id)));
  for (const connectionId of required) {
    if (!granted.has(connectionId)) return false;
  }
  return true;
}

function finalRowsAreUnrestricted(permissions: EffectivePermissions): boolean {
  const rows = permissions.finalRowsBySource;
  // Legacy direct-allow has no row policy. A recorded grant that is not "all" blocks unscoped tools.
  if (!rows) return true;
  return Object.values(rows).every((grant) => grant.kind === "all");
}

async function exposureAllowsInstanceWide(): Promise<boolean> {
  const { loadServingGeneration, snapshotHasAnyTrimmedOrExpectedFault } = await import("./field-exposure.js");
  const snapshot = await loadServingGeneration();
  return snapshot.admissionMode === "OPEN" && !snapshotHasAnyTrimmedOrExpectedFault(snapshot);
}

/**
 * REQ-0142 §3.2 — visibility and call share this predicate. Reads only the committed snapshot.
 */
async function hasFullInventoryAccess(
  permissions: EffectivePermissions,
  runtime: EffectivePolicySnapshot
): Promise<boolean> {
  if (runtime.sourceMap.compileError || runtime.sourceMap.forward.size === 0) return false;
  const enabled = runtime.enabledSourceKeys;
  if (enabled.length === 0) return false;
  if (!coversAllEnabledConnections(permissions.connections, enabled)) return false;
  const prefixes = aclPolicy(runtime.config).sensitiveTablePrefixes;
  if (prefixes.length > 0) {
    const required = sensitiveTables(runtime.sourceMap, prefixes);
    if (required.length > 0 && !required.every((table) => permissions.tables.includes(normalizeRef(table)))) return false;
  }
  if (!finalRowsAreUnrestricted(permissions)) return false;
  if (!(await exposureAllowsInstanceWide())) return false;
  if (permissions.tables.includes("*")) return true;
  const granted = new Set(permissions.sources.map((source) => enabledSourceKey(source.connectionId, source.table)));
  return enabled.every((key) => granted.has(key));
}

/**
 * REQ-0147 D1 — 只读全库清单判定入口：拒绝正文等消费方用它判断身份是否通过
 * REQ-0142 §3.2 全库清单门禁。内部只调用现有 `hasFullInventoryAccess`，
 * 不复制六条条件；解析失败按未通过处理（fail closed）。
 */
export async function hasFullInventoryAccessForIdentity(identity: Identity): Promise<boolean> {
  const runtime = await ensurePolicyRuntime();
  const resolved = await effectivePermissions(identity);
  if (!resolved.ok) return false;
  return hasFullInventoryAccess(resolved.permissions, runtime);
}

const METRIC_QA_META_TOOLS = new Set([
  "lucy_catalog", "kx_catalog", "wiki_search", "wiki_read",
  "lucy_skill_search", "lucy_skill_read", "lucy_certified_route", "lucy_report_template",
  "data_catalog_list", "wiki_get", "skill_search", "skill_get", "data_template_run"
]);

/** Metric discovery requires a QA surface; Ops grants never imply that grant. */
export function hasMetricQaSurface(permissions: EffectivePermissions): boolean {
  return permissions.tools.includes("*") || permissions.tools.some((tool) =>
    (DATA_PLANE_TOOL_SET.has(tool) && tool !== DATA_QUERY_COMPILE_TOOL) ||
    METRIC_QA_META_TOOLS.has(tool) || METRIC_SIDECAR_TOOL_SET.has(tool)
  ) || permissions.capabilities.some((capability) =>
    DATA_PLANE_TOOL_SET.has(capability.tool) && capability.tool !== DATA_QUERY_COMPILE_TOOL
  );
}

/**
 * REQ-0376 — zero implicit grant for `self_identity_get`.
 *
 * - Role path: at least one valid Role's `allow.tools` explicitly names the canonical
 *   tool. `user.allow.tools` is never merged.
 * - Legacy direct-allow path (no Role): only an explicit canonical name in the raw
 *   legacy `user.allow.tools` counts (`"*"` never implies it).
 */
export function hasExplicitSelfIdentityGrant(permissions: EffectivePermissions): boolean {
  if (permissions.legacyAllow || permissions.roleIds.length === 0) {
    if (!permissions.legacyAllow) return false;
    // Raw legacy tools (not expanded wildcard) must name the canonical tool explicitly.
    return Array.isArray(permissions.tools) && permissions.tools.includes(SELF_IDENTITY_GET_TOOL);
  }
  return permissions.roleIds.some((roleId) => {
    const roleTools = permissions.roleMetaTools?.[roleId];
    return Array.isArray(roleTools) && roleTools.includes(SELF_IDENTITY_GET_TOOL);
  });
}

/**
 * REQ-0376 — request-time O(1) read of the precomputed bounded self-identity scope.
 *
 * Reads only the committed policy snapshot (no catalog scan, no sorting, no business DB),
 * re-checks degradedGlobal / recovery, and removes ops-evidence sources while that
 * connection is not ready.
 */
export async function resolveSelfIdentityRuntimeScope(identity: Identity): Promise<
  | {
      ok: true;
      policyVersion: string;
      snapshotHash: string;
      granted: boolean;
      scope: SelfIdentityScopeSummary;
    }
  | { ok: false; reason: string }
> {
  if (isAccessRecoveryRequired()) return { ok: false, reason: "policy_degraded_deny" };
  const runtime = await ensurePolicyRuntime().catch(() => null);
  if (!runtime || runtime.degradedGlobal || !runtime.policyVersion) {
    return { ok: false, reason: "policy_degraded_deny" };
  }
  const resolved = await effectivePermissions(identity);
  if (!resolved.ok) return { ok: false, reason: resolved.reason };
  let scope: SelfIdentityScopeSummary = resolved.permissions.selfIdentityScope
    ?? { scopeState: "unavailable", sources: [] };
  if (scope.sources.some((source) => isOpsEvidenceConnection(source.connection))) {
    const denial = await opsEvidenceReadinessDenial();
    if (denial !== undefined) {
      const remaining = scope.sources.filter((source) => !isOpsEvidenceConnection(source.connection));
      scope = {
        scopeState: scope.scopeState === "not_granted" ? "not_granted" : "partial",
        sources: remaining
      };
    }
  }
  return {
    ok: true,
    policyVersion: runtime.policyVersion,
    snapshotHash: resolved.permissions.snapshotHash,
    granted: hasExplicitSelfIdentityGrant(resolved.permissions),
    scope
  };
}

export async function allowedToolNames(identity: Identity): Promise<string[]> {
  // Spec 98 §8.2 — listTools must use committed EffectivePolicy (same as authorizeAndRewrite).
  const runtime = await ensurePolicyRuntime();
  const resolved = await effectivePermissions(identity);
  if (!resolved.ok) return [];
  const policy = aclPolicy(runtime.config);

  // REQ-0252 — canonical role grants (e.g. `data_query_run`) must also expose their
  // internal legacy handler names so `tools/list` filtering and proxy helpers match
  // before `projectToolsListForProfile` projects the wire surface.
  const expandCanonicalGrants = (list: readonly string[]): string[] => {
    const expanded: string[] = [];
    for (const item of list) {
      expanded.push(item);
      const resolvedEntry = resolveToolOrAlias(item);
      if (resolvedEntry?.matchedAs === "canonical") {
        expanded.push(...expandCanonicalGrantToLegacy(resolvedEntry.entry.canonicalName));
      }
    }
    return expanded;
  };

  const tools = (resolved.permissions.tools.includes("*")
    ? [...policy.knownTools]
    : expandCanonicalGrants(resolved.permissions.tools))
    .filter((tool) => tool !== DATA_QUERY_COMPILE_TOOL || (
      (resolved.permissions.compileBindings?.length ?? 0) > 0 &&
      !resolved.permissions.legacyAllow &&
      resolved.permissions.roleIds.length > 0
    ));

  // L25-16 — 控制面授予独立于数据面：可见性只看 `allow.ops`，不要求任何数据面能力。
  const opsTools = expandCanonicalGrants(resolved.permissions.opsTools ?? []);

  const capabilityTools = new Set(expandCanonicalGrants(resolved.permissions.capabilities.map((capability) => capability.tool)));
  const fullInventory = await hasFullInventoryAccess(resolved.permissions, runtime);

  const listed = uniqueSorted([...tools, ...opsTools].filter((tool) => {
    if (absoluteDenyOrUnclassifiedReason(tool)) return false;
    if (!policy.knownTools.has(tool) || policy.denyTools.has(tool)) return false;
    // Spec 98 §8.5 — global degrade hides DataPlane / data Meta from listTools; Wiki may remain.
    if (runtime.degradedGlobal && isDegradedBlockedTool(tool)) return false;
    // REQ-0142 / REQ-0147 — tools/list and tools/call share hasFullInventoryAccess.
    // Partial roles do not see the unscoped metadata tools (REQ-0147 adds
    // entity_details / sl_validate to the REQ-0142 search-tool pair).
    if ((policy.sensitiveMetadataTools.has(tool) || UNSCOPED_METADATA_GATE_TOOLS.has(tool)) && !fullInventory) return false;
    // ⚠️ 控制面分支必须**先于** `lucy_` 前缀分支：控制面工具名以 `lucy_ops_` 开头，
    //    若先落到前缀分支会被误要求数据面能力（Spec §3.1 规则 2 / G12）。
    if (CONTROL_PLANE_TOOL_SET.has(tool)) return opsTools.includes(tool);
    // REQ-0242 — Metric sidecar discovery tools are strictly gated by LUCY_METRICS_MCP_ENABLED + certified metrics below.
    if (METRIC_SIDECAR_TOOL_SET.has(tool)) return false;
    // REQ-0248 — Data modeling handoff tool requires BOTH modules.data_modeling.enabled=true AND explicit role grant
    // (never auto-granted to existing read-only or wildcard tools:["*"] roles).
    if (tool === DATA_HANDOFF_PREPARE_TOOL) {
      if (!isDataModelingEnabled()) return false;
      return resolved.permissions.tools.includes(DATA_HANDOFF_PREPARE_TOOL);
    }
    // REQ-0377 — discovery shows data_query_compile only with at least one
    // valid explicit (role, compile, concrete source) binding. Legacy allow
    // and wildcard expansion never create one.
    if (tool === DATA_QUERY_COMPILE_TOOL) {
      return (resolved.permissions.compileBindings?.length ?? 0) > 0 &&
        !resolved.permissions.legacyAllow &&
        resolved.permissions.roleIds.length > 0;
    }
    // REQ-0376 — self identity requires a pre-wildcard explicit grant and is hidden
    // during access recovery (degradedGlobal already filtered above).
    if (tool === SELF_IDENTITY_GET_TOOL) {
      if (isAccessRecoveryRequired()) return false;
      return hasExplicitSelfIdentityGrant(resolved.permissions);
    }
    const wildcardTables = resolved.permissions.tables.includes("*");
    // P-GATE-03: DataPlane visible iff ≥1 capability — except legacy tables:* (capability list empty by design).
    if (DATA_PLANE_TOOL_SET.has(tool)) return wildcardTables || capabilityTools.has(tool);
    if (CONTEXT_TOOL_SET.has(tool)) return resolved.permissions.roleIds.length > 0 && !resolved.permissions.legacyAllow;
    if (tool.startsWith("lucy_") || tool === "kx_catalog" || tool === "data_catalog_list") {
      return wildcardTables || resolved.permissions.capabilities.length > 0;
    }
    return true;
  }));
  if (frozenDetailConfigured() && (listed.includes("lucy_query") || listed.includes("data_query_run")) && !policy.denyTools.has("lucy_fetch_detail")) {
    listed.push("lucy_fetch_detail");
  }
  if (!runtime.degradedGlobal && isMetricsMcpEnabled() && (await hasCertifiedMetricsForMcp())) {
    if (hasMetricQaSurface(resolved.permissions)) {
      for (const metricTool of METRIC_SIDECAR_TOOLS) {
        if (!isMetricToolDenied(policy, metricTool)) listed.push(metricTool);
      }
    }
  }
  return uniqueSorted(listed);
}

// ─── EffectivePolicy compile / submit (Spec 98 §8 / WP-I5) ───────────────────

/** Spec 177 — one degraded identity. `reason` stays the machine string; `diagnostic` is optional detail. The Admin UI turns `reason` into repair copy. */
export interface PolicyDegradeIssue {
  agentId: string;
  /** Machine reason. The Admin UI turns this into repair copy. */
  reason: string;
  diagnostic?: IdentityCompileDiagnostic;
}

export interface PolicyRuntimeStatus {
  policyVersion: string;
  degradedGlobal: boolean;
  degradedAgents: string[];
  /** Per-agent compile failure, or one global issue when the config cannot be read. Spec 177 adds `diagnostic` on identity failures. */
  issues: PolicyDegradeIssue[];
  accessConfigDigest: string;
  sourceMapVersion: string;
  /** Spec 131 — sha256 of normalized connections→enabled_tables; feeds policyVersion. */
  enabledTablesDigest: string;
}

interface EffectivePolicySnapshot {
  policyVersion: string;
  accessConfigDigest: string;
  sourceMapVersion: string;
  toolClassificationVersion: string;
  enabledTablesDigest: string;
  /** REQ-0142 — enabled source keys excluding lucy-ops, pinned at commit / hydrate. */
  enabledSourceKeys: string[];
  /** Spec 177 — content root provenance is pinned with the committed generation. */
  contentRoot: string;
  contentRootSource: string;
  degradedGlobal: boolean;
  degradedAgents: Set<string>;
  config: AccessConfig;
  sourceMap: SourceMapState;
  byUserId: Map<string, RoleResolutionResult>;
  /** Bounded generation-local composition for the split profile. */
  subjectResults?: Map<string, Promise<RoleResolutionResult>>;
  /** REQ-0171 T02 — 已提交的按角色不可变编译索引（Spec §2 `RolePolicyIndex` 第一片）。 */
  roleIndex: RolePolicyIndex;
  /**
   * REQ-0171 T02c.2 — 本代钉住的角色编译参数集（policy／确切 sourceMap／启用表
   * map/digest／模板目录／defaults／字段绑定证明），请求时路径只用它编译，
   * 不读 live config、不发起新的来源查询。
   */
  roleCompileArgs: RoleCompileArgumentSet;
  /**
   * REQ-0171 T02c.2 — 本代请求时角色编译 memo：以 `roleIndex` 为种子，miss 的
   * 编译只记入本代；随快照更换被丢弃（绝不跨 revision）。
   */
  roleCompileMemo: RoleCompileMemo;
  /** REQ-0171 T02b.1 — 已提交的按 Agent 轻量元数据索引（Spec §2 `AgentMetaIndex` 第一片）。 */
  agentIndex: AgentMetaIndex;
  /** Spec 131 — expandable Roles (v1 prefix / catalog_bound): canonical source keys at last commit. */
  expandableScopeSourceKeys: Map<string, Set<string>>;
}

let effectivePolicyRef: EffectivePolicySnapshot | null = null;
/** Serialize commits so concurrent Admin saves each observe the latest disk (no coalesce). */
let commitTail: Promise<void> = Promise.resolve();

const DEGRADED_META_DATA_TOOLS = new Set([
  "lucy_catalog",
  "kx_catalog",
  "dictionary_search",
  "discover_data",
  "connection_list",
  "data_catalog_list",
  // REQ-0376 — never serve a partial identity card after global degrade / access recovery.
  SELF_IDENTITY_GET_TOOL
]);

export function computeAccessConfigDigest(config: AccessConfig): string {
  return createHash("sha256").update(stableJson(config)).digest("hex");
}

/** Spec 131 — enabled_tables digest participates in policyVersion for catalog_bound. */
export function computeEnabledTablesDigest(enabledByConnection: Map<string, Set<string>>): string {
  const normalized: Record<string, string[]> = {};
  for (const connectionId of [...enabledByConnection.keys()].sort((a, b) => a.localeCompare(b))) {
    normalized[connectionId] = [...(enabledByConnection.get(connectionId) ?? [])].sort((a, b) => a.localeCompare(b));
  }
  return createHash("sha256").update(stableJson(normalized)).digest("hex");
}

export function computePolicyVersion(
  accessConfigDigest: string,
  sourceMapVersion: string,
  toolClassificationVersion: string = TOOL_CLASSIFICATION_VERSION,
  enabledTablesDigest: string = ""
): string {
  return createHash("sha256")
    .update(`${accessConfigDigest}||${sourceMapVersion}||${toolClassificationVersion}||${enabledTablesDigest}`)
    .digest("hex");
}

/** REQ-0133 Phase A — committed config 内的有效 Agent id 集合（懒编译台账口径）。 */
function configUserIds(config: AccessConfig): Set<string> {
  const ids = new Set<string>();
  for (const user of config.users ?? []) {
    if (user?.id) ids.add(user.id);
  }
  return ids;
}

function policyDegradeIssues(snapshot: EffectivePolicySnapshot | null): PolicyDegradeIssue[] {
  if (!snapshot) return [];
  if (snapshot.degradedGlobal) {
    return [{ agentId: "", reason: "access_config_unreadable" }];
  }
  const issues: PolicyDegradeIssue[] = [];
  for (const agentId of [...snapshot.degradedAgents].sort()) {
    const resolved = snapshot.byUserId.get(agentId);
    if (resolved && !resolved.ok) {
      issues.push({
        agentId,
        reason: resolved.reason,
        ...(resolved.diagnostic ? { diagnostic: resolved.diagnostic } : {})
      });
      continue;
    }
    if (resolved?.ok) {
      issues.push({ agentId, reason: "agent_compile_failed" });
      continue;
    }
    // REQ-0171 T02（N-01）— 懒生成代次的提交期降级集合由角色级工件推导，
    // 逐主体结果要等请求时组合才存在；这里按同一已提交输入推导精确原因。
    const meta = snapshot.agentIndex.get(agentId);
    if (!meta || !meta.enabled) {
      issues.push({ agentId, reason: "agent_compile_failed" });
      continue;
    }
    if (snapshot.sourceMap.compileError) {
      issues.push({ agentId, reason: `source_map_compile_failed:${snapshot.sourceMap.compileError}` });
      continue;
    }
    if (!meta.roleSet.ok) {
      issues.push({ agentId, reason: meta.roleSet.reason });
      continue;
    }
    const steps: RoleCompileStep[] = [];
    let derivedReason: string | null = null;
    let failedRoleId: string | undefined;
    for (const [ordinal, roleId] of meta.roleSet.roleIds.entries()) {
      const entry = snapshot.roleIndex.get(roleId);
      if (!entry) continue;
      if (entry.artifact.ok) {
        steps.push({ roleId, ordinal, status: "compiled" });
        continue;
      }
      derivedReason = entry.artifact.reason;
      failedRoleId = roleId;
      for (const step of entry.artifact.failureSteps ?? []) {
        steps.push({ ...step, ordinal });
      }
      for (let i = ordinal + 1; i < meta.roleSet.roleIds.length; i += 1) {
        steps.push({ roleId: meta.roleSet.roleIds[i], ordinal: i, status: "not_run" });
      }
      break;
    }
    if (derivedReason) {
      issues.push({
        agentId,
        reason: derivedReason,
        diagnostic: {
          declaredRoleIds: [...meta.roleSet.roleIds],
          steps,
          failedRoleId,
          contentRoot: snapshot.contentRoot,
          contentRootSource: snapshot.contentRootSource,
          sourceMapVersion: snapshot.sourceMap.version,
          sourceMapConnectionIds: uniqueSorted([...snapshot.sourceMap.forward.values()].map((entry) => entry.connectionId))
        }
      });
      continue;
    }
    issues.push({ agentId, reason: "agent_compile_failed" });
  }
  return issues;
}

export function getPolicyRuntimeStatus(): PolicyRuntimeStatus {
  return policyRuntimeStatus(effectivePolicyRef);
}

function policyRuntimeStatus(snapshot: EffectivePolicySnapshot | null): PolicyRuntimeStatus {
  return {
    policyVersion: snapshot?.policyVersion ?? "",
    degradedGlobal: snapshot?.degradedGlobal ?? false,
    degradedAgents: snapshot ? [...snapshot.degradedAgents].sort() : [],
    issues: policyDegradeIssues(snapshot),
    accessConfigDigest: snapshot?.accessConfigDigest ?? "",
    sourceMapVersion: snapshot?.sourceMapVersion ?? "",
    enabledTablesDigest: snapshot?.enabledTablesDigest ?? ""
  };
}

/** Spec 98 §8.4 — shared healthy signal for /api/health and /api/admin/policy-runtime. */
export function isPolicyRuntimeHealthy(status: PolicyRuntimeStatus = getPolicyRuntimeStatus()): boolean {
  return !status.degradedGlobal && status.degradedAgents.length === 0 && status.policyVersion !== "";
}

/** Test helper: clear compiled runtime so the next ensure/commit rebuilds. */
export function resetEffectivePolicyForTests(): void {
  effectivePolicyRef = null;
  commitTail = Promise.resolve();
  policyRoleCompileInvocationCount = 0;
  policyRoleCompilePhysicalCount = 0;
}

/** REQ-0133 Phase A — 懒编译层查询：该 Agent 在已提交运行时里是否已有编译条目。 */
export function policyRuntimeHasCompiledAgent(agentId: string): boolean {
  return effectivePolicyRef?.byUserId.has(agentId) ?? false;
}

/**
 * REQ-0179 — synchronous Current Identity snapshot for MCP initialize instructions.
 *
 * Zero I/O: reads only the in-process committed `effectivePolicyRef` (agentIndex +
 * config.roles); never scans disk, never occupies an INSTRUCTIONS_WORK_MAX_CONCURRENT
 * slot. Returns null when no snapshot is committed or global policy is degraded —
 * callers fall back to an agentId-only projection so a legitimate handshake never fails.
 */
export function getCommittedCurrentIdentity(userId: string): CurrentIdentityProjection | null {
  const snapshot = effectivePolicyRef;
  if (!snapshot || snapshot.degradedGlobal) return null;
  const entry = snapshot.agentIndex.get(userId);
  const user = entry?.user ?? snapshot.config?.users?.find((candidate) => candidate?.id === userId);
  if (!user) return null;
  return projectCurrentIdentityFromConfig(userId, {
    users: [user],
    roles: snapshot.config?.roles ?? {}
  });
}

/**
 * REQ-0133 §2.1(3) — 单 Agent 懒编译：与启动全量编译同输入（runtime.config +
 * runtime.sourceMap），结果写入 runtime.byUserId 并按既有口径登记 degrade。
 * 返回 unknown_agent 表示该 id 不在 committed config 内（永远不可编译）。
 */
export async function compileAgentForLazyWarmup(agentId: string): Promise<"compiled" | "unknown_agent"> {
  const runtime = await ensurePolicyRuntime();
  if (runtime.degradedGlobal) throw new Error("policy_degraded_global");
  if (!runtime.agentIndex.has(agentId)) return "unknown_agent";
  if (runtime.byUserId.has(agentId)) return "compiled";
  const resolved = await resolvePinnedAgent(runtime,
    { userId: agentId, tokenLabel: "policy-compile", tokenHashPrefix: "policy-compile" });
  if (!runtime.subjectResults) runtime.byUserId.set(agentId, resolved);
  if (!resolved.ok && (
    resolved.reason.startsWith("role_resolution_failed")
    || resolved.reason.startsWith("source_map_compile_failed")
  )) {
    runtime.degradedAgents.add(agentId);
    console.error(`[acl] policy_degraded_deny agent=${agentId} cause=${resolved.reason}`);
  }
  return "compiled";
}

/**
 * Spec 98 §8.2 — runtimeAck only when runtime digest matches the just-written config
 * and global degrade is clear. Per-agent degrade is surfaced via degradedAgents / banner (I6);
 * it must not roll back an otherwise successful Admin write of a legal candidate.
 */
export function evaluateRuntimeAck(
  status: PolicyRuntimeStatus,
  expectedAccessConfigDigest: string
): boolean {
  return (
    !status.degradedGlobal
    && status.accessConfigDigest === expectedAccessConfigDigest
    && status.policyVersion !== ""
  );
}

function expandableScopeSourceKeys(
  config: AccessConfig,
  state: SourceMapState,
  enabledByConnection?: Map<string, Set<string>>
): Map<string, Set<string>> {
  const keysByRole = new Map<string, Set<string>>();
  for (const [roleId, role] of Object.entries(config.roles ?? {})) {
    const modelVersion = normalizePermissionModelVersion(role);
    if (!modelVersion.ok) continue;
    const scope = typeof role?.allow?.source_scope === "string" ? normalizeRef(role.allow.source_scope) : undefined;
    if (scope === "catalog_bound") {
      if (modelVersion.version !== 2 || !enabledByConnection) continue;
      const declaredConnections = configList(role?.allow?.connections, [], { normalize: true });
      if (declaredConnections.includes("*") && !isCatalogExplorerRoleId(roleId)) continue;
      const resolved = isCatalogExplorerRoleId(roleId)
        ? [...enabledByConnection.keys()]
        : declaredConnections;
      if (resolved.length === 0) continue;
      const keys = new Set(
        catalogBoundSources(resolved, state, enabledByConnection).map((source) =>
          canonicalSourceKeyDisplay({
            connectionId: source.connectionId,
            schema: source.schema,
            sourceName: source.sourceName,
            physicalTable: source.table
          })
        )
      );
      keysByRole.set(roleId, keys);
      continue;
    }
    if (modelVersion.version !== 1) continue;
    const selectors = Array.isArray(role.allow?.tableSelectors) ? role.allow.tableSelectors : [];
    const keys = new Set<string>();
    let hasPrefix = false;
    for (const selector of selectors) {
      if (selector?.prefix === undefined) continue;
      hasPrefix = true;
      const matches = compileSelectorMatcher(selector);
      for (const entry of state.forward.values()) {
        if (!matches(entry)) continue;
        keys.add(canonicalSourceKeyDisplay(entry));
      }
    }
    if (hasPrefix) keysByRole.set(roleId, keys);
  }
  return keysByRole;
}

async function emitPolicyScopeExpanded(
  roleId: string,
  beforeKeys: Set<string>,
  afterKeys: Set<string>,
  sourceMapVersion: string
): Promise<void> {
  const added = [...afterKeys].filter((key) => !beforeKeys.has(key)).sort((a, b) => a.localeCompare(b));
  const removed = [...beforeKeys].filter((key) => !afterKeys.has(key)).sort((a, b) => a.localeCompare(b));
  console.warn(
    `[acl] policy_scope_expanded roleId=${roleId} sourcesBefore=${beforeKeys.size} sourcesAfter=${afterKeys.size} added=${added.length} sourceMapVersion=${sourceMapVersion}`
  );
  try {
    const { recordConfigChange } = await import("../admin/audit.js");
    await recordConfigChange({
      filePath: "webui/config/access.yaml",
      changeType: "policy_scope_expanded",
      actorType: "system",
      source: "acl_policy_compile",
      assetKind: "governance",
      targetId: roleId,
      writeStatus: "committed",
      oldSummary: { sourcesBefore: beforeKeys.size, sourceMapVersion, keys: [...beforeKeys].sort() },
      newSummary: { sourcesAfter: afterKeys.size, sourceMapVersion, added, removed, keys: [...afterKeys].sort() }
    });
  } catch (err) {
    console.error("[acl] failed to record policy_scope_expanded", err);
  }
}

async function recordPolicyDegradeEvent(input: {
  changeType: "policy_degraded_enter" | "policy_degraded_recover" | "policy_degraded_scope_changed";
  degradedGlobal: boolean;
  degradedAgents: string[];
  policyVersion: string;
  errorReason?: string;
  addedAgents?: string[];
  removedAgents?: string[];
}): Promise<void> {
  try {
    const { recordConfigChange } = await import("../admin/audit.js");
    await recordConfigChange({
      filePath: "webui/config/access.yaml",
      changeType: input.changeType,
      actorType: "system",
      source: "acl_policy_compile",
      assetKind: "governance",
      writeStatus: input.changeType === "policy_degraded_recover" ? "committed" : "failed",
      errorReason: input.errorReason,
      newSummary: {
        degradedGlobal: input.degradedGlobal,
        degradedAgents: input.degradedAgents,
        policyVersion: input.policyVersion,
        addedAgents: input.addedAgents ?? [],
        removedAgents: input.removedAgents ?? []
      }
    });
  } catch (err) {
    console.error("[acl] failed to record policy degrade event", err);
  }
}

function isDegradedBlockedTool(toolName: string): boolean {
  return classifyTool(toolName) === "DataPlane" || DEGRADED_META_DATA_TOOLS.has(toolName);
}

/**
 * REQ-0133 §2.1(3) — 逐条验证快照里的编译结果：ok 条目重算 snapshotHash 防语义
 * 漂移；失败条目沿用编译期口径仅登记 role/source_map 前缀为 degrade。任一条目
 * 验证失败（校验和成立但内容与当前编译口径漂移）→ 调用方删整份坏快照并回退编译。
 */
function verifySnapshotAgentEntry(
  entry: unknown
): { result: RoleResolutionResult; compileFailed: boolean } | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const record = entry as {
    ok?: unknown;
    reason?: unknown;
    diagnostic?: unknown;
    failedRoleId?: unknown;
    permissions?: unknown;
  };
  if (typeof record.ok !== "boolean") return null;
  if (!record.diagnostic || typeof record.diagnostic !== "object" || Array.isArray(record.diagnostic)) return null;
  if (record.ok) {
    if (!record.permissions || typeof record.permissions !== "object" || Array.isArray(record.permissions)) return null;
    const permissions = record.permissions as EffectivePermissions;
    const { snapshotHash, ...rest } = permissions;
    if (typeof snapshotHash !== "string" || snapshotHash === "") return null;
    const recomputed = makePermissions(rest as Omit<EffectivePermissions, "snapshotHash">);
    if (recomputed.snapshotHash !== snapshotHash) return null;
    return {
      result: {
        ok: true,
        permissions: recomputed,
        diagnostic: record.diagnostic as IdentityCompileDiagnostic
      },
      compileFailed: false
    };
  }
  if (typeof record.reason !== "string" || record.reason === "") return null;
  const result: RoleResolutionResult = {
    ok: false,
    reason: record.reason,
    diagnostic: record.diagnostic as IdentityCompileDiagnostic,
    ...(typeof record.failedRoleId === "string" ? { failedRoleId: record.failedRoleId } : {})
  };
  return {
    result,
    compileFailed: record.reason.startsWith("role_resolution_failed")
      || record.reason.startsWith("source_map_compile_failed")
  };
}

/**
 * REQ-0133 §2.1(2) — 快照命中水合：byUserId 从快照恢复，config / sourceMap 用
 * 本次提交刚读到的同指纹输入；缺席 Agent 登记懒编译。结构损坏 → 删除坏快照
 * 并返回 false（回退编译路径，fail-closed）。
 */
async function hydratePolicyRuntimeFromSnapshot(
  content: Buffer,
  context: {
    config: AccessConfig;
    state: SourceMapState;
    policyVersion: string;
    accessConfigDigest: string;
    enabledTables: Map<string, Set<string>>;
    enabledTablesDigest: string;
    enabledSourceKeys: string[];
    expandableScopeKeys: Map<string, Set<string>>;
  }
): Promise<boolean> {
  const parsed = parsePolicySnapshotContent(content);
  if (!parsed || parsed.policyVersion !== context.policyVersion) {
    await deletePolicySnapshotFile().catch(() => undefined);
    return false;
  }
  // The v1 envelope proves mapping identity, but does not prove the field catalog
  // used by scoped grants. Rebind from source for any snapshot with field-bound ACL.
  const fieldBound = Object.values(context.config.roles ?? {}).some((role) => {
    const selectors = role?.allow?.tableSelectors;
    return Array.isArray(selectors) && selectors.some((selector) =>
      typeof selector?.row_access === "string" && normalizeRef(selector.row_access) === "scoped"
    );
  }) || context.config.users.some((user) => user?.constraints != null);
  if (fieldBound) return false;

  const configIds = configUserIds(context.config);
  const byUserId = new Map<string, RoleResolutionResult>();
  const degradedAgents = new Set<string>();
  for (const agentId of configIds) {
    const verified = verifySnapshotAgentEntry(parsed.byUserIdEntries.get(agentId));
    if (!verified) {
      await deletePolicySnapshotFile().catch(() => undefined);
      return false;
    }
    byUserId.set(agentId, verified.result);
    if (verified.compileFailed) degradedAgents.add(agentId);
  }
  const roleCompileContext = createGenerationRoleCompileContext({
    config: context.config,
    state: context.state,
    enabledTables: context.enabledTables,
    enabledTablesDigest: context.enabledTablesDigest,
    committedIndex: EMPTY_ROLE_POLICY_INDEX
  });
  effectivePolicyRef = {
    policyVersion: context.policyVersion,
    accessConfigDigest: context.accessConfigDigest,
    sourceMapVersion: context.state.version,
    toolClassificationVersion: TOOL_CLASSIFICATION_VERSION,
    enabledTablesDigest: context.enabledTablesDigest,
    enabledSourceKeys: context.enabledSourceKeys,
    contentRoot: "",
    contentRootSource: "snapshot",
    degradedGlobal: false,
    degradedAgents,
    config: context.config,
    sourceMap: context.state,
    byUserId,
    roleIndex: EMPTY_ROLE_POLICY_INDEX,
    roleCompileArgs: roleCompileContext.roleCompileArgs,
    roleCompileMemo: roleCompileContext.roleCompileMemo,
    agentIndex: createAgentMetaIndex(context.config),
    expandableScopeSourceKeys: context.expandableScopeKeys
  };
  if (degradedAgents.size > 0) {
    await recordPolicyDegradeEvent({
      changeType: "policy_degraded_enter",
      degradedGlobal: false,
      degradedAgents: [...degradedAgents].sort(),
      policyVersion: context.policyVersion,
      errorReason: "agent_compile_failed"
    });
  }
  registerWarmupAgents({
    totalAgents: configIds.size,
    compiledAgentIds: [...byUserId.keys()],
    pendingAgentIds: [...configIds].filter((id) => !byUserId.has(id))
  });
  return true;
}

type StagedPolicyCommit = {
  content: string;
  /** Pre-parsed projection of `content`; avoids a second whole-document parse on the write path. */
  parsedConfig?: AccessConfig;
  candidateOperationId?: string;
  beforePublish: (status: PolicyRuntimeStatus) => Promise<void>;
};

async function commitEffectivePolicyUnlocked(
  staged?: StagedPolicyCommit,
  prepareRolesOnly = false,
  confirmedReadOnlyContent?: string
): Promise<PolicyRuntimeStatus> {
  const compileGeneration = ++policyCompileGeneration;
  const previous = effectivePolicyRef;
  const configPath = await resolveAccessConfigPath();

  let accessYamlContent = "";
  let config: AccessConfig;
  try {
    const content = staged?.content ?? confirmedReadOnlyContent ?? await readFile(configPath, "utf-8");
    accessYamlContent = content;
    let parsed: unknown;
    try {
      if (staged?.parsedConfig) {
        parsed = staged.parsedConfig;
      } else {
        const { parseAccessYamlDocument } = await import("../yaml-parse-async.js");
        parsed = await parseAccessYamlDocument(content);
      }
    } catch (err) {
      throw err;
    }
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as AccessConfig).users)) {
      throw new Error("invalid_access_config_shape");
    }
    config = parsed as AccessConfig;
  } catch (err) {
    if (staged) throw err;
    const degradedRoleContext = previous
      ? { roleCompileArgs: previous.roleCompileArgs, roleCompileMemo: previous.roleCompileMemo }
      : createGenerationRoleCompileContext({
          config: { users: [] },
          state: emptySourceMapState(Date.now()),
          enabledTables: undefined,
          enabledTablesDigest: "",
          committedIndex: EMPTY_ROLE_POLICY_INDEX
        });
    const degraded: EffectivePolicySnapshot = {
      policyVersion: previous?.policyVersion ?? "",
      accessConfigDigest: previous?.accessConfigDigest ?? "",
      sourceMapVersion: previous?.sourceMapVersion ?? "",
      toolClassificationVersion: TOOL_CLASSIFICATION_VERSION,
      enabledTablesDigest: previous?.enabledTablesDigest ?? "",
      enabledSourceKeys: previous?.enabledSourceKeys ?? [],
      contentRoot: previous?.contentRoot ?? "",
      contentRootSource: previous?.contentRootSource ?? "default",
      degradedGlobal: true,
      degradedAgents: new Set(),
      config: previous?.config ?? { users: [] },
      sourceMap: previous?.sourceMap ?? emptySourceMapState(Date.now()),
      byUserId: previous?.byUserId ?? new Map(),
      subjectResults: previous?.subjectResults,
      roleIndex: previous?.roleIndex ?? EMPTY_ROLE_POLICY_INDEX,
      roleCompileArgs: degradedRoleContext.roleCompileArgs,
      roleCompileMemo: degradedRoleContext.roleCompileMemo,
      agentIndex: previous?.agentIndex ?? EMPTY_AGENT_META_INDEX,
      expandableScopeSourceKeys: previous?.expandableScopeSourceKeys ?? new Map()
    };
    const wasDegraded = Boolean(previous?.degradedGlobal);
    effectivePolicyRef = degraded;
    // Spec 98 §8.5 — keep LKG identity/config cache so Wiki Meta can still resolve under wiki ACL.
    if (previous?.policyVersion) {
      primeAccessConfigCache(previous.config, configPath);
    } else {
      invalidateAccessConfigCache();
    }
    console.error("[acl] policy_degraded_global: access.yaml parse/load failed", err);
    if (!wasDegraded) {
      await recordPolicyDegradeEvent({
        changeType: "policy_degraded_enter",
        degradedGlobal: true,
        degradedAgents: [],
        policyVersion: degraded.policyVersion,
        errorReason: err instanceof Error ? err.message : String(err)
      });
    }
    return getPolicyRuntimeStatus();
  }

  // Lucy v0.25 (L25-14 §5.3) — an unresolved access-config recovery must fail closed
  // even when the file parses: the on-disk state is not known to be the intended one,
  // so the data plane must not serve rows under an unverified policy.
  //
  // Spec §14.3.1 — the MARKER state is checked here, not the full intent state:
  // the affected data plane must not depend on the availability of the audit
  // store. The unterminated intents are verified at process startup and before
  // every access write, and both of them set the in-memory latch, which this
  // path honours through `isAccessRecoveryRequired()`.
  const recoveryState = await readAccessRecoveryMarkerState(await resolveProjectRoot());
  if (recoveryState.required) {
    if (staged) throw new Error("access_recovery_required");
    const recoveryRoleContext = previous
      ? { roleCompileArgs: previous.roleCompileArgs, roleCompileMemo: previous.roleCompileMemo }
      : createGenerationRoleCompileContext({
          config: { users: [] },
          state: emptySourceMapState(Date.now()),
          enabledTables: undefined,
          enabledTablesDigest: "",
          committedIndex: EMPTY_ROLE_POLICY_INDEX
        });
    const recoveryDegraded: EffectivePolicySnapshot = {
      policyVersion: previous?.policyVersion ?? "",
      accessConfigDigest: previous?.accessConfigDigest ?? "",
      sourceMapVersion: previous?.sourceMapVersion ?? "",
      toolClassificationVersion: TOOL_CLASSIFICATION_VERSION,
      enabledTablesDigest: previous?.enabledTablesDigest ?? "",
      enabledSourceKeys: previous?.enabledSourceKeys ?? [],
      contentRoot: previous?.contentRoot ?? "",
      contentRootSource: previous?.contentRootSource ?? "default",
      degradedGlobal: true,
      degradedAgents: new Set(),
      config: previous?.config ?? { users: [] },
      sourceMap: previous?.sourceMap ?? emptySourceMapState(Date.now()),
      byUserId: previous?.byUserId ?? new Map(),
      subjectResults: previous?.subjectResults,
      roleIndex: previous?.roleIndex ?? EMPTY_ROLE_POLICY_INDEX,
      roleCompileArgs: recoveryRoleContext.roleCompileArgs,
      roleCompileMemo: recoveryRoleContext.roleCompileMemo,
      agentIndex: previous?.agentIndex ?? EMPTY_AGENT_META_INDEX,
      expandableScopeSourceKeys: previous?.expandableScopeSourceKeys ?? new Map()
    };
    effectivePolicyRef = recoveryDegraded;
    console.error(
      `[acl] policy_degraded_global: access config recovery required (${recoveryState.reason ?? "unknown"})`
    );
    if (!previous?.degradedGlobal) {
      await recordPolicyDegradeEvent({
        changeType: "policy_degraded_enter",
        degradedGlobal: true,
        degradedAgents: [],
        policyVersion: recoveryDegraded.policyVersion,
        errorReason: `access_recovery_required:${recoveryState.reason ?? "unknown"}`
      });
    }
    return getPolicyRuntimeStatus();
  }

  if (!staged) primeAccessConfigCache(config, configPath);
  const state = await loadSourceMap({ fresh: true });
  const policy = aclPolicy(config);
  const accessConfigDigest = computeAccessConfigDigest(config);
  const enabledByConnection = await loadEnabledTablesByConnection();
  const enabledTablesDigest = computeEnabledTablesDigest(enabledByConnection);
  const policyVersion = computePolicyVersion(
    accessConfigDigest,
    state.version,
    TOOL_CLASSIFICATION_VERSION,
    enabledTablesDigest
  );
  const expandableScopeKeys = expandableScopeSourceKeys(config, state, enabledByConnection);
  const enabledSourceKeys = computeEnabledSourceKeys(state, enabledByConnection);
  const { contentRoot, contentRootSource } = await buildContentRootDiagnostic();

  // REQ-0133 §2.1 Phase A — 快照模式只在进程启动首编（previous === null）生效；
  // Admin 保存走既有全量 / 增量重编译路径。指纹覆盖 access.yaml 全文、语义摘要、
  // 启用表索引、双纪元与双版本号；命中即水合，未命中活跃集优先、其余懒编译。
  const snapshotMode = !prepareRolesOnly && !staged && previous === null && policySnapshotEnabled();
  let snapshotFingerprint: string | null = null;
  if (snapshotMode) {
    snapshotFingerprint = buildPolicySnapshotFingerprint({
      accessYamlContent,
      sourceMapVersion: state.version,
      enabledTablesDigest
    });
    const snapshotContent = await tryLoadPolicySnapshot(snapshotFingerprint);
    if (snapshotContent) {
      const hydrated = await hydratePolicyRuntimeFromSnapshot(snapshotContent, {
        config,
        state,
        policyVersion,
        accessConfigDigest,
        enabledTables: enabledByConnection,
        enabledTablesDigest,
        enabledSourceKeys,
        expandableScopeKeys
      });
      if (hydrated) return getPolicyRuntimeStatus();
    }
  }

  const activeAgentIds = snapshotMode
    ? await selectActiveAgentIdsForWarmup((config.users ?? []).map((user) => user?.id ?? ""))
    : null;

  const byUserId = new Map<string, RoleResolutionResult>();
  const degradedAgents = new Set<string>();
  const previewIdentity = (userId: string): Identity => ({
    userId,
    tokenLabel: "policy-compile",
    tokenHashPrefix: "policy-compile"
  });

  const compileStarted = performance.now();
  let compiledUsers = 0;
  // REQ-0171 T02 — 以「上一已提交角色索引」为种子的本趟编译 memo 取代手建空 memo：
  // 未变更的归一化角色（指纹一致）跨提交按引用复用，仍保持单趟内同角色只编一次。
  // 指纹闸既保证安全，也让降级快照携带的索引条目仅在内容相容时才命中。
  const agentIndex = createAgentMetaIndex(config);
  const roleIndexSeed = previous?.roleIndex ?? EMPTY_ROLE_POLICY_INDEX;
  const roleIndexPass = createSeededRoleCompileMemo(roleIndexSeed);
  const roleCompileMemo = roleIndexPass.memo;
  const roleCompileArgs: RoleCompileArgumentSet = {
    policy,
    state,
    enabledTables: enabledByConnection,
    templates: rowPolicyTemplateCatalogOf(config),
    defaults: config.defaults,
    candidateOperationId: staged?.candidateOperationId,
    enabledTablesDigest,
    // REQ-0172 Day-0 follow-up — 控制面 prepareRolesOnly（commitSplitReadOnlyPolicy）
    // 的本趟角色重绑会对每个 scoped 表重新绑定字段清单；挂上一次性 phase memo 后，
    // 同一份 Schema Manifest 在本趟内按文件只物理读/解析一次（避免 3,200 表 ×
    // 整份清单重读），且读到的是当前字节而非旧 display cache。该对象只挂在本地
    // 参数集上、随本趟结束即弃：已提交代次使用下方另行构造的 requestRoleCompileContext
    // （保持无 phase），数据面请求永不复用它；其余提交路径不挂，行为不变。
    catalogPhase: prepareRolesOnly ? createRowPolicyCatalogPhase() : undefined,
    // REQ-0316 — pass-local definition-level dedupe: bulk fixtures give each
    // Role a distinct `description` while sharing one semantic definition, so
    // per-role-id memo keys still miss for every peer. Peers reuse the single
    // compile (projected onto their own roleId) instead of re-walking the
    // source map and re-reading catalogs hundreds of times on the commit path.
    definitionCache: new Map()
  };
  policyRoleCompileInvocationCount = 0;
  policyRoleCompilePhysicalCount = 0;
  const tracker = createCompileSliceTracker();
  await compileSlices.run(tracker, async () => {
    // Rebind each referenced role for this generation before any Agent composes
    // it. Cold Agents remain lazy, but their roles cannot consult newer fields
    // while authorizing against this older generation.
    const passRoleIds = collectReferencedRoleIds(agentIndex);
    for (const roleId of passRoleIds) {
      await touchCompileRoleSlice();
      await compileRoleFromArguments(roleCompileArgs, roleId, config.roles?.[roleId], undefined, 0, roleCompileMemo);
    }
    if (prepareRolesOnly) return;
    // REQ-0171 T02（N-01）— 兼容提交路径完成 Spec §2 的两层索引替换：提交只按
    // AgentMetaIndex 去重预编角色，不逐主体物化 byUserId；主体在请求时按本代
    // 钉住参数集组合（subjectResults 有界缓存）。快照模式（REQ-0133 Phase A）
    // 仍保留活跃集预热物化与其独立降级口径。
    if (!snapshotMode) return;
    let userSliceStarted = performance.now();
    for (const user of config.users ?? []) {
      if (!user?.id) continue;
      if (activeAgentIds && !activeAgentIds.has(user.id)) continue;
      const resolved = await resolveEffectivePermissions(previewIdentity(user.id), config, policy, {
        sourceMap: state,
        agentIndex,
        enabledTables: enabledByConnection,
        enabledTablesDigest,
        roleCompileMemo,
        candidateOperationId: roleCompileArgs.candidateOperationId
      });
      if (!resolved.ok && (
        resolved.reason.startsWith("role_resolution_failed")
        || resolved.reason.startsWith("source_map_compile_failed")
      )) {
        degradedAgents.add(user.id);
        console.error(`[acl] policy_degraded_deny agent=${user.id} cause=${resolved.reason}`);
      }
      // Keep the concrete compile reason (e.g. role_resolution_failed:*) for diagnostics;
      // DataPlane calls still fail closed via !resolved.ok.
      byUserId.set(user.id, resolved);
      compiledUsers += 1;
      policyCompileMacrotaskYields += 1;
      if (await yieldCompileSlice(performance.now() - userSliceStarted)) {
        policyCompileMacrotaskYields += 1;
        userSliceStarted = performance.now();
      }
    }
  });
  const compileMs = performance.now() - compileStarted;
  recordCompileSlices(tracker, "commitEffectivePolicy", {
    compiledUsers,
    compileMs: Math.round(compileMs),
    outcome: "full"
  });
  // RWD-FUP-06: after a long cold compile, leave a duty-cycle window so
  // /api/livez and /api/readyz can finish their multi-hop work.
  await pauseAfterStretch(compileMs);

  const committedRoleIndex = commitRolePolicyIndex(roleIndexSeed, roleIndexPass.touched, config);

  // REQ-0171 T02（N-01）— 提交期降级集合推导（与逐主体物化同集合）：sourceMap
  // 编译失败时全部启用 Agent 降级；角色集非法或引用了编译失败角色的启用 Agent
  // 降级。原因串由 policyDegradeIssues 按同一已提交输入推导。
  if (!prepareRolesOnly && !snapshotMode) {
    for (const [agentId, meta] of agentIndex) {
      if (!meta.enabled) continue;
      if (state.compileError || !meta.roleSet.ok) {
        degradedAgents.add(agentId);
        continue;
      }
      for (const roleId of meta.roleSet.roleIds) {
        const entry = committedRoleIndex.get(roleId);
        if (entry && !entry.artifact.ok) {
          degradedAgents.add(agentId);
          break;
        }
      }
    }
  }

  const previousDegradedGlobal = Boolean(previous?.degradedGlobal);
  const previousAgents = previous?.degradedAgents ?? new Set<string>();
  const nextAgents = [...degradedAgents].sort();
  const addedAgents = nextAgents.filter((id) => !previousAgents.has(id));
  const removedAgents = [...previousAgents].filter((id) => !degradedAgents.has(id)).sort();

  // REQ-0171 T02c.2 — 请求时路径的代次角色编译上下文与本次提交同输入、同索引；
  // 与上面的提交趟参数集分开构造：请求侧永不携带候选操作 ID。
  const requestRoleCompileContext = createGenerationRoleCompileContext({
    config,
    state,
    enabledTables: enabledByConnection,
    enabledTablesDigest,
    committedIndex: committedRoleIndex
  });
  const nextPolicy: EffectivePolicySnapshot = {
    policyVersion,
    accessConfigDigest,
    sourceMapVersion: state.version,
    toolClassificationVersion: TOOL_CLASSIFICATION_VERSION,
    enabledTablesDigest,
    enabledSourceKeys,
    contentRoot,
    contentRootSource,
    degradedGlobal: false,
    degradedAgents,
    config,
    sourceMap: state,
    byUserId,
    // REQ-0171 T02（N-01）— 懒生成代次（兼容提交 / staged 保存）与拆分路径同样
    // 挂有界 subjectResults；快照模式保持既有逐主体物化形状（无 subjectResults）。
    ...(snapshotMode ? {} : { subjectResults: new Map() }),
    roleIndex: committedRoleIndex,
    roleCompileArgs: requestRoleCompileContext.roleCompileArgs,
    roleCompileMemo: requestRoleCompileContext.roleCompileMemo,
    agentIndex,
    expandableScopeSourceKeys: expandableScopeKeys
  };
  if (staged) await staged.beforePublish(policyRuntimeStatus(nextPolicy));
  if (compileGeneration !== policyCompileGeneration) {
    return getPolicyRuntimeStatus();
  }
  effectivePolicyRef = nextPolicy;
  if (staged) primeAccessConfigCache(config, configPath);

  // REQ-0133 Phase A — 每次提交后同步懒编译台账：快照模式启动未命中时登记
  // 活跃集之外为 pending 并落盘已编译部分；REQ-0171 T02（N-01）后其余提交
  // （Admin 保存 / 全量重编）同样只编角色，全部 Agent 登记 pending。
  {
    const configIds = configUserIds(config);
    const compiledAgentIds = [...byUserId.keys()];
    const pendingAgentIds = [...configIds].filter((id) => !byUserId.has(id));
    registerWarmupAgents({
      totalAgents: configIds.size,
      compiledAgentIds,
      pendingAgentIds
    });
    if (snapshotMode && snapshotFingerprint) {
      try {
        await persistStartupPolicySnapshot({
          accessYamlContent,
          sourceMapVersion: state.version,
          enabledTablesDigest,
          policyVersion,
          byUserId
        });
      } catch (error) {
        console.warn("[acl] policy snapshot persist skipped:", error);
      }
    }
  }

  // Spec 131 P2-5 — emit expansion audit only after successful atomic switch; compare key sets.
  if (previous && !previous.degradedGlobal) {
    for (const [roleId, afterKeys] of expandableScopeKeys) {
      const beforeKeys = previous.expandableScopeSourceKeys.get(roleId) ?? new Set<string>();
      const added = [...afterKeys].filter((key) => !beforeKeys.has(key));
      if (added.length > 0) {
        await emitPolicyScopeExpanded(roleId, beforeKeys, afterKeys, state.version);
      }
    }
  }

  // Spec 98 §8.4 — record global recover, first enter, and subsequent scope changes.
  if (previousDegradedGlobal) {
    await recordPolicyDegradeEvent({
      changeType: "policy_degraded_recover",
      degradedGlobal: false,
      degradedAgents: nextAgents,
      policyVersion,
      addedAgents,
      removedAgents
    });
  }
  if (addedAgents.length > 0 || removedAgents.length > 0) {
    if (degradedAgents.size === 0 && previousAgents.size > 0 && !previousDegradedGlobal) {
      await recordPolicyDegradeEvent({
        changeType: "policy_degraded_recover",
        degradedGlobal: false,
        degradedAgents: nextAgents,
        policyVersion,
        addedAgents,
        removedAgents,
        errorReason: "agent_compile_recovered"
      });
    } else if (degradedAgents.size > 0) {
      await recordPolicyDegradeEvent({
        changeType: previousAgents.size === 0 ? "policy_degraded_enter" : "policy_degraded_scope_changed",
        degradedGlobal: false,
        degradedAgents: nextAgents,
        policyVersion,
        addedAgents,
        removedAgents,
        errorReason: "agent_compile_failed"
      });
    }
  }
  return getPolicyRuntimeStatus();
}

/**
 * Spec 98 §8 — compile access.yaml + source map, compute policyVersion, atomically swap runtime.
 * On unparseable YAML: set degradedGlobal (DataPlane fail-closed).
 * Concurrent callers are queued (not coalesced) so each Admin write can ack against its digest.
 */
/**
 * REQ-0117 test hook — the current per-user compile results. Used to assert that the
 * incremental recompile REUSES unaffected users (reference equality) instead of
 * recompiling them; not part of any runtime contract.
 */
/**
 * REQ-0141 SC-02 / RSR-02 — verified committed sourceMap available for reuse
 * on tool-only role saves when the catalog scope has not changed.
 */
export function getVerifiedCommittedSourceMap(): SourceMapState | null {
  if (!effectivePolicyRef || effectivePolicyRef.degradedGlobal) return null;
  const sm = effectivePolicyRef.sourceMap;
  if (!sm || sm.compileError || sm.forward.size === 0 || !sm.version) return null;
  return sm;
}

export function policyRuntimeByUserIdForTests(): Map<string, RoleResolutionResult> | null {
  return effectivePolicyRef?.byUserId ?? null;
}

/** REQ-0171 T02（N-01）test hook — 有界 subjectResults 组合缓存的当前条目数。 */
export function policySubjectResultsSizeForTests(): number | null {
  return effectivePolicyRef?.subjectResults?.size ?? null;
}

/** Macrotask yields taken while compiling users. Test hook; not a runtime contract. */
let policyCompileMacrotaskYields = 0;
export function policyCompileMacrotaskYieldsForTests(): number {
  return policyCompileMacrotaskYields;
}

export async function prepareAccessCandidateOutsideLock(input: {
  operationId: string;
  projectRoot: string;
  roleId?: string;
  patch?: Partial<NonNullable<AccessConfig["roles"]>[string]>;
  aborted?: () => boolean;
}): Promise<{ ok: true } | { ok: false; aborted: true } | { ok: false; refusal: AccessWriteRefusal }> {
  if (input.aborted?.()) return { ok: false, aborted: true };
  const roleId = input.roleId;
  if (!roleId) return { ok: true };
  const raw = await readFile(path.join(input.projectRoot, "webui/config/access.yaml"), "utf8");
  if (input.aborted?.()) return { ok: false, aborted: true };
  const { parseAccessConfigTextAsync } = await import("./identity.js");
  const config = await parseAccessConfigTextAsync(raw);
  const previous = config.roles?.[roleId];
  if (!previous) return { ok: true };
  const role = {
    ...previous,
    ...(typeof input.patch?.description === "string" ? { description: input.patch.description } : {}),
    ...(input.patch?.allow ? { allow: input.patch.allow } : {})
  };
  const state = await loadSourceMap({ fresh: true });
  if (input.aborted?.()) return { ok: false, aborted: true };
  const enabledByConnection = await loadEnabledTablesByConnection();
  if (input.aborted?.()) return { ok: false, aborted: true };
  const enabledTablesDigest = computeEnabledTablesDigest(enabledByConnection);
  const templates = rowPolicyTemplateCatalogOf(config);
  const templatesDigest = referencedTemplateDigestForRole(role, templates);
  const inputDigest = computeRoleCompileInputDigest({
    roleId, role, defaults: config.defaults, templatesDigest, enabledTablesDigest,
    toolClassificationVersion: TOOL_CLASSIFICATION_VERSION, sourceMapVersion: state.version
  });
  const artifact = await compileRoleFromArguments(
    {
      policy: aclPolicy(config),
      state,
      enabledTables: enabledByConnection,
      templates,
      defaults: config.defaults,
      enabledTablesDigest
    },
    roleId, role, undefined, 0
  );
  if (input.aborted?.()) return { ok: false, aborted: true };
  const entry = { roleId, inputDigest, artifact };
  if (input.aborted?.()) return { ok: false, aborted: true };
  const stored = storeCandidate({
    operationId: input.operationId,
    fingerprint: buildPolicyCompileDependencyFingerprint({
      config, sourceMapVersion: state.version, enabledTablesDigest, templatesDigest
    }),
    memory: estimateCandidateRoleMemory([entry])
  });
  if (!stored.ok) return stored;
  rememberRoleArtifact(input.operationId, entry);
  return { ok: true };
}

function queueEffectivePolicyCommit(staged?: StagedPolicyCommit, prepareRolesOnly = false, confirmedReadOnlyContent?: string): Promise<PolicyRuntimeStatus> {
  const run = commitTail.then(() => commitEffectivePolicyUnlocked(staged, prepareRolesOnly, confirmedReadOnlyContent));
  commitTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function commitEffectivePolicy(staged?: StagedPolicyCommit): Promise<PolicyRuntimeStatus> {
  return queueEffectivePolicyCommit(staged);
}

/**
 * A publish switches KTX after the enabled-tables writer has compiled policy
 * against the previous view. Recompile inside the same writer window before
 * making any new execution proof available. Never install disk policy over WAL.
 */
export async function confirmExecutionPolicy(root: string, boot: string): Promise<void> {
  if (walInstall || (await servingMapRoot()) !== root || (await readView(root)).boot !== boot) {
    throw new Error("execution_policy_unavailable");
  }
  const status = await commitEffectivePolicy();
  const current = effectivePolicyRef;
  if (!ackKtxWritePolicyRuntime(status).policyRuntimeAck || !policyRuntimeConfirmed(current) ||
      current.policyVersion !== status.policyVersion || executionMapBoots.get(current.sourceMap) !== boot ||
      (await readView(root)).boot !== boot) {
    throw new Error("execution_policy_unconfirmed");
  }
}

/** Cold preparation for the read-only split profile. Requests compose their Agent on demand. */
export function commitSplitReadOnlyPolicy(confirmedContent?: string): Promise<PolicyRuntimeStatus> {
  return queueEffectivePolicyCommit(undefined, true, confirmedContent);
}

// Coalesced post-write compile scheduler (singleton).
export function ackKtxWritePolicyRuntime(status: {
  policyVersion: string;
  degradedGlobal: boolean;
  issues: Array<{ reason?: string }>;
}): {
  policyRuntimeAck: boolean;
  runtimeAck: boolean;
  policyRuntimeIssues: Array<{ reason?: string }>;
} {
  const sourceMapFailed = status.issues.some((issue) =>
    (issue.reason ?? "").startsWith("source_map_compile_failed:")
  );
  const policyRuntimeAck =
    status.policyVersion !== "" && !status.degradedGlobal && !sourceMapFailed;
  return {
    policyRuntimeAck,
    runtimeAck: policyRuntimeAck,
    policyRuntimeIssues: status.issues
  };
}

function summarizePolicyRuntimeIssues(issues: Array<{ reason?: string }>): string {
  const reasons = issues
    .map((issue) => issue.reason)
    .filter((reason): reason is string => typeof reason === "string" && reason.length > 0);
  if (reasons.length === 0) return "policy_runtime_ack_false";
  return `policy_runtime_ack_false: ${Array.from(new Set(reasons)).slice(0, 3).join(", ")}`;
}

const _coalescedSchedule = createPolicyCompileCoalescer(async (capturedSeq) => {
  const status = await queueEffectivePolicyCommit();
  const ack = ackKtxWritePolicyRuntime(status);
  if (ack.policyRuntimeAck) {
    recordPolicyCompileSuccess(status.policyVersion, capturedSeq);
  } else {
    recordPolicyCompileDegraded(
      status.policyVersion,
      summarizePolicyRuntimeIssues(ack.policyRuntimeIssues)
    );
  }
  return status;
});

/**
 * Schedule a coalesced (no-arg) policy compile after a config write.
 * Unlike `commitEffectivePolicy()` which queues every caller as a separate
 * sequential run, this collapses N concurrent callers into at most 2 runs
 * (one in-progress + one follow-up with the LATEST on-disk state).
 *
 * Active call sites:
 *   - connection-create route      (index.ts ~2754)
 *   - enabled-tables journal step  (index.ts ~3131)
 *
 * Do NOT use for staged/direct access.yaml saves — those must compile the
 * specific staged content via `commitEffectivePolicy(staged)`.
 */
export function scheduleCoalescedPolicyCompile(): Promise<PolicyRuntimeStatus> {
  return _coalescedSchedule();
}

// ─── REQ-0171 T05 — composable ACL preparation port ─────────────────────────

/**
 * REQ-0171 T05 — 从「已确认的提交代次」提取的可组合安装工件（仅内存）。
 *
 * 只携带代次钉住所需的轻量数据：格式版本（快照的 `toolClassificationVersion`）、
 * `policyVersion`、`accessConfigDigest`、sourceMap 本体（map/state 引用）、
 * 启用表 map/digest、已提交的 `RolePolicyIndex`，以及轻量降级元数据（降级
 * Agent id 列表）。显式**不**携带 YAML 原文、`AccessConfig` 本体或预物化的
 * `byUserId`——安装侧另行接收鉴权的 exact config，并自建全新 `AgentMetaIndex`
 * 与空的逐 Agent 结果表（全 Agent 懒编译）。
 *
 * 本切片只在内存中传递类/类型实例：不做反序列化、不读盘、不持久化；Verified
 * persistence 与实际进程入口由后续切片承载。
 */
export interface CapturedPreparation {
  /** 捕获代次的 `toolClassificationVersion`（快照格式版本）。 */
  readonly formatVersion: string;
  readonly policyVersion: string;
  readonly accessConfigDigest: string;
  readonly sourceMapVersion: string;
  /** 提交代次钉住的 source map 状态（按引用持有，同代内不会陈旧）。 */
  readonly sourceMap: SourceMapState;
  /** 提交代次钉住的启用表 map（取自代次 `roleCompileArgs`，与 digest 同源）。 */
  readonly enabledTables: Map<string, Set<string>>;
  readonly enabledTablesDigest: string;
  /** Spec 177 — content root provenance captured with the committed generation. */
  readonly contentRoot: string;
  readonly contentRootSource: string;
  /** 已提交的按角色不可变编译索引（含 scoped 行权限工件的代次字段绑定证明）。 */
  readonly roleIndex: RolePolicyIndex;
  /** 轻量降级元数据：本代已登记的降级 Agent id（不携带逐 Agent 编译结果）。 */
  readonly degradedAgents: readonly string[];
}

// The WAL proxy retains this opaque CAS handle locally. It is never serialized.
// A normal compile, another installation, or any replacement invalidates it.
let walInstall: { id: symbol; rev: number; generation: number; current: WeakRef<EffectivePolicySnapshot> } | undefined;
export type AclPreparationInstallResult =
  | { ok: true; policyVersion: string; walInstallId?: symbol }
  | { ok: false; reason: string };

/**
 * REQ-0171 T05 — 从当前已确认（非全局降级、带 policyVersion）的
 * `effectivePolicyRef` 提取安装工件；代次未确认或启用表 map 缺席（无法绑定
 * 代次）时返回 null。纯读取：不改变任何运行时状态。
 */
export function captureCommittedAclPreparation(): CapturedPreparation | null {
  const snapshot = effectivePolicyRef;
  if (!policyRuntimeConfirmed(snapshot)) return null;
  const enabledTables = snapshot.roleCompileArgs.enabledTables;
  if (!enabledTables) return null;
  return Object.freeze({
    formatVersion: snapshot.toolClassificationVersion,
    policyVersion: snapshot.policyVersion,
    accessConfigDigest: snapshot.accessConfigDigest,
    sourceMapVersion: snapshot.sourceMapVersion,
    sourceMap: snapshot.sourceMap,
    enabledTables,
    enabledTablesDigest: snapshot.enabledTablesDigest,
    contentRoot: snapshot.contentRoot,
    contentRootSource: snapshot.contentRootSource,
    roleIndex: snapshot.roleIndex,
    degradedAgents: Object.freeze([...snapshot.degradedAgents].sort())
  });
}

/**
 * REQ-0171 T05 — 将捕获工件 + 另行鉴权的 **exact** 冷 AccessStore 快照
 * （`config`，调用方已证明其权威性）安装为本进程接管数据面的提交代次。
 *
 * 一致性闸（任一不满足即 fail-closed，绝不发布）：
 *  - tool：`formatVersion` 必须等于本进程 `TOOL_CLASSIFICATION_VERSION`；
 *  - config：`computeAccessConfigDigest(config)` 必须复现捕获值；
 *  - source：sourceMap state 本体须与捕获版本一致且无编译错误；
 *  - catalog/enable：`computeEnabledTablesDigest(enabledTables)` 必须复现捕获
 *    digest（目录与启用表的逐字绑定），聚合 `policyVersion` 必须复现；
 *  - generation：**启用且角色集合法**的 Agent 引用的全部角色必须已收录于捕获
 *    代次的 `RolePolicyIndex`（同代内 scoped 工件按代次复用，命中不再重扫字段
 *    目录；角色缺席意味着捕获代次不完整）。
 *
 * 发布形态：全新 `AgentMetaIndex`（事实源是本份 config）、以捕获索引为种子的
 * 代次编译 memo、`byUserId` 初始为空（全量 Agent 登记懒编译）。本函数**不**
 * 调用 `loadSourceMap`、不做字段目录扫描、不读取或刷新任何 config/YAML、不做
 * 权威写入（审计/降级事件）或回滚式变更；LKG identity 缓存与持久化由后续
 * 切片负责。
 */
export function installConfirmedAclPreparation(
  config: AccessConfig,
  prepared: CapturedPreparation,
  wal?: { rev: number; previous?: symbol }
): AclPreparationInstallResult {
  if (!prepared || prepared.formatVersion !== TOOL_CLASSIFICATION_VERSION ||
    !(prepared.enabledTables instanceof Map) || !(prepared.roleIndex instanceof Map) ||
    !Array.isArray(prepared.degradedAgents)) {
    return { ok: false, reason: "acl_preparation_format_mismatch" };
  }
  if (computeAccessConfigDigest(config) !== prepared.accessConfigDigest) {
    return { ok: false, reason: "access_config_digest_mismatch" };
  }
  const { sourceMap } = prepared;
  if (!sourceMap || sourceMap.compileError || !(sourceMap.forward instanceof Map) ||
    sourceMap.version !== prepared.sourceMapVersion || sourceMapDigest(sourceMap.forward) !== prepared.sourceMapVersion) {
    return { ok: false, reason: "acl_preparation_source_map_mismatch" };
  }
  const reverse = new Map<string, SourceMapEntry>();
  for (const [key, source] of sourceMap.forward) {
    if (key !== forwardSourceKey(source.connectionId, source.sourceName)) {
      return { ok: false, reason: "acl_preparation_source_map_mismatch" };
    }
    reverse.set(reverseSourceKey(source.connectionId, source.physicalTable), source);
  }
  const confirmedSourceMap = { ...sourceMap, reverse };
  if (computeEnabledTablesDigest(prepared.enabledTables) !== prepared.enabledTablesDigest) {
    return { ok: false, reason: "acl_preparation_enabled_tables_mismatch" };
  }
  if (computePolicyVersion(
    prepared.accessConfigDigest,
    prepared.sourceMapVersion,
    prepared.formatVersion,
    prepared.enabledTablesDigest
  ) !== prepared.policyVersion) {
    return { ok: false, reason: "acl_preparation_policy_version_mismatch" };
  }

  const agentIndex = createAgentMetaIndex(config);
  const confirmedRoles = new Map<string, RolePolicyIndexEntry>();
  const templates = rowPolicyTemplateCatalogOf(config);
  for (const roleId of collectReferencedRoleIds(agentIndex)) {
    const role = config.roles?.[roleId];
    if (!role) continue; // The regular admission gate rejects undeclared Roles per Agent.
    const entry = prepared.roleIndex.get(roleId);
    const digest = computeRoleCompileInputDigest({
      roleId, role, defaults: config.defaults,
      templatesDigest: referencedTemplateDigestForRole(role, templates),
      enabledTablesDigest: prepared.enabledTablesDigest,
      toolClassificationVersion: prepared.formatVersion,
      sourceMapVersion: prepared.sourceMapVersion
    });
    if (!entry || entry.roleId !== roleId || entry.inputDigest !== digest) {
      return { ok: false, reason: `acl_preparation_role_missing:${roleId}` };
    }
    confirmedRoles.set(roleId, freezeRolePolicyEntry(entry));
  }

  // 请求时代次编译上下文：policy／模板目录／defaults 取自 exact config（摘要已
  // 复核逐字一致），sourceMap 与启用表按引用钉住捕获代次；memo 以捕获索引为
  // 种子（sameGeneration —— scoped 行权限工件按代次复用，绝不重扫字段目录）。
  const requestRoleCompileContext = createGenerationRoleCompileContext({
    config,
    state: confirmedSourceMap,
    enabledTables: prepared.enabledTables,
    enabledTablesDigest: prepared.enabledTablesDigest,
    committedIndex: confirmedRoles
  });
  const byUserId = new Map<string, RoleResolutionResult>();
  const nextPolicy: EffectivePolicySnapshot = {
    policyVersion: prepared.policyVersion,
    accessConfigDigest: prepared.accessConfigDigest,
    sourceMapVersion: prepared.sourceMapVersion,
    toolClassificationVersion: prepared.formatVersion,
    enabledTablesDigest: prepared.enabledTablesDigest,
    enabledSourceKeys: computeEnabledSourceKeys(confirmedSourceMap, prepared.enabledTables),
    contentRoot: prepared.contentRoot,
    contentRootSource: prepared.contentRootSource,
    degradedGlobal: false,
    degradedAgents: new Set(prepared.degradedAgents),
    config,
    sourceMap: confirmedSourceMap,
    byUserId,
    subjectResults: new Map(),
    roleIndex: confirmedRoles,
    roleCompileArgs: requestRoleCompileContext.roleCompileArgs,
    roleCompileMemo: requestRoleCompileContext.roleCompileMemo,
    agentIndex,
    expandableScopeSourceKeys: expandableScopeSourceKeys(config, confirmedSourceMap, prepared.enabledTables)
  };
  if (wal) {
    // Only revisionSync can attest a later revision. Require the exact local
    // installation it advances, not just the version string (ABA-safe).
    if (!Number.isSafeInteger(wal.rev) || wal.rev < 1 ||
        (wal.previous === undefined ? effectivePolicyRef !== null :
          !walInstall || walInstall.id !== wal.previous || wal.rev <= walInstall.rev ||
          walInstall.generation !== policyCompileGeneration || walInstall.current.deref() !== effectivePolicyRef)) {
      return { ok: false, reason: "acl_preparation_stale_generation" };
    }
  } else if (policyCompileGeneration !== 0) {
    // A newer compile started after this prepared snapshot was captured.
    const current = effectivePolicyRef;
    if (current && current.policyVersion !== prepared.policyVersion && current.accessConfigDigest !== prepared.accessConfigDigest) {
      return { ok: false, reason: "acl_preparation_stale_generation" };
    }
  }
  policyCompileGeneration += 1;
  effectivePolicyRef = nextPolicy;
  registerWarmupAgents({
    totalAgents: agentIndex.size,
    compiledAgentIds: [],
    pendingAgentIds: [...agentIndex.keys()]
  });
  walInstall = wal ? { id: Symbol(), rev: wal.rev, generation: policyCompileGeneration, current: new WeakRef(nextPolicy) } : undefined;
  return { ok: true, policyVersion: prepared.policyVersion, ...(walInstall ? { walInstallId: walInstall.id } : {}) };
}

/**
 * Spec 98 §8.2 — hot path reads only the committed EffectivePolicy reference.
 * Does not parse YAML or rebuild source map. Recovery recompile runs only when
 * runtime is missing or already in global degrade (external fix / startup).
 */
function policyRuntimeConfirmed(snapshot: EffectivePolicySnapshot | null): snapshot is EffectivePolicySnapshot {
  return Boolean(snapshot && !snapshot.degradedGlobal && snapshot.policyVersion);
}

async function acquirePolicyRuntimeForQuery(): Promise<EffectivePolicySnapshot | "policy_runtime_preparing"> {
  if (policyRuntimeConfirmed(effectivePolicyRef)) return effectivePolicyRef;
  if (isAccessRecoveryRequired()) {
    await ensurePolicyRuntime();
    return effectivePolicyRef!;
  }
  if (!isWebUiListeningForPolicy()) {
    return await ensurePolicyRuntime();
  }
  const started = performance.now();
  while (performance.now() - started < POLICY_PREPARE_WAIT_MS) {
    if (policyRuntimeConfirmed(effectivePolicyRef)) return effectivePolicyRef;
    await Promise.race([
      commitTail,
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 25);
        timer.unref?.();
      })
    ]);
  }
  if (policyRuntimeConfirmed(effectivePolicyRef)) return effectivePolicyRef;
  return "policy_runtime_preparing";
}

async function ensurePolicyRuntime(): Promise<EffectivePolicySnapshot> {
  if (!effectivePolicyRef || effectivePolicyRef.degradedGlobal) {
    await commitEffectivePolicy();
  }
  return effectivePolicyRef!;
}

// ─── ACL check ────────────────────────────────────────────────────────────────

/**
 * Spec 98 §5.2 — per requested source, require (tool, sourceKey) ∈ EffectiveDataCapabilities.
 * Returns the deny reason, or undefined when the capability exists.
 */
function capabilityDenyReason(
  toolName: string,
  table: string,
  permissions: EffectivePermissions,
  state: SourceMapState,
  connectionId: string | undefined
): string | undefined {
  const normalizedTable = normalizeRef(table);
  const entry = lookupReverse(normalizedTable, state, connectionId);
  const resolvedConnection = entry?.connectionId ?? normalizeRef(connectionId ?? "");
  const key = sourceIndexKey(resolvedConnection, normalizedTable);

  if (permissions.capabilities.some((capability) =>
    toolGrantMatches([capability.tool], toolName) && sourceIndexKey(capability.connectionId, capability.physicalTable) === key
  )) {
    return undefined;
  }
  // Legacy allow blocks may grant tables that never made it into the source map.
  if (permissions.legacyAllow && permissions.tables.includes(normalizedTable)) return undefined;

  const grantedForOtherTool = permissions.capabilities.some(
    (capability) => sourceIndexKey(capability.connectionId, capability.physicalTable) === key
  );
  if (!grantedForOtherTool) return `table_forbidden:${normalizedTable}`;

  const display = canonicalSourceKeyDisplay(entry ?? {
    connectionId: resolvedConnection,
    schema: "",
    sourceName: "",
    physicalTable: normalizedTable
  });
  return `capability_forbidden:${toolName}:${display}`;
}

// REQ-0278 §4.1 — Defense-in-depth deny list for unwrapped upstream metadata tools on scoped sources.
// `lucy_read_source` (projected via §4.2) and `lucy_freshness` (local metadata_only, zero DB calls)
// are allowed on scoped sources so legitimate row-scoped users can complete discovery.
const ROW_POLICY_UNWRAPPED_TOOLS = new Set([
  "entity_details",
  "sl_validate"
]);

function resolveCapabilityForTable(
  toolName: string,
  table: string,
  permissions: EffectivePermissions,
  state: SourceMapState,
  connectionId: string | undefined
): EffectiveCapability | undefined {
  const normalizedTable = normalizeRef(table);
  const entry = lookupReverse(normalizedTable, state, connectionId);
  const resolvedConnection = entry?.connectionId ?? normalizeRef(connectionId ?? "");
  const key = sourceIndexKey(resolvedConnection, normalizedTable);
  return permissions.capabilities.find((capability) =>
    toolGrantMatches([capability.tool], toolName) && sourceIndexKey(capability.connectionId, capability.physicalTable) === key
  );
}

/** T04-1 — role facts established at admission; T05 reads them for the context gate. */
export type AdmissionSubject = {
  roleIds: string[];
  /** No formal role, but a valid pre-role `allow.tools` block (data plane only). */
  legacyDirectAllow: boolean;
};

function hasLegacyDirectAllow(user: { allow?: unknown }): boolean {
  const allow = user.allow;
  if (!allow || typeof allow !== "object" || Array.isArray(allow)) return false;
  const tools = (allow as { tools?: unknown }).tools;
  return Array.isArray(tools) && tools.some((tool) => typeof tool === "string" && tool.trim() !== "");
}

/**
 * T0A-3 / T04-1 — entry-level Agent admission. Reads the same committed policy
 * config as `authorizeAndRewrite` (no extra cache) so every MCP method and
 * HTTP verb rejects a disabled Agent, an unresolvable declared role, or an
 * empty identity (no role and no valid direct-allow) before content is produced.
 */
export async function resolveAdmissionSubject(
  userId: string
): Promise<
  | { ok: true; subject: AdmissionSubject }
  | { ok: false; reason: string; diagnostic?: IdentityCompileDiagnostic }
> {
  const runtime = await ensurePolicyRuntime();
  const agent = runtime.agentIndex.get(userId);
  if (!agent) return { ok: false, reason: "agent_unresolved" };
  if (!agent.enabled) return { ok: false, reason: "agent_disabled" };
  const { roleSet, user } = agent;
  if (!roleSet.ok) return { ok: false, reason: roleSet.reason };
  for (const roleId of roleSet.roleIds) {
    const declared = runtime.config.roles?.[roleId];
    if (!declared || typeof declared !== "object") {
      // Spec 177 — surface a minimal diagnostic so the gate knows it stopped at
      // a declared role without a usable YAML body.
      const { contentRoot, contentRootSource } = await buildContentRootDiagnostic();
      return {
        ok: false,
        reason: `role_resolution_failed:${roleId}`,
        diagnostic: {
          declaredRoleIds: [...roleSet.roleIds],
          steps: [{ roleId, ordinal: roleSet.roleIds.indexOf(roleId), status: "failed", code: "role_resolution_failed:undeclared" }],
          failedRoleId: roleId,
          contentRoot,
          contentRootSource,
          sourceMapVersion: runtime.sourceMap.version,
          sourceMapConnectionIds: uniqueSorted([...runtime.sourceMap.forward.values()].map((entry) => entry.connectionId))
        }
      };
    }
  }
  if (roleSet.roleIds.length > 0) return { ok: true, subject: { roleIds: [...roleSet.roleIds], legacyDirectAllow: false } };
  if (!hasLegacyDirectAllow(user)) return { ok: false, reason: "role_resolution_failed:no_role_or_direct_allow" };
  return { ok: true, subject: { roleIds: [], legacyDirectAllow: true } };
}

/**
 * REQ-030-012 — SourceMap → field-exposure lookup (same committed map as ACL).
 * REQ-0148 — must share resolveSourceEntry so physical tables from extractTables
 * (e.g. uat_scale_mysql.t_00022) still resolve to logical sourceName for
 * SEMANTIC_EXECUTION_STALE. Matching sourceName-only let armed gates miss and
 * fall through to KTX "not a pre-defined measure" / row_policy denials.
 */
function collectDeclaredNames(raw: unknown, out: Set<string>): void {
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && item.trim()) {
        out.add(item.trim().toLowerCase());
      } else if (item && typeof item === "object" && !Array.isArray(item)) {
        const name = (item as Record<string, unknown>).name;
        if (typeof name === "string" && name.trim()) {
          out.add(name.trim().toLowerCase());
        }
      }
    }
    return;
  }
  if (raw && typeof raw === "object") {
    for (const key of Object.keys(raw as Record<string, unknown>)) {
      if (key.trim()) out.add(key.trim().toLowerCase());
    }
  }
}

async function loadDeclaredFieldsForTrimmedExposure(
  args: unknown,
  state: SourceMapState | undefined,
  snapshot: ActivatedSnapshot
): Promise<Map<string, SourceDeclaredFields> | undefined> {
  if (!state || !snapshotHasAnyTrimmed(snapshot)) return undefined;
  const baseLookup = sourceMapLookup(state);
  const involved = resolveInvolvedSources(args, baseLookup);
  if (involved === "EMPTY" || involved.length === 0) return undefined;

  const trimmedSources = involved.filter((src) => {
    const exp = loadExposureSet(src.connectionId, src.schema, src.sourceName, snapshot);
    const dec = exposureDecision(exp, "lucy_query", src);
    return dec.allow && !dec.fullInventory;
  });
  if (trimmedSources.length === 0) return undefined;

  const paths = await loadContentPaths();
  const semanticLayerDir = managedExecution()
    ? await servingSemanticDir(await servingMapRoot(), paths.semanticLayer)
    : paths.semanticLayer;
  const result = new Map<string, SourceDeclaredFields>();

  for (const src of trimmedSources) {
    const entry = resolveSourceEntry(src.sourceName, state, src.connectionId);
    const schemaName = entry?.schemaDisplay ?? src.schema;
    const columns = new Set<string>();
    let measures: Set<string> | undefined;
    let segments: Set<string> | undefined;

    const schemaFile = path.join(semanticLayerDir, src.connectionId, "_schema", `${schemaName}.yaml`);
    try {
      const schemaDoc = await readCatalogYaml(schemaFile) as { tables?: Record<string, Record<string, unknown>> } | null;
      if (schemaDoc?.tables && typeof schemaDoc.tables === "object") {
        const direct = schemaDoc.tables[src.sourceName];
        const tableDef = direct ?? Object.entries(schemaDoc.tables).find(
          ([k]) => normalizeRef(k) === src.sourceName
        )?.[1];
        if (tableDef && typeof tableDef === "object") {
          collectDeclaredNames(tableDef.columns, columns);
        }
      }
    } catch {
      // Missing/unreadable schema falls through gracefully; columns stays empty if unavailable.
    }

    const overlayCandidates = [
      path.join(semanticLayerDir, src.connectionId, `${src.sourceName}.yaml`),
      path.join(semanticLayerDir, src.connectionId, schemaName, `${src.sourceName}.yaml`)
    ];
    for (const overlayFile of overlayCandidates) {
      try {
        const overlayDoc = await readCatalogYaml(overlayFile) as Record<string, unknown> | null;
        if (!overlayDoc || typeof overlayDoc !== "object" || Array.isArray(overlayDoc)) continue;
        collectDeclaredNames(overlayDoc.columns, columns);
        if (overlayDoc.measures !== undefined) {
          measures = new Set<string>();
          collectDeclaredNames(overlayDoc.measures, measures);
        }
        if (overlayDoc.segments !== undefined) {
          segments = new Set<string>();
          collectDeclaredNames(overlayDoc.segments, segments);
        }
        for (const exKey of ["exclude_columns", "excluded_columns"]) {
          const ex = overlayDoc[exKey];
          if (Array.isArray(ex)) {
            for (const c of ex) {
              if (typeof c === "string" && c.trim()) columns.delete(c.trim().toLowerCase());
            }
          }
        }
        break;
      } catch {
        // Optional overlay file; try next candidate or keep manifest columns.
      }
    }

    if (columns.size > 0) {
      result.set(sourceKeyFromRef(src), {
        columns,
        ...(measures ? { measures } : {}),
        ...(segments ? { segments } : {})
      });
    }
  }
  return result.size > 0 ? result : undefined;
}

function sourceMapLookup(
  state: SourceMapState | undefined,
  declaredByKey?: ReadonlyMap<string, SourceDeclaredFields>
): SourceMapLookup {
  if (!state) return {};
  return {
    resolveSource(sourceName: string, connectionId?: string) {
      const entry = resolveSourceEntry(sourceName, state, connectionId);
      if (!entry) return null;
      return {
        connectionId: entry.connectionId,
        schema: entry.schema,
        sourceName: entry.sourceName
      };
    },
    ...(declaredByKey
      ? {
          declaredFields(ref) {
            return declaredByKey.get(sourceKeyFromRef(ref)) ?? null;
          }
        }
      : {})
  };
}

/**
 * Spec 98 §4.6 / Spec 99 §5 — the single data gate. Every upstream data call must pass through here.
 * Hot path prefers the committed EffectivePolicy snapshot (Spec 98 §8).
 */
/**
 * REQ-0282 §3.3.3 — pinned same-generation inputs for candidate-level target
 * authorization. Every candidate is checked against the SAME permissions
 * snapshot, SourceMap and field-exposure snapshot the request already bound,
 * so a concurrent publish can never mix two generations inside one decision.
 */
/**
 * REQ-0137 §3.5.3 rows 6/7/9 — hidden vs unknown columns referenced through
 * `filters` (tree/string) or `measures[].expr` must be judged by the RLS guard
 * (identical rejection code and message), not pre-empted by the field-exposure
 * check (`field_not_exposed`). Strip those RLS-guarded carriers from the view
 * passed to exposure, while keeping source binding so exposure still fails
 * closed when the ledger snapshot is unavailable.
 */
function exposureArgsForProtectedRequest(
  args: unknown,
  protectedSourceNames: string[]
): unknown {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const record = args as Record<string, unknown>;
  const out: Record<string, unknown> = { ...record };
  delete out.filters;
  delete out.where;
  if (Array.isArray(out.measures)) {
    out.measures = out.measures.filter(
      (item) =>
        !(
          item &&
          typeof item === "object" &&
          !Array.isArray(item) &&
          (item as { expr?: unknown }).expr !== undefined &&
          (item as { expr?: unknown }).expr !== null
        )
    );
  }
  const hasSourceKey = ["sourceName", "source_name", "source", "table"].some(
    (key) => typeof out[key] === "string" && String(out[key]).trim().length > 0
  );
  const hasOtherCarrier =
    (Array.isArray(out.dimensions) && out.dimensions.length > 0) ||
    (Array.isArray(out.order_by) && out.order_by.length > 0) ||
    (Array.isArray(out.orderBy) && out.orderBy.length > 0) ||
    (Array.isArray(out.segments) && out.segments.length > 0) ||
    (Array.isArray(out.measures) &&
      out.measures.some((item) => typeof item === "string" && item.trim().length > 0));
  if (!hasSourceKey && !hasOtherCarrier) {
    const fallback = protectedSourceNames[0];
    if (fallback) out.sourceName = fallback;
  }
  return out;
}

/**
 * REQ-0377 — direct-call authorization for `data_query_compile`.
 *
 * Requires a formal Role with an explicit concrete `(role, tool, source)`
 * binding; legacy role-less allow blocks and wildcard expansion never qualify.
 * Re-verifies the exact requested `(connection, source)` tuple and rejects
 * unknown/invisible targets uniformly as `tool_forbidden`, malformed input as
 * `invalid_arguments`, and multiple-source shapes as `compile_unsupported`.
 */
function authorizeCompileToolCall(
  resolved: RoleResolutionResult,
  policy: AclPolicy,
  args: unknown
): AclDecision {
  if (!resolved.ok) return { allowed: false, reason: resolved.reason };
  if (policy.denyTools.has(DATA_QUERY_COMPILE_TOOL)) {
    return { allowed: false, reason: "tool_forbidden_global" };
  }
  const permissions = resolved.permissions;
  if (permissions.legacyAllow || permissions.roleIds.length === 0) {
    return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
  }
  const bindings = permissions.compileBindings ?? [];
  if (bindings.length === 0) {
    return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
  }
  const parsed = parseCompileAclTargetArgs(args);
  if (!parsed.ok) {
    return { allowed: false, reason: parsed.reason };
  }
  const matched = bindings.some(
    (binding) => binding.connectionId === parsed.connectionId && binding.sourceName === parsed.sourceName
  );
  if (!matched) {
    return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
  }
  return { allowed: true };
}

export type AuthorizeSnapshotOptions = {
  readonly sourceMap?: SourceMapState;
  readonly resolution?: Extract<RoleResolutionResult, { ok: true }>;
  readonly exposureSnapshot?: ActivatedSnapshot;
};

export async function authorizeAndRewrite(
  identity: Identity,
  toolName: string,
  args: unknown,
  recordAuthorization?: (refs: AuthorizationRef[]) => void,
  options?: AuthorizeSnapshotOptions
): Promise<AclDecision> {
  const refs: AuthorizationRef[] = [];
  const allow = (
    forcedFilters?: ForcedFiltersPayload,
    extra?: {
      rowPolicyScopedReadSource?: boolean;
      normalizedArgs?: Record<string, unknown>;
      shapeMode?: RlsAnalyticalShapeMode;
      rowPolicyProtectedSource?: boolean;
      rlsDialect?: NormalizedSqlDialect;
    }
  ): AclDecision => {
    recordAuthorization?.(refs.length ? refs : [{
      subjectId: identity.userId, tool: toolName, sourceKey: "*", rowGrantRef: "all"
    }]);
    return {
      allowed: true,
      ...(forcedFilters ? { forcedFilters } : {}),
      ...(extra?.normalizedArgs ? { normalizedArgs: extra.normalizedArgs } : {}),
      ...(extra?.rowPolicyScopedReadSource ? { rowPolicyScopedReadSource: true } : {}),
      ...(extra?.shapeMode ? { shapeMode: extra.shapeMode } : {}),
      ...(extra?.rowPolicyProtectedSource ? { rowPolicyProtectedSource: true } : {}),
      ...(extra?.rlsDialect ? { rlsDialect: extra.rlsDialect } : {})
    };
  };
  // Spec §14.3.1 — the IN-MEMORY recovery latch is checked on the hot path.
  // A recovery that just closed must deny immediately; waiting for the next
  // policy recompile would keep serving rows under an unverified policy.
  if (toolName === DATA_HANDOFF_PREPARE_TOOL && !isDataModelingEnabled()) {
    return { allowed: false, reason: "tool_unavailable" };
  }
  if (isAccessRecoveryRequired() && isDegradedBlockedTool(toolName)) {
    return { allowed: false, reason: "policy_degraded_deny" };
  }
  // REQ-030-012 — pin ServingGeneration + AdmissionMode before any upstream-bound path.
  // REQ-0142 — 全域元数据工具不走这条通用停用拒绝，改由下方全覆盖谓词给出同一拒绝码，
  // 避免 tools/list 已隐藏而 tools/call 返回 field_exposure_unavailable。
  // REQ-0147 — entity_details／sl_validate 同理：入场检查推迟到全库清单判定之后。
  const exposureSnapshot = options?.exposureSnapshot ?? await loadServingGeneration();
  const runtimeOrPreparing = await acquirePolicyRuntimeForQuery();
  if (runtimeOrPreparing === "policy_runtime_preparing") {
    return { allowed: false, reason: "policy_runtime_preparing" };
  }
  const runtime = runtimeOrPreparing;
  const config = runtime.config;
  const policy = aclPolicy(config);
  if (!policy.sensitiveMetadataTools.has(toolName) && !UNSCOPED_METADATA_GATE_TOOLS.has(toolName)) {
    const admission = admitToolsCallEntry(toolName, exposureSnapshot);
    if (!admission.allow) {
      return {
        allowed: false,
        reason: admission.reason,
        ...(isServingGenerationMismatch(exposureSnapshot) &&
        (toolName === "lucy_query" || toolName === "lucy_explain_query")
          ? { exposureDetailReason: "generation_mismatch" as const }
          : {})
      };
    }
  }

  const user = runtime.agentIndex.get(identity.userId)?.user;
  if (!user) return { allowed: false, reason: "tool_forbidden" };
  if (user.enabled === false) {
    return { allowed: false, reason: "agent_disabled" };
  }

  // AbsoluteDeny / unclassified (code baseline; YAML cannot remove — U-DENY-01)
  const absoluteOrUnclassified = absoluteDenyOrUnclassifiedReason(toolName);
  if (absoluteOrUnclassified) {
    return { allowed: false, reason: absoluteOrUnclassified };
  }

  // Spec 98 §8.3 — global DataPlane degrade (Meta wiki may still proceed)
  if (runtime.degradedGlobal && isDegradedBlockedTool(toolName)) {
    return { allowed: false, reason: "policy_degraded_deny" };
  }

  // Global deny_tools (YAML dual insurance)
  if (isMetricToolDenied(policy, toolName)) {
    return { allowed: false, reason: "tool_forbidden_global" };
  }

  let resolved = options?.resolution ?? runtime.byUserId.get(identity.userId);
  // REQ-0171 T02（N-01）— 降级代次不走懒编译单飞（compileAgentForLazyWarmup 在
  // 降级下拒绝编译），直接按钉住的上一代输入组合 LKG；DataPlane 已在上方拦截。
  if (!resolved && isAgentLazyPending(identity.userId) && !runtime.degradedGlobal) {
    const compiled = await ensureAgentCompiled(identity.userId);
    if (!compiled) {
      // REQ-0133 §2.1(3) — 单飞等待超时：可重试拒绝；严禁视作无权限 / 空目录放行。
      return { allowed: false, reason: "policy_lazy_compiling" };
    }
    resolved = runtime.byUserId.get(identity.userId);
  }
  // REQ-0171 T02c.2 — 数据面兜底与 `effectivePermissions` 同源：钉住参数集 +
  // 角色索引种子 memo（代次内记忆），不发起新的来源查询。
  resolved ??= await resolvePinnedAgent(runtime, identity);

  // REQ-0377 — canonical-only compile tool has its own explicit tuple gate and
  // never enters the generic query/table/capability path.
  if (toolName === DATA_QUERY_COMPILE_TOOL) {
    return authorizeCompileToolCall(resolved, policy, args);
  }

  // ─── L25-16 控制面门禁（Spec §6.1 步骤 5 / 7） ─────────────────────────
  // 控制面工具**不进入**数据面的能力 / 表级判定：它们的授权维度是 `role.allow.ops`。
  // 本分支只做「工具级」判定（是否被 allow.ops 授予）；**逐对象**判定由控制面工具
  // 自身在解析出目标连接后完成（Spec §3.2.2 规则 4）。
  if (CONTROL_PLANE_TOOL_SET.has(toolName)) {
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    const opsTools = resolved.permissions.opsTools ?? [];
    if (!opsToolGrantMatches(opsTools, toolName)) {
      // REQ-0228 A1.0：探针「工具已列入 grant 但域未覆盖」与「无工具授权」分码（Spec §2.1 L1）。
      const legacyProbeNames = expandCanonicalGrantToLegacy(toolName);
      const listedInGrant = legacyProbeNames.some((candidate) =>
        getOpsToolSpec(candidate)?.probe === true &&
        (resolved.permissions.opsGrants ?? []).some((grant: { tools: string[] }) => grant.tools.includes(candidate))
      );
      return { allowed: false, reason: `${listedInGrant ? "ops_grant_unmatched" : "ops_not_granted"}:${toolName}` };
    }
    return allow();
  }

  if (METRIC_SIDECAR_TOOL_SET.has(toolName)) {
    // REQ-0242 — Metric sidecar discovery tools: Feature Flag + authenticated QA identity gate.
    // Per-metric object ACL is enforced in metric-tools.ts via effectivePermissions(identity).
    if (!isMetricsMcpEnabled()) return { allowed: false, reason: "tool_forbidden" };
    if (runtime.degradedGlobal) return { allowed: false, reason: "policy_degraded" };
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    if (isMetricToolDenied(policy, toolName)) return { allowed: false, reason: "tool_forbidden" };
    if (!(await hasCertifiedMetricsForMcp())) return { allowed: false, reason: "tool_forbidden" };
    return hasMetricQaSurface(resolved.permissions)
      ? allow()
      : { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
  }

  if (CONTEXT_TOOL_SET.has(toolName)) {
    // Spec §4.1/4.2: a degraded or unresolvable policy cannot prove an ACL → deny; legacy
    // direct-allow has no formal Role → `context_role_required`; otherwise the tool must be
    // listed by one of the caller's Roles (object ACL is decided in the context gate).
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    const { roleIds, roleMetaTools, legacyAllow } = resolved.permissions;
    if (legacyAllow || roleIds.length === 0) return { allowed: false, reason: "context_role_required" };
    const granted = roleIds.some((roleId: string) => toolGrantMatches(roleMetaTools?.[roleId], toolName));
    return granted ? allow() : { allowed: false, reason: "tool_forbidden" };
  }
  if (toolName === SELF_IDENTITY_GET_TOOL) {
    // REQ-0376 — zero implicit grant: wildcard, templates and directory/table/connection
    // grants never imply self inspection. Deny and recovery are enforced above.
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    if (policy.denyTools.has(SELF_IDENTITY_GET_TOOL)) {
      return { allowed: false, reason: "tool_forbidden_global" };
    }
    if (!hasExplicitSelfIdentityGrant(resolved.permissions)) {
      return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
    }
    return { allowed: true };
  }
  if (toolName === DATA_HANDOFF_PREPARE_TOOL) {
    if (!isDataModelingEnabled()) {
      return { allowed: false, reason: "tool_unavailable" };
    }
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    if (policy.denyTools.has(DATA_HANDOFF_PREPARE_TOOL)) {
      return { allowed: false, reason: "tool_forbidden_global" };
    }
    // Must be explicitly granted (never auto-granted by wildcard "*" or existing read-only roles).
    if (!resolved.permissions.tools.includes(DATA_HANDOFF_PREPARE_TOOL)) {
      return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
    }
    return { allowed: true };
  }

  if (!resolved.ok) {
    return { allowed: false, reason: resolved.reason };
  }
  const { tools: allowedTools, tables: allowedTables, connections } = resolved.permissions;

  // 2. Tool-level check
  if (allowedTools && !allowedTools.includes("*") && !toolGrantMatches(allowedTools, toolName)) {
    // REQ-0218 D2 / Q-13 — 只有「角色工具授予未含该工具」这一步带结构化阶段；
    // 查无 Agent 返回同码但不带字段；通配授权下的未知工具由更早的分类门禁
    // 返回 `tool_unclassified`。
    return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
  }
  if (allowedTools.includes("*") && !policy.knownTools.has(toolName)) {
    // 防御性兜底：真正未分类的工具已在 `absoluteDenyOrUnclassifiedReason`
    // 返回 `tool_unclassified:*`，不会走到这里。
    return { allowed: false, reason: "tool_forbidden" };
  }

  const sourceMap = options?.sourceMap ?? (
    policy.tableTouchingTools.has(toolName) || policy.sensitiveMetadataTools.has(toolName)
      ? runtime.sourceMap
      : undefined
  );

  if (sourceMap?.compileError && policy.tableTouchingTools.has(toolName)) {
    return { allowed: false, reason: `source_map_compile_failed:${sourceMap.compileError}` };
  }

  if (policy.sensitiveMetadataTools.has(toolName) && !(await hasFullInventoryAccess(resolved.permissions, runtime))) {
    return { allowed: false, reason: UNSCOPED_METADATA_DENIAL };
  }

  // REQ-0147 D2/D3 — entity_details／sl_validate 与全域元数据工具同一门禁：
  // 角色已授予且未过全库清单时，在入场检查与表名解析之前拒绝（点了表名或
  // columns 为空都不是例外；取代 REQ-0142「无指定表分支」的旧语义）。角色未
  // 授予时已在上方 tool-level check 返回 tool_forbidden。通过全库清单后补做
  // 原入场检查（入场检查只依赖工具名与暴露快照，推迟不改变其判定结果）。
  if (UNSCOPED_METADATA_GATE_TOOLS.has(toolName) && !policy.sensitiveMetadataTools.has(toolName)) {
    if (!(await hasFullInventoryAccess(resolved.permissions, runtime))) {
      return { allowed: false, reason: UNSCOPED_METADATA_DENIAL };
    }
    const admission = admitToolsCallEntry(toolName, exposureSnapshot);
    if (!admission.allow) {
      return {
        allowed: false,
        reason: admission.reason,
        ...(isServingGenerationMismatch(exposureSnapshot) &&
        (toolName === "lucy_query" || toolName === "lucy_explain_query")
          ? { exposureDetailReason: "generation_mismatch" as const }
          : {})
      };
    }
  }

  // REQ-030-012 / D26 路径 A：sensitiveMetadata 授权通过后、转发前（dictionary_search／discover_data）。
  // 禁止只嵌在下方 tableTouching 分支——本路径根本不会进入该分支。
  if (
    policy.sensitiveMetadataTools.has(toolName) &&
    SENSITIVE_META_PASSTHROUGH_TOOLS.has(toolName)
  ) {
    const pt = afterAuthFieldExposureHook(
      toolName,
      args,
      exposureSnapshot,
      sourceMapLookup(sourceMap ?? runtime.sourceMap)
    );
    if (!pt.allow) {
      return { allowed: false, reason: pt.reason };
    }
  }

  // 3. Table-level check (only for tools that touch tables)
  if (policy.tableTouchingTools.has(toolName)) {
    const argsRecord = args as Record<string, unknown> | undefined;
    if ((toolName === "lucy_query" || toolName === "lucy_explain_query") && argsRecord && hasRawQueryArg(argsRecord)) {
      // REQ-0191 D6 / REQ-0196 D4 — write-shaped raw SQL on a guarded connection carries its
      // specific readonly-violation code; other raw SQL keeps raw_query_forbidden.
      const rawSql = firstRawQueryArg(argsRecord);
      const argsConnectionId =
        firstString(argsRecord, ["connectionId", "connection_id", "connection", "database"])
        ?? (connections.length === 1 ? connections[0] : undefined);
      const violation = rawSql ? await rawQueryViolationReason(argsConnectionId, rawSql) : null;
      if (violation) {
        return { allowed: false, reason: violation };
      }
      return { allowed: false, reason: "raw_query_forbidden" };
    }
    if (toolName === "sql_execution" && argsRecord && hasRawQueryArg(argsRecord)) {
      const rawSql = firstRawQueryArg(argsRecord);
      const argsConnectionId =
        firstString(argsRecord, ["connectionId", "connection_id", "connection", "database"])
        ?? (connections.length === 1 ? connections[0] : undefined);
      const violation = rawSql ? await rawQueryViolationReason(argsConnectionId, rawSql) : null;
      if (violation) {
        return { allowed: false, reason: violation };
      }
    }
    // REQ-0137 §3.5.3 Priority #2 — unconditional forbidden query-shape keys
    // (un-declared joins / subquery / custom FROM) must be rejected BEFORE
    // connection-ref extraction turns `join: "x"` into
    // `unknown_or_forbidden_connection:x`, but only when the request actually
    // touches a FinalRows-scoped source (unprotected sources keep v0.43.0 codes).
    if (
      (toolName === "lucy_query" || toolName === "lucy_explain_query") &&
      hasForbiddenQueryShapeKey(args)
    ) {
      const preRecord = args && typeof args === "object" && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {};
      const preConnection = firstString(preRecord, [
        "connectionId", "connection_id", "connection", "database"
      ]);
      const preSourceMap = sourceMap ?? runtime.sourceMap;
      const preTables = await extractTables(toolName, args, { sourceMap: preSourceMap });
      for (const table of preTables) {
        const capability = resolveCapabilityForTable(
          toolName,
          table,
          resolved.permissions,
          preSourceMap,
          preConnection
        );
        if (!capability) continue;
        const finalRows = lookupFinalRows(
          resolved.permissions.finalRowsBySource,
          capability.connectionId,
          capability.sourceName,
          capability.rowGrant
        );
        if (finalRows.kind === "scoped") {
          return {
            allowed: false,
            reason: "row_policy_query_shape_forbidden",
            shapeMode: "legacy_denied"
          };
        }
      }
    }
    if (connections.length > 0) {
      const requestedConnections = extractConnectionRefs(toolName, args);
      if (requestedConnections.length === 0) {
        return { allowed: false, reason: "unknown_or_forbidden_connection:<missing>" };
      }
      for (const connection of requestedConnections) {
        // Spec 149 §8 `authorizeQuery` — 就绪判定先于可见性判定：
        // 冲突 → OPS_EVIDENCE_CONNECTION_CONFLICT；未就绪 → OPS_EVIDENCE_RUNTIME_NOT_READY。
        if (isOpsEvidenceConnection(connection)) {
          const denial = await opsEvidenceReadinessDenial();
          if (denial) return { allowed: false, reason: denial };
        }
        if (!connections.includes(connection)) {
          return { allowed: false, reason: `unknown_or_forbidden_connection:${connection}` };
        }
      }
    }
    const requested = await extractTables(toolName, args, { sourceMap });
    // DataPlane / table-touching tools must resolve at least one source unless legacy tables:* .
    // Covers lucy_read_source alias misses that would otherwise zero-iterate the capability loop.
    if (
      requested.length === 0
      && !allowedTables.includes("*")
      && (DATA_PLANE_TOOL_SET.has(toolName) || policy.tableTouchingTools.has(toolName))
    ) {
      if (toolName === "sl_validate" || toolName === "entity_details") {
        if (!(await hasFullInventoryAccess(resolved.permissions, runtime))) {
          return { allowed: false, reason: UNSCOPED_METADATA_DENIAL };
        }
      }
      return { allowed: false, reason: "explicit_table_required:<empty>" };
    }
    if ((toolName === "sl_validate" || toolName === "entity_details") && requested.length === 0 && !(await hasFullInventoryAccess(resolved.permissions, runtime))) {
      return { allowed: false, reason: UNSCOPED_METADATA_DENIAL };
    }
    for (const table of requested) {
      if (isSensitiveTable(table, policy.sensitiveTablePrefixes) && !allowedTables.includes(table)) {
        return { allowed: false, reason: `explicit_table_required:${table}` };
      }
    }
    // REQ-030-012 / D20／D24 — 对象授权已全部通过后：查数面字段暴露（含 tables:["*"]）。
    // 通配表权限仍须做暴露检查；越权路径已在上方 return 原 ACL 码。
    // 插入点：行策略 protectedSources 提前 return 之前；禁止全局化 validateProtectedLucyQueryArgs。
    if (toolName === "lucy_query" || toolName === "lucy_explain_query") {
      const lookup = sourceMapLookup(sourceMap);
      // REQ-0137 §3.5.3 rows 6/7/9 — when the request touches a FinalRows-scoped
      // source, filters / measures[].expr are judged by the RLS guard so hidden
      // and unknown columns share one rejection code; exposure still runs for
      // every other carrier and still fails closed when the ledger is unavailable.
      const exposureRecord = args && typeof args === "object" && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {};
      const exposureConnection = firstString(exposureRecord, [
        "connectionId", "connection_id", "connection", "database"
      ]);
      const effectiveSourceMap = sourceMap ?? runtime.sourceMap;
      const protectedSourceNames: string[] = [];
      for (const table of requested) {
        const capability = resolveCapabilityForTable(
          toolName,
          table,
          resolved.permissions,
          effectiveSourceMap,
          exposureConnection
        );
        if (!capability) continue;
        const finalRows = lookupFinalRows(
          resolved.permissions.finalRowsBySource,
          capability.connectionId,
          capability.sourceName,
          capability.rowGrant
        );
        if (finalRows.kind === "scoped") protectedSourceNames.push(capability.sourceName);
      }
      const exposureInput = orderByExposureArgs(args);
      const exposureArgs = protectedSourceNames.length > 0
        ? exposureArgsForProtectedRequest(exposureInput, protectedSourceNames)
        : exposureInput;
      const declaredFields = await loadDeclaredFieldsForTrimmedExposure(
        exposureArgs,
        sourceMap,
        exposureSnapshot
      );
      const exposureVerdict = validateQueryFieldsAgainstExposure(
        exposureArgs,
        sourceMapLookup(sourceMap, declaredFields),
        exposureSnapshot
      );
      if (exposureVerdict.denyReason != null) {
        return {
          allowed: false,
          reason: exposureVerdict.denyReason,
          ...(exposureVerdict.denyReason === FIELD_EXPOSURE_UNAVAILABLE &&
          isExpectedSetGenerationMismatch(exposureSnapshot)
            ? { exposureDetailReason: "generation_mismatch" as const }
            : {})
        };
      }
    }

    // REQ-030-012 / §3.2 — lucy_read_source 上行前台账可用性（零上游可断言）。
    if (toolName === "lucy_read_source") {
      const { admitSourceForDiscovery, snapshotHasAnyTrimmed } = await import("./field-exposure.js");
      const lookup = sourceMapLookup(sourceMap);
      const argsRecord = args && typeof args === "object" && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {};
      const connectionId = firstString(argsRecord, ["connectionId", "connection_id", "connection", "database"]);
      const sourceName = firstString(argsRecord, ["sourceName", "source_name", "source", "table"]);
      if (connectionId && sourceName) {
        const resolved = lookup.resolveSource?.(sourceName, connectionId);
        if (resolved) {
          const admitted = admitSourceForDiscovery(resolved, exposureSnapshot, toolName);
          if (!admitted.allow) {
            return { allowed: false, reason: admitted.reason };
          }
        } else if (
          exposureSnapshot.expectedSetLoad.state === "unavailable" ||
          snapshotHasAnyTrimmed(exposureSnapshot)
        ) {
          return { allowed: false, reason: "field_exposure_unavailable" };
        }
      }
    }

    // REQ-0148 — SEMANTIC_EXECUTION_STALE 源级拦截：失败期间，本次度量定义
    // 有变的源不返回旧编译。只拦 lucy_query 与 lucy_read_source；未改源仍
    // 返回事实行；未授权身份仍被上方既有 ACL 拒绝。
    if (toolName === "lucy_query" || toolName === "lucy_read_source") {
      const lookup = sourceMapLookup(sourceMap);
      const argsRecord = args && typeof args === "object" && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {};
      const argsConnectionId = firstString(argsRecord, ["connectionId", "connection_id", "connection", "database"]);
      const staleSourceKeys = new Set<string>();
      for (const table of requested) {
        const resolved = lookup.resolveSource?.(table, argsConnectionId);
        if (resolved?.connectionId && resolved.sourceName) {
          staleSourceKeys.add(`${resolved.connectionId}/${resolved.sourceName}`);
        }
      }
      if (staleSourceKeys.size > 0) {
        const { isSemanticExecutionStale, SEMANTIC_EXECUTION_STALE_REASON } = await import(
          "../semantic-execution-settle.js"
        );
        for (const sourceKey of staleSourceKeys) {
          const separator = sourceKey.indexOf("/");
          const stale = await isSemanticExecutionStale(
            undefined,
            sourceKey.slice(0, separator),
            sourceKey.slice(separator + 1)
          );
          if (stale) return { allowed: false, reason: SEMANTIC_EXECUTION_STALE_REASON };
        }
      }
    }

    // REQ-030-012 / D26 路径 B：tableTouching 授权通过后（entity_details／sl_validate）。
    if (TABLE_TOUCHING_PASSTHROUGH_TOOLS.has(toolName)) {
      const pt = afterAuthFieldExposureHook(
        toolName,
        args,
        exposureSnapshot,
        sourceMapLookup(sourceMap)
      );
      if (!pt.allow) {
        return { allowed: false, reason: pt.reason };
      }
    }

    if (!allowedTables.includes("*") && sourceMap) {
      const requestedConnection = argsRecord && typeof argsRecord === "object" && !Array.isArray(argsRecord)
        ? firstString(argsRecord, ["connectionId", "connection_id", "connection", "database"])
        : undefined;
      for (const table of requested) {
        const reason = capabilityDenyReason(toolName, table, resolved.permissions, sourceMap, requestedConnection);
        if (reason) return { allowed: false, reason };
      }

      // Spec 99 §5 / Spec 100 §5 / REQ-0137 — FinalRows (EffectiveRowGrant AND Constraints) / forced_filters.
      const protectedSources: Array<{ sourceName: string; connectionId: string; grant: Extract<RowGrant, { kind: "scoped" }> }> = [];
      const allResolvedSources: Array<{ sourceName: string; connectionId: string; isProtected: boolean }> = [];
      for (const table of requested) {
        const capability = resolveCapabilityForTable(
          toolName,
          table,
          resolved.permissions,
          sourceMap,
          requestedConnection
        );
        if (!capability) continue;
        const finalRows = lookupFinalRows(
          resolved.permissions.finalRowsBySource,
          capability.connectionId,
          capability.sourceName,
          capability.rowGrant
        );
        if (recordAuthorization) refs.push({
          subjectId: identity.userId,
          tool: toolName,
          sourceKey: canonicalSourceKeyDisplay(capability),
          rowGrantRef: finalRows.kind === "all" ? "all" : finalRows.digest
        });
        const isProtected = finalRows.kind === "scoped";
        allResolvedSources.push({
          sourceName: capability.sourceName,
          connectionId: capability.connectionId,
          isProtected
        });
        if (isProtected) {
          protectedSources.push({
            sourceName: capability.sourceName,
            connectionId: capability.connectionId,
            grant: finalRows
          });
        }
      }
      if (protectedSources.length > 0) {
        if (ROW_POLICY_UNWRAPPED_TOOLS.has(toolName)) {
          return { allowed: false, reason: "row_policy_requires_wrapped_tool" };
        }
        if (toolName === "lucy_read_source") {
          // REQ-0278 §4.1 / §4.2 — allow read-only metadata discovery on scoped sources
          // with mandatory downstream recursive typed-whitelist projection.
          return allow(undefined, { rowPolicyScopedReadSource: true });
        }
        if (toolName === "lucy_query") {
          const flags = resolveRlsAnalyticalFlags();
          // REQ-0137 §3.1.2 / §3.4.1 — guard context comes from local authority only:
          // dialect of the involved connections + visible columns (semantic layer minus
          // field-exposure excluded). Exposure unavailable → fail-closed.
          const guardCtx = await buildRlsGuardContext({
            sources: allResolvedSources.map((source) => ({
              connectionId: source.connectionId,
              sourceName: source.sourceName
            })),
            snapshot: exposureSnapshot
          });
          if (!guardCtx.ok) {
            return { allowed: false, reason: guardCtx.reason, shapeMode: "legacy_denied" };
          }
          // Priority #1 & #2 & #4-#10 — shape fail-closed & AST/CanonicalFilterTree normalization.
          const prepared = validateAndPrepareProtectedLucyQueryArgs(args, {
            flags,
            dialect: guardCtx.dialect,
            visibleColumnsBySource: guardCtx.visibleColumnsBySource,
            ...(allResolvedSources.length === 1 ? { defaultSource: allResolvedSources[0]!.sourceName } : {})
          });
          if (!prepared.ok) {
            return { allowed: false, reason: prepared.reason, shapeMode: prepared.shapeMode };
          }
          // Priority #3 — controlled multi-source JOIN validation (Mode A / Mode B).
          // Preserve v0.43.0 BY-11 parity only while the join switch is OFF:
          // 1 protected + 1 unprotected on the same connection with distinct sources
          // stays allowed. Once the switch is on, Phase 0C gating applies to every
          // multi-source request (unproven Phase 0C → row_policy_query_shape_forbidden).
          let joinShapeMode: RlsAnalyticalShapeMode | undefined;
          if (protectedSources.length > 1 || allResolvedSources.length > 1) {
            const isLegacyBy11Pair =
              !flags.multiSourceJoinEnabled &&
              protectedSources.length === 1 &&
              allResolvedSources.length === 2 &&
              new Set(allResolvedSources.map((s) => s.connectionId)).size === 1 &&
              new Set(allResolvedSources.map((s) => s.sourceName.trim().toLowerCase())).size === 2;
            if (!isLegacyBy11Pair) {
              const joinCheck = validateControlledMultiSourceJoin({
                protectedSources,
                allSources: allResolvedSources,
                flags
              });
              if (!joinCheck.ok) {
                return { allowed: false, reason: joinCheck.reason, shapeMode: joinCheck.shapeMode };
              }
              if (joinCheck.mode) joinShapeMode = joinCheck.mode;
            }
          }
          const forcedFilters = buildMultiSourceForcedFiltersPayload(protectedSources);
          // Spec 100 §7 / Spec 99 — FinalRows≠TRUE must inject; empty payload is fail-closed.
          if (!forcedFilters) {
            return {
              allowed: false,
              reason: "row_policy_forced_filters_empty",
              shapeMode: joinShapeMode ?? prepared.shapeMode ?? "legacy_denied"
            };
          }
          const shapeMode: RlsAnalyticalShapeMode =
            joinShapeMode ?? prepared.shapeMode ?? "legacy_denied";
          return allow(forcedFilters, {
            ...(prepared.shapeMode ? { normalizedArgs: prepared.normalizedArgs } : {}),
            shapeMode,
            rowPolicyProtectedSource: true,
            rlsDialect: guardCtx.dialect
          });
        }
        if (toolName === "lucy_explain_query") {
          // REQ-0137 §3.5.1 — explain runs the same validation chain locally
          // (mcp-proxy::lucyExplainQuery) and reports wouldDeny + shape_mode.
          return allow(undefined, { rowPolicyProtectedSource: true });
        }
        // lucy_freshness: allow locally without forcedFilters injection.
      }
    }
  }

  return allow();
}

/** Backward-compatible alias for the canonical gate (Spec 98 §4.6). */
export interface ToolChannelCheckOptions extends Pick<AuthorizeSnapshotOptions, "exposureSnapshot" | "resolution"> {
  /** REQ-0200 D2: explicit static action/view/section value (already validated as non-empty string). */
  staticActionOrView?: string;
  /** REQ-0200 D2: maps each static action/view/section to its required legacy/canonical tool channel name. */
  staticSubActionMap?: Record<string, string>;
  /** REQ-0200 D2: for aggregated read-only probes called with empty filter args, candidate sub-channel tool names. */
  aggregatedProbeSubChannels?: readonly string[];
}

export interface ToolChannelDecision extends AclDecision {
  grantedSubChannels?: string[];
  omittedSubChannels?: string[];
}

/**
 * REQ-0200 D1/D2 — Pure tool-level & static sub-action channel check WITHOUT any
 * target/object lookup or sourceMap loading. Reuses the exact same authority
 * runtime and precedence as `authorizeAndRewrite` so there is never a second ACL.
 */
export async function checkToolChannelOnly(
  identity: Identity,
  toolName: string,
  options?: ToolChannelCheckOptions
): Promise<ToolChannelDecision> {
  if (toolName === DATA_HANDOFF_PREPARE_TOOL && !isDataModelingEnabled()) {
    return { allowed: false, reason: "tool_unavailable" };
  }
  if (isAccessRecoveryRequired() && isDegradedBlockedTool(toolName)) {
    return { allowed: false, reason: "policy_degraded_deny" };
  }
  const exposureSnapshot = options?.exposureSnapshot ?? await loadServingGeneration();
  const runtimeOrPreparing = await acquirePolicyRuntimeForQuery();
  if (runtimeOrPreparing === "policy_runtime_preparing") {
    return { allowed: false, reason: "policy_runtime_preparing" };
  }
  const runtime = runtimeOrPreparing;
  const config = runtime.config;
  const policy = aclPolicy(config);
  if (!policy.sensitiveMetadataTools.has(toolName) && !UNSCOPED_METADATA_GATE_TOOLS.has(toolName)) {
    const admission = admitToolsCallEntry(toolName, exposureSnapshot);
    if (!admission.allow) {
      return {
        allowed: false,
        reason: admission.reason,
        ...(isServingGenerationMismatch(exposureSnapshot) &&
        (toolName === "lucy_query" || toolName === "lucy_explain_query")
          ? { exposureDetailReason: "generation_mismatch" as const }
          : {})
      };
    }
  }

  const user = runtime.agentIndex.get(identity.userId)?.user;
  if (!user) return { allowed: false, reason: "tool_forbidden" };
  if (user.enabled === false) {
    return { allowed: false, reason: "agent_disabled" };
  }

  // AbsoluteDeny / unclassified (code baseline; YAML cannot remove)
  const absoluteOrUnclassified = absoluteDenyOrUnclassifiedReason(toolName);
  if (absoluteOrUnclassified) {
    return { allowed: false, reason: absoluteOrUnclassified };
  }

  if (runtime.degradedGlobal && isDegradedBlockedTool(toolName)) {
    return { allowed: false, reason: "policy_degraded_deny" };
  }

  if (isMetricToolDenied(policy, toolName)) {
    return { allowed: false, reason: "tool_forbidden_global" };
  }

  let resolved = options?.resolution ?? runtime.byUserId.get(identity.userId);
  if (!resolved && isAgentLazyPending(identity.userId) && !runtime.degradedGlobal) {
    const compiled = await ensureAgentCompiled(identity.userId);
    if (!compiled) {
      return { allowed: false, reason: "policy_lazy_compiling" };
    }
    resolved = runtime.byUserId.get(identity.userId);
  }
  resolved ??= await resolvePinnedAgent(runtime, identity);

  // REQ-0377 — tool-level channel check for the canonical-only compile tool.
  if (toolName === DATA_QUERY_COMPILE_TOOL) {
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    if (policy.denyTools.has(DATA_QUERY_COMPILE_TOOL)) {
      return { allowed: false, reason: "tool_forbidden_global" };
    }
    const permissions = resolved.permissions;
    if (
      permissions.legacyAllow ||
      permissions.roleIds.length === 0 ||
      (permissions.compileBindings?.length ?? 0) === 0
    ) {
      return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
    }
    return { allowed: true };
  }

  // REQ-0200 D2: aggregated read-only probe with empty filter args (fail-closed on unreadable or empty granted set)
  if (options?.aggregatedProbeSubChannels && options.aggregatedProbeSubChannels.length > 0) {
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    const opsTools = new Set(resolved.permissions.opsTools ?? []);
    const grantedSubChannels = options.aggregatedProbeSubChannels.filter((sub) => opsTools.has(sub));
    const omittedSubChannels = options.aggregatedProbeSubChannels.filter((sub) => !opsTools.has(sub));
    if (grantedSubChannels.length === 0) {
      return { allowed: false, reason: `ops_not_granted:${toolName}` };
    }
    return { allowed: true, grantedSubChannels, omittedSubChannels };
  }

  // REQ-0200 D2: explicit static sub-action/view/section channel check before required-arg validation
  if (options?.staticActionOrView && options.staticSubActionMap) {
    const requiredChannel = options.staticSubActionMap[options.staticActionOrView];
    if (requiredChannel) {
      if (!resolved.ok) return { allowed: false, reason: resolved.reason };
      if (CONTROL_PLANE_TOOL_SET.has(requiredChannel)) {
        const opsTools = resolved.permissions.opsTools ?? [];
        if (!opsToolGrantMatches(opsTools, requiredChannel)) {
          const legacyProbeNames = expandCanonicalGrantToLegacy(requiredChannel);
          const listedInGrant = legacyProbeNames.some((candidate) =>
            getOpsToolSpec(candidate)?.probe === true &&
            (resolved.permissions.opsGrants ?? []).some((grant: { tools: string[] }) => grant.tools.includes(candidate))
          );
          return { allowed: false, reason: `${listedInGrant ? "ops_grant_unmatched" : "ops_not_granted"}:${toolName}` };
        }
        return { allowed: true };
      }
      const allowedTools = resolved.permissions.tools;
      if (allowedTools && !allowedTools.includes("*") && !toolGrantMatches(allowedTools, requiredChannel)) {
        return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
      }
      return { allowed: true };
    }
  }

  if (CONTROL_PLANE_TOOL_SET.has(toolName)) {
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    const opsTools = resolved.permissions.opsTools ?? [];
    if (!opsToolGrantMatches(opsTools, toolName)) {
      const legacyProbeNames = expandCanonicalGrantToLegacy(toolName);
      const listedInGrant = legacyProbeNames.some((candidate) =>
        getOpsToolSpec(candidate)?.probe === true &&
        (resolved.permissions.opsGrants ?? []).some((grant) => grant.tools.includes(candidate))
      );
      return { allowed: false, reason: `${listedInGrant ? "ops_grant_unmatched" : "ops_not_granted"}:${toolName}` };
    }
    return { allowed: true };
  }

  if (METRIC_SIDECAR_TOOL_SET.has(toolName)) {
    if (!isMetricsMcpEnabled()) return { allowed: false, reason: "tool_forbidden" };
    if (runtime.degradedGlobal) return { allowed: false, reason: "policy_degraded" };
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    if (isMetricToolDenied(policy, toolName)) return { allowed: false, reason: "tool_forbidden" };
    if (!(await hasCertifiedMetricsForMcp())) return { allowed: false, reason: "tool_forbidden" };
    return hasMetricQaSurface(resolved.permissions)
      ? { allowed: true }
      : { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
  }

  if (CONTEXT_TOOL_SET.has(toolName)) {
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    const { roleIds, roleMetaTools, legacyAllow } = resolved.permissions;
    if (legacyAllow || roleIds.length === 0) return { allowed: false, reason: "context_role_required" };
    const granted = roleIds.some((roleId) => toolGrantMatches(roleMetaTools?.[roleId], toolName));
    return granted ? { allowed: true } : { allowed: false, reason: "tool_forbidden" };
  }

  if (toolName === SELF_IDENTITY_GET_TOOL) {
    // REQ-0376 — same explicit-only gate and precedence as authorizeAndRewrite.
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    if (policy.denyTools.has(SELF_IDENTITY_GET_TOOL)) {
      return { allowed: false, reason: "tool_forbidden_global" };
    }
    if (!hasExplicitSelfIdentityGrant(resolved.permissions)) {
      return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
    }
    return { allowed: true };
  }
  if (toolName === DATA_HANDOFF_PREPARE_TOOL) {
    if (!isDataModelingEnabled()) {
      return { allowed: false, reason: "tool_unavailable" };
    }
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    if (policy.denyTools.has(DATA_HANDOFF_PREPARE_TOOL)) {
      return { allowed: false, reason: "tool_forbidden_global" };
    }
    // Must be explicitly granted (never auto-granted by wildcard "*" or existing read-only roles).
    if (!resolved.permissions.tools.includes(DATA_HANDOFF_PREPARE_TOOL)) {
      return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
    }
    return { allowed: true };
  }

  if (!resolved.ok) {
    return { allowed: false, reason: resolved.reason };
  }
  const { tools: allowedTools } = resolved.permissions;
  const implicitFrozenDetailAllowed =
    (toolName === "lucy_fetch_detail" || toolName === "data_detail_fetch") &&
    frozenDetailConfigured() &&
    !policy.denyTools.has("lucy_fetch_detail") &&
    (allowedTools.includes("*") || toolGrantMatches(allowedTools, "lucy_query"));
  if (allowedTools && !allowedTools.includes("*") && !implicitFrozenDetailAllowed && !toolGrantMatches(allowedTools, toolName)) {
    return { allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" };
  }
  if (allowedTools.includes("*") && !policy.knownTools.has(toolName)) {
    return { allowed: false, reason: "tool_forbidden" };
  }
  return { allowed: true };
}

export const check = authorizeAndRewrite;
