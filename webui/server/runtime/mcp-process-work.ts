import { AsyncLocalStorage } from "node:async_hooks";
import type { ClientRequest, ServerResponse } from "node:http";
import { getProcessLifecyclePhase, registerDrainingSyncListener, tryAdmitBusinessWork } from "./process-drain.js";
import { offResponseCleanup, onResponseCleanup } from "../proxy/response-cleanup.js";
import { computeRetryAfterMs } from "./unavailable-retry-after.js";

export const EXECUTION_RUNTIME_RELOADING = "EXECUTION_RUNTIME_RELOADING";
export const EXECUTION_RUNTIME_RELOADING_MESSAGE = "执行层正在重载，请在重载完成后重试。系统不会自动重试本次请求。";

export class McpReloadInProgressError extends Error {
  readonly code = EXECUTION_RUNTIME_RELOADING;
  readonly statusCode = 503;
  readonly requestId = reloadWindow?.requestId;
  readonly deadlineAt = reloadWindow?.deadlineAt;
  readonly deadlineMonoMs = reloadWindow?.deadlineMonoMs;
  readonly rejectedAt = Date.now();
  constructor() { super(EXECUTION_RUNTIME_RELOADING_MESSAGE); }
}

/** MCP-only work: the HTTP request that owns a reload must never wait for itself. */
const rpcSettles = new Set<Promise<void>>();
type ReloadWindow = { requestId: string; deadlineAt: number; deadlineMonoMs: number; acquiredAt: string };
type ReloadWindowWithGeneration = ReloadWindow & { generation: number };
export type ReloadAdmissionOutcome = "ready" | "timeout" | "aborted" | "reload_failed" | "draining";
let reloadWindow: ReloadWindow | null = null;
let reloadWindowWithGeneration: ReloadWindowWithGeneration | null = null;
let reloadGenerationCounter = 0;
// A shared-index switch spans STOP, alignment and (when needed) a nested
// execution reload. It owns no RPC ticket. Never put its waiters in rpcSettles.
let indexSwitch: { started: number; queued: number } | undefined;
// Two serial barriers took up to 36s together on the 2-CPU fixture. The
// ordinary reload contract and explicit operator limit take precedence.
const INDEX_SWITCH_HOLD_MS = 40_000;

function instanceIsStopping(): boolean {
  return ["DRAINING", "STOPPING", "STOPPED"].includes(getProcessLifecyclePhase());
}

export function currentMcpReloadWindow(): ReloadWindow | null {
  return reloadWindow ? { ...reloadWindow } : null;
}

export function mcpRpcInFlightCount(): number { return rpcSettles.size; }

export function mcpReloadAdmissionError(): McpReloadInProgressError | null {
  return (reloadWindow || indexSwitch) && !instanceIsStopping() ? new McpReloadInProgressError() : null;
}

export const RELOAD_HOLD_TIMEOUT_DEFAULT_MS = 4_000;
export const RELOAD_HOLD_TIMEOUT_MIN_MS = 1_000;
export const RELOAD_HOLD_TIMEOUT_MAX_MS = 10_000;
export const RELOAD_HOLD_MAX_QUEUE_DEFAULT = 256;
export const RELOAD_INFLIGHT_GRACE_DEFAULT_MS = 5_000;

function readIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

export function reloadHoldTimeoutMs(): number {
  return readIntEnv("LUCY_RELOAD_HOLD_TIMEOUT_MS", RELOAD_HOLD_TIMEOUT_DEFAULT_MS, RELOAD_HOLD_TIMEOUT_MIN_MS, RELOAD_HOLD_TIMEOUT_MAX_MS);
}

export function reloadHoldMaxQueue(): number {
  return readIntEnv("LUCY_RELOAD_HOLD_MAX_QUEUE", RELOAD_HOLD_MAX_QUEUE_DEFAULT, 1, 100_000);
}

export function reloadInflightGraceMs(): number {
  return readIntEnv("LUCY_RELOAD_INFLIGHT_GRACE_MS", RELOAD_INFLIGHT_GRACE_DEFAULT_MS, 0, 30_000);
}

// Keep listeners off rpcSettles: the reload itself waits for that set to drain.
const waitingAdmissions = new Map<number, (outcome: ReloadAdmissionOutcome) => void>();
// Avoid a burst of identical cold reads after a switch. Only the backlog
// is paced. Ongoing traffic and ordinary reloads keep their existing limits.
const RECOVERY_CONCURRENCY = 2;
let recovering = false;
const recoveringPosts = new Set<ServerResponse>();
let waitingAdmissionSeq = 0;
let bufferedRequestsReleased = 0;
let rejected503Count = 0;
const sseSubscriptions = new Map<ServerResponse, (() => void) | undefined>();

/**
 * The publish coordinator serializes shared-index writers. Pause new ingress
 * before STOP so a request will perform authentication and ACL lookup only
 * after the new generation is usable. An inner reload cannot reopen this gate.
 */
export function beginSharedIndexSwitch() {
  if (indexSwitch) throw new Error("Shared index switch already active");
  if (instanceIsStopping()) throw new Error("Shared index switch during shutdown");
  registerDrainingSyncListener(wakeAdmissionsOnProcessDrain);
  const mine = { started: performance.now(), queued: 0 };
  indexSwitch = mine;
  return {
    get queued() { return mine.queued; },
    async drain() {
      // Let requests already admitted finish their preflight on the old snapshot.
      // The durable field-exposure STOP/DRAIN still runs before every mutation.
      const end = performance.now() + reloadInflightGraceMs();
      while (rpcSettles.size && performance.now() < end) {
        if (instanceIsStopping()) throw new Error("Shared index switch interrupted");
        await new Promise<void>(resolve => setTimeout(resolve, 20));
      }
    },
    finish(outcome: "ready" | "failed") {
      if (indexSwitch !== mine) return;
      indexSwitch = undefined;
      recovering = outcome === "ready" && waitingAdmissions.size > 0;
      releaseWaitingAdmissions(outcome === "ready" ? "ready" : "reload_failed");
      console.info("[lucy-switch]", JSON.stringify({
        outcome, queued: mine.queued, elapsedMs: Math.round(performance.now() - mine.started)
      }));
    }
  };
}

/** One queue, one timeout per request even when the two gates overlap. */
export function waitForReloadAdmission(res: ServerResponse): Promise<ReloadAdmissionOutcome> | undefined {
  if ((!reloadWindow && !indexSwitch && !recovering) || instanceIsStopping() || res.destroyed || res.writableEnded) return undefined;
  if (waitingAdmissions.size >= reloadHoldMaxQueue()) {
    return indexSwitch || recovering ? Promise.resolve("reload_failed") : undefined;
  }
  const configured = process.env.LUCY_RELOAD_HOLD_TIMEOUT_MS?.trim();
  const budget = (indexSwitch || recovering) && !configured ? INDEX_SWITCH_HOLD_MS : reloadHoldTimeoutMs();
  const ms = reloadWindow ? Math.min(budget, reloadWindow.deadlineAt - Date.now()) : budget;
  if (ms <= 0) return indexSwitch || recovering ? Promise.resolve("reload_failed") : undefined;
  if (indexSwitch) indexSwitch.queued++;
  return new Promise<ReloadAdmissionOutcome>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = performance.now() + ms;
    const entryId = ++waitingAdmissionSeq;
    let settled = false;
    const finish = (outcome: ReloadAdmissionOutcome): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      offResponseCleanup(res, onCleanup);
      waitingAdmissions.delete(entryId);
      if (outcome === "ready" && performance.now() >= deadline) outcome = "timeout";
      if (outcome === "ready") {
        bufferedRequestsReleased += 1;
        // A GET subscription may stay open indefinitely. Only POSTs use slots.
        if (recovering && res.req?.method === "POST") {
          recoveringPosts.add(res);
          onResponseCleanup(res, () => {
            if (recoveringPosts.delete(res) && recovering) queueMicrotask(resumeBacklog);
          });
        }
      }
      if (!waitingAdmissions.size) recovering = false;
      resolve(outcome);
    };
    const onCleanup = (): void => finish("aborted");
    timer = setTimeout(() => finish("timeout"), ms);
    waitingAdmissions.set(entryId, finish);
    onResponseCleanup(res, onCleanup);
  });
}

/** Backwards-compatible name used by existing call sites/tests. */
export function waitForTableReload(res: ServerResponse): Promise<ReloadAdmissionOutcome> | undefined {
  return waitForReloadAdmission(res);
}

function resumeBacklog(): void {
  if (!recovering || indexSwitch || reloadWindow || instanceIsStopping()) return;
  while (waitingAdmissions.size > 0 && recoveringPosts.size < RECOVERY_CONCURRENCY) {
    // Map insertion order preserves FIFO. finish() removes the entry synchronously.
    const next = waitingAdmissions.values().next().value;
    if (!next) break;
    next("ready");
  }
}

function releaseWaitingAdmissions(outcome: "ready" | "reload_failed" | "draining"): void {
  if (outcome === "ready" && (indexSwitch || reloadWindow)) return;
  if (outcome === "ready" && recovering) return resumeBacklog();
  recovering = false;
  const entries = [...waitingAdmissions.values()];
  for (const entry of entries) entry(outcome);
}

const wakeAdmissionsOnProcessDrain = () => {
  releaseWaitingAdmissions("draining");
};

/**
 * Register an established GET /mcp SSE stream so a reload can send the
 * standard `lucy_runtime_reload` notice and end the stream gracefully instead
 * of letting the upstream reset cut it (`subscription_closed_before_finish`).
 */
export function registerReloadSseSubscription(res: ServerResponse, onNotify?: () => void): () => void {
  sseSubscriptions.set(res, onNotify);
  const unregister = (): void => {
    sseSubscriptions.delete(res);
    pendingReloadSseNotices.delete(res);
  };
  onResponseCleanup(res, unregister);
  return unregister;
}

type ReloadSseNoticeInput = {
  reason: string;
  retryAfterMs?: number;
  generation?: number;
};

/** Notices that could not be written because the SSE handshake had not
 * committed headers yet. Consumed once the handshake opens, even if the
 * reload window has already closed by then. */
const pendingReloadSseNotices = new Map<ServerResponse, ReloadSseNoticeInput>();
const notifiedReloadSse = new WeakSet<ServerResponse>();

function writeReloadSseNotice(
  res: ServerResponse,
  onNotify: (() => void) | undefined,
  input: ReloadSseNoticeInput
): boolean {
  if (res.destroyed || res.writableEnded) {
    sseSubscriptions.delete(res);
    pendingReloadSseNotices.delete(res);
    return false;
  }
  if (!res.headersSent) {
    pendingReloadSseNotices.set(res, input);
    return false;
  }
  if (notifiedReloadSse.has(res)) return false;
  notifiedReloadSse.add(res);
  pendingReloadSseNotices.delete(res);
  const retryAfterMs = Math.max(1, Math.round(input.retryAfterMs ?? 1_000));
  const payload = {
    reason: input.reason,
    retryAfterMs,
    ...(typeof input.generation === "number" ? { generation: input.generation } : {})
  };
  try {
    const frame = `event: lucy_runtime_reload\nretry: ${retryAfterMs}\ndata: ${JSON.stringify(payload)}\n\n`;
    res.write(frame, (error) => {
      if (error || res.destroyed) {
        sseSubscriptions.delete(res);
        pendingReloadSseNotices.delete(res);
        res.destroy();
        return;
      }
      onNotify?.();
      res.end();
    });
    return true;
  } catch {
    sseSubscriptions.delete(res);
    pendingReloadSseNotices.delete(res);
    return false;
  }
}

export function notifyReloadSseSubscriptions(input: ReloadSseNoticeInput): number {
  let scheduled = 0;
  for (const [res, onNotify] of [...sseSubscriptions.entries()]) {
    if (writeReloadSseNotice(res, onNotify, input)) scheduled += 1;
  }
  return scheduled;
}

/** Re-check one stream after its handshake: a reload may have started while
 * headers were not sent yet and the bulk notify could not write the frame. */
export function notifyReloadSseSubscription(res: ServerResponse, input: ReloadSseNoticeInput): boolean {
  if (!sseSubscriptions.has(res) || (reloadWindow && !reloadWindowWithGeneration)) return false;
  return writeReloadSseNotice(res, sseSubscriptions.get(res), input);
}

/** Flush a notice queued while the stream handshake was still pending. */
export function flushPendingReloadSseNotice(res: ServerResponse): boolean {
  if (!sseSubscriptions.has(res)) return false;
  const pending = pendingReloadSseNotices.get(res);
  if (!pending) return false;
  return writeReloadSseNotice(res, sseSubscriptions.get(res), pending);
}

export function noteReload503Rejection(): void {
  rejected503Count += 1;
}

export function getReloadAdmissionTelemetry(): {
  bufferedRequestsReleased: number;
  rejected503Count: number;
} {
  return {
    bufferedRequestsReleased,
    rejected503Count
  };
}

export function currentMcpReloadGeneration(): number {
  return reloadWindowWithGeneration?.generation ?? reloadGenerationCounter;
}

/** A reversible admission lease, owned by the EXISTING reload controller. */
export type McpReloadLease = ReturnType<typeof acquireMcpReloadWindow>;

export function acquireMcpReloadWindow(requestId: string, deadlineAt: number, enabledTables = false) {
  return acquireExecutionWindow(requestId, deadlineAt, enabledTables, false);
}

// A manual index switch already owns the admission barrier. Pin the same
// daemon against competing reloads without publishing an SSE drain notice
// or inventing a reload generation. Never pass this lease to a restarter.
export function acquireIndexReconfirmation(requestId: string, deadlineAt: number, generation: number) {
  if (!indexSwitch || generation !== reloadGenerationCounter) throw new Error("execution_window_changed");
  return acquireExecutionWindow(requestId, deadlineAt, false, true);
}

function acquireExecutionWindow(requestId: string, deadlineAt: number, enabledTables: boolean, reconfirm: boolean) {
  if (instanceIsStopping()) throw new Error("服务正在停止，不能重载执行层");
  if (reloadWindow) throw new McpReloadInProgressError();
  registerDrainingSyncListener(wakeAdmissionsOnProcessDrain);
  const deadlineMonoMs = performance.now() + Math.max(0, deadlineAt - Date.now());
  const mine: ReloadWindow = { requestId, deadlineAt, deadlineMonoMs, acquiredAt: new Date().toISOString() };
  const generation = reconfirm ? reloadGenerationCounter : ++reloadGenerationCounter;
  reloadWindow = mine;
  reloadWindowWithGeneration = reconfirm ? null : { ...mine, generation };
  console.info("[lucy-reload]", JSON.stringify({ event: "acquire", ...mine, generation, reconfirm, enabledTables, activeRpcCount: rpcSettles.size }));
  try {
    if (!reconfirm) notifyReloadSseSubscriptions({
      reason: EXECUTION_RUNTIME_RELOADING,
      retryAfterMs: computeRetryAfterMs(deadlineAt),
      generation
    });
  } catch {
    // SSE drain notification is best-effort and must not block the reload gate.
  }
  return {
    requestId,
    assertCanProceed() {
      if (instanceIsStopping()) throw new Error("服务正在停止，执行层重载已取消");
      if (Date.now() >= deadlineAt) throw new Error("执行层重载超过总截止");
      if (reloadWindow !== mine) throw new Error("执行层重载所有权已变化");
    },
    async waitForIdle(budgetMs = 20_000): Promise<boolean> {
      const end = Math.min(deadlineAt, Date.now() + budgetMs);
      while (rpcSettles.size > 0 && Date.now() < end) {
        if (instanceIsStopping()) throw new Error("服务正在停止，执行层重载已取消");
        await new Promise<void>((resolve) => setTimeout(resolve, Math.min(20, Math.max(1, end - Date.now()))));
      }
      return rpcSettles.size === 0;
    },
    release(outcome: "ok" | "failed" = "ok") {
      if (reloadWindow !== mine) return;
      console.info("[lucy-reload]", JSON.stringify({ event: "release", ...mine, generation, releasedAt: new Date().toISOString(), activeRpcCount: rpcSettles.size }));
      reloadWindow = null; // Never changes the irreversible whole-instance phase.
      reloadWindowWithGeneration = null;
      releaseWaitingAdmissions(outcome === "ok" ? "ready" : "reload_failed");
    }
  };
}

export function resetMcpReloadWorkForTests(): void {
  for (const entry of [...waitingAdmissions.values()]) entry("aborted");
  waitingAdmissions.clear();
  recoveringPosts.clear();
  recovering = false;
  sseSubscriptions.clear();
  pendingReloadSseNotices.clear();
  bufferedRequestsReleased = 0;
  rejected503Count = 0;
  indexSwitch = undefined;
  reloadGenerationCounter = 0;
  reloadWindowWithGeneration = null;
  reloadWindow = null;
  rpcSettles.clear();
}

export class McpReloadDeadlineError extends Error {
  constructor() { super("执行层重载超时（超过总截止）；请核对原请求的实际状态后重试"); }
}

export function remainingReloadMs(deadlineAt: number, cap = 60_000): number {
  const remaining = Math.min(cap, Math.floor(deadlineAt - Date.now()));
  if (remaining <= 0) throw new McpReloadDeadlineError();
  return remaining;
}

/** Bounds the CALLER only. The owner must keep its lease until pending really settles. */
export function awaitReloadDeadline<T>(pending: Promise<T>, deadlineAt: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new McpReloadDeadlineError()), Math.max(0, deadlineAt - Date.now()));
    pending.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

/** Real upstream handles belong to the accepted RPC, not the client socket. */
const activeWork = new AsyncLocalStorage<Set<Promise<void>>>();

/**
 * P1-82 — hooks that must run only once the accepted RPC has really settled: every tracked upstream
 * request closed and the (possibly asynchronous) response gate finished. Used to release execution
 * capacity on real completion instead of on the downstream socket close.
 */
const settleHooks = new WeakMap<Set<Promise<void>>, Array<(info: McpSettleInfo) => void>>();
/** Whether the RPC ever started a real upstream request (a pre-forward abort has nothing left running). */
const upstreamStartedWork = new WeakSet<Set<Promise<void>>>();

export type McpSettleInfo = { upstreamStarted: boolean };

/** Returns false outside an accepted RPC; the caller must then fall back to its own release path. */
export function onMcpWorkSettled(hook: (info: McpSettleInfo) => void): boolean {
  const work = activeWork.getStore();
  if (!work) return false;
  const hooks = settleHooks.get(work) ?? [];
  hooks.push(hook);
  settleHooks.set(work, hooks);
  return true;
}

/** Actual async response-commit work, independent of response finish/close. */
export function trackMcpResponseCommit(settled: Promise<void>): void {
  const work = activeWork.getStore();
  if (!work) return;
  work.add(settled);
  void settled.then(() => work.delete(settled));
}

export function trackMcpUpstreamWork(request: ClientRequest): void {
  const work = activeWork.getStore();
  if (!work) return; // An idle GET/SSE is not a business RPC.
  upstreamStartedWork.add(work);
  const closed = new Promise<void>((resolve) => request.once("close", resolve));
  work.add(closed);
  void closed.then(() => work.delete(closed));
}

/** Call synchronously before admission's first await. */
export function admitMcpProcessWork(res: ServerResponse) {
  const reloadError = mcpReloadAdmissionError();
  if (reloadError) return { ok: false as const, error: reloadError };
  const admitted = tryAdmitBusinessWork();
  if (!admitted.ok) return admitted;
  const work = new Set<Promise<void>>();
  let finish!: () => void;
  const settled = new Promise<void>((resolve) => { finish = resolve; });
  rpcSettles.add(settled);
  admitted.ticket.registerSettle(() => settled);
  const responseSettled = new Promise<void>((resolve) => {
    const done = () => {
      res.off("finish", done);
      res.off("close", done);
      resolve();
    };
    res.once("finish", done);
    res.once("close", done);
  });
  return {
    ok: true as const,
    run: async (handler: () => Promise<void>) => {
      try {
        await activeWork.run(work, handler);
      } finally {
        // A post-start exception / client close cannot retire accepted upstream work.
        while (work.size > 0) await Promise.all([...work]);
        await responseSettled; // Includes the asynchronous durable response gate.
        const info: McpSettleInfo = { upstreamStarted: upstreamStartedWork.has(work) };
        for (const hook of settleHooks.get(work) ?? []) {
          try { hook(info); } catch { /* a failing hook must not keep the RPC unsettled */ }
        }
        settleHooks.delete(work);
        finish();
        rpcSettles.delete(settled);
        await admitted.ticket.retireWhenSettled();
      }
    }
  };
}
