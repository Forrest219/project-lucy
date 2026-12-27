/**
 * Readonly audit summary worker client.
 *
 * Spawns a one-shot Worker per request to run the heavy COUNT/SUM/GROUP BY
 * aggregates without blocking the main event loop.
 * Callers must already hold a withHeavyWorkPermit("audit_summary") permit.
 */
import { Worker } from "node:worker_threads";
import { admitAuditTask } from "./audit-worker-recovery.js";
import { WorkloadCapacityBusyError } from "../runtime/heavy-work-capacity.js";

export class AuditSummaryTimeoutError extends Error {
  code = "AUDIT_SUMMARY_TIMEOUT";
  constructor() {
    super("audit summary worker timed out");
    this.name = "AuditSummaryTimeoutError";
  }
}

export type AuditSummaryWorkerInput = {
  dbPath: string;
  /** Full SELECT … SUM(CASE WHEN …) … FROM access_log WHERE … query */
  sumSql: string;
  /** Full SELECT primary_status, outcome, COUNT(*) … GROUP BY … query */
  groupBySql: string;
  /** Optional list COUNT(*) query; its result is returned as `total`. */
  countSql?: string;
  /** Named params object used by both queries */
  params: Record<string, string | null>;
  /** Max ms to wait before the Worker is terminated (default 4 000) */
  busyTimeoutMs?: number;
};

export type AuditSummaryWorkerResult = {
  summaryRow: {
    protocol_calls: number | null;
    business_calls: number | null;
    denied_calls: number | null;
    data_bearing_calls: number | null;
  };
  primaryStatusGroups: Array<{
    primary_status: string | null;
    outcome: string | null;
    cnt: number;
  }>;
  total?: number;
};

export async function runAuditSummaryInWorker(
  input: AuditSummaryWorkerInput,
  timeoutMs: number
): Promise<AuditSummaryWorkerResult> {
  const release = process.env.LUCY_RECOVERY_ONLINE === "1" ? await admitAuditTask("audit-read") : undefined;
  if (release === null) throw new WorkloadCapacityBusyError();
  return new Promise<AuditSummaryWorkerResult>((resolve, reject) => {
    let settled = false;
    function settle(fn: () => void): void {
      if (settled) return;
      settled = true;
      fn();
    }

    let worker: Worker;
    try {
      worker = new Worker(new URL("./audit-summary-worker.mjs", import.meta.url), {
        execArgv: [],
        workerData: input
      });
    } catch (error) {
      release?.();
      throw error;
    }
    if (release) worker.once("exit", release);

    const timer = setTimeout(() => {
      void worker.terminate();
      settle(() => reject(new AuditSummaryTimeoutError()));
    }, timeoutMs);

    worker.on("message", (message: { result?: AuditSummaryWorkerResult; error?: string }) => {
      clearTimeout(timer);
      void worker.terminate();
      if (message.error) {
        settle(() => reject(new Error(`audit_summary_worker: ${message.error}`)));
      } else {
        settle(() => resolve(message.result!));
      }
    });

    worker.on("error", (err) => {
      clearTimeout(timer);
      void worker.terminate();
      settle(() => reject(err));
    });

    worker.on("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) settle(() => reject(new Error(`audit_summary_worker_exited:${code}`)));
    });
  });
}
