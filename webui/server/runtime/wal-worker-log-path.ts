import path from "node:path";

/** Legacy container path kept as the last-resort fallback. */
export const DEFAULT_WAL_WORKER_LOG_PATH = "/data/lucy/.ktx-ui/wal-worker.log";
export const WAL_WORKER_LOG_PATH_ENV = "LUCY_WAL_WORKER_LOG_PATH";

/**
 * REQ-0174 — resolve the wal-role-commit worker diagnostic log path without
 * hard-coding a single deployment location:
 *   1. explicit `LUCY_WAL_WORKER_LOG_PATH`
 *   2. `<KTX_PROJECT_ROOT>/.ktx-ui/wal-worker.log`
 *   3. legacy `/data/lucy/.ktx-ui/wal-worker.log`
 */
export function resolveWalWorkerLogPath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env[WAL_WORKER_LOG_PATH_ENV]?.trim();
  if (explicit) return explicit;
  const projectRoot = env.KTX_PROJECT_ROOT?.trim();
  if (projectRoot) {
    return path.join(path.resolve(projectRoot), ".ktx-ui", "wal-worker.log");
  }
  return DEFAULT_WAL_WORKER_LOG_PATH;
}
