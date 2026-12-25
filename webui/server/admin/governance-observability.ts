import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { parse } from "yaml";
import { getAuditDb } from "./audit.js";
import { resolveProjectRoot } from "../project.js";
import { WINDOW_7D_HOURS } from "./metric-window.js";
import { resolveRoleIds } from "../proxy/acl.js";
import { getAccessConfig } from "../proxy/identity.js";
import { createAccessMapCache } from "./access-map-cache.js";
import type { QuestionKpiPayload } from "./daily-question-kpi.js";
import {
  governanceAuditFallback,
  runGovernanceAuditQueries,
  type GovernanceAgentActiveTokenRow,
  type GovernanceAgentP95Row,
  type GovernanceAgentWindowStats,
  type GovernanceAuditQueryKind,
  type GovernanceConfigChangeSummary,
  type GovernanceDenialsBundle,
  type GovernanceOverviewCoreUsage,
  type GovernanceOverviewLatency,
  type GovernancePopularTableRow,
  type GovernanceTokenUsageMaps
} from "./governance-audit-core.js";
import {
  spawnGovernanceAuditWorker,
  waitForGovernanceAuditWorkerPrewarm
} from "./governance-audit-worker-client.js";
import { withHeavyWorkPermit } from "../runtime/heavy-work-capacity.js";

type RoleConfig = {
  description?: string;
  allow?: {
    connections?: unknown;
    tableSelectors?: unknown;
    tools?: unknown;
    tables?: unknown;
  };
};

type UserConfig = {
  id?: string;
  name?: string;
  enabled?: boolean;
  role?: string;
  roles?: string[];
  tokens?: Array<{ hash?: string; label?: string; expires_at?: string }>;
  allow?: RoleConfig["allow"];
};

type AccessConfig = {
  roles?: Record<string, RoleConfig>;
  users?: UserConfig[];
  defaults?: {
    sensitive_table_prefixes?: string[];
  };
};

type PopularTableRow = GovernancePopularTableRow;
type AgentWindowStats = GovernanceAgentWindowStats;
type AgentActiveTokenRow = GovernanceAgentActiveTokenRow;
type TokenLastUsedRow = { token_hash_prefix: string; last_used: string };

const DEFAULT_HOURS = WINDOW_7D_HOURS;
const MAX_HOURS = 720;

/**
 * REQ-0159 使用概况进入性能 — overview／agents／tokens 进程内短 TTL 缓存 +
 * single-flight（对标 REQ-0154 access-map-cache）。TTL 冻结上限 60s（Spec SC-08）。
 */
export const GOVERNANCE_CACHE_TTL_MS = 60_000;
/** REQ-0159 — 显式排行投影的 limit 边界（Spec 范围：1–50，使用概况用 10）。 */
const AGENT_RANK_LIMIT_DEFAULT = 10;
const AGENT_RANK_LIMIT_MAX = 50;
/**
 * Bound for legacy roles/denials paths that still materialize audit rows.
 * Spec 189 §5.3 / SC-13 — the legacy 5000-row compat limiter is **removed**:
 * every usage path (overview KPIs, rankings, per-Agent cards, roles usage
 * counts) is now a full-window SQL aggregate, so no usage number is silently
 * truncated. `compatTruncation.auditRowsLimit` reports `null` accordingly.
 */

const TOKEN_SUMMARY_LIMIT = 20;

/** Spec 128 §3.1 — server-side metric state */
type MetricState = "ok" | "no_data" | "unavailable" | "partial";

/** Spec 128 §3.2 — server-side MetricResult */
interface MetricResult {
  metricId: string;
  state: MetricState;
  value: number | null;
  asOf: string;
  windowStart?: string;
  windowEnd?: string;
  unavailableReason?: string;
}

function boundedHours(value: unknown): number {
  const parsed = typeof value === "string" ? Number(value) : typeof value === "number" ? value : DEFAULT_HOURS;
  if (!Number.isFinite(parsed)) return DEFAULT_HOURS;
  return Math.min(Math.max(Math.floor(parsed), 1), MAX_HOURS);
}

/**
 * Spec 128 HR-4: rate must not exceed 100%.
 * If numerator > denominator (active > configured), returns partial sentinel (-1).
 * Callers must check for -1 and emit state=partial.
 */
function pct(numerator: number, denominator: number): number {
  if (!denominator) return 0;
  if (numerator > denominator) return -1; // sentinel: active > configured
  return Math.round((numerator / denominator) * 1000) / 10;
}

/** Build an unavailable MetricResult for a given metricId and window. */
function unavailableResult(
  metricId: string,
  win: { startIso: string; endIso: string; asOf: string },
  reason?: string
): MetricResult {
  return {
    metricId,
    state: "unavailable",
    value: null,
    asOf: win.asOf,
    windowStart: win.startIso,
    windowEnd: win.endIso,
    unavailableReason: reason
  };
}

/** Build an ok MetricResult. */
function okResult(
  metricId: string,
  value: number,
  win: { startIso: string; endIso: string; asOf: string }
): MetricResult {
  return {
    metricId,
    state: value === 0 ? "no_data" : "ok",
    value,
    asOf: win.asOf,
    windowStart: win.startIso,
    windowEnd: win.endIso
  };
}

async function readAccessConfig(): Promise<AccessConfig> {
  const projectRoot = await resolveProjectRoot();
  try {
    const text = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    return (parse(text) ?? {}) as AccessConfig;
  } catch {
    return {};
  }
}

/**
 * REQ-0159 — 缓存 scope：审计库路径（测试逐例 mkdtemp，天然隔离）或项目根。
 * 不同 scope / hours / 投影互不串缓存。
 */
async function governanceCacheScope(): Promise<string> {
  const auditDbPath = process.env.LUCY_AUDIT_DB?.trim();
  if (auditDbPath) return auditDbPath;
  return resolveProjectRoot();
}

// REQ-0159 — access.yaml 共享只读快照：三接口同窗共用仓库既有配置缓存
// （identity 30s TTL + 写路径失效钩子），避免三路重复解析 yaml（Spec 范围 §2）。
// 语义守恒：缺失／畸形 access.yaml 时沿用原 readAccessConfig 的容错行为（返回 {}）。
// 并发冷读合并 inflight：冷进时 overview／agents／tokens 并行到达，只读盘解析一次。
let accessConfigInflight: Promise<AccessConfig> | null = null;

async function readAccessConfigCached(): Promise<AccessConfig> {
  if (!accessConfigInflight) {
    accessConfigInflight = (async () => {
      try {
        // identity 的 AccessConfig token 类型更窄；governance 只读 users/roles 结构，断言安全。
        return (await getAccessConfig()) as AccessConfig;
      } catch {
        return readAccessConfig();
      }
    })().finally(() => {
      accessConfigInflight = null;
    });
  }
  return accessConfigInflight;
}

/** 仅测试用：当前进程内缓存实例（供单飞／cacheable 行为探针）。 */
export function governanceUsageCachesForTests() {
  return { overviewCache, agentsFullCache, agentsRankCache, tokensCache };
}

/** 仅测试用：重建进程内缓存实例（清空条目与 inflight）。 */
export function resetGovernanceUsageCachesForTests(): void {
  accessConfigInflight = null;
  overviewCache = createOverviewCache();
  agentsFullCache = createAccessMapCache({ ttlMs: GOVERNANCE_CACHE_TTL_MS });
  agentsRankCache = createAccessMapCache({ ttlMs: GOVERNANCE_CACHE_TTL_MS });
  tokensCache = createAccessMapCache({ ttlMs: GOVERNANCE_CACHE_TTL_MS });
  governanceAuditCache.clear();
}

/** REQ-0314 PR2 ASPG-11: 30s TTL cache keyed by dbPath + queryKind + hours. */
export const AGENT_P95_CACHE_TTL_MS = 30_000;
export const GOVERNANCE_AUDIT_CACHE_TTL_MS = 30_000;
const GOVERNANCE_AUDIT_CACHE_MAX = 64;
const governanceAuditCache = new Map<string, { value: unknown; expiresAt: number }>();

function governanceAuditCacheKey(
  dbPath: string,
  kind: GovernanceAuditQueryKind,
  hours: number
): string {
  return `${dbPath}|${kind}|${hours}`;
}

function getGovernanceAuditCached(key: string): { hit: true; value: unknown } | { hit: false } {
  const slot = governanceAuditCache.get(key);
  if (!slot) return { hit: false };
  if (Date.now() > slot.expiresAt) {
    governanceAuditCache.delete(key);
    return { hit: false };
  }
  return { hit: true, value: slot.value };
}

function setGovernanceAuditCached(key: string, value: unknown): void {
  const now = Date.now();
  for (const [slotKey, slot] of governanceAuditCache) {
    if (now > slot.expiresAt) governanceAuditCache.delete(slotKey);
  }
  while (governanceAuditCache.size >= GOVERNANCE_AUDIT_CACHE_MAX) {
    const oldest = governanceAuditCache.keys().next().value;
    if (oldest === undefined) break;
    governanceAuditCache.delete(oldest);
  }
  governanceAuditCache.set(key, { value, expiresAt: now + GOVERNANCE_AUDIT_CACHE_TTL_MS });
}

/**
 * Run one or more heavy governance aggregates in the read-only Worker
 * (in-process fallback for `:memory:` DBs). Each kind is cached independently
 * for 30s by `dbPath|kind|hours`; degraded results are not cached.
 */
async function runGovernanceAuditKinds<K extends GovernanceAuditQueryKind>(
  kinds: readonly K[],
  hours: number,
  options: { nowIso?: string; db?: Awaited<ReturnType<typeof getAuditDb>> } = {}
): Promise<Record<K, any>> {
  const db = options.db ?? (await getAuditDb());
  const rawPath = (db as unknown as { name?: unknown }).name;
  const dbPath = typeof rawPath === "string" ? rawPath : process.env.LUCY_AUDIT_DB ?? "";
  const isMemoryDb =
    !dbPath || dbPath === ":memory:" || Boolean((db as unknown as { memory?: unknown }).memory);
  const scope = dbPath || ":memory:";
  const nowIso = options.nowIso ?? new Date().toISOString();
  const results = {} as Record<K, any>;
  const missing: K[] = [];
  for (const kind of kinds) {
    if (!isMemoryDb) {
      const cached = getGovernanceAuditCached(governanceAuditCacheKey(scope, kind, hours));
      if (cached.hit) {
        results[kind] = cached.value;
        continue;
      }
    }
    missing.push(kind);
  }
  if (missing.length > 0) {
    let output: {
      results: Partial<Record<GovernanceAuditQueryKind, unknown>>;
      cacheableKinds: GovernanceAuditQueryKind[];
    };
    if (isMemoryDb) {
      output = runGovernanceAuditQueries({ kinds: missing, hours, nowIso }, db);
    } else {
      try {
        await waitForGovernanceAuditWorkerPrewarm();
        output = await withHeavyWorkPermit({
          class: "audit_summary",
          identity: "governance-observability",
          deadlineMs: 5_000,
          run: () =>
            spawnGovernanceAuditWorker({
              dbPath,
              input: { kinds: missing, hours, nowIso }
            }).result
        });
      } catch {
        // Worker unavailable / timed out: degrade without blocking the main loop.
        output = {
          results: Object.fromEntries(
            missing.map((kind) => [kind, governanceAuditFallback(kind, { hours, nowIso })])
          ) as Partial<Record<GovernanceAuditQueryKind, unknown>>,
          cacheableKinds: []
        };
      }
    }
    for (const kind of missing) {
      const value = output.results[kind] ?? governanceAuditFallback(kind, { hours, nowIso });
      results[kind] = value;
      if (!isMemoryDb && output.cacheableKinds.includes(kind)) {
        setGovernanceAuditCached(governanceAuditCacheKey(scope, kind, hours), value);
      }
    }
  }
  return results;
}

/**
 * Canonical display prefix (production writer: hash.slice(0, 19) including `sha256:`).
 * Also returns bare-hex variants so historical/manual rows without scheme still match.
 */
function tokenPrefixCandidates(hash: string | undefined): string[] {
  if (!hash) return [];
  const candidates = new Set<string>();
  candidates.add(hash.slice(0, 19));
  const bare = hash.replace(/^sha256:/i, "");
  if (bare) {
    candidates.add(bare.slice(0, 12));
    candidates.add(`sha256:${bare}`.slice(0, 19));
  }
  return [...candidates];
}

function canonicalTokenPrefix(hash: string | undefined): string | null {
  if (!hash) return null;
  return hash.slice(0, 19);
}

function lookupLastUsed(lastUsedByPrefix: Map<string, string>, hash: string | undefined): string | null {
  let best: string | null = null;
  for (const candidate of tokenPrefixCandidates(hash)) {
    const value = lastUsedByPrefix.get(candidate);
    if (value && (!best || value > best)) best = value;
  }
  return best;
}

function lookupTokenCalls(callCountsByPrefix: Map<string, number>, hash: string | undefined): number {
  let total = 0;
  for (const candidate of tokenPrefixCandidates(hash)) {
    total += callCountsByPrefix.get(candidate) ?? 0;
  }
  return total;
}

function isActivePrefix(activePrefixes: Set<string>, hash: string | undefined): boolean {
  return tokenPrefixCandidates(hash).some((candidate) => activePrefixes.has(candidate));
}

function configuredTokenCount(config: AccessConfig): number {
  return (config.users ?? []).reduce((sum, user) => sum + (user.tokens?.length ?? 0), 0);
}

/**
 * Spec 128 D4: Detect if any two configured tokens share the same audit prefix
 * (first 19 chars of hash). When colliding, active-token KPI is ambiguous → partial.
 */
function hasTokenPrefixCollision(config: AccessConfig): boolean {
  const seen = new Set<string>();
  for (const user of config.users ?? []) {
    for (const token of user.tokens ?? []) {
      const prefix = canonicalTokenPrefix(token.hash);
      if (!prefix) continue;
      if (seen.has(prefix)) return true;
      seen.add(prefix);
    }
  }
  return false;
}

function tableSelectorCount(role: RoleConfig): number {
  const selectors = role.allow?.tableSelectors;
  if (Array.isArray(selectors)) {
    return selectors.reduce((count, selector) => {
      if (!selector || typeof selector !== "object") return count;
      const names = (selector as { names?: unknown }).names;
      const prefix = (selector as { prefix?: unknown }).prefix;
      if (Array.isArray(names)) return count + names.length;
      if (typeof prefix === "string" && prefix.trim()) return count + 1;
      return count;
    }, 0);
  }
  const legacyTables = role.allow?.tables;
  return Array.isArray(legacyTables) ? legacyTables.length : 0;
}

function selectorRefs(role: RoleConfig): string[] {
  const selectors = role.allow?.tableSelectors;
  if (Array.isArray(selectors)) {
    return selectors.flatMap((selector) => {
      if (!selector || typeof selector !== "object") return [];
      const item = selector as { connection?: unknown; schema?: unknown; names?: unknown; prefix?: unknown };
      const connection = typeof item.connection === "string" ? item.connection : "";
      const schema = typeof item.schema === "string" ? item.schema : "";
      const prefix = `${connection}.${schema}`.replace(/^\./, "").replace(/\.$/, "");
      if (Array.isArray(item.names)) {
        return item.names
          .filter((name): name is string => typeof name === "string")
          .map((name) => [prefix, name].filter(Boolean).join("."));
      }
      if (typeof item.prefix === "string") return [[prefix, `${item.prefix}*`].filter(Boolean).join(".")];
      return [];
    });
  }
  const legacyTables = role.allow?.tables;
  return Array.isArray(legacyTables) ? legacyTables.filter((entry): entry is string => typeof entry === "string") : [];
}

function considerConfiguredTableRef(
  ref: string,
  explicitTables: Set<string>,
  markOpenEnded: () => void
): void {
  if (ref.includes("*")) {
    markOpenEnded();
    return;
  }
  explicitTables.add(ref);
}

/**
 * Explicit table names union across all roles (dedup).
 * `selectorRefs` prefers `tableSelectors` when that key is an array (even empty) and
 * skips legacy `allow.tables` — so we always merge legacy tables when `tableSelectors`
 * is present. Open-ended (prefix / `*`) refs flip a flag but don't inflate the count.
 */
function configuredTableStats(config: AccessConfig): { configuredTableCount: number; hasOpenEndedTableScope: boolean } {
  const roles = Object.values(config.roles ?? {});
  const explicitTables = new Set<string>();
  let hasOpenEndedTableScope = false;
  const markOpenEnded = () => {
    hasOpenEndedTableScope = true;
  };
  for (const role of roles) {
    for (const ref of selectorRefs(role)) {
      considerConfiguredTableRef(ref, explicitTables, markOpenEnded);
    }
    // When tableSelectors is an array, selectorRefs never reads legacy allow.tables.
    if (Array.isArray(role.allow?.tableSelectors) && Array.isArray(role.allow?.tables)) {
      for (const entry of role.allow.tables) {
        if (typeof entry !== "string") continue;
        considerConfiguredTableRef(entry, explicitTables, markOpenEnded);
      }
    }
  }
  return { configuredTableCount: explicitTables.size, hasOpenEndedTableScope };
}

function hasWildcard(role: RoleConfig): boolean {
  const tools = role.allow?.tools;
  const tables = role.allow?.tables;
  if (Array.isArray(tools) && tools.includes("*")) return true;
  if (Array.isArray(tables) && tables.includes("*")) return true;
  return selectorRefs(role).some((ref) => ref.includes("*"));
}

function hasSensitiveScope(role: RoleConfig, sensitivePrefixes: string[]): boolean {
  const refs = selectorRefs(role).map((ref) => ref.toLowerCase());
  return refs.some((ref) => sensitivePrefixes.some((prefix) => ref.includes(prefix.toLowerCase())));
}

function governanceRoles(config: AccessConfig, auditUsage: Map<string, number>) {
  const roles = config.roles ?? {};
  const users = config.users ?? [];
  const roleUsage = new Map<string, number>();
  for (const user of users) {
    const resolved = resolveRoleIds(user);
    if (!resolved.ok) continue;
    for (const roleId of resolved.roleIds) {
      roleUsage.set(roleId, (roleUsage.get(roleId) ?? 0) + 1);
    }
  }
  // Audit-derived usage: Default Usage Calls per role (full-window SQL
  // aggregate — no row limit).
  for (const [roleId, count] of auditUsage) {
    roleUsage.set(roleId, (roleUsage.get(roleId) ?? 0) + count);
  }
  const sensitivePrefixes = config.defaults?.sensitive_table_prefixes ?? [];
  return Object.entries(roles).map(([id, role]) => {
    const sourceCount = tableSelectorCount(role);
    const toolCount = Array.isArray(role.allow?.tools) ? role.allow.tools.length : 0;
    const broken = sourceCount === 0 || toolCount === 0;
    const wildcard = hasWildcard(role);
    const sensitive = hasSensitiveScope(role, sensitivePrefixes);
    return {
      id,
      description: role.description ?? "",
      sourceCount,
      toolCount,
      usageCount: roleUsage.get(id) ?? 0,
      status: broken ? "broken" : wildcard ? "over_broad" : sensitive ? "sensitive" : "ok",
      flags: [
        broken ? "missing_scope" : null,
        wildcard ? "wildcard_scope" : null,
        sensitive ? "sensitive_scope" : null
      ].filter(Boolean)
    };
  });
}

/**
 * REQ-0159 — overview 缓存只收 ok 构建结果：瞬时 DB 抖动产生的
 * metricsState=unavailable 降级响应不进缓存（对标 access-map-cache cacheable
 * 预留），下一请求立即重建，不被锁死 60s。
 */
function createOverviewCache() {
  return createAccessMapCache<Awaited<ReturnType<typeof buildOverviewPayload>>>({
    ttlMs: GOVERNANCE_CACHE_TTL_MS,
    cacheable: (res) => res.data.usageOverview.metricsState === "ok"
  });
}

/** REQ-0159 — 进程内 short TTL 缓存 + single-flight（对标 REQ-0154）。 */
let overviewCache = createOverviewCache();
let agentsFullCache = createAccessMapCache<Awaited<ReturnType<typeof buildAgentsFullPayload>>>({ ttlMs: GOVERNANCE_CACHE_TTL_MS });
let agentsRankCache = createAccessMapCache<Awaited<ReturnType<typeof buildAgentsRankPayload>>>({ ttlMs: GOVERNANCE_CACHE_TTL_MS });
let tokensCache = createAccessMapCache<Awaited<ReturnType<typeof buildTokensPayload>>>({ ttlMs: GOVERNANCE_CACHE_TTL_MS });

async function buildOverviewPayload(hours: number) {
  const questionNow = new Date();
  const [config, audit] = await Promise.all([
    readAccessConfigCached(),
    runGovernanceAuditKinds(
      [
        "overview-core-usage",
        "overview-latency",
        "active-table-count",
        "popular-tables",
        "config-change-summary",
        "question-kpi"
      ],
      hours,
      { nowIso: questionNow.toISOString() }
    )
  ]);
  const coreUsage = audit["overview-core-usage"] as GovernanceOverviewCoreUsage;
  const latency = audit["overview-latency"] as GovernanceOverviewLatency;
  const activeTableCount = audit["active-table-count"] as number | null;
  const popularTablesResult = audit["popular-tables"] as {
    rows: PopularTableRow[];
    tableStatsSource: "access_log_sources" | "access_log.tables";
  };
  const configChanges = audit["config-change-summary"] as GovernanceConfigChangeSummary;
  const questionKpi = audit["question-kpi"] as QuestionKpiPayload;
  const { rows: popularTables, tableStatsSource } = popularTablesResult;
  const activeAgentCount = coreUsage.activeAgentCount;
  const activeTokenCount = coreUsage.activeTokenCount;
  const highDenialAgentCount = coreUsage.highDenialAgentCount;
  const p95LatencyMs = latency.p95LatencyMs;
  const avgLatencyMs = latency.avgLatencyMs;
  const changes = configChanges.count;
  const configChangeByAssetKindMap = configChanges.byAssetKind;

  const agents = config.users ?? [];
  const agentCount = agents.length;
  const configuredTokens = configuredTokenCount(config);
  const { configuredTableCount, hasOpenEndedTableScope } = configuredTableStats(config);
  // Spec 128 D4: prefix collision makes active-token count ambiguous.
  const tokenPrefixAmbiguous = hasTokenPrefixCollision(config);
  // Status flags are config-derived; the overview only needs the role
  // status breakdown, not the audit-derived usage count (the /roles
  // endpoint owns that).
  const roles = governanceRoles(config, new Map<string, number>());

  const metricsUnavailable = coreUsage.metricsState === "unavailable"
    || activeAgentCount === null
    || activeTokenCount === null
    || activeTableCount === null
    || p95LatencyMs === null;

  // Spec 128 HR-4: agentActiveRate and tokenActiveRate must not exceed 100%.
  // If active > configured, rate is partial (-1 sentinel from pct()).
  const rawAgentActiveRate = (activeAgentCount !== null) ? pct(activeAgentCount, agentCount) : null;
  const rawTokenActiveRate = (activeTokenCount !== null) ? pct(activeTokenCount, configuredTokens) : null;

  const agentRatePartial = rawAgentActiveRate === -1;
  // Spec 128 D4: token prefix collision makes active-token count ambiguous → partial.
  const tokenRatePartial = rawTokenActiveRate === -1 || tokenPrefixAmbiguous;
  const agentActiveRate = agentRatePartial ? null : rawAgentActiveRate;
  const tokenActiveRate = tokenRatePartial ? null : rawTokenActiveRate;

  // Spec 128 Task 6: table coverage rate is only valid when scope is fully resolved.
  // Open-ended scopes (prefix/wildcard) make the denominator incomplete → partial.
  // Also: active > configured is impossible for same-population coverage → HR-4.
  const tableRateRaw = (activeTableCount !== null && configuredTableCount > 0 && !hasOpenEndedTableScope)
    ? pct(activeTableCount, configuredTableCount)
    : null;
  const tableRatePartial = hasOpenEndedTableScope || tableRateRaw === -1;
  const tableRate = tableRatePartial ? null : tableRateRaw;

  const usageOverview = {
    agentCount,
    activeAgentCount: activeAgentCount ?? null,
    agentActiveRate,
    agentActiveRatePartial: agentRatePartial,
    configuredTokenCount: configuredTokens,
    activeTokenCount: activeTokenCount ?? null,
    tokenActiveRate,
    tokenActiveRatePartial: tokenRatePartial,
    tokenPrefixAmbiguous,
    configuredTableCount,
    activeTableCount: activeTableCount ?? null,
    hasOpenEndedTableScope,
    tableRate,
    tableRatePartial,
    calls: coreUsage.calls ?? null,
    denied: coreUsage.denied ?? null,
    p95LatencyMs: p95LatencyMs ?? null,
    avgLatencyMs: avgLatencyMs ?? null,
    metricsState: metricsUnavailable ? "unavailable" as const : "ok" as const
  };

  return {
    ok: true,
    data: {
      windowHours: hours,
      localAdminNotice: "local-admin mode; reviewer_identity is token-hash based until SSO/OIDC is enabled",
      usageOverview,
      popularTables,
      tableStatsSource,
      configChangesByAssetKind: configChangeByAssetKindMap,
      // Compatibility payload for older clients / GOV-02 tests. UI must not drive from cards.
      cards: {
        calls: coreUsage.calls,
        denied: coreUsage.denied,
        errors: coreUsage.errors,
        deniedRate: (coreUsage.denied !== null && coreUsage.calls !== null) ? pct(coreUsage.denied, coreUsage.calls) : null,
        errorRate: (coreUsage.errors !== null && coreUsage.calls !== null) ? pct(coreUsage.errors, coreUsage.calls) : null,
        p95LatencyMs: p95LatencyMs ?? null,
        configuredAgentCount: agentCount,
        activeTokenCount: activeTokenCount ?? null,
        staleTokenCount: activeTokenCount !== null ? Math.max(0, configuredTokens - activeTokenCount) : null,
        highDenialAgentCount: highDenialAgentCount ?? null,
        brokenRoleCount: roles.filter((role) => role.status === "broken").length,
        overBroadRoleCount: roles.filter((role) => role.status === "over_broad").length,
        configChangeCount: changes,
        configChangesByAssetKind: configChangeByAssetKindMap,
        avgLatencyMs: avgLatencyMs ?? null,
        agentCount,
        activeAgentCount: activeAgentCount ?? null,
        agentActiveRate,
        configuredTokenCount: configuredTokens,
        tokenActiveRate
      },
      ...questionKpi
    }
  };
}

async function buildAgentsFullPayload(hours: number) {
  const [config, audit] = await Promise.all([
    readAccessConfigCached(),
    runGovernanceAuditKinds(
      [
        "agent-window-stats",
        "agent-active-token-counts",
        "agent-p95",
        "agent-top-denied-reasons"
      ],
      hours
    )
  ]);
  const windowStats = new Map<string, AgentWindowStats>();
  for (const row of audit["agent-window-stats"] as AgentWindowStats[]) {
    windowStats.set(row.user_id, row);
  }
  const activeTokenCounts = new Map<string, number>();
  for (const row of audit["agent-active-token-counts"] as AgentActiveTokenRow[]) {
    activeTokenCounts.set(row.user_id, row.active_tokens);
  }
  const p95ByUser = new Map<string, number>();
  for (const row of audit["agent-p95"] as GovernanceAgentP95Row[]) {
    p95ByUser.set(row.user_id, row.duration_ms ?? 0);
  }
  const topDeniedByUser = new Map<string, string>();
  for (const row of audit["agent-top-denied-reasons"] as Array<{ user_id: string; reason: string }>) {
    topDeniedByUser.set(row.user_id, row.reason);
  }

  const agents = (config.users ?? []).map((user) => {
    const userId = user.id ?? "";
    const stats = windowStats.get(userId);
    const calls = stats?.calls ?? 0;
    const denied = stats?.denied ?? 0;
    const errors = stats?.errors ?? 0;
    const resolvedRoles = resolveRoleIds(user);
    const roleIds = resolvedRoles.ok ? resolvedRoles.roleIds : [];
    return {
      id: userId,
      name: user.name ?? userId,
      enabled: user.enabled !== false,
      roleIds,
      roleId: roleIds.length === 1 ? roleIds[0] : null,
      calls,
      denied,
      errors,
      deniedRate: pct(denied, calls),
      avgLatencyMs: stats?.avg_latency_ms ?? 0,
      p95LatencyMs: p95ByUser.get(userId) ?? 0,
      lastSeen: stats?.last_seen ?? null,
      activeTokenCount: activeTokenCounts.get(userId) ?? 0,
      configuredTokenCount: user.tokens?.length ?? 0,
      topDeniedReason: topDeniedByUser.get(userId) ?? null,
      auditHref: `/admin/audit?user=${encodeURIComponent(userId)}`,
      agentHref: `/admin/agents/${encodeURIComponent(userId)}`
    };
  }).sort((a, b) => {
      if (b.calls !== a.calls) return b.calls - a.calls;
      const aSeen = a.lastSeen ?? "";
      const bSeen = b.lastSeen ?? "";
      return bSeen.localeCompare(aSeen);
    });

  return { ok: true, data: { windowHours: hours, agents } };
}

/**
 * REQ-0159 SC-03 — 显式排行投影：只查排行所需数据，**跳过**
 * queryAgentP95LatencyMs 与 queryAgentTopDeniedReasons（前端排行不消费）。
 * 排序键仍为窗口内 calls（同现网），TopN lean 行。
 */
async function buildAgentsRankPayload(hours: number, limit: number) {
  const [config, audit] = await Promise.all([
    readAccessConfigCached(),
    runGovernanceAuditKinds(["agent-window-stats"], hours)
  ]);
  const windowStats = new Map<string, AgentWindowStats>();
  for (const row of audit["agent-window-stats"] as AgentWindowStats[]) {
    windowStats.set(row.user_id, row);
  }

  const agents = (config.users ?? []).map((user) => {
    const userId = user.id ?? "";
    const stats = windowStats.get(userId);
    return {
      id: userId,
      name: user.name ?? userId,
      calls: stats?.calls ?? 0,
      lastSeen: stats?.last_seen ?? null,
      agentHref: `/admin/agents/${encodeURIComponent(userId)}`
    };
  }).sort((a, b) => {
    if (b.calls !== a.calls) return b.calls - a.calls;
    const aSeen = a.lastSeen ?? "";
    const bSeen = b.lastSeen ?? "";
    return bSeen.localeCompare(aSeen);
  }).slice(0, limit);

  return { ok: true, data: { windowHours: hours, agents } };
}

export function registerGovernanceObservabilityRoutes(app: FastifyInstance): void {
  app.get<{ Querystring: { hours?: string } }>("/api/admin/governance/overview", async (request) => {
    const rawHours = request.query.hours ?? String(DEFAULT_HOURS);
    const requested = Number(rawHours);
    const windowClamped = Number.isFinite(requested) && requested > MAX_HOURS;
    const hours = boundedHours(rawHours);
    const scope = await governanceCacheScope();
    const run = await overviewCache.run(`${scope}:overview:${hours}`, () => buildOverviewPayload(hours));
    const response = run.response as { ok?: boolean; data?: Record<string, unknown> } | null;
    if (response && typeof response === "object" && response.data && typeof response.data === "object") {
      // REQ-0314 SC-12: explicit clamp disclosure (never silently shrink hours).
      return {
        ...response,
        data: { ...response.data, windowClamped, effectiveHours: hours }
      };
    }
    return response;
  });

  app.get<{ Querystring: { hours?: string; limit?: string; projection?: string } }>("/api/admin/governance/agents", async (request) => {
    const hours = boundedHours(request.query.hours ?? String(DEFAULT_HOURS));
    const scope = await governanceCacheScope();
    // REQ-0159 — 无参（无 limit／无 projection=rank）保持全量（Spec 189 守恒，SC-10）。
    // 仅显式 limit 且／或 projection=rank 走排行投影（SC-03）；?limit= 空串视为无参。
    const rawLimitText = request.query.limit?.trim();
    const rawLimit = rawLimitText ? Number(rawLimitText) : NaN;
    const limitGiven = Number.isFinite(rawLimit);
    const rankMode = request.query.projection === "rank" || limitGiven;
    if (rankMode) {
      const rankLimit = Math.min(
        Math.max(Math.floor(limitGiven ? rawLimit : AGENT_RANK_LIMIT_DEFAULT), 1),
        AGENT_RANK_LIMIT_MAX
      );
      const run = await agentsRankCache.run(
        `${scope}:agents:rank:${rankLimit}:${hours}`,
        () => buildAgentsRankPayload(hours, rankLimit)
      );
      return run.response;
    }
    const run = await agentsFullCache.run(`${scope}:agents:full:${hours}`, () => buildAgentsFullPayload(hours));
    return run.response;
  });

  app.get<{ Querystring: { hours?: string } }>("/api/admin/governance/roles", async (request) => {
    const hours = boundedHours(request.query.hours ?? String(DEFAULT_HOURS));
    const [config, audit] = await Promise.all([
      readAccessConfig(),
      runGovernanceAuditKinds(["role-usage-counts"], hours)
    ]);
    const roleUsage = new Map<string, number>();
    for (const row of audit["role-usage-counts"] as Array<{ role_id: string; cnt: number }>) {
      roleUsage.set(row.role_id, row.cnt);
    }
    return {
      ok: true,
      data: {
        windowHours: hours,
        // Spec 189 — the roles usage path is a full-window SQL aggregate, so
        // the legacy 5000-row compat truncation no longer applies.
        compatTruncation: { auditRowsLimit: null },
        roles: governanceRoles(config, roleUsage)
      }
    };
  });

  app.get<{ Querystring: { hours?: string } }>("/api/admin/governance/tokens", async (request) => {
    const hours = boundedHours(request.query.hours ?? String(DEFAULT_HOURS));
    const scope = await governanceCacheScope();
    const run = await tokensCache.run(`${scope}:tokens:${hours}`, () => buildTokensPayload(hours));
    return run.response;
  });

  app.get<{ Querystring: { hours?: string } }>("/api/admin/governance/denials", async (request) => {
    const hours = boundedHours(request.query.hours ?? String(DEFAULT_HOURS));
    try {
      const audit = await runGovernanceAuditKinds(["denials-bundle"], hours);
      const bundle = audit["denials-bundle"] as GovernanceDenialsBundle;
      return {
        ok: true,
        data: {
          windowHours: hours,
          reasonCounts: bundle.reasonCounts,
          topTools: bundle.topTools,
          topSources: bundle.topSources,
          trend: bundle.trend
        }
      };
    } catch {
      return { ok: true, data: { windowHours: hours, reasonCounts: [], topTools: [], topSources: [], trend: [] } };
    }
  });
}

async function buildTokensPayload(hours: number) {
  const [config, audit] = await Promise.all([
    readAccessConfigCached(),
    runGovernanceAuditKinds(["token-usage-maps"], hours)
  ]);
  const tokenUsage = audit["token-usage-maps"] as GovernanceTokenUsageMaps;
  const lastUsedByPrefix = new Map(tokenUsage.lastUsed);
  const activePrefixes = new Set(tokenUsage.activePrefixes);
  const callCountsByPrefix = new Map(tokenUsage.calls);

  const tokens = (config.users ?? []).flatMap((user) => (user.tokens ?? []).map((token) => {
    const prefix = canonicalTokenPrefix(token.hash);
    const lastUsed = lookupLastUsed(lastUsedByPrefix, token.hash);
    const activeInWindow = isActivePrefix(activePrefixes, token.hash);
    const calls = lookupTokenCalls(callCountsByPrefix, token.hash);
    return {
      agentId: user.id ?? "",
      label: token.label ?? "unnamed-token",
      tokenHashPrefix: prefix,
      lastUsed,
      calls,
      activeInWindow,
      // Deprecated twin kept for one release; UI/tests must read activeInWindow.
      activeInLast7d: activeInWindow,
      configured: true,
      stale: !activeInWindow,
      auditHref: `/admin/audit?user=${encodeURIComponent(user.id ?? "")}`
    };
  }))
    .sort((a, b) => {
      if (b.calls !== a.calls) return b.calls - a.calls;
      const aUsed = a.lastUsed ?? "";
      const bUsed = b.lastUsed ?? "";
      return bUsed.localeCompare(aUsed);
    })
    .slice(0, TOKEN_SUMMARY_LIMIT);

  return { ok: true, data: { windowHours: hours, tokens } };
}
