import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT_CODES } from "./common.mjs";

// Configuration only. The formal run still verifies its host and executes the matrix.
export function requireFormalHostConfig(env) {
  const problems = [];
  const quota = Number(env.MIP_HOST_CONCURRENCY);
  if (!Number.isFinite(quota) || quota < 50) {
    problems.push("the real host concurrency quota must be at least 50 (LUCY_MIP_HOST_CONCURRENCY)");
  }
  if (!env.LUCY_E2E_CLAUDE_MODEL?.trim()) {
    problems.push("set the fixed model for the real Agent host (LUCY_E2E_CLAUDE_MODEL)");
  }
  if (problems.length) throw new Error(problems.join(" / "));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    requireFormalHostConfig(process.env);
  } catch (error) {
    console.error(`[mip-formal] BLOCKED: ${error.message}`);
    process.exitCode = EXIT_CODES.blocked;
  }
}
