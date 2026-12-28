import {
  createReloadCoordinator,
  type ReloadCoordinator,
  type ReloadScheduleReceipt
} from "./reload-coordinator.js";
import { getReloadAdmissionTelemetry } from "./mcp-process-work.js";

export type ConfigReloadResult = {
  status: "reloaded" | "started" | "skipped" | "failed";
  detail: string;
  reloadScheduled?: boolean;
  targetGeneration?: number;
};

type ReloadJob = {
  projectRoot: string;
  changeType: string;
  actor: string;
  targetScope: string;
  receipt: ReloadScheduleReceipt;
  exclusive: boolean;
  execute: () => Promise<ConfigReloadResult>;
  resolve: (result: ConfigReloadResult) => void;
  reject: (error: unknown) => void;
};

const pendingJobs: ReloadJob[] = [];
const lastReceipts = new Map<string, ReloadScheduleReceipt>();
let coordinator: ReloadCoordinator | null = null;

function resolveDebounceMs(): number {
  const raw = process.env.LUCY_RELOAD_DEBOUNCE_MS;
  if (raw !== undefined && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return Math.min(5_000, Math.max(0, Math.floor(parsed)));
    return 1_500;
  }
  return process.env.VITEST ? 0 : 1_500;
}

function resolveMaxCoalesceWaitMs(): number {
  const raw = process.env.LUCY_RELOAD_MAX_COALESCE_WAIT_MS;
  if (raw !== undefined && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return Math.min(5_000, Math.max(0, Math.floor(parsed)));
  }
  return 5_000;
}

function getCoordinator(): ReloadCoordinator {
  if (coordinator) return coordinator;
  coordinator = createReloadCoordinator({
    debounceMs: resolveDebounceMs(),
    maxCoalesceWaitMs: resolveMaxCoalesceWaitMs(),
    executeReload: async () => {
      const jobs = pendingJobs.splice(0, pendingJobs.length);
      if (jobs.length === 0) return { outcome: "ok" };
      const exclusiveJobs = jobs.filter((job) => job.exclusive);
      const mergeableJobs = jobs.filter((job) => !job.exclusive);
      const groups = new Map<string, ReloadJob[]>();
      for (const job of mergeableJobs) {
        const group = groups.get(job.projectRoot);
        if (group) group.push(job);
        else groups.set(job.projectRoot, [job]);
      }
      const before = getReloadAdmissionTelemetry();
      let outcome: "ok" | "error" = "ok";
      for (const group of groups.values()) {
        // Every write in the batch is already persisted; the last committed
        // change owns the coalesced reload call and verification target.
        const primary = group[group.length - 1]!;
        let result: ConfigReloadResult | undefined;
        let error: unknown;
        try {
          result = await primary.execute();
        } catch (caught) {
          error = caught;
        }
        if (error !== undefined || result?.status === "failed") {
          outcome = "error";
          if (error !== undefined) for (const job of group) job.reject(error);
          else for (const job of group) job.resolve({ ...result!, reloadScheduled: job.receipt.reloadScheduled, targetGeneration: job.receipt.targetGeneration });
          continue;
        }
        for (const job of group) {
          job.resolve({
            ...result!,
            reloadScheduled: job.receipt.reloadScheduled,
            targetGeneration: job.receipt.targetGeneration
          });
        }
      }
      for (const job of exclusiveJobs) {
        try {
          const result = await job.execute();
          if (result.status === "failed") outcome = "error";
          job.resolve({
            ...result,
            reloadScheduled: job.receipt.reloadScheduled,
            targetGeneration: job.receipt.targetGeneration
          });
        } catch (error) {
          outcome = "error";
          job.reject(error);
        }
      }
      const after = getReloadAdmissionTelemetry();
      return {
        outcome,
        bufferedRequestsReleased: Math.max(0, after.bufferedRequestsReleased - before.bufferedRequestsReleased),
        rejected503Count: Math.max(0, after.rejected503Count - before.rejected503Count)
      };
    }
  });
  return coordinator;
}

export function scheduleConfigReload(
  projectRoot: string,
  change: { changeType: string; actor?: string; targetScope?: string },
  execute: () => Promise<ConfigReloadResult>,
  options: { exclusive?: boolean } = {}
): Promise<ConfigReloadResult> {
  const receipt = getCoordinator().schedule({
    changeType: change.changeType,
    actor: change.actor || "system",
    targetScope: change.targetScope ?? projectRoot
  });
  lastReceipts.set(projectRoot, receipt);
  return new Promise<ConfigReloadResult>((resolve, reject) => {
    pendingJobs.push({
      projectRoot,
      changeType: change.changeType,
      actor: change.actor || "system",
      targetScope: change.targetScope ?? projectRoot,
      receipt,
      exclusive: options.exclusive === true,
      execute,
      resolve,
      reject
    });
  });
}

export function latestConfigReloadReceipt(projectRoot: string): ReloadScheduleReceipt | undefined {
  return lastReceipts.get(projectRoot);
}

export function resetConfigReloadCoalescerForTests(): void {
  coordinator?.dispose();
  coordinator = null;
  pendingJobs.length = 0;
  lastReceipts.clear();
}
