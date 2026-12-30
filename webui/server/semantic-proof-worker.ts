import { Worker } from "node:worker_threads";
import { buildSourceGraph } from "./semantic-source-graph.js";
import { projectProofFiles } from "./semantic-proof-projection.js";
import { OFF_THREAD_YAML_THRESHOLD_BYTES, yamlWorkerMaxOldGenerationMb } from "./yaml-parse-async.js";

type Graph = ReturnType<typeof buildSourceGraph>;
type Projection = Awaited<ReturnType<typeof projectProofFiles>>;
type Reply = Omit<Graph, "closure"> | Projection;
type Job = {
  files: Map<string, Buffer>;
  connectionId?: string;
  deadline: number;
  finish: (error?: Error, result?: Reply) => void;
};

function needsWorker(files: Map<string, Buffer>) {
  // A directory of thousands of short overlays is also expensive to parse.
  if (files.size >= 128) return true;
  let bytes = 0;
  for (const file of files.values()) {
    bytes += file.byteLength;
    if (bytes >= OFF_THREAD_YAML_THRESHOLD_BYTES) return true;
  }
  return false;
}

// One warm worker across the sequential before/after and per-connection reads.
// Queued views stay in the parent until dispatched so retiring a stalled worker
// never drops a different caller's work or replays the interrupted operation.
const jobs = new Map<number, Job>();
let nextId = 0;
let running: number | undefined;
let active: Worker | undefined;
let retiring: Worker | undefined;
let idle: NodeJS.Timeout | undefined;

function retire(worker: Worker) {
  if (active !== worker) return;
  active = undefined;
  // Termination is asynchronous. Only the exit event releases the memory
  // slot, even if terminate() rejects. Queued deadlines continue independently.
  retiring = worker;
  void worker.terminate().catch(() => { /* still waiting for physical exit */ });
}

function getWorker() {
  if (active) return active;
  const worker = new Worker(new URL("./semantic-proof-worker.mjs", import.meta.url), {
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: yamlWorkerMaxOldGenerationMb() }
  });
  worker.on("message", ({ id, error, result }) => {
    if (active !== worker || running !== id) return;
    jobs.get(id)?.finish(error ? new Error(error) : undefined, result);
  });
  worker.on("error", (error) => {
    if (active !== worker) return;
    retire(worker);
    if (running !== undefined) {
      jobs.get(running)?.finish(error instanceof Error ? error : new Error("semantic_proof_worker_failed"));
    }
  });
  worker.once("exit", (code) => {
    if (retiring === worker) {
      retiring = undefined;
      dispatch();
    } else if (active === worker) {
      active = undefined;
      if (running !== undefined) jobs.get(running)?.finish(new Error("semantic_proof_worker_exit:" + code));
    }
  });
  active = worker;
  return worker;
}

function dispatch() {
  if (retiring || running !== undefined) return;
  clearTimeout(idle);
  const next = jobs.entries().next().value;
  if (!next) {
    const worker = active;
    if (worker) {
      worker.unref();
      idle = setTimeout(() => retire(worker), 15_000);
      idle.unref();
    }
    return;
  }
  const [id, job] = next;
  if (Date.now() >= job.deadline) return job.finish(new Error("semantic_proof_worker_timeout"));
  running = id;
  try {
    const worker = getWorker();
    worker.ref();
    worker.postMessage({ id, files: job.files, connectionId: job.connectionId });
  } catch (error) {
    job.finish(error instanceof Error ? error : new Error("semantic_proof_worker_failed"));
  }
}

function offload(files: Map<string, Buffer>, deadline: number, connectionId?: string): Promise<Reply> {
  if (jobs.size >= 20) return Promise.reject(new Error("semantic_proof_worker_busy"));
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      if (running === id && active) retire(active);
      jobs.get(id)?.finish(new Error("semantic_proof_worker_timeout"));
    }, Math.max(1, deadline - Date.now()));
    jobs.set(id, {
      files, connectionId, deadline,
      finish(error, result) {
        clearTimeout(timer);
        jobs.delete(id);
        if (running === id) running = undefined;
        if (Date.now() >= deadline) reject(new Error("semantic_proof_worker_timeout"));
        else if (error || !result) reject(error ?? new Error("semantic_proof_worker_invalid_reply"));
        else resolve(result);
        dispatch();
      }
    });
    dispatch();
  });
}

export async function buildProofGraph(files: Map<string, Buffer>, deadline = Date.now() + 60_000): Promise<Graph> {
  if (!needsWorker(files)) return buildSourceGraph(files);
  const result = await offload(files, deadline);
  if (Array.isArray(result)) throw new Error("semantic_proof_worker_invalid_graph");
  // closure captures the Map created by buildSourceGraph. Populate that exact
  // Map to keep the authoritative traversal, including cycles and missing keys.
  const graph = buildSourceGraph(new Map());
  for (const [key, node] of result.sources) graph.sources.set(key, node);
  graph.invalid = result.invalid;
  return graph;
}

export async function loadProofProjection(
  files: Map<string, Buffer>, connectionId: string, deadline = Date.now() + 60_000
): Promise<Projection> {
  if (!needsWorker(files)) return projectProofFiles(files, connectionId);
  const result = await offload(files, deadline, connectionId);
  if (!Array.isArray(result)) throw new Error("semantic_proof_worker_invalid_projection");
  return result;
}
