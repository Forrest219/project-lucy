/**
 * REQ-0289 v0.6 R3 — 单页任务停工未确认时的槽位隔离登记。
 *
 * 退出未知时：不归还许可/预留/排空票，不启动替补，同类新任务 429 paused；
 * 隔离只能由迟到停工确认或监督流程解除，重复通知幂等。
 */

export type ReconciliationIsolationEntry = {
  jobId: string;
  reason: string;
  isolatedAt: number;
};

const isolated = new Map<string, ReconciliationIsolationEntry>();

export function markReconciliationIsolated(
  jobId: string,
  reason: string,
  now: number = Date.now()
): ReconciliationIsolationEntry {
  const existing = isolated.get(jobId);
  if (existing) return existing;
  const entry: ReconciliationIsolationEntry = { jobId, reason, isolatedAt: now };
  isolated.set(jobId, entry);
  console.warn(`[reconciliation] slot isolated jobId=${jobId} reason=${reason}`);
  return entry;
}

export function clearReconciliationIsolation(jobId: string): boolean {
  return isolated.delete(jobId);
}

export function reconciliationIsolationCount(): number {
  return isolated.size;
}

export function isReconciliationIsolated(jobId: string): boolean {
  return isolated.has(jobId);
}

export function reconciliationIsolatedJobs(): ReconciliationIsolationEntry[] {
  return [...isolated.values()];
}

export function resetReconciliationIsolationForTests(): void {
  isolated.clear();
}

export function stopConfirmTimeoutMs(): number {
  const raw = Number(process.env.LUCY_RECONCILIATION_STOP_CONFIRM_MS);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 2_000;
}

export const RECONCILIATION_RESULT_MAX_BYTES = 32 * 1024 * 1024;
export const RECONCILIATION_RESULT_CHUNK_BYTES = 1024 * 1024;

/**
 * 等待真实停工确认（Worker exit）；超过 2 s 未确认返回 false（调用方应隔离槽位）。
 */
export async function confirmReconciliationStop(
  settled: Promise<void>,
  timeoutMs: number = stopConfirmTimeoutMs()
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      settled.then(
        () => true,
        () => true
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
        timer.unref?.();
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
