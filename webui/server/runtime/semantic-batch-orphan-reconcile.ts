import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { currentRuntimeRunId } from "./runtime-run-id.js";

const TASKS_DIR_REL = ".ktx-ui/semantic-batch-tasks";

export const INTERRUPTED_BY_RESTART = "interrupted_by_restart" as const;
export const INSTANCE_RESTARTED_REASON = "instance_restarted" as const;
const ACTIVE_STATUSES = new Set(["queued", "running"]);

export type SemanticBatchOrphanRecord = {
  taskId?: string;
  status?: string;
  runtimeRunId?: string;
  finishedAt?: string;
  recoveryReason?: string;
  [key: string]: unknown;
};

export interface SemanticBatchOrphanReconcileReport {
  scanned: number;
  recovered: string[];
  unchanged: number;
  invalid: string[];
}

export interface SemanticBatchOrphanReconcileOptions {
  runtimeRunId?: string;
  now?: () => number;
  tasksDir?: string;
}

/**
 * REQ-0319 §4.1 (option A) — mark persisted queued/running batch tasks left
 * by an older process run as `interrupted_by_restart`. Terminal records are
 * never rewritten; running the scan twice is idempotent.
 */
export async function reconcileSemanticBatchOrphans(
  projectRoot: string,
  options: SemanticBatchOrphanReconcileOptions = {}
): Promise<SemanticBatchOrphanReconcileReport> {
  const dir = options.tasksDir ?? path.resolve(projectRoot, TASKS_DIR_REL);
  const currentRunId = options.runtimeRunId ?? currentRuntimeRunId();
  const now = options.now ?? Date.now;
  const report: SemanticBatchOrphanReconcileReport = {
    scanned: 0,
    recovered: [],
    unchanged: 0,
    invalid: []
  };
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return report;
    throw error;
  }
  for (const name of entries.filter((entry) => entry.endsWith(".json"))) {
    const filePath = path.join(dir, name);
    let record: SemanticBatchOrphanRecord;
    try {
      const parsed = JSON.parse(await readFile(filePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        report.invalid.push(name);
        continue;
      }
      record = parsed as SemanticBatchOrphanRecord;
    } catch {
      report.invalid.push(name);
      continue;
    }
    report.scanned += 1;
    if (typeof record.status !== "string" || !ACTIVE_STATUSES.has(record.status)) {
      report.unchanged += 1;
      continue;
    }
    if (record.runtimeRunId === currentRunId) {
      report.unchanged += 1;
      continue;
    }
    const recovered: SemanticBatchOrphanRecord = {
      ...record,
      status: INTERRUPTED_BY_RESTART,
      finishedAt: new Date(now()).toISOString(),
      recoveryReason: INSTANCE_RESTARTED_REASON
    };
    const tempPath = `${filePath}.reconcile.tmp`;
    await writeFile(tempPath, `${JSON.stringify(recovered, null, 2)}\n`, "utf8");
    await rename(tempPath, filePath);
    report.recovered.push(typeof record.taskId === "string" && record.taskId ? record.taskId : name);
  }
  return report;
}
