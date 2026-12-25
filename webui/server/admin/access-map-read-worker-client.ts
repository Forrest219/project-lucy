/**
 * REQ-0314 T6 — read-only access-map worker client.
 *
 * Capacity-1 warm Worker with idle reclaim; each job opens/closes its own
 * read-only SQLite handle inside the Worker. Timeout/OOM/error destroys the
 * warm Worker and the next job rebuilds it. Callers must hold a
 * `withHeavyWorkPermit({ class: "audit_summary", ... })` permit.
 */
import { Worker } from "node:worker_threads";
import type {
  AccessMapReadCoreInput,
  AccessMapReadCoreResult
} from "./access-map-read-worker-core.js";

export class AccessMapReadTimeoutError extends Error {
  code = "ACCESS_MAP_READ_TIMEOUT";
  statusCode = 503;
  retryAfterSeconds = 3;

  constructor() {
    super("access map read worker timed out");
    this.name = "AccessMapReadTimeoutError";
  }
}

export class AccessMapReadOverloadedError extends Error {
  code = "ACCESS_MAP_READ_OVERLOADED";
  statusCode = 503;
  retryAfterSeconds = 3;

  constructor(message = "access map read worker overloaded") {
    super(message);
    this.name = "AccessMapReadOverloadedError";
  }
}

export type AccessMapReadWorkerInput = {
  dbPath: string;
  input: AccessMapReadCoreInput;
};

export type AccessMapReadWorkerHandle = {
  result: Promise<AccessMapReadCoreResult>;
  settled: () => Promise<void>;
};

const WORKER_IDLE_TTL_MS = 180_000;

type WarmSlot = {
  worker: Worker;
  busy: boolean;
  alive: boolean;
  idleTimer?: NodeJS.Timeout;
};

let warmSlot: WarmSlot | null = null;
let jobSeq = 0;

export function accessMapReadWorkerMaxHeapMb(): number {
  const raw = Number(process.env.LUCY_ACCESS_MAP_WORKER_MAX_HEAP_MB);
  return Number.isFinite(raw) && raw >= 16 ? Math.floor(raw) : 256;
}

export function accessMapReadWorkerTimeoutMs(): number {
  const raw = Number(process.env.LUCY_ACCESS_MAP_WORKER_TIMEOUT_MS);
  // ASPG-08: 30s headroom for cold page-cache reads on 2C/2Gi scale hosts.
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 30_000;
}

function createWorker(maxOldGenerationSizeMb: number, onExit: () => void): Worker {
  const worker = new Worker(new URL("./access-map-read-worker.mjs", import.meta.url), {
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
  if (slot.idleTimer) clearTimeout(slot.idleTimer);
  void slot.worker.terminate().catch(() => undefined);
}

function scheduleIdleReclaim(slot: WarmSlot): void {
  if (slot.idleTimer) clearTimeout(slot.idleTimer);
  slot.idleTimer = setTimeout(() => {
    if (warmSlot === slot && !slot.busy) {
      warmSlot = null;
      slot.alive = false;
      void slot.worker.terminate().catch(() => undefined);
    }
  }, WORKER_IDLE_TTL_MS);
  slot.idleTimer.unref?.();
}

export async function resetAccessMapReadWorkerForTests(): Promise<void> {
  const slot = warmSlot;
  destroyWarmSlot();
  if (slot) {
    await slot.worker.terminate().catch(() => undefined);
  }
}

export function spawnAccessMapReadWorker(
  workerInput: AccessMapReadWorkerInput,
  options: { signal?: AbortSignal; timeoutMs?: number; maxOldGenerationSizeMb?: number } = {}
): AccessMapReadWorkerHandle {
  const timeoutMs = options.timeoutMs ?? accessMapReadWorkerTimeoutMs();
  const maxOldGenerationSizeMb = options.maxOldGenerationSizeMb ?? accessMapReadWorkerMaxHeapMb();
  const jobId = `access-map-read-${++jobSeq}`;

  let settledResolve: (() => void) | undefined;
  const settledPromise = new Promise<void>((resolve) => {
    settledResolve = resolve;
  });
  let finished = false;
  let timer: NodeJS.Timeout | undefined;
  let abortHandler: (() => void) | undefined;
  let resultResolve: ((outcome: AccessMapReadCoreResult) => void) | undefined;
  let resultReject: ((error: unknown) => void) | undefined;
  const result = new Promise<AccessMapReadCoreResult>((resolve, reject) => {
    resultResolve = resolve;
    resultReject = reject;
  });

  const reuseWarm = warmSlot !== null && !warmSlot.busy && warmSlot.alive;
  let slot: WarmSlot;
  let isWarmWorker: boolean;
  if (reuseWarm && warmSlot) {
    slot = warmSlot;
    slot.busy = true;
    if (slot.idleTimer) {
      clearTimeout(slot.idleTimer);
      slot.idleTimer = undefined;
    }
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

  const terminateWorker = (): void => {
    if (isWarmWorker) {
      if (warmSlot === slot) {
        warmSlot = null;
        if (slot.idleTimer) clearTimeout(slot.idleTimer);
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
    result?: AccessMapReadCoreResult;
    error?: { message?: string };
  }): void {
    if (message?.type === "ready") return;
    if (message?.jobId && message.jobId !== jobId) return;
    if (message?.type === "result" && message.result) {
      const outcome = message.result;
      if (!isWarmWorker) {
        terminateWorker();
        finish(() => {
          resultResolve?.(outcome);
          settledResolve?.();
        });
        return;
      }
      finishWarmSuccess();
      finish(() => resultResolve?.(outcome));
      settledResolve?.();
      return;
    }
    if (message?.type === "error") {
      terminateWorker();
      finish(() =>
        resultReject?.(
          new AccessMapReadOverloadedError(message.error?.message ?? "access map read worker error")
        )
      );
      return;
    }
    terminateWorker();
    finish(() => resultReject?.(new Error("access map read worker returned an invalid message")));
  }

  function onError(error: Error): void {
    terminateWorker();
    finish(() =>
      resultReject?.(
        new AccessMapReadOverloadedError(error instanceof Error ? error.message : String(error))
      )
    );
  }

  function onExit(code: number): void {
    slot.alive = false;
    if (warmSlot === slot) warmSlot = null;
    settledResolve?.();
    if (finished) return;
    if (code === 0) {
      finish(() => resultReject?.(new Error("access map read worker exited without a result")));
    } else {
      finish(() =>
        resultReject?.(new AccessMapReadOverloadedError(`access map read worker exited with code ${code}`))
      );
    }
  }

  worker.on("message", onMessage);
  worker.on("error", onError);
  worker.on("exit", onExit);
  worker.postMessage({ jobId, job: workerInput });

  const failAborted = (): void => {
    terminateWorker();
    finish(() =>
      resultReject?.(
        Object.assign(new Error("access map read aborted"), {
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
    finish(() => resultReject?.(new AccessMapReadTimeoutError()));
  }, timeoutMs);
  timer.unref?.();

  return { result, settled: () => settledPromise };
}
