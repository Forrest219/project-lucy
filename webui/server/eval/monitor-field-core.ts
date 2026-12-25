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
import { defaultUsageConditionSql } from "../proxy/usage-classification.js";

const DEFAULT_USAGE_CONDITION = defaultUsageConditionSql().sql;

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

/** Build the grouped SQL with one `role_ids LIKE ?` placeholder per configured role. */
export function buildMonitorFieldSql(roleCount: number): string {
  const placeholders = Array.from({ length: Math.max(1, roleCount) }, () => "role_ids LIKE ?").join(" OR ");
  return `
    SELECT COALESCE(user_agent, '') AS user_agent,
           COALESCE(outcome, '') AS outcome,
           COUNT(*) AS cnt
    FROM access_log
    WHERE ts >= ? AND (${placeholders})
      AND ${DEFAULT_USAGE_CONDITION}
    GROUP BY 1, 2
  `;
}

export function runMonitorFieldCore(
  input: MonitorFieldInput,
  db: ReadDb
): MonitorFieldRow[] {
  if (input.roleIds.length === 0) return [];
  const params = input.roleIds.map((roleId) => `%${roleId}%`);
  const calls = db
    .prepare(buildMonitorFieldSql(input.roleIds.length))
    .all(input.since, ...params) as Array<{ user_agent: string; outcome: string; cnt: number }>;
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
