import { AsyncLocalStorage } from "node:async_hooks";
import { Worker } from "node:worker_threads";

/** Offload large YAML files (>=128 KiB) off the main event loop in runtime. */
export const OFF_THREAD_YAML_THRESHOLD_BYTES = 128 * 1024;
const IDLE_TERMINATE_MS = 15_000;
const WORKER_URL = new URL("./yaml-parse-worker.mjs", import.meta.url);
// About 2x the synthetic 10k x 20 Manifest parse peak (956 MiB); a lower cap breaks the main path.
const DEFAULT_WORKER_MAX_OLD_GENERATION_MB = 2048;

export function yamlWorkerMaxOldGenerationMb(env: NodeJS.ProcessEnv = process.env): number {
  const configured = Number(env.LUCY_YAML_WORKER_MAX_OLD_GENERATION_MB);
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_WORKER_MAX_OLD_GENERATION_MB;
}

export type WorkerManifestParseOutcome =
  | { status: "yaml_error"; message: string; name: string; linePos?: Array<{ line: number; col: number }> }
  | { status: "invalid_manifest" }
  | { status: "missing_tables"; overlayKey: string | null }
  | { status: "invalid_tables"; overlayKey: string | null }
  | { status: "ok"; overlayKey: string | null; tableNames: string[]; tableEntries: Record<string, { table: string }> };

// Only charge the read-source path. Its compiled-manifest cache can delegate
// JSON work to this same worker, so carry the budget across that async boundary.
// Match the proxy's catalog capacity and semantic-read wait, including retries.
const READ_SOURCE_CAPACITY = 20;
const READ_SOURCE_WAIT_MS = 20_000;
type ReadBudget = { signal?: AbortSignal; deadline: number; failure?: Error };
const readBudget = new AsyncLocalStorage<ReadBudget>();

export function withReadSourceWorkerBudget<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  return readBudget.run({ signal, deadline: performance.now() + READ_SOURCE_WAIT_MS }, run);
}

type InflightTask = {
  budget?: ReadBudget;
  payload: object;
  cleanup: () => void;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

let activeWorker: Worker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let nextTaskId = 1;
let runningId: number | undefined;
let readSourceCount = 0;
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

// Only a physically stopped, idle parser counts as reclaimed. A new job
// arriving during termination waits in the existing queue with its own budget.
let retiringIdle: Worker | null = null;
export async function releaseIdleYamlWorker(): Promise<boolean> {
  const worker = activeWorker;
  if (!worker || inflight.size || runningId !== undefined) return false;
  clearIdleTimer();
  activeWorker = null;
  retiringIdle = worker;
  try {
    await worker.terminate();
    return true;
  } catch {
    return false;
  } finally {
    retiringIdle = null;
    dispatch();
  }
}

function scheduleIdleTerminate(): void {
  clearIdleTimer();
  if (!activeWorker || inflight.size > 0) return;
  activeWorker.unref();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    void releaseIdleYamlWorker();
  }, IDLE_TERMINATE_MS);
  idleTimer.unref();
}

// Keep waiting tasks in the parent. A cancelled or stalled task can then
// retire its worker without losing unrelated requests or replaying any job.
function complete(id: number, error?: Error, value?: unknown): void {
  const task = inflight.get(id);
  if (!task) return;
  inflight.delete(id);
  if (id === runningId) runningId = undefined;
  task.cleanup();
  if (task.budget && performance.now() >= task.budget.deadline) {
    error = new Error("YAML worker timeout");
    task.budget.failure = error;
  }
  if (error) task.reject(error);
  else task.resolve(value);
  dispatch();
}

function dispatch(): void {
  if (retiringIdle || runningId !== undefined) return;
  const next = inflight.entries().next().value;
  if (!next) return scheduleIdleTerminate();
  const [id, task] = next;
  // The event loop can deliver a message before an already-due timer.
  if (task.budget && performance.now() >= task.budget.deadline) {
    return complete(id, new Error("YAML worker timeout"));
  }
  runningId = id;
  try {
    const worker = ensureWorker();
    worker.ref();
    worker.postMessage({ id, ...task.payload });
  } catch (error) {
    complete(id, error instanceof Error ? error : new Error(String(error)));
  }
}

function ensureWorker(): Worker {
  if (activeWorker) return activeWorker;
  const worker = new Worker(WORKER_URL, {
    resourceLimits: { maxOldGenerationSizeMb: yamlWorkerMaxOldGenerationMb() }
  });
  worker.unref();
  worker.on("message", (msg: {
    id: number;
    ok: boolean;
    result?: unknown;
    error?: { message?: unknown; name?: unknown; linePos?: unknown };
  }) => {
    if (activeWorker !== worker || msg.id !== runningId) return;
    complete(msg.id, msg.ok ? undefined : reconstructError(msg.error ?? {}), msg.result);
  });
  const retire = (error: Error) => {
    // Idle termination is asynchronous. Ignore a retired worker's late events.
    if (activeWorker !== worker) return;
    activeWorker = null;
    if (runningId !== undefined) complete(runningId, error);
  };
  worker.on("error", (error) => retire(error instanceof Error ? error : new Error(String(error))));
  worker.on("exit", code => retire(new Error(`YAML parse worker exited unexpectedly with code ${code}`)));
  activeWorker = worker;
  return worker;
}

function runInWorker<T>(payload: {
  op: "parse" | "parseManifest" | "parseJson" | "parseJsonSplitEntries" | "readJsonSplitEntries" | "stringify";
  text?: string;
  json?: boolean;
  compiledMaxBytes?: number;
  value?: unknown;
}): Promise<T> {
  const budget = readBudget.getStore();
  if (budget) {
    if (budget.failure) return Promise.reject(budget.failure);
    if (budget.signal?.aborted) return Promise.reject(budget.signal.reason);
    if (readSourceCount >= READ_SOURCE_CAPACITY || performance.now() >= budget.deadline) {
      budget.failure = new Error(readSourceCount >= READ_SOURCE_CAPACITY ? "YAML worker capacity exhausted" : "YAML worker timeout");
      return Promise.reject(budget.failure);
    }
    readSourceCount++;
  }
  clearIdleTimer();
  const id = nextTaskId++;
  return new Promise<T>((resolve, reject) => {
    const cancel = (error: Error) => {
      if (!inflight.has(id)) return;
      if (budget) budget.failure = error;
      if (id === runningId && activeWorker) {
        const worker = activeWorker;
        activeWorker = null;
        void worker.terminate();
      }
      complete(id, error);
    };
    const abort = () => cancel(new DOMException("YAML parse aborted", "AbortError"));
    const timer = budget ? setTimeout(() => cancel(new Error("YAML worker timeout")),
      Math.max(1, budget.deadline - performance.now())) : undefined;
    budget?.signal?.addEventListener("abort", abort, { once: true });
    inflight.set(id, {
      budget, payload, resolve: value => resolve(value as T), reject,
      cleanup() {
        if (!budget) return;
        readSourceCount--;
        clearTimeout(timer);
        budget.signal?.removeEventListener("abort", abort);
      }
    });
    dispatch();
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

/** Parse access YAML off the event loop once the document reaches the large-file threshold. */
export async function parseAccessYamlDocument(text: string): Promise<unknown> {
  if (text.length >= OFF_THREAD_YAML_THRESHOLD_BYTES) {
    return parseYamlOffMainThread(text);
  }
  const { parse } = await import("yaml");
  return parse(text);
}

/**
 * Stringify an access document off the event loop when the JSON estimate is
 * already large. `stringifySafe` stays the small-document path so alias rules
 * remain identical.
 */
export async function stringifyAccessYamlDocument(value: unknown): Promise<string> {
  const estimate = JSON.stringify(value)?.length ?? 0;
  if (estimate >= OFF_THREAD_YAML_THRESHOLD_BYTES / 2) {
    const res = await runInWorker<{ ok: true; value: string }>({
      op: "stringify",
      value
    });
    return res.value;
  }
  const { stringifySafe } = await import("./yaml-safe.js");
  return stringifySafe(value, { lineWidth: 0 });
}

/**
 * {@link parseYamlOffMainThread} that also returns the value's JSON text when it
 * survives a JSON round trip unchanged and stays within `maxBytes`, computed in
 * the worker (REQ-0173 SC-10).
 */
export async function parseYamlOffMainThreadCompiled(
  text: string,
  options: { json?: boolean; maxBytes: number }
): Promise<{ value: unknown; compiledPayload?: string }> {
  const res = await runInWorker<{ ok: true; value: unknown; compiledPayload?: string }>({
    op: "parse",
    text,
    json: Boolean(options.json),
    compiledMaxBytes: options.maxBytes
  });
  return { value: res.value, compiledPayload: res.compiledPayload };
}

export async function parseJsonOffMainThread(text: string): Promise<unknown> {
  const res = await runInWorker<{ ok: true; value: unknown }>({ op: "parseJson", text });
  return res.value;
}

export type SplitJsonLedgerEntries = {
  ok: true;
  window: unknown;
  checkpoint: unknown;
  verifiedPlan: unknown;
  ledger: {
    latestSeq?: number;
    latestHash?: string;
    cutoverFrozen?: boolean;
    seenOperations?: unknown;
  };
  entryJson: string[];
};

/** Parse a large JSON ledger off the event loop and return each entry as its own JSON text. */
export async function parseJsonSplitEntriesOffMainThread(text: string): Promise<SplitJsonLedgerEntries> {
  return runInWorker<SplitJsonLedgerEntries>({ op: "parseJsonSplitEntries", text });
}

/** Read and split a large JSON ledger in the worker so the file text never crosses onto the event loop. */
export async function readJsonSplitEntriesOffMainThread(filePath: string): Promise<SplitJsonLedgerEntries> {
  return runInWorker<SplitJsonLedgerEntries>({ op: "readJsonSplitEntries", text: filePath });
}

export async function parseManifestOffMainThread(
  text: string
): Promise<WorkerManifestParseOutcome> {
  return runInWorker<WorkerManifestParseOutcome>({
    op: "parseManifest",
    text
  });
}
