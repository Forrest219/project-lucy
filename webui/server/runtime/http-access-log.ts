/**
 * Lightweight HTTP access log.
 *
 * Writes single-line JSONL to .ktx-ui/http-access.jsonl.
 * Rotation: 20 MiB → rename to .1 (drop older); 24h retention.
 * Write errors increment an internal counter; they never throw or crash the server.
 * Strictly sanitized: no headers, cookies, body, or non-whitelisted query values.
 */
import { appendFile, mkdir, readFile, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { PROCESS_RUN_ID } from "./causal-diagnostics.js";
import { dailyWrite } from "./daily-writer.js";

const ACCESS_LOG_FILE = "http-access.jsonl";
const ACCESS_LOG_ROTATED_FILE = "http-access.jsonl.1";

// Known safe enum values for structured query params
const WRITE_STATUS_ENUM = new Set(["pending", "committed", "failed", "rolled_back", "needs_review"]);
const INCLUDE_SUMMARY_ENUM = new Set(["true", "false", "1", "0"]);

// Defaults; injectable for tests
let maxFileSizeBytes = 20 * 1024 * 1024; // 20 MiB
let retentionMs = 24 * 60 * 60 * 1000;  // 24 h

let ktxUiDir: string | null = null;

/** Error counter — only incremented on fs failures. */
let writeErrorCount = 0;

/** Async write chain (keeps writes ordered without blocking business logic). */
let writeTail: Promise<void> = Promise.resolve();

const FLUSH_INTERVAL_MS = 200;
const FLUSH_BYTES = 64 * 1024;
const MAX_QUEUED_BYTES = 8 * 1024 * 1024;
const ROTATION_CHECK_INTERVAL_MS = 30_000;

let pendingLines: string[] = [];
let pendingBytes = 0;
let flushTimer: NodeJS.Timeout | null = null;
let droppedCount = 0;
let queuedBytes = 0;
let knownFileBytes: number | null = null;
let lastRotationCheckMs = Number.NEGATIVE_INFINITY;

export type AccessLogEntry = {
  ts: string;
  processRunId: string;
  requestId: string;
  method: string;
  route: string;
  statusCode: number;
  durationMs: number;
  clientAborted: boolean;
  rssMb: number;
  hasSince?: boolean;
  hasUntil?: boolean;
  writeStatus?: string;
  includeSummary?: string;
};

/** Overridable clock for retention tests. */
let nowOverride: (() => number) | null = null;
function nowMs(): number {
  return nowOverride !== null ? nowOverride() : Date.now();
}

/** Test hook: redirect to a custom directory and override caps. */
export function configureAccessLogForTests(options: {
  ktxUiDir?: string | null;
  maxFileSizeBytes?: number;
  retentionMs?: number;
  now?: (() => number) | null;
}): void {
  if (options.ktxUiDir !== undefined) ktxUiDir = options.ktxUiDir;
  if (options.maxFileSizeBytes !== undefined) maxFileSizeBytes = options.maxFileSizeBytes;
  if (options.retentionMs !== undefined) retentionMs = options.retentionMs;
  if (options.now !== undefined) nowOverride = options.now;
  writeTail = Promise.resolve();
  writeErrorCount = 0;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  pendingLines = [];
  pendingBytes = 0;
  droppedCount = 0;
  queuedBytes = 0;
  knownFileBytes = null;
  lastRotationCheckMs = Number.NEGATIVE_INFINITY;
}

/** Returns the current write-error count (for health/manifest). */
export function accessLogWriteErrorCount(): number {
  return writeErrorCount;
}

/** Entries dropped because the in-memory queue was full (disk slower than traffic). */
export function accessLogDroppedCount(): number {
  return droppedCount;
}

export function getAccessLogFilePath(): string | null {
  return ktxUiDir ? path.join(ktxUiDir, ACCESS_LOG_FILE) : null;
}

export function getAccessLogRotatedFilePath(): string | null {
  return ktxUiDir ? path.join(ktxUiDir, ACCESS_LOG_ROTATED_FILE) : null;
}

/** Set the working directory (called during server startup). */
export function initAccessLog(projectRoot: string): void {
  ktxUiDir = path.join(projectRoot, ".ktx-ui");
}

function extractQueryMeta(url: string): {
  hasSince?: boolean;
  hasUntil?: boolean;
  writeStatus?: string;
  includeSummary?: string;
} {
  const qIdx = url.indexOf("?");
  if (qIdx < 0) return {};
  const qs = url.slice(qIdx + 1);
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(qs);
  } catch {
    return {};
  }
  const result: ReturnType<typeof extractQueryMeta> = {};
  if (params.has("since")) result.hasSince = true;
  if (params.has("until")) result.hasUntil = true;
  const ws = params.get("writeStatus");
  if (ws !== null && WRITE_STATUS_ENUM.has(ws)) result.writeStatus = ws;
  const is = params.get("includeSummary");
  if (is !== null && INCLUDE_SUMMARY_ENUM.has(is)) result.includeSummary = is;
  return result;
}

export function buildAccessLogEntry(options: {
  requestId: string;
  method: string;
  route: string;
  url: string;
  statusCode: number;
  durationMs: number;
  clientAborted: boolean;
}): AccessLogEntry {
  const { requestId, method, route, url, statusCode, durationMs, clientAborted } = options;
  const mem = process.memoryUsage();
  const rssMb = Math.round((mem.rss / 1024 / 1024) * 10) / 10;
  const qMeta = extractQueryMeta(url);
  const entry: AccessLogEntry = {
    ts: new Date().toISOString(),
    processRunId: PROCESS_RUN_ID,
    requestId,
    method,
    route,
    statusCode,
    durationMs: Math.round(durationMs * 10) / 10,
    clientAborted,
    rssMb,
  };
  if (qMeta.hasSince !== undefined) entry.hasSince = qMeta.hasSince;
  if (qMeta.hasUntil !== undefined) entry.hasUntil = qMeta.hasUntil;
  if (qMeta.writeStatus !== undefined) entry.writeStatus = qMeta.writeStatus;
  if (qMeta.includeSummary !== undefined) entry.includeSummary = qMeta.includeSummary;
  return entry;
}

/** Returns the ts value (ms) of the first parseable JSONL line in a file, or null. */
async function readFirstEntryTsMs(filePath: string): Promise<number | null> {
  let raw: string;
  try {
    // Only need the first line; read up to 512 bytes for efficiency.
    const buf = Buffer.alloc(512);
    const { createReadStream } = await import("node:fs");
    const readable = createReadStream(filePath, { start: 0, end: 511 });
    const chunks: Buffer[] = [];
    for await (const chunk of readable) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    raw = Buffer.concat(chunks).toString("utf8");
  } catch {
    return null;
  }
  const firstLine = raw.split("\n")[0]?.trim();
  if (!firstLine) return null;
  try {
    const obj = JSON.parse(firstLine) as { ts?: string };
    if (typeof obj.ts === "string") return Date.parse(obj.ts);
  } catch {
    /* ignore */
  }
  return null;
}

async function rotateIfNeeded(filePath: string, rotatedPath: string, incomingBytes: number): Promise<void> {
  const now = nowMs();
  const sizeDue = knownFileBytes !== null && knownFileBytes + incomingBytes >= maxFileSizeBytes;
  if (!sizeDue && now - lastRotationCheckMs < ROTATION_CHECK_INTERVAL_MS) return;
  lastRotationCheckMs = now;
  const cutoffMs = now - retentionMs;
  try {
    const rotatedFirstTs = await readFirstEntryTsMs(rotatedPath);
    if (rotatedFirstTs !== null && rotatedFirstTs < cutoffMs) {
      await dailyWrite("file-remove", () => unlink(rotatedPath));
    }
  } catch { /* ignore */ }

  let size: number;
  try {
    size = (await stat(filePath)).size;
  } catch {
    knownFileBytes = 0;
    return;
  }
  knownFileBytes = size;

  const forceRotate = size > 0 && await (async () => {
    const firstTs = await readFirstEntryTsMs(filePath);
    return firstTs !== null && firstTs < cutoffMs;
  })();

  if (size + incomingBytes < maxFileSizeBytes && !forceRotate) return;

  try { await dailyWrite("file-remove", () => unlink(rotatedPath)); } catch { /* ok if doesn't exist */ }
  try {
    await dailyWrite("file-rename", () => rename(filePath, rotatedPath));
    knownFileBytes = 0;
  } catch { /* ignore */ }
}

function flushPending(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (pendingLines.length === 0 || !ktxUiDir) return;
  const dir = ktxUiDir;
  const chunk = pendingLines.join("");
  const bytes = pendingBytes;
  pendingLines = [];
  pendingBytes = 0;

  writeTail = writeTail
    .then(async () => {
      const filePath = path.join(dir, ACCESS_LOG_FILE);
      const rotatedPath = path.join(dir, ACCESS_LOG_ROTATED_FILE);
      try {
        await rotateIfNeeded(filePath, rotatedPath, bytes);
        await dailyWrite("file-write", async () => {
          await mkdir(dir, { recursive: true });
          await appendFile(filePath, chunk, "utf8");
          if (knownFileBytes !== null) knownFileBytes += bytes;
        });
      } catch {
        writeErrorCount += 1;
      } finally {
        queuedBytes -= bytes;
      }
    })
    .catch(() => {
      writeErrorCount += 1;
    });
}

/**
 * Buffer an access log entry; lines are appended in batches. Never throws;
 * fs failures increment writeErrorCount; beyond MAX_QUEUED_BYTES (disk slower
 * than traffic) entries are dropped and counted instead of growing memory.
 */
export function writeAccessLogEntry(entry: AccessLogEntry): void {
  if (!ktxUiDir) return;
  const line = `${JSON.stringify(entry)}\n`;
  const lineBytes = Buffer.byteLength(line);
  if (queuedBytes + lineBytes > MAX_QUEUED_BYTES) {
    droppedCount += 1;
    return;
  }
  pendingLines.push(line);
  pendingBytes += lineBytes;
  queuedBytes += lineBytes;
  if (pendingBytes >= FLUSH_BYTES) {
    flushPending();
    return;
  }
  if (!flushTimer) {
    flushTimer = setTimeout(flushPending, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }
}

/** Await all queued writes (for tests). */
export async function flushAccessLogForTests(): Promise<void> {
  flushPending();
  await writeTail;
}
