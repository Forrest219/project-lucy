/**
 * REQ-0119 — Agent workload class (interactive vs integration).
 * Default / migration / missing field → interactive (OQ-2).
 */

export type WorkloadClass = "interactive" | "integration";

export function resolveWorkloadClass(raw: unknown): WorkloadClass {
  return raw === "integration" ? "integration" : "interactive";
}

export function parseWorkloadClassInput(
  raw: unknown
):
  | { ok: true; value?: WorkloadClass; touched: boolean }
  | { ok: false; code: string; message: string } {
  if (raw === undefined) return { ok: true, touched: false };
  if (raw === "interactive" || raw === "integration") {
    return { ok: true, value: raw, touched: true };
  }
  return {
    ok: false,
    code: "INVALID_WORKLOAD_CLASS",
    message: "workloadClass must be interactive or integration"
  };
}

/** Persist only non-default to keep stock YAML lean. */
export function workloadClassForYaml(value: WorkloadClass | undefined): WorkloadClass | undefined {
  return value === "integration" ? "integration" : undefined;
}

/**
 * OQ-3：integration 问询预算豁免。默认开；关回后 integration 走与 interactive 相同预算路径。
 * 不复用 LUCY_QUESTION_BUDGET_BYPASS（避免一 env 两义）。
 */
export function integrationQuestionBudgetExemptEnabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const raw = env.LUCY_INTEGRATION_QUESTION_BUDGET_EXEMPT;
  if (raw === undefined || raw === "") return true;
  return !["0", "false", "off", "no"].includes(String(raw).trim().toLowerCase());
}
