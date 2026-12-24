// REQ-0289 v0.6 R2 — single-page reconciliation read worker (cold start, exit after one job).
//
// Read-only private SQLite connection with zero busy timeout; explicit transaction
// is taken by the core via db.transaction (BEGIN). No HMAC/cursor key, no shared
// connections, no main-thread state.
//
// R2 delivery framing: outcome is serialized once, bounded to <=32 MiB, hashed
// (sha256), and transferred in <=1 MiB ArrayBuffer chunks with transferList.
import { register } from "tsx/esm/api";
register();

import { createHash } from "node:crypto";
import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

const core = await import("./reconciliation-execution-core.ts");
const MAX_RESULT_BYTES = 32 * 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;

function postError(jobId, code, message) {
  parentPort.postMessage({ type: "error", jobId, error: { code, message } });
}

function postOutcome(jobId, outcome) {
  const bytes = Buffer.from(JSON.stringify(outcome), "utf8");
  if (bytes.length > MAX_RESULT_BYTES) {
    postError(jobId, "RECONCILIATION_RESOURCE_LIMIT", `对账结果 ${bytes.length} 字节超过单页上限`);
    return;
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));
  parentPort.postMessage({
    type: "meta",
    jobId,
    totalBytes: bytes.length,
    totalChunks,
    sha256
  });
  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * CHUNK_BYTES;
    const end = Math.min(start + CHUNK_BYTES, bytes.length);
    const part = new Uint8Array(bytes.subarray(start, end));
    parentPort.postMessage({ type: "chunk", jobId, index, buffer: part.buffer }, [part.buffer]);
  }
  parentPort.postMessage({ type: "done", jobId });
}

parentPort.on("message", async (message) => {
  const jobId = message?.jobId;
  let db;
  try {
    db = new Database(message.dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 0
    });
    db.pragma("busy_timeout = 0");
    db.pragma("query_only = ON");
    const outcome = core.executeReconciliationWorkerJob(db, message.job);
    postOutcome(jobId, outcome);
  } catch (error) {
    postError(
      jobId,
      error && typeof error === "object" && "code" in error && error.code
        ? String(error.code)
        : undefined,
      error instanceof Error ? error.message : String(error)
    );
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
});
