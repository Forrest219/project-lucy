import { fork, type ChildProcess } from "node:child_process";
import { boundedNodeChildEnv } from "./runtime/bounded-child-env.js";
import { isProcessShuttingDown, type AdmitTicket } from "./runtime/process-drain.js";
import type { PublishPendingSnapshot } from "./publish-workbench-state.js";
import type { PublishImpact } from "./publish-impact.js";

const limits = {
  deadlineMs: 55_000,
  heapMiB: 1024,
  ipcBytes: 8 * 1024 * 1024,
  responseBytes: 32 * 1024 * 1024
};
const failures = {
  BUSY: [429, "工作台正在分析待发布变更，请稍后刷新。"],
  CHANGED: [409, "读取期间发布内容或基线已变化，请刷新工作台。"],
  LIMIT: [422, "待发布的文件或差异过大，请拆分大型文件或缩小本次变更范围后重试。"],
  TIMEOUT: [504, "工作台分析超时，请稍后刷新或缩小变更范围。"],
  UNAVAILABLE: [503, "暂时无法完成工作台分析，请稍后刷新。"]
} as const;

export class PublishDiffError extends Error {
  readonly code: string;
  readonly statusCode: number;
  constructor(reason: keyof typeof failures) {
    super(failures[reason][1]);
    this.statusCode = failures[reason][0];
    this.code = "PUBLISH_DIFF_" + reason;
  }
}

export function checkDiffSize(bytes: number): void {
  if (bytes > limits.responseBytes) throw new PublishDiffError("LIMIT");
}

interface ImpactJob {
  projectRoot: string;
  configDir: string;
  snapshot: PublishPendingSnapshot;
}

type WorkerResult = { status: "ok"; impact: PublishImpact } | { status: "CHANGED" | "LIMIT" };

// Settle only on close (including failed spawn). A late result never replaces
// the caller's cancellation or timeout, and a failed process cannot report OK.
function isolatedImpact(job: ImpactJob, signal: AbortSignal): Promise<PublishImpact> {
  signal.throwIfAborted();
  const input = { projectRoot: job.projectRoot, snapshot: job.snapshot };
  const message = { input, parentPid: process.pid, maxBytes: limits.ipcBytes };
  if (Buffer.byteLength(JSON.stringify(message)) > limits.ipcBytes) throw new PublishDiffError("LIMIT");
  return new Promise((resolve, reject) => {
    const child: ChildProcess = fork(new URL("./publish-impact-worker.mjs", import.meta.url), [], {
      // scan and pendingDigest sort logical paths with localeCompare. Match
      // the parent's collation without forwarding its full environment.
      env: boundedNodeChildEnv({
        LUCY_CONTENT_ROOT: job.configDir,
        TMPDIR: process.env.TMPDIR,
        LANG: process.env.LANG,
        LC_ALL: process.env.LC_ALL,
        LC_COLLATE: process.env.LC_COLLATE
      }, limits.heapMiB),
      execArgv: ["--max-old-space-size=" + limits.heapMiB, "--max-semi-space-size=8"],
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"]
    });
    let result: WorkerResult | undefined;
    let failed = false;
    function stop() {
      if (failed) return;
      failed = true;
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
    signal.addEventListener("abort", stop, { once: true });
    child.on("error", stop);
    child.once("disconnect", () => { if (!result) stop(); });
    child.once("message", (message: WorkerResult) => { result = message; });
    child.once("close", code => {
      signal.removeEventListener("abort", stop);
      if (!failed && code === 0 && result) {
        if (result.status === "LIMIT" || result.status === "CHANGED") {
          return reject(new PublishDiffError(result.status));
        }
        if (result.status === "ok" && result.impact?.pendingDigest === input.snapshot.pendingDigest
            && result.impact.counts?.files === input.snapshot.changes.length
            && Array.isArray(result.impact.tables) && Array.isArray(result.impact.unresolved)) {
          return resolve(result.impact);
        }
      }
      reject(new PublishDiffError("UNAVAILABLE"));
    });
    try {
      child.send(message, error => { if (error) stop(); });
    } catch {
      stop();
    }
  });
}

let active = false;

// The single slot covers all phases, even while preparation or evidence
// reads settle after cancellation. Never queue another memory-heavy job.
export async function runPublishDiff(
  read: (impact: (job: ImpactJob) => Promise<PublishImpact>, signal: AbortSignal) => Promise<string>,
  signal: AbortSignal,
  ticket?: AdmitTicket
): Promise<string> {
  if (active) throw new PublishDiffError("BUSY");
  active = true;
  const controller = new AbortController();
  const deadline = performance.now() + limits.deadlineMs;
  let cancel!: (error: PublishDiffError) => void;
  const cancelled = new Promise<never>((_, reject) => { cancel = reject; });
  const stop = (reason: "TIMEOUT" | "UNAVAILABLE") => {
    if (controller.signal.aborted) return;
    const error = new PublishDiffError(reason);
    cancel(error);
    controller.abort(error);
  };
  const disconnected = () => stop("UNAVAILABLE");
  const timeout = setTimeout(() => stop("TIMEOUT"), limits.deadlineMs);
  const drain = setInterval(() => { if (isProcessShuttingDown()) stop("UNAVAILABLE"); }, 100);
  signal.addEventListener("abort", disconnected, { once: true });
  const work = Promise.resolve().then(async () => {
    if (signal.aborted || isProcessShuttingDown()) disconnected();
    controller.signal.throwIfAborted();
    const value = await read(job => {
      if (performance.now() >= deadline) throw new PublishDiffError("TIMEOUT");
      if (isProcessShuttingDown()) disconnected();
      return isolatedImpact(job, controller.signal);
    }, controller.signal);
    if (performance.now() >= deadline) throw new PublishDiffError("TIMEOUT");
    return value;
  }).finally(() => {
    active = false;
    clearTimeout(timeout);
    clearInterval(drain);
    signal.removeEventListener("abort", disconnected);
  });
  ticket?.registerSettle(() => work.then(() => undefined, () => undefined));
  try {
    return await Promise.race([work, cancelled]);
  } catch (error) {
    if (error instanceof PublishDiffError) throw error;
    throw new PublishDiffError("UNAVAILABLE");
  }
}
