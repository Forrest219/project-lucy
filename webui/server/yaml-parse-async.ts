import { Worker } from "node:worker_threads";

/** Offload large YAML files (>=128 KiB) off the main event loop in runtime. */
export const OFF_THREAD_YAML_THRESHOLD_BYTES = 128 * 1024;
const IDLE_TERMINATE_MS = 15_000;
const WORKER_URL = new URL("./yaml-parse-worker.mjs", import.meta.url);

export type WorkerManifestParseOutcome =
  | { status: "yaml_error"; message: string; name: string; linePos?: Array<{ line: number; col: number }> }
  | { status: "invalid_manifest" }
  | { status: "missing_tables"; overlayKey: string | null }
  | { status: "invalid_tables"; overlayKey: string | null; reloadTableSpecs?: Array<[string, string | null]> }
  | {
      status: "ok";
      overlayKey: string | null;
      tableNames: string[];
      objectTableNames?: string[];
      reloadTableSpecs?: Array<[string, string | null]>;
      tableEntries: Record<string, { table: string }>;
    };

type InflightTask = {
  worker: Worker;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

let activeWorker: Worker | null = null;
let pendingTermination: Promise<unknown> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let nextTaskId = 1;
const inflight = new Map<number, InflightTask>();

function reconstructError(payload: {
  message?: unknown;
  name?: unknown;
  linePos?: unknown;
}): Error {
  const err = new Error(typeof payload.message === "string" ? payload.message : "YAML parse failed");
  if (typeof payload.name === "string" && payload.name) err.name = payload.name;
  if (Array.isArray(payload.linePos)) {
    (err as Error & { linePos?: unknown }).linePos = payload.linePos;
  }
  return err;
}

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function detachAndTerminate(worker: Worker): Promise<unknown> {
  if (activeWorker === worker) activeWorker = null;
  const term = worker.terminate().finally(() => {
    if (pendingTermination === term) pendingTermination = null;
  });
  pendingTermination = term;
  return term;
}

function scheduleIdleTerminate(): void {
  clearIdleTimer();
  if (!activeWorker || inflight.size > 0) return;
  activeWorker.unref();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeWorker && inflight.size === 0) {
      void detachAndTerminate(activeWorker);
    }
  }, IDLE_TERMINATE_MS);
  idleTimer.unref();
}

/**
 * REQ-0171 D171-06 (SC-08) — release the idle parse Worker's V8 isolate now
 * instead of waiting for {@link IDLE_TERMINATE_MS}, so it never overlaps the
 * next heavy cold-start phase. No-op while any task is in flight; concurrent
 * callers await any already-running termination so the isolate is truly gone
 * when this promise settles.
 */
export async function terminateIdleYamlParseWorker(): Promise<void> {
  if (inflight.size > 0) return;
  clearIdleTimer();
  if (activeWorker) {
    await detachAndTerminate(activeWorker);
    return;
  }
  if (pendingTermination) {
    await pendingTermination;
  }
}

function failWorkerInflight(worker: Worker, reason: Error): void {
  const entries: InflightTask[] = [];
  for (const [id, task] of inflight.entries()) {
    if (task.worker === worker) {
      inflight.delete(id);
      entries.push(task);
    }
  }
  if (entries.length > 0 && inflight.size === 0) scheduleIdleTerminate();
  for (const task of entries) {
    task.reject(reason);
  }
}

function ensureWorker(): Worker {
  if (activeWorker) return activeWorker;
  const worker = new Worker(WORKER_URL);
  worker.unref();
  worker.on("message", (msg: {
    id: number;
    ok: boolean;
    result?: unknown;
    error?: { message?: unknown; name?: unknown; linePos?: unknown };
  }) => {
    const task = inflight.get(msg.id);
    if (!task || task.worker !== worker) return;
    inflight.delete(msg.id);
    if (inflight.size === 0) scheduleIdleTerminate();
    if (msg.ok) {
      task.resolve(msg.result);
    } else {
      task.reject(reconstructError(msg.error ?? {}));
    }
  });
  worker.on("error", (error) => {
    if (activeWorker === worker) activeWorker = null;
    failWorkerInflight(worker, error instanceof Error ? error : new Error(String(error)));
  });
  worker.on("exit", (code) => {
    if (activeWorker === worker) activeWorker = null;
    failWorkerInflight(worker, new Error(`YAML parse worker exited unexpectedly with code ${code}`));
  });
  activeWorker = worker;
  return worker;
}

function runInWorker<T>(payload: { op: "parse" | "parseManifest"; text: string; json?: boolean }): Promise<T> {
  clearIdleTimer();
  const worker = ensureWorker();
  worker.ref();
  const id = nextTaskId;
  nextTaskId += 1;
  return new Promise<T>((resolve, reject) => {
    inflight.set(id, {
      worker,
      resolve: (value) => resolve(value as T),
      reject
    });
    worker.postMessage({ id, ...payload });
  });
}

export function shouldOffloadYamlParse(text: string): boolean {
  return process.env.VITEST !== "true" && text.length >= OFF_THREAD_YAML_THRESHOLD_BYTES;
}

export async function parseYamlOffMainThread(
  text: string,
  options: { json?: boolean } = {}
): Promise<unknown> {
  const res = await runInWorker<{ ok: true; value: unknown }>({
    op: "parse",
    text,
    json: Boolean(options.json)
  });
  return res.value;
}

export async function parseManifestOffMainThread(
  text: string
): Promise<WorkerManifestParseOutcome> {
  return runInWorker<WorkerManifestParseOutcome>({
    op: "parseManifest",
    text
  });
}
