import { Worker } from "node:worker_threads";

/** Offload large YAML files (>=128 KiB) off the main event loop in runtime. */
export const OFF_THREAD_YAML_THRESHOLD_BYTES = 128 * 1024;
const IDLE_TERMINATE_MS = 15_000;
const WORKER_URL = new URL("./yaml-parse-worker.mjs", import.meta.url);

export type WorkerManifestParseOutcome =
  | { status: "yaml_error"; message: string; name: string; linePos?: Array<{ line: number; col: number }> }
  | { status: "invalid_manifest" }
  | { status: "missing_tables"; overlayKey: string | null }
  | { status: "invalid_tables"; overlayKey: string | null }
  | { status: "ok"; overlayKey: string | null; tableNames: string[]; tableEntries: Record<string, { table: string }> };

type InflightTask = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

let activeWorker: Worker | null = null;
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

function scheduleIdleTerminate(): void {
  clearIdleTimer();
  if (!activeWorker || inflight.size > 0) return;
  activeWorker.unref();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeWorker && inflight.size === 0) {
      const worker = activeWorker;
      activeWorker = null;
      void worker.terminate();
    }
  }, IDLE_TERMINATE_MS);
  idleTimer.unref();
}

/**
 * REQ-0171 D171-06 (SC-08) — release the idle parse Worker's V8 isolate now
 * instead of waiting for {@link IDLE_TERMINATE_MS}, so it never overlaps the
 * next heavy cold-start phase. No-op while any task is in flight; a task that
 * arrives while terminating simply spawns a fresh Worker.
 */
export async function terminateIdleYamlParseWorker(): Promise<void> {
  if (!activeWorker || inflight.size > 0) return;
  clearIdleTimer();
  const worker = activeWorker;
  activeWorker = null;
  await worker.terminate();
}

function failAllInflight(reason: Error): void {
  clearIdleTimer();
  const entries = [...inflight.values()];
  inflight.clear();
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
    if (!task) return;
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
    failAllInflight(error instanceof Error ? error : new Error(String(error)));
  });
  worker.on("exit", (code) => {
    // A superseded Worker (terminated while idle) must not fail tasks that
    // already run on its replacement.
    const wasActive = activeWorker === worker;
    if (wasActive) activeWorker = null;
    if (wasActive && inflight.size > 0) {
      failAllInflight(new Error(`YAML parse worker exited unexpectedly with code ${code}`));
    }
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
