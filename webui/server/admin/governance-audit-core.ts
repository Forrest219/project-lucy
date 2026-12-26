/**
 * REQ-0314 PR2 ASPG-11 — pure read core for `/api/admin/governance/*` heavy
 * audit-DB aggregates.
 *
 * Every aggregate is a window scan over `access_log` / `access_log_sources` /
 * `conversation_turns`. They run inside the read-only `governance-audit`
 * Worker on file-backed DBs (or in-process for `:memory:` fixtures) so a
 * 30-day 1M-row window never blocks the main event loop.
 *
 * Deliberately free of writes, config-file reads, HMAC keys and SecurityStore
 * handles: the Worker opens audit SQLite with `{ readonly: true,
 * fileMustExist: true }`.
 */
import { buildMetricWindow } from "./metric-window.js";
import { defaultUsageConditionSql } from "../proxy/usage-classification.js";
import {
  queryDailyQuestionKpi,
  unavailableQuestionKpi,
  type QuestionKpiPayload
} from "./daily-question-kpi.js";
import { runGovernanceAgentP95Core } from "./governance-agent-p95-core.js";

const DEFAULT_USAGE_CONDITION = defaultUsageConditionSql().sql;
const POPULAR_TABLES_LIMIT = 10;

type ReadDb = {
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
};

export type GovernanceOverviewCoreUsage = {
  calls: number | null;
  denied: number | null;
  errors: number | null;
  activeAgentCount: number | null;
  activeTokenCount: number | null;
  highDenialAgentCount: number | null;
  metricsState: "ok" | "unavailable";
};

export type GovernanceOverviewLatency = {
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
};

export type GovernancePopularTableRow = {
  table: string;
  calls: number;
  lastSeen: string | null;
};

export type GovernanceConfigChangeSummary = {
  count: number;
  byAssetKind: Record<string, number>;
};

export type GovernanceAgentWindowStats = {
  user_id: string;
  calls: number;
  denied: number;
  errors: number;
  avg_latency_ms: number;
  last_seen: string | null;
};

export type GovernanceAgentP95Row = {
  user_id: string;
  duration_ms: number | null;
};

export type GovernanceAgentActiveTokenRow = {
  user_id: string;
  active_tokens: number;
};

export type GovernanceTokenUsageMaps = {
  lastUsed: Array<[string, string]>;
  activePrefixes: string[];
  calls: Array<[string, number]>;
};

export type GovernanceDenialsBundle = {
  reasonCounts: Array<{ reason: string; count: number }>;
  topTools: Array<{ tool: string; count: number }>;
  topSources: Array<{ source: string; count: number }>;
  trend: Array<{ date: string; denied: number }>;
};

export type GovernanceAuditQueryKind =
  | "overview-core-usage"
  | "overview-latency"
  | "active-table-count"
  | "popular-tables"
  | "config-change-summary"
  | "question-kpi"
  | "agent-window-stats"
  | "agent-p95"
  | "agent-top-denied-reasons"
  | "agent-active-token-counts"
  | "token-usage-maps"
  | "role-usage-counts"
  | "denials-bundle"
  | "turn-latency-p95";

export type GovernanceAuditQueryInput = {
  kinds: readonly GovernanceAuditQueryKind[];
  hours: number;
  /** ISO timestamp captured by the main thread so KPI windows match the request. */
  nowIso?: string;
};

export type GovernanceAuditQueryOutput = {
  results: Partial<Record<GovernanceAuditQueryKind, unknown>>;
  /** Kinds whose real value was computed (safe to cache for the 30s TTL). */
  cacheableKinds: GovernanceAuditQueryKind[];
};

type Outcome = { value: unknown; cacheable: boolean };

function queryOverviewCoreUsageCore(db: ReadDb, hours: number, now: Date): GovernanceOverviewCoreUsage {
  const win = buildMetricWindow(hours, now);
  const row = db
    .prepare(
      `WITH windowed AS MATERIALIZED (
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
        )) AS high_denial_agents`
    )
    .get(win.startIso, win.endIso) as
    | {
        calls: number;
        denied: number;
        errors: number;
        active_agents: number;
        active_tokens: number;
        high_denial_agents: number;
      }
    | undefined;
  return {
    calls: row?.calls ?? 0,
    denied: row?.denied ?? 0,
    errors: row?.errors ?? 0,
    activeAgentCount: row?.active_agents ?? 0,
    activeTokenCount: row?.active_tokens ?? 0,
    highDenialAgentCount: row?.high_denial_agents ?? 0,
    metricsState: "ok"
  };
}

/**
 * avg + nearest-rank p95 同趟（ceil(n*0.95) ≡ n - floor(n/20)）。
 * 与 core 拆开，避免 duration_ms 损坏拖垮活动计数。
 *
 * The windowed CTE only projects `(ts, duration_ms)` so SQLite can scan the
 * covering `idx_al_ts_duration (ts, duration_ms)` instead of the heap or
 * `idx_al_duration` (REQ-0314 PR2 ASPG-11).
 */
function indexExistsLocal(db: ReadDb, name: string): boolean {
  try {
    return (
      db
        .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'index' AND name = ? LIMIT 1")
        .get(name) !== undefined
    );
  } catch {
    return false;
  }
}

function queryOverviewLatencyCore(db: ReadDb, hours: number, now: Date): GovernanceOverviewLatency {
  const win = buildMetricWindow(hours, now);
  // Force the covering time+duration index path when available; the planner's
  // cost model otherwise occasionally falls back to a full heap scan or
  // `idx_al_duration` on wide windows (ASPG-11).
  const indexHint = indexExistsLocal(db, "idx_al_ts_duration")
    ? "INDEXED BY idx_al_ts_duration"
    : "";
  const row = db
    .prepare(
      `WITH windowed AS MATERIALIZED (
        SELECT duration_ms
        FROM access_log ${indexHint}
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
      FROM ranked`
    )
    .get(win.startIso, win.endIso) as
    | {
        avg_latency_ms: number | null;
        p95_latency_ms: number | null;
        n: number | null;
      }
    | undefined;
  const n = row?.n ?? 0;
  if (n <= 0) return { avgLatencyMs: 0, p95LatencyMs: 0 };
  return {
    avgLatencyMs: row?.avg_latency_ms ?? 0,
    p95LatencyMs: row?.p95_latency_ms ?? 0
  };
}

function queryActiveTableCountCore(db: ReadDb, hours: number, now: Date): number | null {
  const win = buildMetricWindow(hours, now);
  // REQ-0314 PR2 ASPG-11: deduplicate `tables` JSON strings BEFORE
  // `json_each` so a 250k-row window invokes json_each once per distinct
  // tables list (~4) instead of once per row.
  const row = db
    .prepare(
      `WITH distinct_tables AS (
         SELECT DISTINCT tables
         FROM access_log
         WHERE ts >= ? AND ts < ?
           AND tables IS NOT NULL
           AND tables != ''
           AND tables != '[]'
       )
       SELECT COUNT(*) AS count FROM (
         SELECT physical_table AS t
         FROM access_log_sources
         WHERE ts >= ? AND ts < ?
           AND physical_table IS NOT NULL
           AND physical_table != ''
         UNION
         SELECT j.value AS t
         FROM distinct_tables, json_each(distinct_tables.tables) j
         WHERE typeof(j.value) = 'text'
           AND j.value != ''
       )`
    )
    .get(win.startIso, win.endIso, win.startIso, win.endIso) as { count?: number } | undefined;
  return row?.count ?? 0;
}

function queryPopularTablesCore(
  db: ReadDb,
  hours: number,
  now: Date
): { rows: GovernancePopularTableRow[]; tableStatsSource: "access_log_sources" | "access_log.tables" } {
  const win = buildMetricWindow(hours, now);
  let fromSources: GovernancePopularTableRow[] = [];
  try {
    fromSources = db
      .prepare(
        `SELECT
          physical_table AS "table",
          COUNT(*) AS calls,
          MAX(ts) AS lastSeen
        FROM access_log_sources
        WHERE ts >= ? AND ts < ?
          AND physical_table IS NOT NULL
          AND physical_table != ''
        GROUP BY physical_table
        ORDER BY calls DESC, lastSeen DESC
        LIMIT ?`
      )
      .all(win.startIso, win.endIso, POPULAR_TABLES_LIMIT) as GovernancePopularTableRow[];
  } catch {
    fromSources = [];
  }
  if (fromSources.length > 0) {
    return { rows: fromSources, tableStatsSource: "access_log_sources" };
  }
  try {
    // REQ-0314 PR2 ASPG-11: GROUP BY tables (COUNT + MAX(ts)) BEFORE json_each
    // so json_each runs once per distinct tables JSON string, not per row.
    const rows = db
      .prepare(
        `WITH grouped AS (
           SELECT tables, COUNT(*) AS calls, MAX(ts) AS last_ts
           FROM access_log
           WHERE ts >= ? AND ts < ?
             AND tables IS NOT NULL
             AND tables != ''
             AND tables != '[]'
           GROUP BY tables
         )
         SELECT
           j.value AS "table",
           SUM(grouped.calls) AS calls,
           MAX(grouped.last_ts) AS lastSeen
         FROM grouped, json_each(grouped.tables) j
         WHERE typeof(j.value) = 'text'
           AND j.value != ''
         GROUP BY j.value
         ORDER BY calls DESC, lastSeen DESC
         LIMIT ?`
      )
      .all(win.startIso, win.endIso, POPULAR_TABLES_LIMIT) as GovernancePopularTableRow[];
    return { rows, tableStatsSource: "access_log.tables" };
  } catch {
    return { rows: [], tableStatsSource: "access_log.tables" };
  }
}

function queryConfigChangeSummaryCore(db: ReadDb, hours: number, now: Date): GovernanceConfigChangeSummary {
  const win = buildMetricWindow(hours, now);
  const rows = db
    .prepare(
      "SELECT asset_kind, COUNT(*) AS count FROM config_change_log WHERE ts >= ? GROUP BY asset_kind"
    )
    .all(win.startIso) as Array<{ asset_kind: string | null; count: number }>;
  const byAssetKind: Record<string, number> = {};
  let count = 0;
  for (const row of rows) {
    byAssetKind[row.asset_kind ?? "governance"] = row.count;
    count += row.count;
  }
  return { count, byAssetKind };
}

function queryQuestionKpiCore(db: ReadDb, hours: number, nowIso?: string): QuestionKpiPayload {
  const now = nowIso ? new Date(nowIso) : new Date();
  return queryDailyQuestionKpi(db, hours, now);
}

function queryAgentWindowStatsCore(db: ReadDb, hours: number, now: Date): GovernanceAgentWindowStats[] {
  const win = buildMetricWindow(hours, now);
  return db
    .prepare(
      `SELECT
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
      GROUP BY user_id`
    )
    .all(win.startIso, win.endIso) as GovernanceAgentWindowStats[];
}

function queryAgentP95Core(db: ReadDb, hours: number, now: Date): GovernanceAgentP95Row[] {
  const win = buildMetricWindow(hours, now);
  return runGovernanceAgentP95Core(
    { startIso: win.startIso, endIso: win.endIso },
    db as Parameters<typeof runGovernanceAgentP95Core>[1]
  );
}

function queryAgentTopDeniedReasonsCore(
  db: ReadDb,
  hours: number,
  now: Date
): Array<{ user_id: string; reason: string }> {
  const win = buildMetricWindow(hours, now);
  return db
    .prepare(
      `SELECT user_id, reason, cnt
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
      WHERE rn = 1`
    )
    .all(win.startIso, win.endIso) as Array<{ user_id: string; reason: string }>;
}

function queryAgentActiveTokenCountsCore(
  db: ReadDb,
  hours: number,
  now: Date
): GovernanceAgentActiveTokenRow[] {
  const win = buildMetricWindow(hours, now);
  return db
    .prepare(
      `SELECT
        user_id,
        COUNT(DISTINCT token_hash_prefix) AS active_tokens
      FROM access_log
      WHERE ts >= ? AND ts < ?
        AND user_id IS NOT NULL
        AND user_id != ''
        AND token_hash_prefix IS NOT NULL
        AND ${DEFAULT_USAGE_CONDITION}
      GROUP BY user_id`
    )
    .all(win.startIso, win.endIso) as GovernanceAgentActiveTokenRow[];
}

function queryTokenUsageMapsCore(db: ReadDb, hours: number, now: Date): GovernanceTokenUsageMaps {
  const win = buildMetricWindow(hours, now);
  const rows = db
    .prepare(
      `SELECT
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
      GROUP BY token_hash_prefix`
    )
    .all(win.startIso, win.endIso, win.startIso, win.endIso) as Array<{
    token_hash_prefix: string;
    last_used: string;
    active_in_window: number;
    calls: number;
  }>;
  const lastUsed: Array<[string, string]> = [];
  const activePrefixes: string[] = [];
  const calls: Array<[string, number]> = [];
  for (const row of rows) {
    lastUsed.push([row.token_hash_prefix, row.last_used]);
    if (row.active_in_window > 0) activePrefixes.push(row.token_hash_prefix);
    if (row.calls > 0) calls.push([row.token_hash_prefix, row.calls]);
  }
  return { lastUsed, activePrefixes, calls };
}

function queryRoleUsageCountsCore(
  db: ReadDb,
  hours: number,
  now: Date
): Array<{ role_id: string; cnt: number }> {
  const win = buildMetricWindow(hours, now);
  return db
    .prepare(
      `SELECT je.value AS role_id, COUNT(*) AS cnt
      FROM access_log a, json_each(CASE WHEN json_valid(a.role_ids) THEN a.role_ids ELSE '[]' END) je
      WHERE a.ts >= ? AND a.ts < ?
        AND ${DEFAULT_USAGE_CONDITION}
      GROUP BY je.value`
    )
    .all(win.startIso, win.endIso) as Array<{ role_id: string; cnt: number }>;
}

function queryDenialsBundleCore(db: ReadDb, hours: number, now: Date): GovernanceDenialsBundle {
  const win = buildMetricWindow(hours, now);
  const since = win.startIso;
  const reasonCounts = db
    .prepare(
      `SELECT COALESCE(decision_reason, 'denied_access') AS reason, COUNT(*) AS count
      FROM access_log
      WHERE ts >= ? AND outcome = 'denied'
        AND ${DEFAULT_USAGE_CONDITION}
      GROUP BY COALESCE(decision_reason, 'denied_access')
      ORDER BY count DESC`
    )
    .all(since) as Array<{ reason: string; count: number }>;
  const topTools = db
    .prepare(
      `SELECT tool, COUNT(*) AS count
      FROM access_log
      WHERE ts >= ? AND outcome = 'denied'
        AND ${DEFAULT_USAGE_CONDITION}
      GROUP BY tool
      ORDER BY count DESC`
    )
    .all(since) as Array<{ tool: string; count: number }>;
  const topSources = db
    .prepare(
      `SELECT physical_table AS source, COUNT(*) AS count
      FROM access_log_sources
      WHERE ts >= ?
        AND physical_table IS NOT NULL
        AND physical_table != ''
      GROUP BY physical_table
      ORDER BY count DESC
      LIMIT 20`
    )
    .all(since) as Array<{ source: string; count: number }>;
  const trend = db
    .prepare(
      `SELECT substr(ts, 1, 10) AS date, COUNT(*) AS denied
      FROM access_log
      WHERE ts >= ? AND outcome = 'denied'
        AND ${DEFAULT_USAGE_CONDITION}
      GROUP BY substr(ts, 1, 10)
      ORDER BY date ASC`
    )
    .all(since) as Array<{ date: string; denied: number }>;
  return { reasonCounts, topTools, topSources, trend };
}

/**
 * REQ-0314 PR2 R5 — same nearest-rank p95 algorithm as `audit.ts`
 * `queryP95LatencyMs`, executed inside the warm read-only governance worker so
 * a cold 720h window scan (250k rows) never blocks the main event loop during
 * turns CSV / inquiry-pack exports.
 */
export function queryTurnLatencyP95Core(db: ReadDb, hours: number, now: Date): number {
  const since = new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();
  const countRow = db
    .prepare(`SELECT COUNT(*) AS count FROM access_log WHERE ts >= ?`)
    .get(since) as { count: number } | undefined;
  const count = countRow?.count ?? 0;
  if (count <= 0) return 0;
  const offset = Math.min(count - 1, Math.ceil(count * 0.95) - 1);
  const row = db
    .prepare(`SELECT duration_ms FROM access_log WHERE ts >= ? ORDER BY duration_ms ASC LIMIT 1 OFFSET ?`)
    .get(since, offset) as { duration_ms: number } | undefined;
  return row?.duration_ms ?? 0;
}

/** Safe fallback value for a query kind whose worker/DB read failed. */
export function governanceAuditFallback(
  kind: GovernanceAuditQueryKind,
  input: { hours: number; nowIso?: string }
): unknown {
  switch (kind) {
    case "overview-core-usage":
      return {
        calls: null,
        denied: null,
        errors: null,
        activeAgentCount: null,
        activeTokenCount: null,
        highDenialAgentCount: null,
        metricsState: "unavailable"
      } satisfies GovernanceOverviewCoreUsage;
    case "overview-latency":
      return { avgLatencyMs: null, p95LatencyMs: null } satisfies GovernanceOverviewLatency;
    case "active-table-count":
      return null;
    case "popular-tables":
      return { rows: [], tableStatsSource: "access_log.tables" };
    case "config-change-summary":
      return { count: 0, byAssetKind: {} } satisfies GovernanceConfigChangeSummary;
    case "question-kpi":
      return unavailableQuestionKpi(
        buildMetricWindow(input.hours, input.nowIso ? new Date(input.nowIso) : new Date())
      );
    case "agent-window-stats":
      return [] as GovernanceAgentWindowStats[];
    case "agent-p95":
      return [] as GovernanceAgentP95Row[];
    case "agent-top-denied-reasons":
      return [] as Array<{ user_id: string; reason: string }>;
    case "agent-active-token-counts":
      return [] as GovernanceAgentActiveTokenRow[];
    case "token-usage-maps":
      return { lastUsed: [], activePrefixes: [], calls: [] } satisfies GovernanceTokenUsageMaps;
    case "role-usage-counts":
      return [] as Array<{ role_id: string; cnt: number }>;
    case "denials-bundle":
      return {
        reasonCounts: [],
        topTools: [],
        topSources: [],
        trend: []
      } satisfies GovernanceDenialsBundle;
    case "turn-latency-p95":
      return 0;
  }
}

function runOne(
  kind: GovernanceAuditQueryKind,
  db: ReadDb,
  input: GovernanceAuditQueryInput
): Outcome {
  const now = input.nowIso ? new Date(input.nowIso) : new Date();
  try {
    switch (kind) {
      case "overview-core-usage":
        return { value: queryOverviewCoreUsageCore(db, input.hours, now), cacheable: true };
      case "overview-latency":
        return { value: queryOverviewLatencyCore(db, input.hours, now), cacheable: true };
      case "active-table-count":
        return { value: queryActiveTableCountCore(db, input.hours, now), cacheable: true };
      case "popular-tables":
        return { value: queryPopularTablesCore(db, input.hours, now), cacheable: true };
      case "config-change-summary":
        return { value: queryConfigChangeSummaryCore(db, input.hours, now), cacheable: true };
      case "question-kpi":
        return { value: queryQuestionKpiCore(db, input.hours, input.nowIso), cacheable: true };
      case "agent-window-stats":
        return { value: queryAgentWindowStatsCore(db, input.hours, now), cacheable: true };
      case "agent-p95":
        return { value: queryAgentP95Core(db, input.hours, now), cacheable: true };
      case "agent-top-denied-reasons":
        return { value: queryAgentTopDeniedReasonsCore(db, input.hours, now), cacheable: true };
      case "agent-active-token-counts":
        return { value: queryAgentActiveTokenCountsCore(db, input.hours, now), cacheable: true };
      case "token-usage-maps":
        return { value: queryTokenUsageMapsCore(db, input.hours, now), cacheable: true };
      case "role-usage-counts":
        return { value: queryRoleUsageCountsCore(db, input.hours, now), cacheable: true };
      case "denials-bundle":
        return { value: queryDenialsBundleCore(db, input.hours, now), cacheable: true };
      case "turn-latency-p95":
        return { value: queryTurnLatencyP95Core(db, input.hours, now), cacheable: true };
    }
  } catch {
    return { value: governanceAuditFallback(kind, input), cacheable: false };
  }
}

export function runGovernanceAuditQueries(
  input: GovernanceAuditQueryInput,
  db: ReadDb
): GovernanceAuditQueryOutput {
  const results: Partial<Record<GovernanceAuditQueryKind, unknown>> = {};
  const cacheableKinds: GovernanceAuditQueryKind[] = [];
  for (const kind of input.kinds) {
    const outcome = runOne(kind, db, input);
    results[kind] = outcome.value;
    if (outcome.cacheable) cacheableKinds.push(kind);
  }
  return { results, cacheableKinds };
}
