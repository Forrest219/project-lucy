/**
 * REQ-0314 T9 — read-only governance per-Agent P95 worker client.
 * Callers hold a `withHeavyWorkPermit({ class: "audit_summary", ... })` permit.
 */
import { Worker } from "node:worker_threads";
import type {
  GovernanceAgentP95Input,
  GovernanceAgentP95Row
} from "./governance-agent-p95-core.js";

export class GovernanceAgentP95TimeoutError extends Error {
  code = "GOVERNANCE_P95_TIMEOUT";
  statusCode = 503;
  constructor() {
    super("governance agent p95 worker timed out");
    this.name = "GovernanceAgentP95TimeoutError";
  }
}

export function governanceAgentP95TimeoutMs(): number {
  const raw = Number(process.env.LUCY_GOVERNANCE_P95_WORKER_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 8_000;
}

export function runGovernanceAgentP95InWorker(
  dbPath: string,
  input: GovernanceAgentP95Input,
  timeoutMs = governanceAgentP95TimeoutMs()
): Promise<GovernanceAgentP95Row[]> {
  return new Promise<GovernanceAgentP95Row[]>((resolve, reject) => {
    let settled = false;
    const settle = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      fn();
    };
    const worker = new Worker(
      new URL("./governance-agent-p95-worker.mjs", import.meta.url),
      {
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: 256 },
        workerData: { dbPath, input }
      }
    );
    worker.unref();
    const timer = setTimeout(() => {
      void worker.terminate();
      settle(() => reject(new GovernanceAgentP95TimeoutError()));
    }, timeoutMs);
    timer.unref?.();
    worker.once(
      "message",
      (message: { result?: GovernanceAgentP95Row[]; error?: string }) => {
        clearTimeout(timer);
        void worker.terminate();
        if (message?.error) {
          settle(() => reject(new Error(`governance_p95_worker: ${message.error}`)));
        } else {
          settle(() => resolve(Array.isArray(message?.result) ? message.result : []));
        }
      }
    );
    worker.once("error", (error) => {
      clearTimeout(timer);
      void worker.terminate();
      settle(() =>
        reject(new Error(`governance_p95_worker: ${error instanceof Error ? error.message : String(error)}`))
      );
    });
    worker.once("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        settle(() => reject(new Error(`governance_p95_worker_exited:${code}`)));
      }
    });
  });
}
