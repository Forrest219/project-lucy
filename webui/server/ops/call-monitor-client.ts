import { fork, type ChildProcess } from "node:child_process";
import { boundedNodeChildEnv } from "../runtime/bounded-child-env.js";
import type { AdmitTicket } from "../runtime/process-drain.js";
import type { CallMonitorRange, CallMonitorSnapshot } from "../proxy/audit.js";

export type CallMonitorJob = {
  dbPath: string;
  range: CallMonitorRange;
  now: Date;
  thresholds: CallMonitorSnapshot["slo"]["thresholds"];
};

const errors = {
  CALL_MONITOR_BUSY: [429, "调用监控查询繁忙，请稍后重试"],
  CALL_MONITOR_LIMIT: [422, "统计数据超出资源限制，请缩短查询窗口"],
  CALL_MONITOR_TIMEOUT: [504, "调用监控查询超时，请稍后重试"],
  CALL_MONITOR_UNAVAILABLE: [503, "暂时无法读取调用统计，请稍后重试"]
} as const;

export class CallMonitorError extends Error {
  readonly statusCode: number;
  constructor(readonly code: keyof typeof errors) {
    super(errors[code][1]);
    this.statusCode = errors[code][0];
  }
}

const TIMEOUT_MS = 15_000;
let active = 0;

type WorkerResult = { ok: true; data: CallMonitorSnapshot } | { ok: false; limit: boolean };

// No waiting queue: resolving a path and starting a worker both consume a slot.
// Client settlement is independent of process exit, even inside native SQLite.
export function runCallMonitor(
  prepare: () => Promise<CallMonitorJob>,
  signal?: AbortSignal,
  ticket?: AdmitTicket
): Promise<CallMonitorSnapshot> {
  if (active >= 2) return Promise.reject(new CallMonitorError("CALL_MONITOR_BUSY"));
  active++;
  return new Promise((resolve, reject) => {
    let release!: () => void;
    const stopped = new Promise<void>(done => {
      release = () => {
        active--;
        done();
      };
    });
    ticket?.registerSettle(() => stopped);
    const deadline = performance.now() + TIMEOUT_MS;
    let worker: ChildProcess | undefined;
    let settled = false;
    let exitGrace: NodeJS.Timeout | undefined;
    function forceStop() {
      if (worker?.pid && worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
    }
    const abort = () => finish();
    const timer = setTimeout(() => finish("CALL_MONITOR_TIMEOUT"), TIMEOUT_MS);

    function finish(code: keyof typeof errors = "CALL_MONITOR_UNAVAILABLE", data?: CallMonitorSnapshot, replied = false) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (performance.now() >= deadline) reject(new CallMonitorError("CALL_MONITOR_TIMEOUT"));
      else if (data) resolve(data);
      else reject(new CallMonitorError(code));

      if (!worker) release();
      // A reply means SQLite is already closed. Allow normal exit first.
      // For abort or timeout, a busy native step must not hold the slot.
      else if (replied) exitGrace = setTimeout(forceStop, 500);
      else forceStop();
    }

    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    void Promise.resolve().then(prepare).then(job => {
      if (settled) return;
      if (performance.now() >= deadline) return finish("CALL_MONITOR_TIMEOUT");
      // Node's parent --max-old-space-size can override a worker_thread's
      // resourceLimits. A new V8 process with no inherited NODE_OPTIONS enforces
      // the limit even when the supervisor has set a larger parent budget.
      worker = fork(new URL("./call-monitor-worker.mjs", import.meta.url), [], {
        env: boundedNodeChildEnv({ TMPDIR: process.env.TMPDIR }, 256),
        execArgv: ["--max-old-space-size=256", "--max-semi-space-size=1"],
        serialization: "advanced",
        stdio: ["ignore", "ignore", "ignore", "ipc"]
      });
      // close also fires for a failed spawn with no PID and no exit event.
      worker.once("close", () => {
        clearTimeout(exitGrace);
        release();
        if (!settled) finish();
      });
      worker.on("error", abort);
      worker.once("disconnect", abort);
      worker.once("message", (message: WorkerResult) => {
        if (message?.ok) finish(undefined, message.data, true);
        else finish(message?.limit ? "CALL_MONITOR_LIMIT" : "CALL_MONITOR_UNAVAILABLE", undefined, true);
      });
      worker.send({ job, parentPid: process.pid }, error => { if (error) abort(); });
    }).catch(abort);
  });
}
