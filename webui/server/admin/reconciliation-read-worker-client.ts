/**
 * REQ-0289 v0.6 R2/R3 — 单页对账任务客户端：许可 → 有界重验 → 内存准入 → 只读 Worker。
 *
 * 顺序（Plan §2.2/§2.3）：
 *   1. 主进程先完成鉴权/持久 meta-audit/轻校验，然后 submitHeavyWork("audit_export")；
 *   2. run 入口同步登记只完成不拒绝的停工承诺（registerSettle）；
 *   3. 在 500 ms 预算内做有界只读重验（不占额外等待预算）；
 *   4. 通过后做分档内存准入与预留；未通过不启动 Worker/投影；
 *   5. 每页冷启一个专用 Worker；结果返回后终止并等待真实 exit 才结算归还。
 *
 * 内存库（单测）走同进程调用同一纯核心的传输适配器，生产文件库一律走 Worker。
 */

import { Worker } from "node:worker_threads";
import type Database from "better-sqlite3";
import {
  submitHeavyWork,
  WorkloadCapacityBusyError,
  HEAVY_WAIT_DEADLINE_MS
} from "../runtime/heavy-work-capacity.js";
import {
  executeReconciliationWorkerJob,
  type ReconciliationWorkerJob,
  type ReconciliationWorkerJobResult
} from "./reconciliation-execution-core.js";
import {
  RECONCILIATION_PAGE_HARD_DEADLINE_MS,
  RECONCILIATION_REVALIDATE_BUDGET_MS,
  reserveReconciliationMemory
} from "./reconciliation-memory-budget.js";

export class ReconciliationControlError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  readonly detail?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    options: { retryAfterSeconds?: number; detail?: Record<string, unknown> } = {}
  ) {
    super(message);
    this.name = "ReconciliationControlError";
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.detail = options.detail;
  }
}

export class ReconciliationExecutionTimeoutError extends Error {
  readonly code = "RECONCILIATION_EXECUTION_TIMEOUT";
  readonly statusCode = 503;
  constructor() {
    super("对账单页执行超时，请缩小筛选范围后重试");
    this.name = "ReconciliationExecutionTimeoutError";
  }
}

export class ReconciliationResourceLimitError extends Error {
  readonly code = "RECONCILIATION_RESOURCE_LIMIT";
  readonly statusCode = 503;
  constructor(message = "对账单页资源超限，已停止执行") {
    super(message);
    this.name = "ReconciliationResourceLimitError";
  }
}

export class ReconciliationWorkerReadError extends Error {
  readonly code = "RECONCILIATION_READ_FAILED";
  readonly statusCode = 500;
  constructor(message = "对账只读执行失败") {
    super(message);
    this.name = "ReconciliationWorkerReadError";
  }
}

export type RevalidateOutcome =
  | { ok: true }
  | { ok: false; status: 401 | 503; code: string; message: string };

export type ReconciliationWorkerHandle = {
  result: Promise<ReconciliationWorkerJobResult>;
  settled: () => Promise<void>;
};

let workerJobSeq = 0;

function isOutOfMemoryError(error: Error): boolean {
  return /out of memory|heap|allocation failed|Invalid array length/i.test(error.message);
}

/**
 * 冷启单页 Worker：只读库定位与任务参数经消息传入；不传凭据、会话或签发密钥。
 * `settled()` 仅在 Worker 进程真实退出后 resolve（异常退出/terminate 亦然）。
 */
export function spawnReconciliationReadWorker(input: {
  dbPath: string;
  job: ReconciliationWorkerJob;
  timeoutMs: number;
  maxOldGenerationSizeMb: number;
  signal?: AbortSignal;
}): ReconciliationWorkerHandle {
  const jobId = `recon-page-${++workerJobSeq}`;
  const worker = new Worker(new URL("./reconciliation-read-worker.mjs", import.meta.url), {
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: input.maxOldGenerationSizeMb }
  });
  worker.unref();

  let settledResolve: (() => void) | undefined;
  const settledPromise = new Promise<void>((resolve) => {
    settledResolve = resolve;
  });
  let resultResolve: ((value: ReconciliationWorkerJobResult) => void) | undefined;
  let resultReject: ((error: unknown) => void) | undefined;
  const result = new Promise<ReconciliationWorkerJobResult>((resolve, reject) => {
    resultResolve = resolve;
    resultReject = reject;
  });
  let finished = false;
  let terminating = false;
  let abortHandler: (() => void) | undefined;

  const terminate = (): void => {
    if (terminating) return;
    terminating = true;
    void worker.terminate().catch(() => undefined);
  };

  function finish(fn: () => void): void {
    if (finished) return;
    finished = true;
    if (timer) clearTimeout(timer);
    if (input.signal && abortHandler) input.signal.removeEventListener("abort", abortHandler);
    fn();
  }

  let timer: NodeJS.Timeout | undefined = setTimeout(() => {
    terminate();
    finish(() => resultReject?.(new ReconciliationExecutionTimeoutError()));
  }, Math.max(1, input.timeoutMs));
  timer.unref?.();

  worker.on("message", (message: {
    type?: string;
    jobId?: string;
    outcome?: ReconciliationWorkerJobResult;
    error?: { message?: string; code?: string };
  }) => {
    if (message?.jobId !== jobId) return;
    if (message?.type === "outcome" && message.outcome) {
      const outcome = message.outcome;
      finish(() => resultResolve?.(outcome));
      terminate();
      return;
    }
    if (message?.type === "error") {
      const code = message.error?.code;
      const err =
        code === "SQLITE_BUSY" || code === "SQLITE_LOCKED"
          ? new ReconciliationWorkerReadError(message.error?.message ?? "读取库忙")
          : new ReconciliationWorkerReadError(message.error?.message ?? "对账 Worker 执行失败");
      finish(() => resultReject?.(err));
      terminate();
      return;
    }
    finish(() => resultReject?.(new ReconciliationWorkerReadError("对账 Worker 返回无效消息")));
    terminate();
  });

  worker.on("error", (error: Error) => {
    const mapped = isOutOfMemoryError(error)
      ? new ReconciliationResourceLimitError(error.message)
      : new ReconciliationWorkerReadError(error.message);
    finish(() => resultReject?.(mapped));
    terminate();
  });

  worker.on("exit", (code: number) => {
    terminating = true;
    settledResolve?.();
    if (finished) return;
    if (code === 134 || code === 137) {
      finish(() => resultReject?.(new ReconciliationResourceLimitError(`Worker 异常退出（${code}）`)));
      return;
    }
    finish(() => resultReject?.(new ReconciliationWorkerReadError(`Worker 未返回结果即退出（${code}）`)));
  });

  if (input.signal) {
    if (input.signal.aborted) {
      terminate();
      finish(() =>
        resultReject?.(
          new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。")
        )
      );
    } else {
      abortHandler = () => {
        terminate();
        finish(() =>
          resultReject?.(
            new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。")
          )
        );
      };
      input.signal.addEventListener("abort", abortHandler, { once: true });
    }
  }

  if (!finished) {
    worker.postMessage({ jobId, dbPath: input.dbPath, job: input.job });
  }

  return { result, settled: () => settledPromise };
}

function isFileAuditDb(database: Database.Database): string | null {
  const name = database.name;
  if (!name || name === ":memory:" || name === "" || name.includes(":memory:")) return null;
  return name;
}

function runInMemoryTransport(
  database: Database.Database,
  job: ReconciliationWorkerJob
): ReconciliationWorkerHandle {
  let settledResolve: (() => void) | undefined;
  const settledPromise = new Promise<void>((resolve) => {
    settledResolve = resolve;
  });
  const result = Promise.resolve().then(() => executeReconciliationWorkerJob(database, job));
  return {
    result,
    settled: async () => {
      try {
        await result.catch(() => undefined);
      } finally {
        settledResolve?.();
      }
    }
  };
}

/**
 * 执行一次对账只读任务（带许可、重验、内存准入、Worker 生命周期与预算）。
 */
export async function runReconciliationPageJob(input: {
  job: ReconciliationWorkerJob;
  database: Database.Database;
  identity: string;
  signal?: AbortSignal;
  revalidate: () => Promise<RevalidateOutcome>;
  hardDeadlineMs?: number;
}): Promise<ReconciliationWorkerJobResult> {
  const hardDeadlineMs = input.hardDeadlineMs ?? RECONCILIATION_PAGE_HARD_DEADLINE_MS;
  const startedAt = performance.now();
  const deadlineAt = startedAt + hardDeadlineMs;

  try {
    return await submitHeavyWork({
      class: "audit_export",
      identity: input.identity,
      deadlineMs: HEAVY_WAIT_DEADLINE_MS,
      signal: input.signal,
      run: async (ctx) => {
        let markSettled: (() => void) | null = null;
        const settlePromise = new Promise<void>((resolve) => {
          markSettled = resolve;
        });
        // 占位后同步登记真实停工承诺（先登记，再做有界重验/资源准入）。
        ctx.registerSettle(() => settlePromise);
        const finishSettle = () => {
          markSettled?.();
          markSettled = null;
        };

        let admission: Awaited<ReturnType<typeof reserveReconciliationMemory>> | null = null;
        let handle: ReconciliationWorkerHandle | null = null;
        try {
          if (deadlineAt - performance.now() <= 0) {
            throw new ReconciliationExecutionTimeoutError();
          }

          // 1) 无副作用、可取消的有界只读重验（≤500 ms，计入等待预算）。
          const revalidateBudgetMs = Math.min(
            RECONCILIATION_REVALIDATE_BUDGET_MS,
            Math.max(1, deadlineAt - performance.now())
          );
          let timer: NodeJS.Timeout | undefined;
          const outcome = await Promise.race([
            input.revalidate(),
            new Promise<RevalidateOutcome>((resolve) => {
              timer = setTimeout(
                () =>
                  resolve({
                    ok: false,
                    status: 503,
                    code: "AUTH_STATE_UNAVAILABLE",
                    message: "认证状态暂不可用，请稍后重试或联系部署人员"
                  }),
                revalidateBudgetMs
              );
              timer.unref?.();
            })
          ]);
          if (timer) clearTimeout(timer);
          if (ctx.signal.aborted) {
            throw new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。");
          }
          if (deadlineAt - performance.now() <= 0) {
            throw new ReconciliationExecutionTimeoutError();
          }
          if (!outcome.ok) {
            throw new ReconciliationControlError(outcome.status, outcome.code, outcome.message);
          }

          // 2) 分档内存准入与预留；不满足则 429 WORKLOAD_CAPACITY_BUSY（paused）。
          admission = await reserveReconciliationMemory();
          if (!admission.ok) {
            throw new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "对账任务资源暂不可用，请稍后重试。", {
              retryAfterSeconds: 1,
              detail: { reason: "paused", gate: admission.reason }
            });
          }

          // 3) 启动单页 Worker（或内存库测试适配器）。
          const remainingMs = Math.max(1, deadlineAt - performance.now());
          const dbPath = isFileAuditDb(input.database);
          if (dbPath) {
            handle = spawnReconciliationReadWorker({
              dbPath,
              job: input.job,
              timeoutMs: remainingMs,
              maxOldGenerationSizeMb: admission.profile.workerMaxHeapMb,
              signal: ctx.signal
            });
          } else {
            handle = runInMemoryTransport(input.database, input.job);
          }
          return await handle.result;
        } finally {
          const finishing = handle;
          const reserved = admission;
          try {
            if (finishing) await finishing.settled();
          } finally {
            if (reserved && reserved.ok) reserved.release();
            finishSettle();
          }
        }
      }
    });
  } catch (error) {
    if (error instanceof WorkloadCapacityBusyError) {
      throw new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "对账任务较多，请稍后重试。", {
        retryAfterSeconds: 1,
        detail: { reason: "capacity" }
      });
    }
    if ((error as { code?: string })?.code === "HEAVY_WORK_ABORTED" || input.signal?.aborted) {
      throw new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。");
    }
    if (error instanceof ReconciliationControlError) throw error;
    if (error instanceof ReconciliationExecutionTimeoutError) throw error;
    if (error instanceof ReconciliationResourceLimitError) throw error;
    if (error instanceof ReconciliationWorkerReadError) throw error;
    throw new ReconciliationWorkerReadError(
      error instanceof Error ? error.message : "对账只读执行失败"
    );
  }
}
