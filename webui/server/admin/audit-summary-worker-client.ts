/**
 * Readonly audit summary worker client (REQ-0321 D3).
 *
 * Keeps one lazy, resident readonly Worker (matching HEAVY_MAX_RUNNING_PER_CLASS = 1)
 * and serializes tasks through a single-task mutex so a timeout on task A can never
 * kill an in-flight task B on the same worker.
 * Callers must already hold a withHeavyWorkPermit("audit_summary") permit.
 */
import { Worker } from "node:worker_threads";

export class AuditSummaryTimeoutError extends Error {
  code = "AUDIT_SUMMARY_TIMEOUT";
  constructor() {
    super("audit summary worker timed out");
    this.name = "AuditSummaryTimeoutError";
  }
}

function createAbortedError(): Error & { code: string; statusCode: number } {
  return Object.assign(new Error("audit summary aborted"), {
    code: "HEAVY_WORK_ABORTED",
    statusCode: 499
  });
}

export type AuditSummaryWorkerInput = {
  dbPath: string;
  /** Single-pass GROUP BY (primary_status, outcome) aggregate query over access_log. */
  sql: string;
  /** Named params object used by the query */
  params: Record<string, string | null>;
  /** Busy timeout for the readonly connection (default 4 000) */
  busyTimeoutMs?: number;
};

export type AuditSummaryGroupRow = {
  primary_status: string | null;
  outcome: string | null;
  group_cnt: number | null;
  protocol_calls: number | null;
  business_calls: number | null;
  denied_calls: number | null;
  data_bearing_calls: number | null;
  list_total_cnt: number | null;
};

export type AuditSummaryWorkerResult = {
  summaryRow: {
    protocol_calls: number | null;
    business_calls: number | null;
    denied_calls: number | null;
    data_bearing_calls: number | null;
  };
  primaryStatusGroups: Array<{
    primary_status: string | null;
    outcome: string | null;
    cnt: number;
  }>;
  total: number;
};

/**
 * Fold the grouped rows from the single-pass SQL into the same shape the legacy
 * three-query path produced. O(number of groups); a zero-row window yields all
 * zero stats, `primaryStatusGroups = []` and `total = 0`.
 */
export function aggregateAuditSummaryGroups(
  groups: ReadonlyArray<AuditSummaryGroupRow>
): AuditSummaryWorkerResult {
  let protocolCalls = 0;
  let businessCalls = 0;
  let deniedCalls = 0;
  let dataBearingCalls = 0;
  let total = 0;
  const merged = new Map<
    string,
    { primary_status: string | null; outcome: string | null; cnt: number }
  >();

  for (const group of groups) {
    const row = group as Partial<AuditSummaryGroupRow> | null | undefined;
    if (!row) continue;
    const groupCnt = Number(row.group_cnt) || 0;
    protocolCalls += Number(row.protocol_calls) || 0;
    businessCalls += Number(row.business_calls) || 0;
    deniedCalls += Number(row.denied_calls) || 0;
    dataBearingCalls += Number(row.data_bearing_calls) || 0;
    total += Number(row.list_total_cnt) || 0;
    if (groupCnt <= 0) continue;
    const primaryStatus = row.primary_status ?? null;
    const outcome = row.outcome ?? null;
    const key = `${primaryStatus === null ? "\u0000" : primaryStatus}\u0001${
      outcome === null ? "\u0000" : outcome
    }`;
    const existing = merged.get(key);
    if (existing) {
      existing.cnt += groupCnt;
    } else {
      merged.set(key, { primary_status: primaryStatus, outcome, cnt: groupCnt });
    }
  }

  return {
    summaryRow: {
      protocol_calls: protocolCalls,
      business_calls: businessCalls,
      denied_calls: deniedCalls,
      data_bearing_calls: dataBearingCalls
    },
    primaryStatusGroups: [...merged.values()],
    total
  };
}

// ─── Single-task mutex ───────────────────────────────────────────────────────

type MutexWaiter = {
  resolve: (release: () => void) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
};

let mutexBusy = false;
const mutexQueue: MutexWaiter[] = [];

function createMutexRelease(): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = mutexQueue.shift();
    if (!next) {
      mutexBusy = false;
      return;
    }
    if (next.signal && next.onAbort) {
      next.signal.removeEventListener("abort", next.onAbort);
      next.onAbort = undefined;
    }
    next.resolve(createMutexRelease());
  };
}

function acquireSummaryMutex(signal?: AbortSignal): Promise<() => void> {
  if (signal?.aborted) return Promise.reject(createAbortedError());
  if (!mutexBusy) {
    mutexBusy = true;
    return Promise.resolve(createMutexRelease());
  }
  return new Promise<() => void>((resolve, reject) => {
    const waiter: MutexWaiter = { resolve, reject, signal };
    if (signal) {
      waiter.onAbort = () => {
        const index = mutexQueue.indexOf(waiter);
        if (index >= 0) mutexQueue.splice(index, 1);
        reject(createAbortedError());
      };
      signal.addEventListener("abort", waiter.onAbort, { once: true });
    }
    mutexQueue.push(waiter);
  });
}

// ─── Resident readonly worker ────────────────────────────────────────────────

type PendingTask = {
  resolve: (rows: AuditSummaryGroupRow[]) => void;
  reject: (error: unknown) => void;
  onSettle?: (settle: Promise<void>) => void;
};

type WorkerHandle = {
  worker: Worker;
  pending: Map<number, PendingTask>;
  dead: boolean;
  counted: boolean;
};

let activeWorker: WorkerHandle | null = null;
let nextTaskId = 0;
const workerStats = { created: 0, terminated: 0, live: 0, dispatched: 0 };

function markWorkerClosed(handle: WorkerHandle): void {
  if (!handle.counted) return;
  handle.counted = false;
  workerStats.live = Math.max(0, workerStats.live - 1);
  workerStats.terminated += 1;
}

function terminateWorkerHandle(handle: WorkerHandle): Promise<void> {
  try {
    return handle.worker.terminate().then(
      () => undefined,
      () => undefined
    );
  } catch {
    return Promise.resolve();
  }
}

function failWorkerHandle(handle: WorkerHandle, error: unknown, terminate = true): void {
  let terminatePromise: Promise<void> | undefined;
  if (!handle.dead) {
    handle.dead = true;
    if (activeWorker === handle) activeWorker = null;
    if (terminate) terminatePromise = terminateWorkerHandle(handle);
  }
  const pending = [...handle.pending.values()];
  handle.pending.clear();
  for (const task of pending) {
    if (terminatePromise && task.onSettle) {
      try {
        task.onSettle(terminatePromise);
      } catch {
        /* settle tracking must not mask the task error */
      }
    }
    task.reject(error);
  }
}

function createWorkerHandle(): WorkerHandle {
  const worker = new Worker(new URL("./audit-summary-worker.mjs", import.meta.url), {
    execArgv: []
  });
  const handle: WorkerHandle = { worker, pending: new Map(), dead: false, counted: true };
  workerStats.created += 1;
  workerStats.live += 1;
  // Idle resident worker must not keep the process alive on its own; dispatch()
  // refs it while a task is outstanding.
  worker.unref();

  worker.on("message", (raw: unknown) => {
    const message = raw as
      | { taskId?: number; rows?: AuditSummaryGroupRow[]; error?: string }
      | null
      | undefined;
    if (!message || typeof message !== "object" || typeof message.taskId !== "number") return;
    const pending = handle.pending.get(message.taskId);
    if (!pending) return;
    if (typeof message.error === "string") {
      pending.reject(new Error(`audit_summary_worker: ${message.error}`));
    } else {
      pending.resolve(Array.isArray(message.rows) ? message.rows : []);
    }
  });

  worker.on("error", (error) => {
    failWorkerHandle(handle, error, true);
  });

  worker.on("exit", (code) => {
    markWorkerClosed(handle);
    if (handle.dead) return;
    failWorkerHandle(handle, new Error(`audit_summary_worker_exited:${code}`), false);
  });

  activeWorker = handle;
  return handle;
}

function ensureWorkerHandle(): WorkerHandle {
  if (activeWorker && !activeWorker.dead) return activeWorker;
  return createWorkerHandle();
}

function dispatchToWorker(
  input: AuditSummaryWorkerInput,
  timeoutMs: number,
  signal?: AbortSignal,
  onSettle?: (settle: Promise<void>) => void
): Promise<AuditSummaryGroupRow[]> {
  return new Promise<AuditSummaryGroupRow[]>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortedError());
      return;
    }
    const handle = ensureWorkerHandle();
    const taskId = ++nextTaskId;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    };

    const finishResolve = (rows: AuditSummaryGroupRow[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      handle.pending.delete(taskId);
      if (!handle.dead && handle.pending.size === 0) handle.worker.unref();
      resolve(rows);
    };

    const finishReject = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      handle.pending.delete(taskId);
      if (!handle.dead && handle.pending.size === 0) handle.worker.unref();
      reject(error);
    };

    const onAbort = () => {
      failWorkerHandle(handle, createAbortedError(), true);
    };

    handle.pending.set(taskId, { resolve: finishResolve, reject: finishReject, onSettle });
    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    timer = setTimeout(() => {
      failWorkerHandle(handle, new AuditSummaryTimeoutError(), true);
    }, timeoutMs);
    timer.unref?.();

    handle.worker.ref();
    workerStats.dispatched += 1;
    handle.worker.postMessage({
      taskId,
      dbPath: input.dbPath,
      sql: input.sql,
      params: input.params ?? {},
      busyTimeoutMs: input.busyTimeoutMs
    });
  });
}

export async function runAuditSummaryInWorker(
  input: AuditSummaryWorkerInput,
  timeoutMs: number,
  options: { signal?: AbortSignal; onSettle?: (settle: Promise<void>) => void } = {}
): Promise<AuditSummaryWorkerResult> {
  const release = await acquireSummaryMutex(options.signal);
  try {
    if (options.signal?.aborted) throw createAbortedError();
    const rows = await dispatchToWorker(
      input,
      timeoutMs,
      options.signal,
      options.onSettle
    );
    return aggregateAuditSummaryGroups(rows);
  } finally {
    release();
  }
}

/**
 * Graceful shutdown hook: terminates the resident worker and waits for it to stop.
 * Safe to call repeatedly and when no worker was ever created.
 */
export async function closeAuditSummaryWorker(): Promise<void> {
  const handle = activeWorker;
  activeWorker = null;
  if (!handle) return;

  const pending = [...handle.pending.values()];
  handle.pending.clear();
  handle.dead = true;

  try {
    handle.worker.postMessage({ type: "close" });
  } catch {
    /* worker may already be gone */
  }
  const terminatePromise = terminateWorkerHandle(handle);
  for (const task of pending) {
    if (task.onSettle) {
      try {
        task.onSettle(terminatePromise);
      } catch {
        /* ignore */
      }
    }
    task.reject(new Error("audit_summary_worker_closed"));
  }
  await terminatePromise;
  markWorkerClosed(handle);
}

/** Test-only: live/spawn/terminate/dispatch counters for lifecycle assertions. */
export function getAuditSummaryWorkerStatsForTest(): {
  created: number;
  terminated: number;
  live: number;
  dispatched: number;
} {
  return { ...workerStats };
}
