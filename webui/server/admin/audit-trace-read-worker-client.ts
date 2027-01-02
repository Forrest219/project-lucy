/**
 * REQ-0301 — read-only audit trace read worker client.
 *
 * Measured tsx/esm cold start exceeds 150ms (198–262ms), so the default is a
 * capacity-1 warm Worker with up to 3 minutes of idle retention (kept above the UI 30s
 * poll interval so consecutive page polls reuse the warm Worker). Every job
 * still opens and closes its own read-only SQLite handles;
 * timeout/OOM/error destroys the warm Worker and the next job rebuilds it.
 * Callers must hold a `submitHeavyWork("audit_trace_read")` permit.
 */
import { Worker } from "node:worker_threads";
import { scheduleIdleReadWorker } from "./idle-read-worker.js";
import { admitAuditTask, holdAuditTask } from "./audit-worker-recovery.js";
import type {
  CanonicalFilters,
  TraceCoreOutcome,
  TraceFreshWatermarkSeed
} from "./audit-inquiry-trace-query-core.js";
import type { TraceReadView, TraceReadWatermark } from "../../src/lib/audit-inquiry-trace-contract.js";
import type { MonitorSnapshotSelection } from "../ops/monitor-snapshot-core.js";

export class AuditTraceReadTimeoutError extends Error {
  code = "AUDIT_TRACE_READ_TIMEOUT";
  statusCode = 503;
  retryAfterSeconds = 3;

  constructor() {
    super("audit trace read worker timed out");
    this.name = "AuditTraceReadTimeoutError";
  }
}

export class AuditTraceReadOverloadedError extends Error {
  code = "AUDIT_TRACE_READ_OVERLOADED";
  statusCode = 503;
  retryAfterSeconds = 3;

  constructor(message = "audit trace read worker overloaded") {
    super(message);
    this.name = "AuditTraceReadOverloadedError";
  }
}

export type AuditTraceReadWorkerInput = {
  auditDbPath: string;
  securityDbPath: string | null;
  kind: "turns" | "calls" | "facets";
  view: TraceReadView;
  filters: CanonicalFilters;
  watermark: TraceReadWatermark;
  fresh: boolean;
  freshSeed?: TraceFreshWatermarkSeed;
  liveOperationIds: string[];
  asOfMs: number;
  asOfIso: string;
  writeHealthFailures: number | null;
  inferredRebuild: unknown;
  token: string;
  limit?: number;
  offset?: number;
  wantsStep?: boolean;
  stepEventId?: number | null;
  facet?: string;
  maxRows?: number;
  monitorSnapshot?: MonitorSnapshotSelection;
};

export type AuditTraceReadWorkerHandle = {
  result: Promise<TraceCoreOutcome>;
  settled: () => Promise<void>;
};

type WarmSlot = {
  worker: Worker;
  busy: boolean;
  alive: boolean;
  cancelReclaim?: () => void;
};

let warmSlot: WarmSlot | null = null;
let jobSeq = 0;

export function auditTraceReadWorkerMaxHeapMb(): number {
  const raw = Number(process.env.LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB);
  return Number.isFinite(raw) && raw >= 16 ? Math.floor(raw) : 256;
}

export function auditTraceReadWorkerTimeoutMs(): number {
  const raw = Number(process.env.LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 8_000;
}

function createWorker(maxOldGenerationSizeMb: number, onExit: () => void): Worker {
  const worker = new Worker(new URL("./audit-trace-read-worker.mjs", import.meta.url), {
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb }
  });
  worker.unref();
  worker.once("exit", onExit);
  return worker;
}

function destroyWarmSlot(): void {
  if (!warmSlot) return;
  const slot = warmSlot;
  warmSlot = null;
  slot.alive = false;
  slot.cancelReclaim?.();
  void slot.worker.terminate().catch(() => undefined);
}

function scheduleIdleReclaim(slot: WarmSlot): void {
  slot.cancelReclaim?.();
  slot.cancelReclaim = scheduleIdleReadWorker(() => {
    if (warmSlot === slot && !slot.busy) {
      warmSlot = null;
      slot.alive = false;
      void slot.worker.terminate().catch(() => undefined);
    }
  });
}

export async function resetAuditTraceReadWorkerForTests(): Promise<void> {
  const slot = warmSlot;
  destroyWarmSlot();
  if (slot) {
    await slot.worker.terminate().catch(() => undefined);
  }
}

export function spawnAuditTraceReadWorker(
  workerInput: AuditTraceReadWorkerInput,
  options: { signal?: AbortSignal; timeoutMs?: number; maxOldGenerationSizeMb?: number } = {}
): AuditTraceReadWorkerHandle {
  if (process.env.LUCY_RECOVERY_ONLINE !== "1") return dispatchTraceRead(workerInput, options);
  const admitted = admitAuditTask("audit-read").then(release => {
    if (!release) throw new AuditTraceReadOverloadedError();
    try {
      if (options.signal?.aborted) {
        throw Object.assign(new Error("audit trace read aborted"), { code: "HEAVY_WORK_ABORTED", statusCode: 499 });
      }
      return dispatchTraceRead(workerInput, options, release);
    } catch (error) {
      release();
      throw error;
    }
  });
  return {
    result: admitted.then(handle => handle.result),
    settled: () => admitted.then(handle => handle.settled(), () => undefined)
  };
}

function dispatchTraceRead(
  workerInput: AuditTraceReadWorkerInput,
  options: { signal?: AbortSignal; timeoutMs?: number; maxOldGenerationSizeMb?: number },
  release?: () => void
): AuditTraceReadWorkerHandle {
  const timeoutMs = options.timeoutMs ?? auditTraceReadWorkerTimeoutMs();
  const maxOldGenerationSizeMb = options.maxOldGenerationSizeMb ?? auditTraceReadWorkerMaxHeapMb();
  const jobId = `trace-read-${++jobSeq}`;

  let settledResolve: (() => void) | undefined;
  const settledPromise = new Promise<void>((resolve) => {
    settledResolve = resolve;
  });
  let finished = false;
  let timer: NodeJS.Timeout | undefined;
  let abortHandler: (() => void) | undefined;
  let resultResolve: ((outcome: TraceCoreOutcome) => void) | undefined;
  let resultReject: ((error: unknown) => void) | undefined;
  const result = new Promise<TraceCoreOutcome>((resolve, reject) => {
    resultResolve = resolve;
    resultReject = reject;
  });

  const reuseWarm = warmSlot !== null && !warmSlot.busy && warmSlot.alive;
  let slot: WarmSlot;
  let isWarmWorker: boolean;
  if (reuseWarm && warmSlot) {
    slot = warmSlot;
    slot.busy = true;
    slot.cancelReclaim?.();
    slot.cancelReclaim = undefined;
    isWarmWorker = true;
  } else if (!warmSlot || !warmSlot.alive) {
    const created: WarmSlot = { worker: null as unknown as Worker, busy: true, alive: true };
    created.worker = createWorker(maxOldGenerationSizeMb, () => {
      created.alive = false;
      if (warmSlot === created) warmSlot = null;
    });
    warmSlot = created;
    slot = created;
    isWarmWorker = true;
  } else {
    const created: WarmSlot = { worker: null as unknown as Worker, busy: true, alive: false };
    created.worker = createWorker(maxOldGenerationSizeMb, () => {
      created.alive = false;
    });
    slot = created;
    isWarmWorker = false;
  }

  const worker = slot.worker;
  const readClosed = release && holdAuditTask(worker, release);

  const terminateWorker = (): void => {
    if (isWarmWorker) {
      if (warmSlot === slot) {
        warmSlot = null;
        slot.cancelReclaim?.();
      }
      slot.alive = false;
    }
    void worker.terminate().then(
      () => settledResolve?.(),
      () => settledResolve?.()
    );
  };

  function cleanupListeners(): void {
    worker.off("message", onMessage);
    worker.off("error", onError);
    worker.off("exit", onExit);
  }

  const finish = (fn: () => void): void => {
    if (finished) return;
    finished = true;
    if (timer) clearTimeout(timer);
    if (options.signal && abortHandler) options.signal.removeEventListener("abort", abortHandler);
    cleanupListeners();
    fn();
  };

  const finishWarmSuccess = (): void => {
    if (!isWarmWorker) return;
    slot.busy = false;
    if (slot.alive && warmSlot === slot) {
      scheduleIdleReclaim(slot);
    }
  };

  function onMessage(message: {
    type?: string;
    jobId?: string;
    outcome?: TraceCoreOutcome;
    error?: { message?: string; code?: string };
  }): void {
    if (message?.type === "ready") return;
    if (message?.jobId && message.jobId !== jobId) return;
    if (message?.type === "outcome" && message.outcome) {
      const outcome = message.outcome;
      if (!isWarmWorker) {
        terminateWorker();
        finish(() => {
          resultResolve?.(outcome);
          settledResolve?.();
        });
        return;
      }
      readClosed?.(); // The warm worker closes both SQLite handles before responding.
      finishWarmSuccess();
      finish(() => resultResolve?.(outcome));
      settledResolve?.();
      return;
    }
    if (message?.type === "error") {
      terminateWorker();
      finish(() =>
        resultReject?.(
          Object.assign(new Error(message.error?.message ?? "audit trace worker error"), {
            code: message.error?.code
          })
        )
      );
      return;
    }
    terminateWorker();
    finish(() => resultReject?.(new Error("audit trace worker returned an invalid message")));
  }

  function onError(error: Error): void {
    terminateWorker();
    finish(() =>
      resultReject?.(
        new AuditTraceReadOverloadedError(error instanceof Error ? error.message : String(error))
      )
    );
  }

  function onExit(code: number): void {
    slot.alive = false;
    if (warmSlot === slot) warmSlot = null;
    settledResolve?.();
    if (finished) return;
    if (code === 0) {
      finish(() => resultReject?.(new Error("audit trace worker exited without a result")));
    } else {
      finish(() => resultReject?.(new AuditTraceReadOverloadedError(`audit trace worker exited with code ${code}`)));
    }
  }

  worker.on("message", onMessage);
  worker.on("error", onError);
  worker.on("exit", onExit);
  try {
    worker.postMessage({ jobId, job: workerInput, requireClosed: Boolean(release) });
  } catch (error) {
    terminateWorker();
    finish(() => resultReject?.(error));
    return { result, settled: () => settledPromise };
  }

  const failAborted = (): void => {
    terminateWorker();
    finish(() =>
      resultReject?.(
        Object.assign(new Error("audit trace read aborted"), {
          code: "HEAVY_WORK_ABORTED",
          statusCode: 499
        })
      )
    );
  };
  if (options.signal) {
    if (options.signal.aborted) {
      failAborted();
    } else {
      abortHandler = failAborted;
      options.signal.addEventListener("abort", abortHandler, { once: true });
    }
  }

  timer = setTimeout(() => {
    terminateWorker();
    finish(() => resultReject?.(new AuditTraceReadTimeoutError()));
  }, timeoutMs);
  timer.unref?.();

  return { result, settled: () => settledPromise };
}
