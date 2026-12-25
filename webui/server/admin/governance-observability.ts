import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { parse } from "yaml";
import { getAuditDb } from "./audit.js";
import { resolveProjectRoot } from "../project.js";
import { buildMetricWindow, WINDOW_7D_HOURS } from "./metric-window.js";
import { defaultUsageConditionSql } from "../proxy/usage-classification.js";
import { queryDailyQuestionKpi, unavailableQuestionKpi, type QuestionKpiPayload } from "./daily-question-kpi.js";
import { resolveRoleIds } from "../proxy/acl.js";
import { getAccessConfig } from "../proxy/identity.js";
import { createAccessMapCache } from "./access-map-cache.js";
import { runGovernanceAgentP95Core } from "./governance-agent-p95-core.js";
import { runGovernanceAgentP95InWorker } from "./governance-agent-p95-worker-client.js";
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

type CountRow = { count: number };

type PopularTableRow = {
  table: string;
  calls: number;
  lastSeen: string | null;
};

type AgentWindowStats = {
  user_id: string;
  calls: number;
  denied: number;
  errors: number;
  avg_latency_ms: number;
  last_seen: string | null;
};

type AgentActiveTokenRow = {
  user_id: string;
  active_tokens: number;
};

type TokenLastUsedRow = {
  token_hash_prefix: string;
  last_used: string;
};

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

/**
 * Spec 189 §4.1 — the single Default Usage condition used by every
 * governance aggregate. It excludes protocol events and default-view-excluded
 * eval probes, so the overview, the rankings and the per-Agent cards all
 * describe the same record set.
 */
const DEFAULT_USAGE_CONDITION = defaultUsageConditionSql().sql;
const POPULAR_TABLES_LIMIT = 10;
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

async function loadQuestionKpi(hours: number, now: Date): Promise<QuestionKpiPayload> {
  try {
    const db = await getAuditDb();
    return queryDailyQuestionKpi(db, hours, now);
  } catch {
    return unavailableQuestionKpi(buildMetricWindow(hours, now));
  }
}

function boundedHours(value: unknown): number {
  const parsed = typeof value === "string" ? Number(value) : typeof value === "number" ? value : DEFAULT_HOURS;
  if (!Number.isFinite(parsed)) return DEFAULT_HOURS;
  return Math.min(Math.max(Math.floor(parsed), 1), MAX_HOURS);
}

/**
 * Spec 128 HR-5: build window from centralized helper; do NOT inline sinceIso for KPI queries.
 * `sinceIso` is kept only for legacy denials/roles paths that can't be migrated in Gate A.
 */
function sinceIso(hours: number): string {
  return buildMetricWindow(hours).startIso;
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
  agentP95Cache.clear();
}

/**
 * Spec 189 §5.3 / SC-13 — the roles usage count is a **full-window SQL
 * aggregate** over Default Usage rows. It replaces the legacy row fetch that
 * silently truncated at 5000 rows and therefore
 * under-counted busy roles. The `json_valid` guard keeps a malformed
 * `role_ids` value from failing the whole query.
 */
async function queryRoleUsageCounts(hours: number): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    const rows = db.prepare(`
      SELECT je.value AS role_id, COUNT(*) AS cnt
      FROM access_log a, json_each(CASE WHEN json_valid(a.role_ids) THEN a.role_ids ELSE '[]' END) je
      WHERE a.ts >= ? AND a.ts < ?
        AND ${DEFAULT_USAGE_CONDITION}
      GROUP BY je.value
    `).all(win.startIso, win.endIso) as Array<{ role_id: string; cnt: number }>;
    for (const row of rows) {
      result.set(row.role_id, row.cnt);
    }
  } catch {
    // empty map
  }
  return result;
}

/**
 * REQ-0159 — config_change_log 一次 GROUP BY，同时产出总数与按 asset_kind 分布。
 */
async function queryConfigChangeSummary(hours: number): Promise<{ count: number; byAssetKind: Record<string, number> }> {
  try {
    const db = await getAuditDb();
    const rows = db.prepare(
      "SELECT asset_kind, COUNT(*) AS count FROM config_change_log WHERE ts >= ? GROUP BY asset_kind"
    ).all(sinceIso(hours)) as Array<{ asset_kind: string | null; count: number }>;
    const byAssetKind: Record<string, number> = {};
    let count = 0;
    for (const row of rows) {
      byAssetKind[row.asset_kind ?? "governance"] = row.count;
      count += row.count;
    }
    return { count, byAssetKind };
  } catch {
    return { count: 0, byAssetKind: {} };
  }
}

/**
 * REQ-0159 — overview 非延迟 KPI 单趟（MATERIALIZED CTE）：
 * calls／denied／errors／activeAgent／activeToken／highDenial。
 * 故意不含 duration_ms，以便延迟列损坏时活动计数仍可用（Spec 128）。
 */
async function queryOverviewCoreUsage(hours: number): Promise<{
  calls: number | null;
  denied: number | null;
  errors: number | null;
  activeAgentCount: number | null;
  activeTokenCount: number | null;
  highDenialAgentCount: number | null;
  metricsState: "ok" | "unavailable";
}> {
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    const row = db.prepare(`
      WITH windowed AS MATERIALIZED (
        SELECT user_id, token_hash_prefix, outcome
        FROM access_log
        WHERE ts >= ? AND ts < ?
          AND ${DEFAULT_USAGE_CONDITION}
      )
      SELECT
        (SELECT COUNT(*) FROM windowed) AS calls,
        (SELECT COALESCE(SUM(CASE WHEN outcome = 'denied' THEN 1 ELSE 0 END), 0) FROM windowed) AS denied,
        (SELECT COALESCE(SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END), 0) FROM windowed) AS errors,
        (SELECT COUNT(DISTINCT user_id) FROM windowed
          WHERE user_id IS NOT NULL AND user_id != '') AS active_agents,
        (SELECT COUNT(DISTINCT token_hash_prefix) FROM windowed
          WHERE token_hash_prefix IS NOT NULL) AS active_tokens,
        (SELECT COUNT(*) FROM (
          SELECT user_id FROM windowed
          WHERE user_id IS NOT NULL AND user_id != ''
          GROUP BY user_id
          HAVING COUNT(*) >= 3
            AND (100.0 * SUM(CASE WHEN outcome = 'denied' THEN 1 ELSE 0 END) / COUNT(*)) >= 50
        )) AS high_denial_agents
    `).get(win.startIso, win.endIso) as {
      calls: number;
      denied: number;
      errors: number;
      active_agents: number;
      active_tokens: number;
      high_denial_agents: number;
    } | undefined;

    return {
      calls: row?.calls ?? 0,
      denied: row?.denied ?? 0,
      errors: row?.errors ?? 0,
      activeAgentCount: row?.active_agents ?? 0,
      activeTokenCount: row?.active_tokens ?? 0,
      highDenialAgentCount: row?.high_denial_agents ?? 0,
      metricsState: "ok"
    };
  } catch {
    // Spec 128 HR-1 / Spec 189 SC-14: DB failure must not silently zero metrics
    return {
      calls: null,
      denied: null,
      errors: null,
      activeAgentCount: null,
      activeTokenCount: null,
      highDenialAgentCount: null,
      metricsState: "unavailable"
    };
  }
}

/**
 * REQ-0159 — avg + nearest-rank p95 同趟（ceil(n*0.95) ≡ n - floor(n/20)）。
 * 与 core 拆开，避免 duration_ms 损坏拖垮活动计数。
 */
async function queryOverviewLatency(hours: number): Promise<{ avgLatencyMs: number | null; p95LatencyMs: number | null }> {
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    const row = db.prepare(`
      WITH windowed AS MATERIALIZED (
        SELECT duration_ms
        FROM access_log
        WHERE ts >= ? AND ts < ?
          AND ${DEFAULT_USAGE_CONDITION}
      ),
      ranked AS (
        SELECT
          duration_ms,
          ROW_NUMBER() OVER (ORDER BY duration_ms ASC) AS duration_rank,
          COUNT(*) OVER () AS n,
          AVG(duration_ms) OVER () AS avg_latency_ms
        FROM windowed
      )
      SELECT
        ROUND(MAX(avg_latency_ms), 1) AS avg_latency_ms,
        MAX(CASE WHEN n > 0 AND duration_rank = n - n / 20 THEN duration_ms END) AS p95_latency_ms,
        MAX(n) AS n
      FROM ranked
    `).get(win.startIso, win.endIso) as {
      avg_latency_ms: number | null;
      p95_latency_ms: number | null;
      n: number | null;
    } | undefined;

    const n = row?.n ?? 0;
    if (n <= 0) return { avgLatencyMs: 0, p95LatencyMs: 0 };
    return {
      avgLatencyMs: row?.avg_latency_ms ?? 0,
      p95LatencyMs: row?.p95_latency_ms ?? 0
    };
  } catch {
    return { avgLatencyMs: null, p95LatencyMs: null };
  }
}

/**
 * Two-source union (access_log_sources.physical_table ∪ access_log.tables JSON)
 * to avoid undercounting when only one source has rows — including hybrid rows
 * that carry both a sources extract and extra tables JSON values.
 */
async function queryActiveTableCount(hours: number): Promise<number | null> {
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    const row = db.prepare(`
      SELECT COUNT(*) AS count FROM (
        SELECT physical_table AS t
        FROM access_log_sources
        WHERE ts >= ? AND ts < ?
          AND physical_table IS NOT NULL
          AND physical_table != ''
        UNION
        SELECT j.value AS t
        FROM access_log a, json_each(a.tables) j
        WHERE a.ts >= ? AND a.ts < ?
          AND a.tables IS NOT NULL
          AND a.tables != ''
          AND a.tables != '[]'
          AND typeof(j.value) = 'text'
          AND j.value != ''
      )
    `).get(win.startIso, win.endIso, win.startIso, win.endIso) as CountRow | undefined;
    return row?.count ?? 0;
  } catch {
    return null;
  }
}

async function queryPopularTablesFromSources(hours: number): Promise<PopularTableRow[]> {
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    return db.prepare(`
      SELECT
        physical_table AS "table",
        COUNT(*) AS calls,
        MAX(ts) AS lastSeen
      FROM access_log_sources
      WHERE ts >= ? AND ts < ?
        AND physical_table IS NOT NULL
        AND physical_table != ''
      GROUP BY physical_table
      ORDER BY calls DESC, lastSeen DESC
      LIMIT ?
    `).all(win.startIso, win.endIso, POPULAR_TABLES_LIMIT) as PopularTableRow[];
  } catch {
    return [];
  }
}

async function queryPopularTablesFromAccessLogTables(hours: number): Promise<PopularTableRow[]> {
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    return db.prepare(`
      SELECT
        j.value AS "table",
        COUNT(*) AS calls,
        MAX(a.ts) AS lastSeen
      FROM access_log a, json_each(a.tables) j
      WHERE a.ts >= ? AND a.ts < ?
        AND a.tables IS NOT NULL
        AND a.tables != ''
        AND a.tables != '[]'
        AND typeof(j.value) = 'text'
        AND j.value != ''
      GROUP BY j.value
      ORDER BY calls DESC, lastSeen DESC
      LIMIT ?
    `).all(win.startIso, win.endIso, POPULAR_TABLES_LIMIT) as PopularTableRow[];
  } catch {
    return [];
  }
}

type TableStatsSource = "access_log_sources" | "access_log.tables";

/** Mutually-exclusive primary path (sources preferred), but exposes which path was used. */
async function queryPopularTables(hours: number): Promise<{ rows: PopularTableRow[]; tableStatsSource: TableStatsSource }> {
  const fromSources = await queryPopularTablesFromSources(hours);
  if (fromSources.length > 0) return { rows: fromSources, tableStatsSource: "access_log_sources" };
  return { rows: await queryPopularTablesFromAccessLogTables(hours), tableStatsSource: "access_log.tables" };
}

async function queryAgentWindowStats(hours: number): Promise<Map<string, AgentWindowStats>> {
  const result = new Map<string, AgentWindowStats>();
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    const rows = db.prepare(`
      SELECT
        user_id,
        COUNT(*) AS calls,
        SUM(CASE WHEN outcome = 'denied' THEN 1 ELSE 0 END) AS denied,
        SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END) AS errors,
        ROUND(AVG(duration_ms), 1) AS avg_latency_ms,
        MAX(ts) AS last_seen
      FROM access_log
      WHERE ts >= ? AND ts < ?
        AND user_id IS NOT NULL
        AND user_id != ''
        AND ${DEFAULT_USAGE_CONDITION}
      GROUP BY user_id
    `).all(win.startIso, win.endIso) as AgentWindowStats[];
    for (const row of rows) {
      result.set(row.user_id, row);
    }
  } catch {
    // empty map
  }
  return result;
}

/** REQ-0314 T9: per-Agent P95 cache (>=30s TTL, bounded 32 entries, keyed by dbPath + hours). */
export const AGENT_P95_CACHE_TTL_MS = 30_000;
const AGENT_P95_CACHE_MAX = 32;
const agentP95Cache = new Map<string, { data: Map<string, number>; expiresAt: number }>();

function getAgentP95Cache(key: string): Map<string, number> | null {
  const slot = agentP95Cache.get(key);
  if (!slot) return null;
  if (Date.now() > slot.expiresAt) {
    agentP95Cache.delete(key);
    return null;
  }
  return new Map(slot.data);
}

function setAgentP95Cache(key: string, data: Map<string, number>): void {
  const now = Date.now();
  for (const [slotKey, slot] of agentP95Cache) {
    if (now > slot.expiresAt) agentP95Cache.delete(slotKey);
  }
  while (agentP95Cache.size >= AGENT_P95_CACHE_MAX) {
    const oldest = agentP95Cache.keys().next().value;
    if (oldest === undefined) break;
    agentP95Cache.delete(oldest);
  }
  agentP95Cache.set(key, { data: new Map(data), expiresAt: now + AGENT_P95_CACHE_TTL_MS });
}

/** REQ-0173 T06 + REQ-0314 T9. Per-Agent nearest-rank P95 of Default Usage calls in one SQLite snapshot.
 * Offloaded to a read-only Worker on file-backed DBs and cached for >=30s. */
async function queryAgentP95LatencyMs(hours: number): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const win = buildMetricWindow(hours);
  let db: Awaited<ReturnType<typeof getAuditDb>>;
  try {
    db = await getAuditDb();
  } catch {
    return result;
  }
  const rawPath =
    (db as unknown as { name?: string }).name ?? process.env.LUCY_AUDIT_DB ?? "";
  const isMemoryDb =
    !rawPath ||
    rawPath === ":memory:" ||
    Boolean((db as unknown as { memory?: unknown }).memory);
  const cacheKey = `${rawPath}|${hours}`;
  const cached = getAgentP95Cache(cacheKey);
  if (cached) return cached;
  const input = { startIso: win.startIso, endIso: win.endIso };
  const collect = (
    rows: Array<{ user_id: string; duration_ms: number | null }>
  ): Map<string, number> => {
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.user_id, row.duration_ms ?? 0);
    return map;
  };
  try {
    const rows = isMemoryDb
      ? runGovernanceAgentP95Core(input, db)
      : await withHeavyWorkPermit({
          class: "audit_summary",
          identity: "governance-agent-p95",
          deadlineMs: 5_000,
          run: () => runGovernanceAgentP95InWorker(rawPath, input)
        });
    const map = collect(rows);
    setAgentP95Cache(cacheKey, map);
    return map;
  } catch {
    // Graceful fallback: same read-only core in-process (never throws to caller).
    try {
      const rows = runGovernanceAgentP95Core(input, db);
      const map = collect(rows);
      setAgentP95Cache(cacheKey, map);
      return map;
    } catch {
      return result;
    }
  }
}

async function queryAgentTopDeniedReasons(hours: number): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    const rows = db.prepare(`
      SELECT user_id, reason, cnt
      FROM (
        SELECT
          user_id,
          COALESCE(decision_reason, 'denied_access') AS reason,
          COUNT(*) AS cnt,
          ROW_NUMBER() OVER (
            PARTITION BY user_id
            ORDER BY COUNT(*) DESC, COALESCE(decision_reason, 'denied_access') ASC
          ) AS rn
        FROM access_log
        WHERE ts >= ? AND ts < ?
          AND outcome = 'denied'
          AND user_id IS NOT NULL
          AND user_id != ''
          AND ${DEFAULT_USAGE_CONDITION}
        GROUP BY user_id, COALESCE(decision_reason, 'denied_access')
      )
      WHERE rn = 1
    `).all(win.startIso, win.endIso) as Array<{ user_id: string; reason: string; cnt: number }>;
    for (const row of rows) {
      result.set(row.user_id, row.reason);
    }
  } catch {
    // empty map
  }
  return result;
}

async function queryAgentActiveTokenCounts(hours: number): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    const rows = db.prepare(`
      SELECT
        user_id,
        COUNT(DISTINCT token_hash_prefix) AS active_tokens
      FROM access_log
      WHERE ts >= ? AND ts < ?
        AND user_id IS NOT NULL
        AND user_id != ''
        AND token_hash_prefix IS NOT NULL
        AND ${DEFAULT_USAGE_CONDITION}
      GROUP BY user_id
    `).all(win.startIso, win.endIso) as AgentActiveTokenRow[];
    for (const row of rows) {
      result.set(row.user_id, row.active_tokens);
    }
  } catch {
    // empty map
  }
  return result;
}

/**
 * REQ-0159 — tokens 单趟：全历史 lastUsed + 窗内 active／calls。
 * lastUsed 语义保持全历史 MAX(ts)；active／calls 仍受 Default Usage 与 hours 窗约束。
 */
async function queryTokenUsageMaps(hours: number): Promise<{
  lastUsedByPrefix: Map<string, string>;
  activePrefixes: Set<string>;
  callCountsByPrefix: Map<string, number>;
}> {
  const lastUsedByPrefix = new Map<string, string>();
  const activePrefixes = new Set<string>();
  const callCountsByPrefix = new Map<string, number>();
  const win = buildMetricWindow(hours);
  try {
    const db = await getAuditDb();
    const rows = db.prepare(`
      SELECT
        token_hash_prefix,
        MAX(ts) AS last_used,
        MAX(CASE
          WHEN ts >= ? AND ts < ? AND ${DEFAULT_USAGE_CONDITION} THEN 1
          ELSE 0
        END) AS active_in_window,
        SUM(CASE
          WHEN ts >= ? AND ts < ? AND ${DEFAULT_USAGE_CONDITION} THEN 1
          ELSE 0
        END) AS calls
      FROM access_log
      WHERE token_hash_prefix IS NOT NULL
      GROUP BY token_hash_prefix
    `).all(win.startIso, win.endIso, win.startIso, win.endIso) as Array<TokenLastUsedRow & {
      active_in_window: number;
      calls: number;
    }>;
    for (const row of rows) {
      lastUsedByPrefix.set(row.token_hash_prefix, row.last_used);
      if (row.active_in_window > 0) activePrefixes.add(row.token_hash_prefix);
      if (row.calls > 0) callCountsByPrefix.set(row.token_hash_prefix, row.calls);
    }
  } catch {
    // empty maps
  }
  return { lastUsedByPrefix, activePrefixes, callCountsByPrefix };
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
  const [
    config,
    coreUsage,
    latency,
    activeTableCount,
    popularTablesResult,
    configChanges,
    questionKpi
  ] = await Promise.all([
    readAccessConfigCached(),
    queryOverviewCoreUsage(hours),
    queryOverviewLatency(hours),
    queryActiveTableCount(hours),
    queryPopularTables(hours),
    queryConfigChangeSummary(hours),
    loadQuestionKpi(hours, questionNow)
  ]);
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
  const [config, windowStats, activeTokenCounts, p95ByUser, topDeniedByUser] = await Promise.all([
    readAccessConfigCached(),
    queryAgentWindowStats(hours),
    queryAgentActiveTokenCounts(hours),
    queryAgentP95LatencyMs(hours),
    queryAgentTopDeniedReasons(hours)
  ]);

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
  const [config, windowStats] = await Promise.all([
    readAccessConfigCached(),
    queryAgentWindowStats(hours)
  ]);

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
    const [config, roleUsage] = await Promise.all([readAccessConfig(), queryRoleUsageCounts(hours)]);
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
      const db = await getAuditDb();
      const since = sinceIso(hours);
      const reasonCounts = db.prepare(`
        SELECT COALESCE(decision_reason, 'denied_access') AS reason, COUNT(*) AS count
        FROM access_log
        WHERE ts >= ? AND outcome = 'denied'
          AND ${DEFAULT_USAGE_CONDITION}
        GROUP BY COALESCE(decision_reason, 'denied_access')
        ORDER BY count DESC
      `).all(since) as Array<{ reason: string; count: number }>;
      const topTools = db.prepare(`
        SELECT tool, COUNT(*) AS count
        FROM access_log
        WHERE ts >= ? AND outcome = 'denied'
          AND ${DEFAULT_USAGE_CONDITION}
        GROUP BY tool
        ORDER BY count DESC
      `).all(since) as Array<{ tool: string; count: number }>;
      const topSources = db.prepare(`
        SELECT physical_table AS source, COUNT(*) AS count
        FROM access_log_sources
        WHERE ts >= ?
          AND physical_table IS NOT NULL
          AND physical_table != ''
        GROUP BY physical_table
        ORDER BY count DESC
        LIMIT 20
      `).all(since) as Array<{ source: string; count: number }>;
      const trend = db.prepare(`
        SELECT substr(ts, 1, 10) AS date, COUNT(*) AS denied
        FROM access_log
        WHERE ts >= ? AND outcome = 'denied'
          AND ${DEFAULT_USAGE_CONDITION}
        GROUP BY substr(ts, 1, 10)
        ORDER BY date ASC
      `).all(since) as Array<{ date: string; denied: number }>;
      return { ok: true, data: { windowHours: hours, reasonCounts, topTools, topSources, trend } };
    } catch {
      return { ok: true, data: { windowHours: hours, reasonCounts: [], topTools: [], topSources: [], trend: [] } };
    }
  });
}

async function buildTokensPayload(hours: number) {
  const [config, tokenUsage] = await Promise.all([
    readAccessConfigCached(),
    queryTokenUsageMaps(hours)
  ]);
  const { lastUsedByPrefix, activePrefixes, callCountsByPrefix } = tokenUsage;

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
