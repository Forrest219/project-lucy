// REQ-0289 v0.6 R2 — single-page reconciliation read worker (cold start, exit after one job).
//
// Read-only private SQLite connection with zero busy timeout; explicit transaction
// is taken by the core via db.transaction (BEGIN). No HMAC/cursor key, no shared
// connections, no main-thread state.
//
// R2 delivery framing: outcome is serialized once, bounded to <=32 MiB, hashed
// (sha256), and transferred in <=1 MiB ArrayBuffer chunks with transferList.
import { createHash } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { stat, statfs } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";

const bundlePath = process.env.LUCY_RECONCILIATION_WORKER_BUNDLE?.trim() || "";
let core;
let reconciliationPorts;
let reconciliationCursor;
if (bundlePath && existsSync(bundlePath)) {
  const bundled = await import(pathToFileURL(bundlePath).href);
  core = bundled;
  reconciliationPorts = bundled;
  reconciliationCursor = bundled;
} else {
  const { register } = await import("tsx/esm/api");
  register();
  core = await import("./reconciliation-execution-core.ts");
  reconciliationPorts = await import("./reconciliation-ports.ts");
  reconciliationCursor = await import("./reconciliation-cursor.ts");
}
// R2：独立线程内显式装配与主进程一致的生产状态派生端口，禁止默认全 unknown。
reconciliationPorts.configureProductionReconciliationPorts();

const MAX_RESULT_BYTES = 32 * 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;
const MIN_FREE_DISK_BYTES = 1024 * 1024 * 1024;
const MAX_WAL_DELTA_BYTES = 128 * 1024 * 1024;
const READ_TXN_BUDGET_MS = 15_000;

async function fileSizeOrZero(file) {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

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

function isContinuationJob(job) {
  return (
    (job?.kind === "usage" || job?.kind === "closure_v1") &&
    (job.position !== null || job.expectedScopeDigest !== null)
  );
}

function databaseFileIdentitySync(db) {
  try {
    const rows = db.prepare("PRAGMA database_list").all();
    const main = rows.find((row) => row.name === "main");
    const file = main?.file ?? "";
    if (!file) return { file: "", identity: "memory" };
    const info = statSync(file);
    return {
      file,
      identity: `file:${file}:${info.dev}:${info.ino}:${info.birthtimeMs}`
    };
  } catch {
    return { file: "", identity: "unknown" };
  }
}

/** Read-transaction recheck of DB file identity; returns failure reason or null. */
function verifyDatabaseIdentity(db, message) {
  const { file, identity } = databaseFileIdentitySync(db);
  if (!file || !identity.startsWith("file:")) return "db_file_identity_unavailable";
  try {
    if (
      realpathSync(file) !== realpathSync(path.resolve(String(message.dbPath ?? "")))
    ) {
      return "db_file_mismatch";
    }
  } catch {
    return "db_file_mismatch";
  }
  if (typeof message.expectedDbGeneration === "string" && message.expectedDbGeneration.length > 0) {
    const expected = message.expectedDbGeneration.replace(/#\d+$/, "");
    if (identity !== expected) return "db_file_identity_changed";
  }
  return null;
}

parentPort.on("message", async (message) => {
  const jobId = message?.jobId;
  let db;
  const walPath = `${message.dbPath}-wal`;
  try {
    // Plan §2.2: 数据库卷可用 ≥1 GiB；读期间 WAL 增量 ≤128 MiB。
    try {
      const fsInfo = await statfs(path.dirname(message.dbPath));
      const freeBytes = Number(fsInfo.bavail) * Number(fsInfo.bsize);
      if (Number.isFinite(freeBytes) && freeBytes < MIN_FREE_DISK_BYTES) {
        postError(jobId, "RECONCILIATION_RESOURCE_LIMIT", `磁盘可用空间不足 1 GiB（${freeBytes}）`);
        return;
      }
    } catch {
      // 平台无 statfs 时无法证明磁盘门；交由部署侧校准记录，不伪造通过结论。
    }
    const walBefore = await fileSizeOrZero(walPath);
    db = new Database(message.dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 0
    });
    db.pragma("busy_timeout = 0");
    db.pragma("query_only = ON");
    db.pragma("temp_store = MEMORY");
    db.pragma("cache_size = -8192");

    // R2 读视图：显式只读事务内复核库文件身份与行上界 B 单调性，再在
    // 同一事务/同一快照内执行核心读取（核心检测到 inTransaction 后复用）。
    db.exec("BEGIN");
    let outcome;
    try {
      const continuation = isContinuationJob(message.job);
      const identityIssue = verifyDatabaseIdentity(db, message);
      const bound = reconciliationCursor.captureAccessLogRowBound(db);
      const sequenceRegressed =
        !bound.ok || bound.rowBound < message.job.context.rowBoundAccessLogId;
      if (continuation && (identityIssue || sequenceRegressed)) {
        outcome = core.createCursorInvalidWorkerOutcome(
          message.job,
          identityIssue ?? "row_bound_regressed"
        );
      } else if (identityIssue || sequenceRegressed) {
        throw Object.assign(new Error(identityIssue ?? "row_bound_regressed"), {
          code: "RECONCILIATION_READ_FAILED"
        });
      } else {
        outcome = core.executeReconciliationWorkerJob(db, message.job, {
          startedAt: performance.now(),
          readTxnBudgetMs: READ_TXN_BUDGET_MS
        });
      }
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* ignore rollback failure */
      }
      throw error;
    }

    const walAfter = await fileSizeOrZero(walPath);
    if (walAfter - walBefore > MAX_WAL_DELTA_BYTES) {
      postError(jobId, "RECONCILIATION_RESOURCE_LIMIT", "读期间 WAL 增量超过 128 MiB");
      return;
    }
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
