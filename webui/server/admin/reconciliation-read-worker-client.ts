/**
 * REQ-0289 v0.6 R2/R3 — 单页对账任务客户端：许可 → 有界重验 → 内存准入 → 只读 Worker。
 *
 * 顺序（Plan §2.2/§2.3）：
 *   1. 主进程先完成鉴权/持久 meta-audit/轻校验，然后 submitHeavyWork("audit_export")；
 *   2. run 入口同步登记只完成不拒绝的停工承诺（registerSettle）；
 *   3. 在 500 ms 预算内做有界只读重验（不占额外等待预算）；
 *   4. 通过后做分档内存准入与预留；未通过不启动 Worker/投影；
 *   5. 每页冷启一个专用 Worker；Worker 结果按 ≤1 MiB 可转移分片发送，
 *      主进程校验字节/摘要/schema/范围/数量后才交付；
 *   6. 2 s 内未确认真实退出 → 隔离槽位、保留许可与预留、拒新同类任务；
 *      迟到退出确认到达后仅释放一次并解除隔离。
 *
 * 内存库（单测）走同进程调用同一纯核心的传输适配器，生产文件库一律走 Worker。
 */

import { createHash } from "node:crypto";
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
  reconciliationRevalidateBudgetMs,
  reserveReconciliationMemory
} from "./reconciliation-memory-budget.js";
import {
  RECONCILIATION_RESULT_CHUNK_BYTES,
  RECONCILIATION_RESULT_MAX_BYTES,
  clearReconciliationIsolation,
  confirmReconciliationStop,
  markReconciliationIsolated,
  reconciliationIsolationCount
} from "./reconciliation-isolation.js";
import { validateReconciliationWorkerOutcome } from "./reconciliation-result-validator.js";
import {
  SERVICE_DRAINING,
  SERVICE_DRAINING_MESSAGE,
  getProcessDrain
} from "../runtime/process-drain.js";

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
  jobId: string;
  result: Promise<ReconciliationWorkerJobResult>;
  settled: () => Promise<void>;
};

let workerJobSeq = 0;
const RECONCILIATION_CLEANUP_RESERVE_MS = 2_000;
function authRecheckIntervalMs(): number {
  const raw = Number(process.env.LUCY_RECONCILIATION_AUTH_RECHECK_MS);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 100;
}

const activeJobControllers = new Set<AbortController>();
let drainListenerTarget: ReturnType<typeof getProcessDrain> | null = null;

function installDrainCancellation(): void {
  const current = getProcessDrain();
  if (drainListenerTarget === current) return;
  drainListenerTarget = current;
  current.registerDrainingSyncListener(() => {
    for (const controller of [...activeJobControllers]) {
      try {
        controller.abort("draining");
      } catch {
        /* ignore */
      }
    }
  });
}

function drainingError(): ReconciliationControlError {
  return new ReconciliationControlError(503, SERVICE_DRAINING, SERVICE_DRAINING_MESSAGE);
}

function mapReconciliationError(error: unknown, signal?: AbortSignal): Error {
  if (error instanceof WorkloadCapacityBusyError) {
    return new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "对账任务较多，请稍后重试。", {
      retryAfterSeconds: 1,
      detail: { reason: "capacity" }
    });
  }
  if (error instanceof ReconciliationControlError) {
    if (error.statusCode === 499 && signal?.aborted) {
      if (signal.reason === "draining") return drainingError();
      return error;
    }
    return error;
  }
  if (
    error instanceof ReconciliationExecutionTimeoutError ||
    error instanceof ReconciliationResourceLimitError ||
    error instanceof ReconciliationWorkerReadError
  ) {
    return error;
  }
  if (signal?.aborted || (error as { code?: string })?.code === "HEAVY_WORK_ABORTED") {
    if (signal?.reason === "draining") return drainingError();
    return new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。");
  }
  if ((error as { code?: string })?.code === "RECONCILIATION_RESOURCE_LIMIT") {
    return new ReconciliationResourceLimitError(error instanceof Error ? error.message : "对账工作量超限");
  }
  return new ReconciliationWorkerReadError(error instanceof Error ? error.message : "对账只读执行失败");
}

async function boundedRevalidate(
  revalidate: () => Promise<RevalidateOutcome>,
  budgetMs: number
): Promise<{ kind: "result"; outcome: RevalidateOutcome } | { kind: "timeout" }> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      revalidate().then((outcome) => ({ kind: "result" as const, outcome })),
      new Promise<{ kind: "timeout" }>((resolve) => {
        timer = setTimeout(() => resolve({ kind: "timeout" }), Math.max(1, budgetMs));
        timer.unref?.();
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isOutOfMemoryError(error: Error): boolean {
  return /out of memory|heap|allocation failed|Invalid array length/i.test(error.message);
}

function mapOutcomeValidationFailure(
  validation: { reason: string; resourceLimit?: boolean }
): Error {
  return validation.resourceLimit
    ? new ReconciliationResourceLimitError(`对账结果校验未通过：${validation.reason}`)
    : new ReconciliationWorkerReadError(`对账结果校验未通过：${validation.reason}`);
}

/**
 * 冷启单页 Worker：只读库定位与任务参数经消息传入；不传凭据、会话或签发密钥。
 * 结果以 ≤1 MiB 可转移 ArrayBuffer 分片发送；主进程校验字节上限、摘要、帧完整
 * 与 schema 后才交付。`settled()` 仅在 Worker 进程真实退出后 resolve。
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
  let meta: { totalBytes: number; totalChunks: number; sha256: string } | null = null;
  const chunks: Array<Uint8Array | undefined> = [];
  let receivedChunks = 0;
  let receivedBytes = 0;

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

  function protocolError(reason: string): void {
    finish(() => resultReject?.(new ReconciliationWorkerReadError(`对账 Worker 帧协议错误：${reason}`)));
    terminate();
  }

  worker.on("message", (message: {
    type?: string;
    jobId?: string;
    totalBytes?: number;
    totalChunks?: number;
    sha256?: string;
    index?: number;
    buffer?: ArrayBuffer | Uint8Array;
    outcome?: ReconciliationWorkerJobResult;
    error?: { message?: string; code?: string };
  }) => {
    if (message?.jobId !== jobId) return;

    if (message?.type === "meta") {
      if (meta) return protocolError("duplicate meta");
      const totalBytes = message.totalBytes;
      const totalChunks = message.totalChunks;
      if (
        typeof totalBytes !== "number" ||
        typeof totalChunks !== "number" ||
        !Number.isInteger(totalBytes) ||
        !Number.isInteger(totalChunks) ||
        totalBytes <= 0 ||
        totalBytes > RECONCILIATION_RESULT_MAX_BYTES ||
        totalChunks < 1 ||
        totalChunks !== Math.max(1, Math.ceil(totalBytes / RECONCILIATION_RESULT_CHUNK_BYTES)) ||
        typeof message.sha256 !== "string" ||
        !/^[0-9a-f]{64}$/.test(message.sha256)
      ) {
        return protocolError("meta invalid");
      }
      meta = { totalBytes, totalChunks, sha256: message.sha256 };
      chunks.length = totalChunks;
      return;
    }

    if (message?.type === "chunk") {
      if (!meta) return protocolError("chunk before meta");
      const index = message.index;
      if (
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= meta.totalChunks ||
        chunks[index] !== undefined
      ) {
        return protocolError("chunk index");
      }
      const raw = message.buffer;
      let bytes: Uint8Array;
      if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
      else if (ArrayBuffer.isView(raw)) bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      else return protocolError("chunk buffer");
      if (bytes.byteLength > RECONCILIATION_RESULT_CHUNK_BYTES) return protocolError("chunk too large");
      receivedBytes += bytes.byteLength;
      if (receivedBytes > meta.totalBytes || receivedBytes > RECONCILIATION_RESULT_MAX_BYTES) {
        return protocolError("chunk bytes overflow");
      }
      chunks[index] = bytes;
      receivedChunks += 1;
      return;
    }

    if (message?.type === "done") {
      if (!meta) return protocolError("done before meta");
      if (receivedChunks !== meta.totalChunks || receivedBytes !== meta.totalBytes) {
        return protocolError("incomplete chunks");
      }
      const whole = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk!)));
      if (whole.length !== meta.totalBytes) return protocolError("assembled size mismatch");
      if (createHash("sha256").update(whole).digest("hex") !== meta.sha256) {
        return protocolError("digest mismatch");
      }
      let outcome: unknown;
      try {
        outcome = JSON.parse(whole.toString("utf8"));
      } catch {
        return protocolError("outcome json");
      }
      const validation = validateReconciliationWorkerOutcome(input.job, outcome);
      if (!validation.ok) {
        finish(() => resultReject?.(mapOutcomeValidationFailure(validation)));
        terminate();
        return;
      }
      finish(() => resultResolve?.(outcome as ReconciliationWorkerJobResult));
      terminate();
      return;
    }

    if (message?.type === "error") {
      const code = message.error?.code;
      const err =
        code === "RECONCILIATION_RESOURCE_LIMIT"
          ? new ReconciliationResourceLimitError(message.error?.message ?? "对账 Worker 资源超限")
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

  return { jobId, result, settled: () => settledPromise };
}

function isFileAuditDb(database: Database.Database): string | null {
  const name = database.name;
  if (!name || name === ":memory:" || name === "" || name.includes(":memory:")) return null;
  return name;
}

function validateInMemoryOutcome(
  job: ReconciliationWorkerJob,
  outcome: ReconciliationWorkerJobResult
): ReconciliationWorkerJobResult {
  const validation = validateReconciliationWorkerOutcome(job, outcome);
  if (!validation.ok) throw mapOutcomeValidationFailure(validation);
  return outcome;
}

function runInMemoryTransport(
  database: Database.Database,
  job: ReconciliationWorkerJob
): ReconciliationWorkerHandle {
  const jobId = `recon-mem-${++workerJobSeq}`;
  let settledResolve: (() => void) | undefined;
  const settledPromise = new Promise<void>((resolve) => {
    settledResolve = resolve;
  });
  const result = Promise.resolve().then(() =>
    validateInMemoryOutcome(job, executeReconciliationWorkerJob(database, job))
  );
  return {
    jobId,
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
 * 执行一次对账只读任务（带许可、重验、内存准入、Worker 生命周期、主进程校验与隔离）。
 */
export async function runReconciliationPageJob(input: {
  job: ReconciliationWorkerJob;
  database: Database.Database;
  identity: string;
  signal?: AbortSignal;
  revalidate: () => Promise<RevalidateOutcome>;
  hardDeadlineMs?: number;
}): Promise<ReconciliationWorkerJobResult> {
  installDrainCancellation();
  if (reconciliationIsolationCount() > 0) {
    throw new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "对账任务资源暂不可用，请稍后重试。", {
      retryAfterSeconds: 1,
      detail: { reason: "paused", gate: "slot_isolated" }
    });
  }
  const hardDeadlineMs = input.hardDeadlineMs ?? RECONCILIATION_PAGE_HARD_DEADLINE_MS;
  const enqueueAt = performance.now();
  const deadlineAt = enqueueAt + hardDeadlineMs;
  const jobController = new AbortController();
  activeJobControllers.add(jobController);
  const forwardAbort = () => jobController.abort(input.signal?.reason ?? "aborted");
  if (input.signal?.aborted) forwardAbort();
  else input.signal?.addEventListener("abort", forwardAbort, { once: true });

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
        let settledCredited = false;
        const creditSettleOnce = () => {
          if (settledCredited) return;
          settledCredited = true;
          markSettled?.();
          markSettled = null;
        };
        const onCoordinatorAbort = () => {
          if (!jobController.signal.aborted) jobController.abort("cancelled");
        };
        ctx.signal.addEventListener("abort", onCoordinatorAbort, { once: true });

        let admission: Awaited<ReturnType<typeof reserveReconciliationMemory>> | null = null;
        let handle: ReconciliationWorkerHandle | null = null;
        let primaryError: unknown = null;
        let outcome: ReconciliationWorkerJobResult | null = null;
        const authState: { failure: RevalidateOutcome | null } = { failure: null };
        let watcherBusy = false;
        let watcher: NodeJS.Timeout | undefined;

        try {
          if (deadlineAt - performance.now() <= 0) {
            throw new ReconciliationExecutionTimeoutError();
          }

          // 1) F13 有界重验截止 = min(入队+5 s, 占位+500 ms, 硬截止−清理预留)。
          const occupiedAt = performance.now();
          const waitDeadlineAt = enqueueAt + HEAVY_WAIT_DEADLINE_MS;
          const revalidateDeadlineAt = occupiedAt + reconciliationRevalidateBudgetMs();
          const hardRevalidateDeadlineAt = deadlineAt - RECONCILIATION_CLEANUP_RESERVE_MS;
          const effectiveRevalidateDeadline = Math.min(
            waitDeadlineAt,
            revalidateDeadlineAt,
            hardRevalidateDeadlineAt
          );
          const raced = await boundedRevalidate(
            input.revalidate,
            effectiveRevalidateDeadline - performance.now()
          );
          if (raced.kind === "timeout") {
            if (
              hardRevalidateDeadlineAt <= waitDeadlineAt &&
              hardRevalidateDeadlineAt <= revalidateDeadlineAt
            ) {
              throw new ReconciliationExecutionTimeoutError();
            }
            if (waitDeadlineAt <= revalidateDeadlineAt) {
              throw new WorkloadCapacityBusyError();
            }
            throw new ReconciliationControlError(
              503,
              "AUTH_STATE_UNAVAILABLE",
              "认证状态暂不可用，请稍后重试或联系部署人员"
            );
          }
          const revalidated = raced.outcome;
          if (jobController.signal.aborted) {
            if (jobController.signal.reason === "draining") throw drainingError();
            throw new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。");
          }
          if (deadlineAt - performance.now() <= 0) {
            throw new ReconciliationExecutionTimeoutError();
          }
          if (!revalidated.ok) {
            throw new ReconciliationControlError(revalidated.status, revalidated.code, revalidated.message);
          }
          if (reconciliationIsolationCount() > 0) {
            throw new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "对账任务资源暂不可用，请稍后重试。", {
              retryAfterSeconds: 1,
              detail: { reason: "paused", gate: "slot_isolated" }
            });
          }

          // F11：运行期间每 ≤100 ms 复核权限；失效即取消任务、在交付前拒绝。
          watcher = setInterval(() => {
            if (watcherBusy || jobController.signal.aborted) return;
            watcherBusy = true;
            void (async () => {
              try {
                const next = await input.revalidate();
                if (!next.ok) {
                  authState.failure = next;
                  jobController.abort("auth");
                }
              } catch {
                /* 瞬时读取异常：下一次复核继续 */
              } finally {
                watcherBusy = false;
              }
            })();
          }, authRecheckIntervalMs());
          watcher.unref?.();

          // 2) 分档内存准入与预留；不满足则 429 WORKLOAD_CAPACITY_BUSY（paused）。
          admission = await reserveReconciliationMemory();
          if (!admission.ok) {
            const denied = admission;
            admission = null;
            throw new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "对账任务资源暂不可用，请稍后重试。", {
              retryAfterSeconds: 1,
              detail: { reason: "paused", gate: denied.reason }
            });
          }

          // 3) 启动单页 Worker（或内存库测试适配器）；总剩余减去清理预留 ≤2 s。
          const remainingMs = Math.max(
            1,
            deadlineAt - RECONCILIATION_CLEANUP_RESERVE_MS - performance.now()
          );
          const dbPath = isFileAuditDb(input.database);
          if (dbPath) {
            handle = spawnReconciliationReadWorker({
              dbPath,
              job: input.job,
              timeoutMs: remainingMs,
              maxOldGenerationSizeMb: admission.profile.workerMaxHeapMb,
              signal: jobController.signal
            });
          } else {
            handle = runInMemoryTransport(input.database, input.job);
          }
          try {
            outcome = await handle.result;
          } catch (error) {
            primaryError = error;
          }
        } catch (error) {
          primaryError = error;
        } finally {
          if (watcher) clearInterval(watcher);
          ctx.signal.removeEventListener("abort", onCoordinatorAbort);
          const finishingHandle = handle;
          const reserved = admission;
          if (finishingHandle) {
            // R3：结果、HTTP 完成、真实停工分开。2 s 内未确认真实退出 → 隔离槽位。
            const stopped = await confirmReconciliationStop(finishingHandle.settled());
            if (stopped) {
              if (reserved && reserved.ok) reserved.release();
              creditSettleOnce();
            } else {
              markReconciliationIsolated(finishingHandle.jobId, "stop_unconfirmed");
              void finishingHandle.settled().then(() => {
                // 迟到确认：只释放一次并解除隔离；监控端可据此恢复。
                if (reserved && reserved.ok) reserved.release();
                creditSettleOnce();
                clearReconciliationIsolation(finishingHandle.jobId);
              });
            }
          } else {
            if (reserved && reserved.ok) reserved.release();
            creditSettleOnce();
          }
        }

        if (jobController.signal.reason === "draining") throw drainingError();
        if (authState.failure && !authState.failure.ok) {
          const failure = authState.failure;
          throw new ReconciliationControlError(failure.status, failure.code, failure.message);
        }
        if (reconciliationIsolationCount() > 0) {
          if (primaryError) throw primaryError;
          throw new ReconciliationControlError(503, "RECONCILIATION_RESOURCE_LIMIT", "对账任务停工未确认，槽位已隔离", {
            detail: { reason: "isolated" }
          });
        }
        if (primaryError) throw primaryError;
        if (!outcome) throw new ReconciliationWorkerReadError("对账 Worker 未返回结果");
        // 交付前最后一次权威复核（同一同步交付点之前）。
        const finalAuth = await input.revalidate();
        if (!finalAuth.ok) {
          throw new ReconciliationControlError(finalAuth.status, finalAuth.code, finalAuth.message);
        }
        if (jobController.signal.reason === "draining") throw drainingError();
        return outcome;
      }
    });
  } catch (error) {
    throw mapReconciliationError(error, jobController.signal);
  } finally {
    activeJobControllers.delete(jobController);
    input.signal?.removeEventListener("abort", forwardAbort);
  }
}

/**
 * R2/F13 — 控制型许可（投影追平等主进程有界步骤也用同一 audit_export 运行位）。
 * 不做内存预留或 Worker；只做同步停工承诺登记、≤500 ms 重验、截止与取消。
 */
export async function runReconciliationControlPermit<T>(input: {
  identity: string;
  signal?: AbortSignal;
  revalidate: () => Promise<RevalidateOutcome>;
  hardDeadlineMs?: number;
  run: (control: { remainingMs: () => number; signal: AbortSignal }) => Promise<T>;
}): Promise<T> {
  installDrainCancellation();
  if (reconciliationIsolationCount() > 0) {
    throw new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "对账任务资源暂不可用，请稍后重试。", {
      retryAfterSeconds: 1,
      detail: { reason: "paused", gate: "slot_isolated" }
    });
  }
  const deadlineAt = performance.now() + (input.hardDeadlineMs ?? RECONCILIATION_PAGE_HARD_DEADLINE_MS);
  const controller = new AbortController();
  activeJobControllers.add(controller);
  const forwardAbort = () => controller.abort(input.signal?.reason ?? "aborted");
  if (input.signal?.aborted) forwardAbort();
  else input.signal?.addEventListener("abort", forwardAbort, { once: true });
  try {
    return await submitHeavyWork({
      class: "audit_export",
      identity: input.identity,
      deadlineMs: HEAVY_WAIT_DEADLINE_MS,
      signal: input.signal,
      run: async (ctx) => {
        const settleRef: { fn: (() => void) | null } = { fn: null };
        const settled = new Promise<void>((resolve) => {
          settleRef.fn = resolve;
        });
        ctx.registerSettle(() => settled);
        const onCoordinatorAbort = () => {
          if (!controller.signal.aborted) controller.abort("cancelled");
        };
        ctx.signal.addEventListener("abort", onCoordinatorAbort, { once: true });
        try {
          const raced = await boundedRevalidate(
            input.revalidate,
            Math.min(reconciliationRevalidateBudgetMs(), deadlineAt - performance.now())
          );
          if (raced.kind === "timeout") {
            throw new ReconciliationControlError(
              503,
              "AUTH_STATE_UNAVAILABLE",
              "认证状态暂不可用，请稍后重试或联系部署人员"
            );
          }
          if (!raced.outcome.ok) {
            throw new ReconciliationControlError(raced.outcome.status, raced.outcome.code, raced.outcome.message);
          }
          if (controller.signal.aborted) {
            if (controller.signal.reason === "draining") throw drainingError();
            throw new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。");
          }
          return await input.run({
            remainingMs: () => Math.max(1, deadlineAt - performance.now()),
            signal: controller.signal
          });
        } finally {
          ctx.signal.removeEventListener("abort", onCoordinatorAbort);
          settleRef.fn?.();
        }
      }
    });
  } catch (error) {
    throw mapReconciliationError(error, controller.signal);
  } finally {
    activeJobControllers.delete(controller);
    input.signal?.removeEventListener("abort", forwardAbort);
  }
}
