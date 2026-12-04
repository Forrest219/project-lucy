/**
 * REQ-0171 T05 / R2-W1 — shared gate for the control／data split runtime.
 *
 * Two enablement paths (either is enough):
 * 1. Legacy test harness: `LUCY_SPLIT_READONLY_TEST=1` **and** `LUCY_WEBUI_TEST_PROFILE=1`
 * 2. Explicit runtime: `LUCY_SPLIT_RUNTIME=1` with `LUCY_SPLIT_READONLY_TEST=1`
 *    (demo.split／supervisor entry; does **not** require the WebUI test profile)
 *
 * Default monolithic demo stays off both paths.
 */

export function isLucySplitRuntimeEnabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (env.LUCY_SPLIT_READONLY_TEST !== "1") return false;
  if (env.LUCY_SPLIT_RUNTIME === "1") return true;
  return env.LUCY_WEBUI_TEST_PROFILE === "1";
}

export function assertLucySplitRuntimeEnabled(
  env: NodeJS.ProcessEnv = process.env
): void {
  if (!isLucySplitRuntimeEnabled(env)) {
    throw new Error("split_runtime_profile_required");
  }
}
