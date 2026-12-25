/**
 * REQ-0314 PR2 ASPG-11 — pure read core for `/api/eval/monitor/field`.
 *
 * Runs the domain-bound Role window aggregation:
 *   SELECT user_agent, outcome, COUNT(*) ... GROUP BY 1, 2
 * and folds the small distinct set through `clientFamily()`.
 *
 * Deliberately free of writes and SecurityStore handles so the read-only
 * Worker can open audit SQLite with `{ readonly: true, fileMustExist: true }`
 * and execute this exact function. `:memory:` test databases call it in-process.
 */
import {
  evalProbeConditionSql,
  protocolConditionSql
} from "../proxy/usage-classification.js";

const PROTOCOL_CONDITION = protocolConditionSql().sql;
const EVAL_PROBE_CONDITION = evalProbeConditionSql().sql;

type ReadDb = {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
  };
};

export type MonitorFieldInput = {
  since: string;
  roleIds: string[];
};

export type MonitorFieldRow = {
  family: "脚本客户端" | "对话客户端" | "其他";
  calls: number;
  errorRate: number;
  denyRate: number;
};

export function clientFamily(userAgent: string): "脚本客户端" | "对话客户端" | "其他" {
  if (/^python/i.test(userAgent.trim())) return "脚本客户端";
  const token = userAgent.trim().split(/[/\s]/)[0] ?? "";
  if (token === "WorkBuddy" || token === "Codex" || token === "kscc-code" || token === "Claude") return "对话客户端";
  return "其他";
}

/**
 * Build the grouped SQL with one `role_ids LIKE ?` placeholder per configured role.
 *
 * REQ-0314 PR2 ASPG-11:
 * - `role_ids IS NOT NULL AND role_ids <> ''` is semantically identical to
 *   `role_ids LIKE ?` (NULL/empty never match) and unlocks the partial
 *   `idx_al_monitor_field` index.
 * - Default Usage = NOT protocol AND NOT (eval_mark=1 AND probe). Splitting the
 *   `eval_mark=1` probe check into a second query keeps the bulk query free of
 *   `args_summary`, so SQLite reports `USING COVERING INDEX idx_al_monitor_field`.
 */
export type MonitorFieldSqlVariant = "non_probe_marks" | "eval_mark_probe_check";

export function buildMonitorFieldSql(
  roleCount: number,
  variant: MonitorFieldSqlVariant = "non_probe_marks"
): string {
  const placeholders = Array.from({ length: Math.max(1, roleCount) }, () => "role_ids LIKE ?").join(" OR ");
  const usagePredicate =
    variant === "eval_mark_probe_check"
      ? `COALESCE(eval_mark, 0) = 1 AND NOT ${EVAL_PROBE_CONDITION}`
      : "COALESCE(eval_mark, 0) != 1";
  return `
    SELECT COALESCE(user_agent, '') AS user_agent,
           COALESCE(outcome, '') AS outcome,
           COUNT(*) AS cnt
    FROM access_log
    WHERE ts >= ? AND (${placeholders})
      AND role_ids IS NOT NULL AND role_ids <> ''
      AND NOT ${PROTOCOL_CONDITION}
      AND ${usagePredicate}
    GROUP BY 1, 2
  `;
}

export function runMonitorFieldCore(
  input: MonitorFieldInput,
  db: ReadDb
): MonitorFieldRow[] {
  if (input.roleIds.length === 0) return [];
  const params = input.roleIds.map((roleId) => `%${roleId}%`);
  const calls = [
    ...(db
      .prepare(buildMonitorFieldSql(input.roleIds.length, "non_probe_marks"))
      .all(input.since, ...params) as Array<{ user_agent: string; outcome: string; cnt: number }>),
    ...(db
      .prepare(buildMonitorFieldSql(input.roleIds.length, "eval_mark_probe_check"))
      .all(input.since, ...params) as Array<{ user_agent: string; outcome: string; cnt: number }>)
  ];
  const buckets = new Map<string, { calls: number; errors: number; denies: number }>();
  for (const call of calls) {
    const count = Number(call.cnt ?? 0);
    if (count <= 0) continue;
    const family = clientFamily(call.user_agent ?? "");
    const bucket = buckets.get(family) ?? { calls: 0, errors: 0, denies: 0 };
    bucket.calls += count;
    if (call.outcome === "error") bucket.errors += count;
    if (call.outcome === "denied") bucket.denies += count;
    buckets.set(family, bucket);
  }
  return [...buckets.entries()]
    .filter(([, bucket]) => bucket.calls > 0)
    .map(([family, bucket]) => ({
      family: family as MonitorFieldRow["family"],
      calls: bucket.calls,
      errorRate: bucket.calls > 0 ? bucket.errors / bucket.calls : 0,
      denyRate: bucket.calls > 0 ? bucket.denies / bucket.calls : 0
    }));
}
