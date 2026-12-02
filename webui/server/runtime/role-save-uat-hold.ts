/**
 * REQ-0141 RSR-02 — optional pre-commit hold after durable intent (write started)
 * and before terminal commit. Only active when LUCY_OPS_STEP_UAT=1; default off.
 */

const MAX_HOLD_MS = 30_000;

let armedHoldMs = 0;

export function isRoleSaveUatHoldEnabled(): boolean {
  return process.env.LUCY_OPS_STEP_UAT === "1";
}

export function armRoleSaveUatPreCommitHold(holdMs: number): void {
  if (!isRoleSaveUatHoldEnabled()) return;
  armedHoldMs = Math.min(Math.max(0, holdMs), MAX_HOLD_MS);
}

export function clearRoleSaveUatPreCommitHold(): void {
  armedHoldMs = 0;
}

function envHoldMs(): number {
  const raw = process.env.LUCY_RSR02_PRE_COMMIT_HOLD_MS;
  if (raw === undefined || raw === "") return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return 0;
  return Math.min(n, MAX_HOLD_MS);
}

function effectiveHoldMs(): number {
  const fromEnv = envHoldMs();
  if (fromEnv > 0) return fromEnv;
  return armedHoldMs;
}

/** One-shot: API-armed hold clears after consumption; env hold is sticky per process. */
export async function awaitRoleSaveUatPreCommitHold(changeType?: string): Promise<void> {
  if (!isRoleSaveUatHoldEnabled()) return;
  if (changeType !== "role_patch" && changeType !== "row_policy_update") return;
  const holdMs = effectiveHoldMs();
  if (holdMs <= 0) return;
  if (envHoldMs() <= 0) armedHoldMs = 0;
  await new Promise<void>((resolve) => setTimeout(resolve, holdMs));
}

export function resetRoleSaveUatHoldForTests(): void {
  armedHoldMs = 0;
}