/**
 * REQ-0318 E-01 — async detail export job lifecycle, temp segments, TTL cleanup
 * and disk quota guard.
 *
 * Pure runtime module (no HTTP/MCP wiring): queued -> running -> ready/failed/expired.
 * Export files live in the caller-provided tempDir and are bounded by
 * maxRows/maxBytes/diskQuotaBytes, with TTL auto-expiration.
 */
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  formatExportChunk,
  formatExportCsvHeader,
  exportCsvCell,
  type DetailExportFormat,
  type ExportChunk,
  type ExportRow
} from "./detail-export-format.js";

export { exportCsvCell };
export type { DetailExportFormat, ExportChunk, ExportRow };

export const EXPORT_JOB_PREFIX = "lucy-export-";
export const DETAIL_EXPORT_SYNC_MAX_ROWS = 2_000;
export const DETAIL_EXPORT_SYNC_MAX_BYTES = 2 * 1024 * 1024;
export const DETAIL_EXPORT_DEFAULTS = {
  maxRows: 200_000,
  maxBytes: 100 * 1024 * 1024,
  timeoutMs: 180_000,
  ttlMs: 30 * 60_000,
  diskQuotaBytes: 512 * 1024 * 1024,
  pollAfterMs: 1_000,
  sweepBatch: 25
} as const;

export type DetailExportJobStatus = "queued" | "running" | "ready" | "failed" | "expired";
export type DetailExportFailureCode =
  | "MAX_ROWS_EXCEEDED"
  | "MAX_BYTES_EXCEEDED"
  | "EXPORT_TIMEOUT"
  | "DISK_QUOTA_EXCEEDED"
  | "EXPORT_ABORTED"
  | "EXPORT_FAILED";

export interface DetailExportJobView {
  exportId: string;
  format: DetailExportFormat;
  status: DetailExportJobStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  expiresAt?: number;
  rowCount: number;
  bytesWritten: number;
  pollAfterMs: number;
  errorCode?: DetailExportFailureCode;
  errorMessage?: string;
}

export type DetailExportJobErrorCode =
  | "EXPORT_NOT_FOUND"
  | "EXPORT_FORBIDDEN"
  | "EXPORT_STATE_INVALID"
  | "EXPORT_INVALID_ARGUMENT";

export class DetailExportJobError extends Error {
  constructor(
    readonly code: DetailExportJobErrorCode,
    readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = "DetailExportJobError";
  }
}

class ExportFailure extends Error {
  constructor(
    readonly code: DetailExportFailureCode,
    message: string
  ) {
    super(message);
    this.name = "ExportFailure";
  }
}

export interface DetailExportJobServiceOptions {
  tempDir: string;
  maxRows?: number;
  maxBytes?: number;
  timeoutMs?: number;
  ttlMs?: number;
  diskQuotaBytes?: number;
  pollAfterMs?: number;
  sweepBatch?: number;
  now?: () => number;
  yieldToEventLoop?: () => Promise<void>;
}

export interface CreateDetailExportJobInput {
  tokenId: string;
  format?: DetailExportFormat;
}

export interface RunDetailExportJobOptions {
  columns: readonly string[];
  signal?: AbortSignal;
}

export type DetailExportChunkSource = AsyncIterable<ExportChunk>;

type DetailExportJob = {
  exportId: string;
  tokenId: string;
  format: DetailExportFormat;
  status: DetailExportJobStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  expiresAt?: number;
  rowCount: number;
  bytesWritten: number;
  filePath?: string;
  errorCode?: DetailExportFailureCode;
  errorMessage?: string;
};

type ExportFileHandle = Awaited<ReturnType<typeof fs.open>>;

function defaultYieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function normalizeInt(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value)
    ? Math.max(1, Math.floor(value))
    : fallback;
}

function isExportFileName(name: string): boolean {
  return name.startsWith(EXPORT_JOB_PREFIX) && /\.(csv|jsonl)(\.part)?$/.test(name);
}

export class DetailExportJobService {
  private readonly tempDir: string;
  private readonly maxRows: number;
  private readonly maxBytes: number;
  private readonly timeoutMs: number;
  private readonly ttlMs: number;
  private readonly diskQuotaBytes: number;
  private readonly pollAfterMs: number;
  private readonly sweepBatch: number;
  private readonly now: () => number;
  private readonly yieldFn: () => Promise<void>;
  private readonly jobs = new Map<string, DetailExportJob>();
  private usedDiskBytes = 0;
  private usageInitialized = false;

  constructor(options: DetailExportJobServiceOptions) {
    this.tempDir = path.resolve(options.tempDir);
    this.maxRows = normalizeInt(options.maxRows, DETAIL_EXPORT_DEFAULTS.maxRows);
    this.maxBytes = normalizeInt(options.maxBytes, DETAIL_EXPORT_DEFAULTS.maxBytes);
    this.timeoutMs = normalizeInt(options.timeoutMs, DETAIL_EXPORT_DEFAULTS.timeoutMs);
    this.ttlMs = normalizeInt(options.ttlMs, DETAIL_EXPORT_DEFAULTS.ttlMs);
    this.diskQuotaBytes = normalizeInt(
      options.diskQuotaBytes,
      DETAIL_EXPORT_DEFAULTS.diskQuotaBytes
    );
    this.pollAfterMs = normalizeInt(options.pollAfterMs, DETAIL_EXPORT_DEFAULTS.pollAfterMs);
    this.sweepBatch = normalizeInt(options.sweepBatch, DETAIL_EXPORT_DEFAULTS.sweepBatch);
    this.now = options.now ?? Date.now;
    this.yieldFn = options.yieldToEventLoop ?? defaultYieldToEventLoop;
  }

  createJob(input: CreateDetailExportJobInput): DetailExportJobView {
    const createdAt = this.now();
    const exportId = `exp_${randomUUID()}`;
    const job: DetailExportJob = {
      exportId,
      tokenId: input.tokenId,
      format: input.format ?? "csv",
      status: "queued",
      createdAt,
      expiresAt: createdAt + this.ttlMs,
      rowCount: 0,
      bytesWritten: 0
    };
    this.jobs.set(exportId, job);
    return this.toView(job);
  }

  getJob(exportId: string, tokenId: string): DetailExportJobView {
    return this.toView(this.ownedJob(exportId, tokenId));
  }

  getDownloadTarget(
    exportId: string,
    tokenId: string
  ): { filePath: string; job: DetailExportJobView } {
    const job = this.ownedJob(exportId, tokenId);
    if (job.status !== "ready" || !job.filePath) {
      throw new DetailExportJobError(
        "EXPORT_STATE_INVALID",
        409,
        "导出任务尚未就绪或已过期。"
      );
    }
    return { filePath: job.filePath, job: this.toView(job) };
  }

  diskUsageBytes(): number {
    return this.usedDiskBytes;
  }

  async cleanupOrphans(): Promise<{ removedFiles: number; removedBytes: number }> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.tempDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.usageInitialized = true;
        this.usedDiskBytes = 0;
        return { removedFiles: 0, removedBytes: 0 };
      }
      throw error;
    }
    let removedFiles = 0;
    let removedBytes = 0;
    for (const name of entries) {
      if (!isExportFileName(name)) continue;
      const target = path.join(this.tempDir, name);
      let bytes = 0;
      try {
        bytes = (await fs.stat(target)).size;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      await fs.rm(target, { force: true });
      removedFiles += 1;
      removedBytes += bytes;
    }
    this.usageInitialized = true;
    this.usedDiskBytes = 0;
    return { removedFiles, removedBytes };
  }

  async sweepExpired(nowMs?: number): Promise<number> {
    const cutoff = nowMs ?? this.now();
    let expiredCount = 0;
    let processed = 0;
    for (const job of this.jobs.values()) {
      if (
        job.status !== "ready" ||
        !job.filePath ||
        job.expiresAt === undefined ||
        job.expiresAt > cutoff
      ) {
        continue;
      }
      await fs.rm(job.filePath, { force: true });
      this.usedDiskBytes = Math.max(0, this.usedDiskBytes - job.bytesWritten);
      job.status = "expired";
      job.filePath = undefined;
      expiredCount += 1;
      processed += 1;
      if (processed % this.sweepBatch === 0) await this.yieldFn();
    }
    return expiredCount;
  }

  async runJob(
    exportId: string,
    tokenId: string,
    source: DetailExportChunkSource,
    options: RunDetailExportJobOptions
  ): Promise<DetailExportJobView> {
    const job = this.ownedJob(exportId, tokenId);
    if (job.status !== "queued") {
      throw new DetailExportJobError(
        "EXPORT_STATE_INVALID",
        409,
        `导出任务状态为 ${job.status}，无法再次执行。`
      );
    }
    if (job.format === "csv" && options.columns.length === 0) {
      throw new DetailExportJobError(
        "EXPORT_INVALID_ARGUMENT",
        400,
        "CSV 导出需要 columns 列表。"
      );
    }
    job.status = "running";
    job.startedAt = this.now();
    if (options.signal?.aborted) {
      job.status = "failed";
      job.finishedAt = this.now();
      job.errorCode = "EXPORT_ABORTED";
      job.errorMessage = "导出已取消。";
      return this.toView(job);
    }
    await this.execute(job, source, options);
    return this.toView(job);
  }

  private async execute(
    job: DetailExportJob,
    source: DetailExportChunkSource,
    options: RunDetailExportJobOptions
  ): Promise<void> {
    const filePath = path.join(this.tempDir, `${EXPORT_JOB_PREFIX}${job.exportId}.${job.format}`);
    const partPath = `${filePath}.part`;
    let handle: ExportFileHandle | undefined;
    let timeoutTimer: NodeJS.Timeout | undefined;
    let abortHandler: (() => void) | undefined;
    let abortReject: ((error: ExportFailure) => void) | undefined;
    const timeoutFailure = new Promise<never>((_, reject) => {
      timeoutTimer = setTimeout(
        () => reject(new ExportFailure("EXPORT_TIMEOUT", `导出超过 ${this.timeoutMs}ms 已中止。`)),
        this.timeoutMs
      );
      timeoutTimer.unref?.();
    });
    void timeoutFailure.catch(() => undefined);
    const abortFailure = new Promise<never>((_, reject) => {
      abortReject = reject;
    });
    void abortFailure.catch(() => undefined);
    if (options.signal) {
      abortHandler = () => abortReject?.(new ExportFailure("EXPORT_ABORTED", "导出已取消。"));
      options.signal.addEventListener("abort", abortHandler, { once: true });
    }
    try {
      await fs.mkdir(this.tempDir, { recursive: true });
      await this.ensureDiskUsageInitialized();
      handle = await fs.open(partPath, "w");
      if (job.format === "csv") {
        await this.writeChunk(job, handle, formatExportCsvHeader(options.columns));
      }
      const iterator = source[Symbol.asyncIterator]();
      while (true) {
        const step = await Promise.race([iterator.next(), timeoutFailure, abortFailure]);
        if (step.done) break;
        const chunk = step.value;
        if (chunk.length === 0) {
          await this.yieldFn();
          continue;
        }
        if (job.rowCount + chunk.length > this.maxRows) {
          throw new ExportFailure("MAX_ROWS_EXCEEDED", `导出行数超过上限 ${this.maxRows}。`);
        }
        await this.writeChunk(job, handle, formatExportChunk(job.format, options.columns, chunk));
        job.rowCount += chunk.length;
        await this.yieldFn();
      }
      await handle.close();
      handle = undefined;
      await fs.rename(partPath, filePath);
      job.status = "ready";
      job.finishedAt = this.now();
      job.expiresAt = job.finishedAt + this.ttlMs;
      job.filePath = filePath;
    } catch (error) {
      await this.cleanupPartial(job, handle, partPath);
      handle = undefined;
      job.status = "failed";
      job.finishedAt = this.now();
      job.filePath = undefined;
      const failure =
        error instanceof ExportFailure
          ? error
          : new ExportFailure(
              "EXPORT_FAILED",
              error instanceof Error ? error.message : String(error)
            );
      job.errorCode = failure.code;
      job.errorMessage = failure.message;
    } finally {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (options.signal && abortHandler) {
        options.signal.removeEventListener("abort", abortHandler);
      }
      if (handle) await handle.close().catch(() => undefined);
    }
  }

  private async writeChunk(
    job: DetailExportJob,
    handle: ExportFileHandle,
    text: string
  ): Promise<void> {
    if (text.length === 0) return;
    const buffer = Buffer.from(text, "utf8");
    if (job.bytesWritten + buffer.length > this.maxBytes) {
      throw new ExportFailure("MAX_BYTES_EXCEEDED", `导出体积超过上限 ${this.maxBytes} 字节。`);
    }
    if (this.usedDiskBytes + buffer.length > this.diskQuotaBytes) {
      throw new ExportFailure(
        "DISK_QUOTA_EXCEEDED",
        `导出临时目录超过配额 ${this.diskQuotaBytes} 字节。`
      );
    }
    await handle.write(buffer);
    job.bytesWritten += buffer.length;
    this.usedDiskBytes += buffer.length;
  }

  private async cleanupPartial(
    job: DetailExportJob,
    handle: ExportFileHandle | undefined,
    partPath: string
  ): Promise<void> {
    if (handle) await handle.close().catch(() => undefined);
    await fs.rm(partPath, { force: true }).catch(() => undefined);
    if (job.bytesWritten > 0) {
      this.usedDiskBytes = Math.max(0, this.usedDiskBytes - job.bytesWritten);
      job.bytesWritten = 0;
    }
  }

  private async ensureDiskUsageInitialized(): Promise<void> {
    if (this.usageInitialized) return;
    const entries = await fs.readdir(this.tempDir);
    let total = 0;
    for (const name of entries) {
      if (!isExportFileName(name)) continue;
      const stat = await fs.stat(path.join(this.tempDir, name));
      if (stat.isFile()) total += stat.size;
    }
    this.usedDiskBytes = total;
    this.usageInitialized = true;
  }

  private ownedJob(exportId: string, tokenId: string): DetailExportJob {
    const job = this.jobs.get(exportId);
    if (!job) {
      throw new DetailExportJobError("EXPORT_NOT_FOUND", 404, "导出任务不存在或已过期。");
    }
    if (job.tokenId !== tokenId) {
      throw new DetailExportJobError("EXPORT_FORBIDDEN", 403, "无权访问其他令牌的导出任务。");
    }
    return job;
  }

  private toView(job: DetailExportJob): DetailExportJobView {
    const view: DetailExportJobView = {
      exportId: job.exportId,
      format: job.format,
      status: job.status,
      createdAt: job.createdAt,
      rowCount: job.rowCount,
      bytesWritten: job.bytesWritten,
      pollAfterMs: this.pollAfterMs
    };
    if (job.startedAt !== undefined) view.startedAt = job.startedAt;
    if (job.finishedAt !== undefined) view.finishedAt = job.finishedAt;
    if (job.expiresAt !== undefined) view.expiresAt = job.expiresAt;
    if (job.errorCode !== undefined) view.errorCode = job.errorCode;
    if (job.errorMessage !== undefined) view.errorMessage = job.errorMessage;
    return view;
  }
}
