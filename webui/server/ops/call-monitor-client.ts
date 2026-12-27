import { Worker } from "node:worker_threads";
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
// Client settlement is independent of exit (native SQLite can delay terminate()).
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
    let worker: Worker | undefined;
    let settled = false;
    const abort = () => finish();
    const timer = setTimeout(() => finish("CALL_MONITOR_TIMEOUT"), TIMEOUT_MS);

    function finish(code: keyof typeof errors = "CALL_MONITOR_UNAVAILABLE", data?: CallMonitorSnapshot) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (performance.now() >= deadline) reject(new CallMonitorError("CALL_MONITOR_TIMEOUT"));
      else if (data) resolve(data);
      else reject(new CallMonitorError(code));

      if (worker) void worker.terminate().catch(() => undefined);
      else release();
    }

    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    void Promise.resolve().then(prepare).then(job => {
      if (settled) return;
      if (performance.now() >= deadline) return finish("CALL_MONITOR_TIMEOUT");
      worker = new Worker(new URL("./call-monitor-worker.mjs", import.meta.url), {
        workerData: job,
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: 256 }
      });
      worker.once("exit", () => {
        release();
        if (!settled) finish();
      });
      worker.once("error", abort);
      worker.once("messageerror", abort);
      worker.once("message", (message: WorkerResult) => {
        if (message?.ok) finish(undefined, message.data);
        else finish(message?.limit ? "CALL_MONITOR_LIMIT" : "CALL_MONITOR_UNAVAILABLE");
      });
    }).catch(abort);
  });
}
