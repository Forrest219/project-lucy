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
    if (activeWorker !== worker) return;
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
    // Idle termination is asynchronous. Its final events can arrive after a
    // successor owns the queue and must never reject the successor's tasks.
    if (activeWorker !== worker) return;
    activeWorker = null;
    failAllInflight(error instanceof Error ? error : new Error(String(error)));
  });
  worker.on("exit", (code) => {
    if (activeWorker !== worker) return;
    activeWorker = null;
    if (inflight.size > 0) {
      failAllInflight(new Error(`YAML parse worker exited unexpectedly with code ${code}`));
    }
  });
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
