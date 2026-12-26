/**
 * REQ-0314 T9 — pure read core for per-Agent nearest-rank P95 latency.
 *
 * Executed inside the read-only governance P95 worker (or in-process fallback
 * for `:memory:` test databases) so the main event loop never runs a
 * 250k-row window-function sort.
 */
import { defaultUsageConditionSql } from "../proxy/usage-classification.js";

const DEFAULT_USAGE_CONDITION = defaultUsageConditionSql().sql;

type ReadDb = {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
  };
};

export type GovernanceAgentP95Input = {
  startIso: string;
  endIso: string;
};

export type GovernanceAgentP95Row = {
  user_id: string;
  duration_ms: number | null;
};

/** Per-Agent nearest-rank P95 SQL (uses ts time range index; window sort off main thread). */
export const GOVERNANCE_AGENT_P95_SQL = `SELECT user_id, duration_ms
FROM (
  SELECT
    user_id,
    duration_ms,
    ROW_NUMBER() OVER (
      PARTITION BY user_id
      ORDER BY duration_ms ASC
    ) AS duration_rank,
    COUNT(*) OVER (
      PARTITION BY user_id ORDER BY duration_ms ASC
      ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
    ) AS window_calls
  FROM access_log
  WHERE ts >= ? AND ts < ?
    AND user_id IS NOT NULL
    AND user_id != ''
    AND ${DEFAULT_USAGE_CONDITION}
)
WHERE duration_rank = window_calls - window_calls / 20`;

export function runGovernanceAgentP95Core(
  input: GovernanceAgentP95Input,
  db: ReadDb
): GovernanceAgentP95Row[] {
  // Both windows use the same ordering so SQLite can share the sort.
  // Integer division makes n - floor(n / 20) equal to ceil(n * 0.95).
  return db
    .prepare(GOVERNANCE_AGENT_P95_SQL)
    .all(input.startIso, input.endIso) as GovernanceAgentP95Row[];
}
