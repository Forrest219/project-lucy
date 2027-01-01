/**
 * REQ-0375 — 作者执行池（Spec v0.3「成本和隔离」冻结）。
 *
 * 约束：
 * - 每进程 2 个 worker 线程；队列上限 16，队列满立即 `ops_authoring_busy`。
 * - worker 资源上限 maxOldGenerationSizeMb=128 / maxYoungGenerationSizeMb=32。
 * - prepare：排队 ≤2,000 ms、单次执行 ≤5,000 ms、总预算 ≤8,000 ms。
 *   直接预览（`input.preview === true`）：作者步骤 ≤3,000 ms，不占用也不延长上游 120 s 硬截止。
 * - 超时/取消：主动终止 worker，终止在 1,000 ms 内未收敛也强制替换槽位；队列位与每请求独占
 *   临时目录立即释放。AbortSignal 在入队前与派发前检查，取消后不产出受限结果。
 * - worker 不阻塞主事件循环；空闲时 unref，执行时 ref；定时器全部 unref，避免拖住进程退出。
 * - 开发（tsx）、vitest 与真实镜像统一从 TypeScript 源加载（worker 内注册 tsx）。
 * - 运行时异常一律抛出 `Error` 且 `.code` 为稳定错误码（message 同码）。
 */

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { executeAuthoring } from "./authoring-engine.js";
import {
  AuthoringBudget,
  resolveAuthoringTimeouts,
  type AuthoringBudgetPhase
} from "./authoring-budget.js";

export type AuthorInput = Parameters<typeof executeAuthoring>[0];
export type AuthorResult = ReturnType<typeof executeAuthoring>;

export const AUTHORING_POOL_SIZE = 2;
export const AUTHORING_POOL_QUEUE_LIMIT = 16;
export const AUTHORING_WORKER_MAX_OLD_GENERATION_MB = 128;
export const AUTHORING_WORKER_MAX_YOUNG_GENERATION_MB = 32;
export {
  AUTHORING_PREPARE_QUEUE_TIMEOUT_MS,
  AUTHORING_PREPARE_EXEC_TIMEOUT_MS,
  AUTHORING_PREPARE_TOTAL_BUDGET_MS,
  AUTHORING_PREVIEW_TIMEOUT_MS
} from "./authoring-budget.js";
export const AUTHORING_WORKER_TERMINATE_GRACE_MS = 1_000;
export const AUTHORING_WORKER_IDLE_TTL_MS = 30_000;

export const AUTHORING_ERROR_CODES = {
  unavailable: "ops_authoring_unavailable",
  timeout: "ops_authoring_timeout",
  busy: "ops_authoring_busy",
  auditUnavailable: "ops_authoring_audit_unavailable"
} as const;

export interface AuthoringError extends Error {
  code: string;
  retryable: boolean;
  detail?: string;
}

const RETRYABLE_CODES = new Set<string>([
  AUTHORING_ERROR_CODES.timeout,
  AUTHORING_ERROR_CODES.busy,
  AUTHORING_ERROR_CODES.auditUnavailable
]);

export function authoringError(code: string, detail?: string): AuthoringError {
  const error = new Error(code) as AuthoringError;
  error.name = "AuthoringError";
  error.code = code;
  error.retryable = RETRYABLE_CODES.has(code);
  if (detail !== undefined) error.detail = detail;
  return error;
}

function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

interface TimeoutConfig {
  queueMs: number;
  execMs: number;
  totalMs: number;
  terminateGraceMs: number;
  idleTtlMs: number;
}

function resolveTimeouts(preview: boolean): TimeoutConfig {
  const { queueMs, execMs, totalMs } = resolveAuthoringTimeouts(preview);
  const terminateGraceMs = positiveIntEnv(
    "LUCY_AUTHORING_TERMINATE_GRACE_MS",
    AUTHORING_WORKER_TERMINATE_GRACE_MS
  );
  const idleTtlMs = positiveIntEnv("LUCY_AUTHORING_IDLE_TTL_MS", AUTHORING_WORKER_IDLE_TTL_MS);
  return { queueMs, execMs, totalMs, terminateGraceMs, idleTtlMs };
}

/** 测试接缝：指向 fixture 引擎；生产始终为 null（worker 默认加载 ./authoring-engine.ts）。 */
let engineModuleOverride: string | null = null;

export function setAuthoringEngineModuleForTests(moduleUrl: string | null): void {
  engineModuleOverride = moduleUrl;
}

type WorkerMessage = {
  type?: string;
  id?: number;
  ok?: boolean;
  result?: unknown;
  error?: unknown;
};

type WorkerListeners = {
  message: (message: WorkerMessage) => void;
  error: (error: Error) => void;
  exit: (code: number) => void;
};

type Slot = {
  worker: Worker | null;
  listeners: WorkerListeners | null;
  busy: boolean;
  retiring: boolean;
  job: PendingJob | null;
  idleTimer?: NodeJS.Timeout;
  retireTimer?: NodeJS.Timeout;
};

type JobState = "queued" | "running" | "settled";

type PendingJob = {
  id: number;
  input: AuthorInput;
  signal?: AbortSignal;
  budget: AuthoringBudget;
  phase?: AuthoringBudgetPhase;
  state: JobState;
  slot?: Slot;
  tmpDir?: string;
  queueTimer?: NodeJS.Timeout;
  execTimer?: NodeJS.Timeout;
  totalTimer?: NodeJS.Timeout;
  abortListener?: () => void;
  resolve: (result: AuthorResult) => void;
  reject: (error: Error) => void;
};

let slots: Slot[] = [];
let queue: PendingJob[] = [];
let nextJobId = 1;

function getSlots(): Slot[] {
  if (slots.length === 0) {
    slots = Array.from({ length: AUTHORING_POOL_SIZE }, () => ({
      worker: null,
      listeners: null,
      busy: false,
      retiring: false,
      job: null
    }));
  }
  return slots;
}



function normalizeErrorCode(value: unknown): string {
  if (typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(value)) return value;
  if (value && typeof value === "object") {
    const nested = (value as { code?: unknown }).code;
    if (typeof nested === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(nested)) return nested;
  }
  return AUTHORING_ERROR_CODES.unavailable;
}

function messageErrorCode(message: WorkerMessage): string {
  return normalizeErrorCode(message.error);
}

function terminateQuietly(worker: Worker | null): Promise<void> {
  if (!worker || typeof worker.terminate !== "function") return Promise.resolve();
  try {
    const result = worker.terminate() as unknown;
    if (result && typeof (result as Promise<unknown>).then === "function") {
      return Promise.resolve(result).then(
        () => undefined,
        () => undefined
      );
    }
  } catch {
    /* already gone */
  }
  return Promise.resolve();
}

function clearSlotIdleTimer(slot: Slot): void {
  if (slot.idleTimer) {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = undefined;
  }
}

function clearJobTimers(job: PendingJob): void {
  if (job.queueTimer) {
    clearTimeout(job.queueTimer);
    job.queueTimer = undefined;
  }
  if (job.execTimer) {
    clearTimeout(job.execTimer);
    job.execTimer = undefined;
  }
  if (job.totalTimer) {
    clearTimeout(job.totalTimer);
    job.totalTimer = undefined;
  }
}

/** 结算作业当前计时阶段（排队或执行），累计进所属请求预算。 */
function settleJobPhase(job: PendingJob): void {
  if (job.phase) {
    job.budget.endPhase(job.phase);
    job.phase = undefined;
  }
}

function detachAbort(job: PendingJob): void {
  if (job.signal && job.abortListener) {
    try {
      job.signal.removeEventListener("abort", job.abortListener);
    } catch {
      /* ignore */
    }
  }
  job.abortListener = undefined;
}

async function cleanupTempDir(dir: string | undefined): Promise<void> {
  if (!dir) return;
  try {
    await rm(dir, { recursive: true, force: true });
  } catch {
    /* best effort; dir is under os.tmpdir() */
  }
}

function detachWorker(slot: Slot, worker: Worker): void {
  const listeners = slot.listeners;
  slot.listeners = null;
  if (!listeners) return;
  try {
    worker.off("message", listeners.message);
    worker.off("error", listeners.error);
    worker.off("exit", listeners.exit);
  } catch {
    /* ignore */
  }
}

function scheduleIdle(slot: Slot): void {
  clearSlotIdleTimer(slot);
  if (!slot.worker || slot.busy || slot.retiring) return;
  const ttl = positiveIntEnv("LUCY_AUTHORING_IDLE_TTL_MS", AUTHORING_WORKER_IDLE_TTL_MS);
  slot.idleTimer = setTimeout(() => {
    slot.idleTimer = undefined;
    if (slot.busy || slot.retiring || !slot.worker) return;
    const worker = slot.worker;
    detachWorker(slot, worker);
    slot.worker = null;
    void terminateQuietly(worker);
  }, ttl);
  slot.idleTimer.unref?.();
}

function retireWorker(slot: Slot): void {
  const worker = slot.worker;
  slot.worker = null;
  slot.busy = false;
  slot.job = null;
  clearSlotIdleTimer(slot);
  if (!worker) {
    dispatchNext();
    return;
  }
  detachWorker(slot, worker);
  if (slot.retireTimer) clearTimeout(slot.retireTimer);
  slot.retiring = true;
  let restored = false;
  const restore = (): void => {
    if (restored) return;
    restored = true;
    if (slot.retireTimer) {
      clearTimeout(slot.retireTimer);
      slot.retireTimer = undefined;
    }
    slot.retiring = false;
    dispatchNext();
  };
  const grace = positiveIntEnv("LUCY_AUTHORING_TERMINATE_GRACE_MS", AUTHORING_WORKER_TERMINATE_GRACE_MS);
  slot.retireTimer = setTimeout(restore, grace);
  slot.retireTimer.unref?.();
  void terminateQuietly(worker).then(restore);
}

function createWorkerForSlot(slot: Slot): Worker | null {
  if (slot.worker) return slot.worker;
  let worker: Worker;
  try {
    worker = new Worker(new URL("./authoring-worker.ts", import.meta.url), {
      execArgv: [],
      resourceLimits: {
        maxOldGenerationSizeMb: AUTHORING_WORKER_MAX_OLD_GENERATION_MB,
        maxYoungGenerationSizeMb: AUTHORING_WORKER_MAX_YOUNG_GENERATION_MB
      },
      workerData: { engineModule: engineModuleOverride }
    });
  } catch {
    return null;
  }
  const listeners: WorkerListeners = {
    message: (message) => onWorkerMessage(slot, worker, message),
    error: (error) => onWorkerFailure(slot, worker, error instanceof Error ? error.message : String(error)),
    exit: (code) => onWorkerExit(slot, worker, code)
  };
  slot.worker = worker;
  slot.listeners = listeners;
  slot.retiring = false;
  worker.on("message", listeners.message);
  worker.on("error", listeners.error);
  worker.on("exit", listeners.exit);
  worker.unref?.();
  return worker;
}

function onWorkerMessage(slot: Slot, worker: Worker, rawMessage: unknown): void {
  if (slot.worker !== worker) return;
  const message = (rawMessage && typeof rawMessage === "object" ? rawMessage : {}) as WorkerMessage;
  if (message.type === "ready") return;
  if (message.type === "fatal" || message.type === "error") {
    const code = messageErrorCode(message);
    const job = slot.job;
    if (job) {
      failJob(job, authoringError(code), { retireWorker: true });
    } else {
      retireWorker(slot);
    }
    return;
  }
  const job = slot.job;
  if (!job) return;
  if (message.id !== undefined && message.id !== job.id) return;
  if (message.ok === true || (message.ok === undefined && "result" in message)) {
    succeedJob(job, message.result as AuthorResult);
    return;
  }
  const code = messageErrorCode(message);
  failJob(job, authoringError(code), { retireWorker: false });
}

function onWorkerFailure(slot: Slot, worker: Worker, detail: string): void {
  if (slot.worker !== worker) return;
  detachWorker(slot, worker);
  slot.worker = null;
  clearSlotIdleTimer(slot);
  void terminateQuietly(worker);
  const job = slot.job;
  if (job) {
    failJob(job, authoringError(AUTHORING_ERROR_CODES.unavailable, detail), { retireWorker: false });
  } else {
    dispatchNext();
  }
}

function onWorkerExit(slot: Slot, worker: Worker, _code: number): void {
  if (slot.worker !== worker) return;
  detachWorker(slot, worker);
  slot.worker = null;
  clearSlotIdleTimer(slot);
  const job = slot.job;
  if (job) {
    failJob(job, authoringError(AUTHORING_ERROR_CODES.unavailable), { retireWorker: false });
  } else {
    dispatchNext();
  }
}

function succeedJob(job: PendingJob, result: AuthorResult): void {
  if (job.state === "settled") return;
  if (job.budget.exceeded() || job.budget.isHalted()) {
    job.budget.halt();
    failJob(job, authoringError(AUTHORING_ERROR_CODES.timeout), { retireWorker: true });
    return;
  }
  job.state = "settled";
  settleJobPhase(job);
  clearJobTimers(job);
  detachAbort(job);
  const slot = job.slot;
  job.slot = undefined;
  if (slot && slot.job === job) {
    slot.job = null;
    slot.busy = false;
    if (slot.worker) {
      slot.worker.unref?.();
    }
    if (queue.length > 0) {
      dispatchNext();
    }
    if (!slot.busy) scheduleIdle(slot);
  }
  const dir = job.tmpDir;
  job.tmpDir = undefined;
  void cleanupTempDir(dir).then(() => job.resolve(result));
}

function failJob(
  job: PendingJob,
  error: AuthoringError,
  options: { retireWorker: boolean }
): void {
  if (job.state === "settled") return;
  job.state = "settled";
  settleJobPhase(job);
  clearJobTimers(job);
  detachAbort(job);
  const queuedIndex = queue.indexOf(job);
  if (queuedIndex >= 0) queue.splice(queuedIndex, 1);
  const slot = job.slot;
  job.slot = undefined;
  if (slot && slot.job === job) {
    slot.job = null;
    slot.busy = false;
    if (options.retireWorker && slot.worker) {
      retireWorker(slot);
    } else {
      if (slot.worker) slot.worker.unref?.();
      if (queue.length > 0) dispatchNext();
      if (!slot.busy) scheduleIdle(slot);
    }
  }
  const dir = job.tmpDir;
  job.tmpDir = undefined;
  void cleanupTempDir(dir).then(() => job.reject(error));
}

function startJob(slot: Slot, job: PendingJob): void {
  if (job.state !== "queued") return;
  if (job.queueTimer) {
    clearTimeout(job.queueTimer);
    job.queueTimer = undefined;
  }
  const wasQueued = job.phase?.stage === "queue";
  if (job.phase) {
    job.budget.endPhase(job.phase);
    job.phase = undefined;
  }
  // 派发前检查：排队/执行阶段或总预算耗尽后不得派发；每次派发取剩余阶段与总预算的较小者。
  const execBudget = job.budget.dispatchBudgetMs();
  const gateOpen = wasQueued
    ? job.budget.exceeded() === null && !job.budget.isHalted()
    : job.budget.canDispatch();
  if (!gateOpen || execBudget <= 0) {
    job.budget.halt();
    failJob(job, authoringError(AUTHORING_ERROR_CODES.timeout), { retireWorker: false });
    return;
  }
  job.state = "running";
  job.slot = slot;
  slot.busy = true;
  slot.job = job;
  clearSlotIdleTimer(slot);
  job.phase = job.budget.beginExec();
  job.execTimer = setTimeout(() => {
    job.budget.halt();
    failJob(job, authoringError(AUTHORING_ERROR_CODES.timeout), { retireWorker: true });
  }, execBudget);
  job.execTimer.unref?.();

  let worker: Worker | null;
  try {
    worker = createWorkerForSlot(slot);
  } catch {
    worker = null;
  }
  if (!worker) {
    failJob(job, authoringError(AUTHORING_ERROR_CODES.unavailable), { retireWorker: false });
    return;
  }
  worker.ref?.();

  void (async () => {
    let tmpDir: string;
    try {
      tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-authoring-"));
    } catch {
      failJob(job, authoringError(AUTHORING_ERROR_CODES.unavailable), { retireWorker: false });
      return;
    }
    if (job.state !== "running" || slot.worker !== worker) {
      await cleanupTempDir(tmpDir);
      return;
    }
    job.tmpDir = tmpDir;
    try {
      worker.postMessage({ id: job.id, input: job.input, tmpDir });
    } catch {
      failJob(job, authoringError(AUTHORING_ERROR_CODES.unavailable), { retireWorker: true });
    }
  })();
}

function dispatchNext(): void {
  while (queue.length > 0) {
    const slot = getSlots().find((candidate) => !candidate.busy && !candidate.retiring);
    if (!slot) return;
    const next = queue.shift()!;
    if (next.state !== "queued") continue;
    startJob(slot, next);
  }
}

/**
 * 在作者执行池中运行一次确定性作者步骤。
 *
 * 异常统一为 `Error` 且 `.code` 属于 Spec 冻结的稳定错误码集合（引擎显式抛出的 code 原样透传）。
 */
export async function runAuthor(
  input: AuthorInput,
  signal?: AbortSignal,
  sharedBudget?: AuthoringBudget
): Promise<AuthorResult> {
  if (signal?.aborted) {
    throw authoringError(AUTHORING_ERROR_CODES.timeout);
  }
  if (!input || typeof input !== "object") {
    throw authoringError(AUTHORING_ERROR_CODES.unavailable);
  }
  const preview = input.preview === true;
  const timeouts = resolveTimeouts(preview);
  // 直接预览始终使用独立预算（≤3,000 ms），不复用也不挤占准备请求的累计预算。
  const budget = sharedBudget && !preview ? sharedBudget : new AuthoringBudget(timeouts);
  if (budget.exceeded() !== null || !budget.canDispatch()) {
    throw authoringError(AUTHORING_ERROR_CODES.timeout);
  }

  const hasFreeSlot = (): boolean =>
    getSlots().some((slot) => !slot.busy && !slot.retiring);
  if (!hasFreeSlot() && queue.length >= AUTHORING_POOL_QUEUE_LIMIT) {
    throw authoringError(AUTHORING_ERROR_CODES.busy);
  }

  let resolveJob!: (result: AuthorResult) => void;
  let rejectJob!: (error: Error) => void;
  const promise = new Promise<AuthorResult>((resolve, reject) => {
    resolveJob = resolve;
    rejectJob = reject;
  });
  const job: PendingJob = {
    id: nextJobId++,
    input,
    signal,
    budget,
    state: "queued",
    resolve: resolveJob,
    reject: rejectJob
  };

  // 总预算按请求单调时钟计算；共用预算时同一截止时刻随实际耗时自然收紧。
  job.totalTimer = setTimeout(() => {
    budget.halt();
    failJob(job, authoringError(AUTHORING_ERROR_CODES.timeout), { retireWorker: true });
  }, budget.remainingTotalMs());
  job.totalTimer.unref?.();

  if (signal) {
    const onAbort = (): void => {
      budget.halt();
      failJob(job, authoringError(AUTHORING_ERROR_CODES.timeout), { retireWorker: true });
    };
    job.abortListener = onAbort;
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  }
  if (job.state === "settled") return promise;

  const slot = getSlots().find((candidate) => !candidate.busy && !candidate.retiring);
  if (slot) {
    startJob(slot, job);
  } else if (queue.length >= AUTHORING_POOL_QUEUE_LIMIT) {
    failJob(job, authoringError(AUTHORING_ERROR_CODES.busy), { retireWorker: false });
  } else {
    queue.push(job);
    job.phase = budget.beginQueue();
    const queueBudget = budget.queueBudgetMs();
    if (queueBudget <= 0) {
      budget.halt();
      failJob(job, authoringError(AUTHORING_ERROR_CODES.timeout), { retireWorker: false });
    } else {
      job.queueTimer = setTimeout(() => {
        budget.halt();
        failJob(job, authoringError(AUTHORING_ERROR_CODES.timeout), { retireWorker: false });
      }, queueBudget);
      job.queueTimer.unref?.();
    }
  }
  return promise;
}

/** 测试用：终止全部 worker、拒绝未完成请求并清空池状态。 */
export async function resetAuthoringPoolForTests(): Promise<void> {
  const pendingJobs: PendingJob[] = [];
  for (const job of queue) pendingJobs.push(job);
  queue = [];
  for (const slot of slots) {
    if (slot.job) pendingJobs.push(slot.job);
    clearSlotIdleTimer(slot);
    if (slot.retireTimer) {
      clearTimeout(slot.retireTimer);
      slot.retireTimer = undefined;
    }
    const worker = slot.worker;
    slot.worker = null;
    slot.busy = false;
    slot.retiring = false;
    slot.job = null;
    if (worker) {
      detachWorker(slot, worker);
      await terminateQuietly(worker);
    }
  }
  slots = [];
  for (const job of pendingJobs) {
    if (job.state === "settled") continue;
    job.state = "settled";
    settleJobPhase(job);
    clearJobTimers(job);
    detachAbort(job);
    const dir = job.tmpDir;
    job.tmpDir = undefined;
    await cleanupTempDir(dir);
    job.reject(authoringError(AUTHORING_ERROR_CODES.unavailable));
  }
  engineModuleOverride = null;
}
