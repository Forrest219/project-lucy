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
  isReconciliationIsolated,
  markReconciliationIsolated,
  reconciliationIsolationCount
} from "./reconciliation-isolation.js";
import { validateReconciliationWorkerOutcome } from "./reconciliation-result-validator.js";
import {
  SERVICE_DRAINING,
  SERVICE_DRAINING_MESSAGE,
  getProcessDrain
} from "../runtime/process-drain.js";

export type ReconciliationLockedTerminal = {
  statusCode: number;
  code: string;
  message: string;
  retryAfterSeconds?: number;
  detail?: Record<string, unknown>;
};

export class ReconciliationControlError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  readonly detail?: Record<string, unknown>;
  /** 首次终因锁定的对外终态（内部取消按此输出，绝不外露 499）。 */
  readonly lockedTerminal?: ReconciliationLockedTerminal;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    options: {
      retryAfterSeconds?: number;
      detail?: Record<string, unknown>;
      lockedTerminal?: ReconciliationLockedTerminal;
    } = {}
  ) {
    super(message);
    this.name = "ReconciliationControlError";
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.detail = options.detail;
    this.lockedTerminal = options.lockedTerminal;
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
export const RECONCILIATION_CLEANUP_RESERVE_MS = 2_000;
function authRecheckIntervalMs(): number {
  const raw = Number(process.env.LUCY_RECONCILIATION_AUTH_RECHECK_MS);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 100;
}

type ActiveJobTask = {
  controller: AbortController;
  /** Same-tick drain notification: lock SERVICE_DRAINING before cancelling. */
  lockDraining: () => void;
};

const activeJobTasks = new Set<ActiveJobTask>();
let drainListenerTarget: ReturnType<typeof getProcessDrain> | null = null;

function installDrainCancellation(): void {
  const current = getProcessDrain();
  if (drainListenerTarget === current) return;
  drainListenerTarget = current;
  current.registerDrainingSyncListener(() => {
    for (const task of [...activeJobTasks]) {
      try {
        task.lockDraining();
      } catch {
        /* per-task isolation */
      }
      try {
        task.controller.abort("draining");
      } catch {
        /* ignore */
      }
    }
  });
}

function drainingError(): ReconciliationControlError {
  return new ReconciliationControlError(503, SERVICE_DRAINING, SERVICE_DRAINING_MESSAGE);
}

function capacityBusyError(): ReconciliationControlError {
  return new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "对账任务较多，请稍后重试。", {
    retryAfterSeconds: 1,
    detail: { reason: "capacity" }
  });
}

type AuthFailure = Extract<RevalidateOutcome, { ok: false }>;
type LockedTerminal =
  | { kind: "draining" }
  | { kind: "capacity" }
  | { kind: "auth"; failure: AuthFailure }
  | { kind: "timeout" };

/** 任务级首次终因锁：首个生效的事件锁定对外终态，后续事件不得覆盖。 */
class TerminalCauseLock {
  private cause: LockedTerminal | null = null;

  lock(next: LockedTerminal): LockedTerminal {
    if (this.cause === null) this.cause = next;
    return this.cause;
  }

  get(): LockedTerminal | null {
    return this.cause;
  }

  toError(): ReconciliationControlError | ReconciliationExecutionTimeoutError | null {
    const cause = this.cause;
    if (!cause) return null;
    if (cause.kind === "draining") return drainingError();
    if (cause.kind === "capacity") return capacityBusyError();
    if (cause.kind === "auth") {
      return new ReconciliationControlError(cause.failure.status, cause.failure.code, cause.failure.message);
    }
    return new ReconciliationExecutionTimeoutError();
  }
}

const PASS_THROUGH_ERROR_CODES = new Set([
  "RECONCILIATION_CURSOR_INVALID",
  "RECONCILIATION_PROJECTION_NOT_COVERED",
  "RECONCILIATION_LEDGER_SEQ_UNAVAILABLE",
  "RECONCILIATION_AS_OF_S_UNPROVABLE",
  "RECONCILIATION_WINDOW_HOURS_INVALID",
  "RECONCILIATION_SECURITY_STORE_UNAVAILABLE",
  "TURN_NOT_FOUND"
]);

function mapReconciliationError(
  error: unknown,
  signal?: AbortSignal,
  terminal?: TerminalCauseLock
): Error {
  const locked = terminal?.get() ?? null;
  if (locked) {
    const lockedError = terminal!.toError();
    if (lockedError) return lockedError;
  }
  if (error instanceof WorkloadCapacityBusyError) {
    if (terminal) {
      const cause = terminal.lock({ kind: "capacity" });
      if (cause.kind === "draining") return drainingError();
      if (cause.kind === "auth") {
        return new ReconciliationControlError(cause.failure.status, cause.failure.code, cause.failure.message);
      }
    }
    return capacityBusyError();
  }
  if (error instanceof ReconciliationControlError) {
    if (error.statusCode === 499) {
      if (signal?.aborted && signal.reason === "draining") {
        const cause = terminal?.lock({ kind: "draining" });
        if (cause?.kind !== "draining") return terminal?.toError() ?? drainingError();
        return drainingError();
      }
      return error;
    }
    return error;
  }
  if (error instanceof ReconciliationExecutionTimeoutError) {
    if (terminal) {
      const cause = terminal.lock({ kind: "timeout" });
      if (cause.kind === "draining") return drainingError();
      if (cause.kind === "auth") {
        return new ReconciliationControlError(cause.failure.status, cause.failure.code, cause.failure.message);
      }
      if (cause.kind === "capacity") return capacityBusyError();
    }
    return error;
  }
  if (
    error instanceof ReconciliationResourceLimitError ||
    error instanceof ReconciliationWorkerReadError
  ) {
    return error;
  }
  const code = (error as { code?: string } | null)?.code;
  if (typeof code === "string" && PASS_THROUGH_ERROR_CODES.has(code)) {
    return error as Error;
  }
  if (signal?.aborted || code === "HEAVY_WORK_ABORTED") {
    if (signal?.reason === "draining") {
      const cause = terminal?.lock({ kind: "draining" });
      if (cause && cause.kind !== "draining") return terminal?.toError() ?? drainingError();
      return drainingError();
    }
    const causeError = terminal?.toError();
    if (causeError) return causeError;
    return new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。");
  }
  if (code === "RECONCILIATION_RESOURCE_LIMIT") {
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
  /** 续页/首屏期望的库代次（Worker 事务内复核文件身份）。 */
  expectedDbGeneration?: string;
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
    worker.postMessage({
      jobId,
      dbPath: input.dbPath,
      job: input.job,
      ...(input.expectedDbGeneration ? { expectedDbGeneration: input.expectedDbGeneration } : {})
    });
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

export type ReconciliationPagePrepareControl = {
  signal: AbortSignal;
  remainingMs: () => number;
  remainingWorkMs: () => number;
  deadlineAt: number;
};

export type ReconciliationPreparedPageJob = {
  job: ReconciliationWorkerJob;
  database: Database.Database;
  expectedDbGeneration?: string;
};

/**
 * 执行一次对账只读任务（带单次许可、重验、投影追平、内存准入、Worker 生命周期、
 * 主进程校验、交付前复核与隔离）。
 *
 * 路由在 `prepare` 内完成上下文打开与投影追平，所有阶段共用同一个 90 s 单调硬截止；
 * 不嵌套第二个 `audit_export` 许可，也不重置总钟。
 */
export async function runReconciliationPageJob(input: {
  job?: ReconciliationWorkerJob;
  database?: Database.Database;
  expectedDbGeneration?: string;
  prepare?: (control: ReconciliationPagePrepareControl) => Promise<ReconciliationPreparedPageJob>;
  identity: string;
  signal?: AbortSignal;
  revalidate: () => Promise<RevalidateOutcome>;
  hardDeadlineMs?: number;
  waitDeadlineMs?: number;
}): Promise<ReconciliationWorkerJobResult> {
  installDrainCancellation();
  if (reconciliationIsolationCount() > 0) {
    throw new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "对账任务资源暂不可用，请稍后重试。", {
      retryAfterSeconds: 1,
      detail: { reason: "paused", gate: "slot_isolated" }
    });
  }
  const hardDeadlineMs = input.hardDeadlineMs ?? RECONCILIATION_PAGE_HARD_DEADLINE_MS;
  const waitDeadlineMs = input.waitDeadlineMs ?? HEAVY_WAIT_DEADLINE_MS;
  const enqueueAt = performance.now();
  const deadlineAt = enqueueAt + hardDeadlineMs;
  const jobController = new AbortController();
  const terminal = new TerminalCauseLock();
  const activeTask: ActiveJobTask = {
    controller: jobController,
    lockDraining: () => {
      terminal.lock({ kind: "draining" });
    }
  };
  activeJobTasks.add(activeTask);
  const forwardAbort = () => jobController.abort(input.signal?.reason ?? "aborted");
  if (input.signal?.aborted) forwardAbort();
  else input.signal?.addEventListener("abort", forwardAbort, { once: true });

  try {
    return await submitHeavyWork({
      class: "audit_export",
      identity: input.identity,
      deadlineMs: waitDeadlineMs,
      signal: input.signal,
      onTerminalError: (error) => {
        if (error instanceof WorkloadCapacityBusyError) {
          terminal.lock({ kind: "capacity" });
        }
      },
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
        let job: ReconciliationWorkerJob | undefined = input.job;
        let database: Database.Database | undefined = input.database;
        let expectedDbGeneration: string | undefined = input.expectedDbGeneration;
        const authState: {
          failure: AuthFailure | null;
          authInvalidLatched: AuthFailure | null;
        } = { failure: null, authInvalidLatched: null };
        let watcherBusy = false;
        let watcher: NodeJS.Timeout | undefined;

        const recordAuthFailure = (failure: AuthFailure): void => {
          if (failure.status === 401) {
            authState.authInvalidLatched ??= failure;
          }
          if (authState.authInvalidLatched) {
            authState.failure = authState.authInvalidLatched;
          } else if (!authState.failure) {
            authState.failure = failure;
          }
          terminal.lock({ kind: "auth", failure: authState.failure ?? failure });
        };
        const effectiveAuthFailure = (): AuthFailure | null =>
          authState.authInvalidLatched ?? authState.failure;
        const authControlError = (failure: AuthFailure): ReconciliationControlError =>
          new ReconciliationControlError(failure.status, failure.code, failure.message);
        const throwExecutionTimeout = (): never => {
          terminal.lock({ kind: "timeout" });
          throw new ReconciliationExecutionTimeoutError();
        };
        const handleAbort = (): void => {
          if (terminal.get()?.kind === "draining" || jobController.signal.aborted) {
            if (terminal.get()?.kind === "draining" || jobController.signal.reason === "draining") {
              throw drainingError();
            }
            const latched = effectiveAuthFailure();
            if (latched) throw authControlError(latched);
            throw new ReconciliationControlError(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。");
          }
        };

        try {
          if (deadlineAt - performance.now() <= 0) {
            throwExecutionTimeout();
          }

          // 1) F13 有界重验截止 = min(入队+5 s, 占位+500 ms, 硬截止−清理预留)。
          const occupiedAt = performance.now();
          const waitDeadlineAt = enqueueAt + waitDeadlineMs;
          const revalidateDeadlineAt = occupiedAt + reconciliationRevalidateBudgetMs();
          const hardRevalidateDeadlineAt = deadlineAt - RECONCILIATION_CLEANUP_RESERVE_MS;
          const effectiveRevalidateDeadline = Math.min(
            waitDeadlineAt,
            revalidateDeadlineAt,
            hardRevalidateDeadlineAt
          );
          let raced: { kind: "result"; outcome: RevalidateOutcome } | { kind: "timeout" };
          try {
            raced = await boundedRevalidate(
              input.revalidate,
              effectiveRevalidateDeadline - performance.now()
            );
          } catch {
            throw new ReconciliationControlError(
              503,
              "AUTH_STATE_UNAVAILABLE",
              "认证状态暂不可用，请稍后重试或联系部署人员"
            );
          }
          if (raced.kind === "timeout") {
            if (
              hardRevalidateDeadlineAt <= waitDeadlineAt &&
              hardRevalidateDeadlineAt <= revalidateDeadlineAt
            ) {
              throwExecutionTimeout();
            }
            if (waitDeadlineAt <= revalidateDeadlineAt) {
              terminal.lock({ kind: "capacity" });
              throw new WorkloadCapacityBusyError();
            }
            throw new ReconciliationControlError(
              503,
              "AUTH_STATE_UNAVAILABLE",
              "认证状态暂不可用，请稍后重试或联系部署人员"
            );
          }
          const revalidated = raced.outcome;
          handleAbort();
          if (deadlineAt - performance.now() <= 0) {
            throwExecutionTimeout();
          }
          if (!revalidated.ok) {
            recordAuthFailure(revalidated);
            throw authControlError(revalidated);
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
                  recordAuthFailure(next);
                  jobController.abort("auth");
                }
              } catch {
                // 认证状态不可读不得静默忽略：按 503 AUTH_STATE_UNAVAILABLE 失败关闭。
                recordAuthFailure({
                  ok: false,
                  status: 503,
                  code: "AUTH_STATE_UNAVAILABLE",
                  message: "认证状态暂不可用，请稍后重试或联系部署人员"
                });
                jobController.abort("auth");
              } finally {
                watcherBusy = false;
              }
            })();
          }, authRecheckIntervalMs());
          watcher.unref?.();

          // 1.5) 同一许可内打开上下文并追平投影（使用同一个硬截止，不重置总钟）。
          if (input.prepare) {
            if (deadlineAt - performance.now() <= 0) throwExecutionTimeout();
            let prepared: ReconciliationPreparedPageJob;
            try {
              prepared = await input.prepare({
                signal: jobController.signal,
                remainingMs: () => Math.max(1, deadlineAt - performance.now()),
                remainingWorkMs: () =>
                  Math.max(
                    1,
                    deadlineAt - RECONCILIATION_CLEANUP_RESERVE_MS - performance.now()
                  ),
                deadlineAt
              });
            } catch (error) {
              if (
                terminal.get()?.kind === "draining" ||
                jobController.signal.reason === "draining"
              ) {
                throw drainingError();
              }
              const latched = effectiveAuthFailure();
              if (latched) throw authControlError(latched);
              handleAbort();
              throw error;
            }
            job = prepared.job;
            database = prepared.database;
            expectedDbGeneration = prepared.expectedDbGeneration ?? input.expectedDbGeneration;
            handleAbort();
            if (deadlineAt - performance.now() <= 0) {
              throwExecutionTimeout();
            }
          }
          if (!job || !database) {
            throw new ReconciliationWorkerReadError("对账任务缺少数据库或任务定义");
          }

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
          const dbPath = isFileAuditDb(database);
          if (dbPath) {
            handle = spawnReconciliationReadWorker({
              dbPath,
              job,
              timeoutMs: remainingMs,
              maxOldGenerationSizeMb: admission.profile.workerMaxHeapMb,
              signal: jobController.signal,
              expectedDbGeneration
            });
          } else {
            handle = runInMemoryTransport(database, job);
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

        if (
          terminal.get()?.kind === "draining" ||
          jobController.signal.reason === "draining"
        ) {
          throw drainingError();
        }
        const failedAuth = effectiveAuthFailure();
        if (failedAuth) throw authControlError(failedAuth);
        // 隔离判定按本任务 jobId 进行，不误伤无关已成功任务。
        if (handle && isReconciliationIsolated(handle.jobId)) {
          if (primaryError) throw primaryError;
          throw new ReconciliationControlError(503, "RECONCILIATION_RESOURCE_LIMIT", "对账任务停工未确认，槽位已隔离", {
            detail: { reason: "isolated" }
          });
        }
        if (primaryError) throw primaryError;
        if (!outcome) throw new ReconciliationWorkerReadError("对账 Worker 未返回结果");
        if (deadlineAt - performance.now() <= 0) throwExecutionTimeout();
        // 交付前最后一次权威复核（同一同步交付点之前），沿用同一硬截止。
        let finalRaced: { kind: "result"; outcome: RevalidateOutcome } | { kind: "timeout" };
        try {
          finalRaced = await boundedRevalidate(
            input.revalidate,
            deadlineAt - performance.now()
          );
        } catch {
          recordAuthFailure({
            ok: false,
            status: 503,
            code: "AUTH_STATE_UNAVAILABLE",
            message: "认证状态暂不可用，请稍后重试或联系部署人员"
          });
          throw authControlError(effectiveAuthFailure()!);
        }
        if (finalRaced.kind === "timeout") {
          terminal.lock({ kind: "timeout" });
          throw new ReconciliationExecutionTimeoutError();
        }
        const finalAuth = finalRaced.outcome;
        if (authState.authInvalidLatched) throw authControlError(authState.authInvalidLatched);
        if (!finalAuth.ok) {
          recordAuthFailure(finalAuth);
          throw authControlError(finalAuth);
        }
        // 复核窗口内观察到的失效/不可读仍须阻止交付（防止时钟回拨或迟到事件复活）。
        const postFinalFailure = effectiveAuthFailure();
        if (postFinalFailure) throw authControlError(postFinalFailure);
        if (
          terminal.get()?.kind === "draining" ||
          jobController.signal.reason === "draining"
        ) {
          throw drainingError();
        }
        return outcome;
      }
    });
  } catch (error) {
    throw mapReconciliationError(error, jobController.signal, terminal);
  } finally {
    activeJobTasks.delete(activeTask);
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
  const terminal = new TerminalCauseLock();
  const activeTask: ActiveJobTask = {
    controller,
    lockDraining: () => {
      terminal.lock({ kind: "draining" });
    }
  };
  activeJobTasks.add(activeTask);
  const forwardAbort = () => controller.abort(input.signal?.reason ?? "aborted");
  if (input.signal?.aborted) forwardAbort();
  else input.signal?.addEventListener("abort", forwardAbort, { once: true });
  try {
    return await submitHeavyWork({
      class: "audit_export",
      identity: input.identity,
      deadlineMs: HEAVY_WAIT_DEADLINE_MS,
      signal: input.signal,
      onTerminalError: (error) => {
        if (error instanceof WorkloadCapacityBusyError) {
          terminal.lock({ kind: "capacity" });
        }
      },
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
    throw mapReconciliationError(error, controller.signal, terminal);
  } finally {
    activeJobTasks.delete(activeTask);
    input.signal?.removeEventListener("abort", forwardAbort);
  }
}
