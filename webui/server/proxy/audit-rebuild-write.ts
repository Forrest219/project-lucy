import { AUDIT_WRITE_ADMISSION_MS } from "../audit/write-admission.js";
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

// The SQLite busy timeout is 5s. A writer with no completed job for 30s
// must be retired. Never race a timeout promise against a live writer.
const NO_PROGRESS_MS = 30_000;

/** Definite pre-write miss, distinct from a failed or unacknowledged commit. */
export class AuditSnapshotMissing extends Error {}

export class AuditProjectionOutcomeUnknown extends Error {
  readonly code = "AUDIT_PROJECTION_OUTCOME_UNKNOWN";
  constructor(readonly operationId: string | null, cause: Error) {
    super("audit projection outcome unknown; check the original operation before retrying", { cause });
  }
}

type Pending = {
  resolve: (value: WriteSliceOffThreadResult) => void;
  reject: (error: Error) => void;
  interrupted: (cause: Error) => void;
};

type Writer = {
  worker: Worker;
  pending: Map<number, Pending>;
  watchdog?: NodeJS.Timeout;
  stopping?: Error;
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
  const writer: Writer = { worker, pending };
  active = writer;

  // closeAuditDb starts shutdown without waiting. The next writer may already
  // be serving requests when this worker emits error or exit.
  function retire(error: Error): void {
    if (active === writer) active = null;
    clearTimeout(writer.watchdog);
    for (const entry of pending.values()) entry.interrupted(error);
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
    if (msg?.id == null || writer.stopping) return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (pending.size) writer.watchdog?.refresh();
    else {
      clearTimeout(writer.watchdog);
      writer.watchdog = undefined;
      worker.unref();
    }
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
  worker.on("error", (error) => {
    writer.stopping ??= error instanceof Error ? error : new Error(String(error));
    if (active === writer) active = null;
  });
  worker.on("exit", (code) => {
    retire(writer.stopping ?? new Error(`rebuild write worker exited with code ${code}`));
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
    const writer = ensureWriter();
    if (writer.stopping) {
      reject(writer.stopping);
      return;
    }
    const { worker, pending } = writer;
    worker.ref();
    pending.set(id, {
      resolve, reject,
      interrupted: (cause) => reject(payload.type === "access_log"
        ? new AuditProjectionOutcomeUnknown(typeof payload.operationId === "string" ? payload.operationId : null, cause)
        : cause)
    });
    try {
      worker.postMessage({ id, ...payload });
      writer.watchdog ??= setTimeout(() => {
        writer.stopping ??= new Error("audit write worker stalled");
        // Only exit settles pending jobs. A slow native commit can outlive
        // terminate(), and its recovery ticket must remain held until then.
        void worker.terminate().catch(() => {});
      }, NO_PROGRESS_MS);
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
  identity: string,
  projection: {
    row: Record<string, unknown>;
    spans: readonly object[];
    inquiryTurnId: string | null;
    abortBeforeCommit: boolean;
    reusedSnapshotHash?: string;
  }
): Promise<number> {
  // writeLog holds its audit-log ticket through this acknowledgement. A fresh
  // audit-rebuild ticket here would reject the last write of a draining request.
  const operationId = typeof projection.row.operationId === "string" ? projection.row.operationId : null;
  const deadline = process.hrtime.bigint() + BigInt(AUDIT_WRITE_ADMISSION_MS) * 1_000_000n;
  const { accessLogId } = await sendJob({ type: "access_log", dbPath, identity, projection, operationId, deadline })
    .catch((error) => {
      if (error?.code === "AUDIT_SNAPSHOT_MISSING") throw new AuditSnapshotMissing("audit snapshot no longer present");
      if (!(error instanceof AuditProjectionOutcomeUnknown) && error?.code === "AUDIT_PROJECTION_OUTCOME_UNKNOWN") {
        throw new AuditProjectionOutcomeUnknown(operationId, error);
      }
      throw error;
    });
  if (!Number.isSafeInteger(accessLogId) || !accessLogId || accessLogId < 1) {
    throw new AuditProjectionOutcomeUnknown(operationId, new Error("missing committed row ID"));
  }
  return accessLogId;
}

/** Delete a chunk of inferred turns off the request event loop. */
export function runDeleteWindowOffThread(
  dbPath: string,
  turnIds: string[],
  identity?: string
): Promise<WriteSliceOffThreadResult> {
  return postWorkerJob({ type: "delete_window", dbPath, turnIds, identity });
}

/** Write turns then PASSIVE checkpoint inside the worker thread. */
export function runWriteSliceOffThread(
  dbPath: string,
  turns: RebuildTurnWrite[],
  identity?: string
): Promise<WriteSliceOffThreadResult> {
  return postWorkerJob({ type: "write_slice", dbPath, turns, identity });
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
