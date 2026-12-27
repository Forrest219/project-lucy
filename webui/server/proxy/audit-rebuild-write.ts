import { guardRecoveryJob } from "../recovery/guard-job.js";
/**
 * P1-47 W1: off-thread inferred-turn write_slice + PASSIVE checkpoint.
 * Keeps better-sqlite3 sync I/O off the Fastify event loop so livez can answer.
 */
import { auditProjectionSql } from "./audit-projection-sql.js";
import { AuditTestFaultError } from "./audit-test-faults.js";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";

export type RebuildTurnWrite = {
  id: string;
  inquiryNo: number;
  userId: string;
  startedAt: string;
  endedAt: string;
  callCount: number;
  businessCallCount: number;
  toolSummary: string;
  sourceSummary: string;
  questionSummary: string;
  confidence: string;
  evidenceJson: string;
  client: string | null;
  sessionId: string | null;
  createdAt: string;
  updatedAt: string;
  accessLogIds: number[];
};

export type WriteSliceOffThreadResult = {
  written: number;
  accessLogId?: number;
  writeMs: number;
  checkpointMs: number;
  busy: number;
  log: number;
  checkpointed: number;
};

type Pending = {
  resolve: (value: WriteSliceOffThreadResult) => void;
  reject: (error: Error) => void;
};

type Writer = {
  worker: Worker;
  pending: Map<number, Pending>;
};

let active: Writer | null = null;
let nextId = 1;

function workerFile(): string {
  return fileURLToPath(new URL("./audit-rebuild-write-worker.mjs", import.meta.url));
}

function ensureWriter(): Writer {
  if (active) return active;
  const worker = new Worker(workerFile(), { workerData: auditProjectionSql });
  const pending = new Map<number, Pending>();
  const writer = { worker, pending };
  active = writer;

  // closeAuditDb starts shutdown without waiting. The next writer may already
  // be serving requests when this worker emits error or exit.
  function retire(error: Error): void {
    if (active === writer) active = null;
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  }

  worker.on("message", (msg: {
    id?: number;
    ok?: boolean;
    error?: string;
    code?: string;
    accessLogId?: number;
    written?: number;
    writeMs?: number;
    checkpointMs?: number;
    busy?: number;
    log?: number;
    checkpointed?: number;
  }) => {
    if (msg?.id == null) return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (!pending.size) worker.unref();
    if (!msg.ok) {
      const error = msg.code === "audit_tx_abort_failure"
        ? new AuditTestFaultError("audit_tx_abort_failure")
        : new Error(msg.error ?? "rebuild write worker failed");
      if (msg.code) Object.assign(error, { code: msg.code });
      entry.reject(error);
      return;
    }
    entry.resolve({
      written: msg.written ?? 0,
      accessLogId: msg.accessLogId,
      writeMs: msg.writeMs ?? 0,
      checkpointMs: msg.checkpointMs ?? 0,
      busy: msg.busy ?? 0,
      log: msg.log ?? -1,
      checkpointed: msg.checkpointed ?? -1
    });
  });
  worker.on("error", retire);
  worker.on("exit", (code) => {
    retire(new Error(`rebuild write worker exited with code ${code}`));
  });
  return writer;
}

function postWorkerJob(
  payload: Record<string, unknown>
): Promise<WriteSliceOffThreadResult> {
  return guardRecoveryJob("audit-rebuild", () => sendJob(payload));
}

function sendJob(payload: Record<string, unknown>): Promise<WriteSliceOffThreadResult> {
  const id = nextId;
  nextId += 1;
  return new Promise((resolve, reject) => {
    const { worker, pending } = ensureWriter();
    worker.ref();
    pending.set(id, { resolve, reject });
    try {
      worker.postMessage({ id, ...payload });
    } catch (error) {
      pending.delete(id);
      if (!pending.size) worker.unref();
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** Serialize projection with inferred-turn rebuild writes on the same WAL. */
export async function runAuditProjectionOffThread(
  dbPath: string,
  projection: {
    row: Record<string, unknown>;
    spans: readonly object[];
    inquiryTurnId: string | null;
    abortBeforeCommit: boolean;
  }
): Promise<number> {
  // writeLog holds its audit-log ticket through this acknowledgement. A fresh
  // audit-rebuild ticket here would reject the last write of a draining request.
  const { accessLogId } = await sendJob({ type: "access_log", dbPath, projection });
  if (!Number.isSafeInteger(accessLogId) || !accessLogId || accessLogId < 1) {
    throw new Error("audit projection did not return a committed row");
  }
  return accessLogId;
}

/** Delete a chunk of inferred turns off the request event loop. */
export function runDeleteWindowOffThread(
  dbPath: string,
  turnIds: string[]
): Promise<WriteSliceOffThreadResult> {
  return postWorkerJob({ type: "delete_window", dbPath, turnIds });
}

/** Write turns then PASSIVE checkpoint inside the worker thread. */
export function runWriteSliceOffThread(
  dbPath: string,
  turns: RebuildTurnWrite[]
): Promise<WriteSliceOffThreadResult> {
  return postWorkerJob({ type: "write_slice", dbPath, turns });
}

export async function closeRebuildWriteWorker(): Promise<void> {
  if (!active) return;
  const current = active.worker;
  active = null;
  const id = nextId;
  nextId += 1;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      void current.terminate().finally(resolve);
    }, 2000);
    const onMessage = (msg: { id?: number; ok?: boolean }) => {
      if (msg?.id !== id) return;
      clearTimeout(timer);
      current.off("message", onMessage);
      void current.terminate().finally(resolve);
    };
    current.on("message", onMessage);
    try {
      current.postMessage({ id, type: "close" });
    } catch {
      clearTimeout(timer);
      void current.terminate().finally(resolve);
    }
  });
}
