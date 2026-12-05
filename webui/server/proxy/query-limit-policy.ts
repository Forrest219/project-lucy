import { resolveWorkloadClass, type WorkloadClass } from "../runtime/workload-class.js";

export const DEFAULT_QUERY_DEFAULT_LIMIT = 100;
export const DEFAULT_INTERACTIVE_QUERY_MAX_LIMIT = 1000;
export const DEFAULT_INTEGRATION_QUERY_MAX_LIMIT = 10_000;

export interface QueryLimitPolicy {
  workloadClass: WorkloadClass;
  defaultLimit: number;
  maxLimit: number;
}

export function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || Math.floor(parsed) < 1) return fallback;
  return Math.floor(parsed);
}

/**
 * REQ-0192 D1/D2: Resolve `lucy_query` / `lucy_explain_query` limit policy by `workloadClass`.
 * - `interactive` (and any unknown/missing value): default=100, max=1000 (env: LUCY_QUERY_DEFAULT_LIMIT / LUCY_QUERY_MAX_LIMIT)
 * - `integration`: default=100, max=10000 (env: LUCY_QUERY_INTEGRATION_MAX_LIMIT, floored at interactive max to avoid inversion)
 * - Invariant: 1 <= defaultLimit <= maxLimit
 */
export function resolveQueryLimitPolicy(
  rawWorkloadClass?: unknown,
  env: NodeJS.ProcessEnv = process.env
): QueryLimitPolicy {
  const workloadClass = resolveWorkloadClass(rawWorkloadClass);
  const rawDefault = parsePositiveIntEnv(env.LUCY_QUERY_DEFAULT_LIMIT, DEFAULT_QUERY_DEFAULT_LIMIT);
  const interactiveMax = parsePositiveIntEnv(env.LUCY_QUERY_MAX_LIMIT, DEFAULT_INTERACTIVE_QUERY_MAX_LIMIT);
  const rawIntegrationMax = parsePositiveIntEnv(
    env.LUCY_QUERY_INTEGRATION_MAX_LIMIT,
    DEFAULT_INTEGRATION_QUERY_MAX_LIMIT
  );
  const integrationMax = Math.max(interactiveMax, rawIntegrationMax);

  const maxLimit = workloadClass === "integration" ? integrationMax : interactiveMax;
  const defaultLimit = Math.min(rawDefault, maxLimit);
  return { workloadClass, defaultLimit, maxLimit };
}

export function numericLimitForWorkload(
  value: unknown,
  rawWorkloadClass?: unknown,
  env: NodeJS.ProcessEnv = process.env
): number {
  const policy = resolveQueryLimitPolicy(rawWorkloadClass, env);
  if (typeof value !== "number" || !Number.isFinite(value)) return policy.defaultLimit;
  return Math.min(policy.maxLimit, Math.max(1, Math.floor(value)));
}
