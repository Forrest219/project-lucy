import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DETAIL_EXPORT_DEFAULTS,
  EXPORT_JOB_PREFIX,
  DetailExportJobError,
  DetailExportJobService,
  exportCsvCell,
  type DetailExportChunkSource,
  type ExportChunk,
  type ExportRow
} from "../runtime/detail-export-jobs.js";

function chunksOf(rows: ExportRow[], chunkSize = 2): DetailExportChunkSource {
  return (async function* () {
    for (let index = 0; index < rows.length; index += chunkSize) {
      yield rows.slice(index, index + chunkSize);
    }
  })();
}

async function expectJobError(
  fn: () => unknown,
  code: string,
  statusCode: number
): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(DetailExportJobError);
  expect(caught).toMatchObject({ code, statusCode });
}

describe("REQ-0318 detail export jobs", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "req0318-export-"));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("creates a queued job, exposes poll metadata and enforces token ownership", async () => {
    const service = new DetailExportJobService({ tempDir });
    const created = service.createJob({ tokenId: "token-a" });
    expect(created.exportId).toMatch(/^exp_/);
    expect(created.status).toBe("queued");
    expect(created.format).toBe("csv");
    expect(created.rowCount).toBe(0);
    expect(created.bytesWritten).toBe(0);
    expect(created.pollAfterMs).toBe(DETAIL_EXPORT_DEFAULTS.pollAfterMs);
    expect(created.expiresAt).toBe(created.createdAt + DETAIL_EXPORT_DEFAULTS.ttlMs);
    expect(service.getJob(created.exportId, "token-a")).toEqual(created);

    await expectJobError(
      () => service.getJob(created.exportId, "token-b"),
      "EXPORT_FORBIDDEN",
      403
    );
    await expectJobError(
      () => service.getJob("exp_missing", "token-a"),
      "EXPORT_NOT_FOUND",
      404
    );
    await expect(
      service.runJob(created.exportId, "token-b", chunksOf([]), { columns: ["name"] })
    ).rejects.toMatchObject({ code: "EXPORT_FORBIDDEN", statusCode: 403 });
  });

  it("streams CSV chunks with formula guarding, quotes and newline escaping", async () => {
    let yields = 0;
    const service = new DetailExportJobService({
      tempDir,
      yieldToEventLoop: async () => {
        yields += 1;
      }
    });
    const created = service.createJob({ tokenId: "token-a", format: "csv" });
    const rows: ExportRow[] = [
      ["alpha", 1, "=1+1"],
      ["beta", 2, 'say "hi", ok'],
      ["gamma\nline", null, "x"]
    ];

    const result = await service.runJob(
      created.exportId,
      "token-a",
      chunksOf(rows, 2),
      { columns: ["name", "value", "note"] }
    );
    expect(result.status).toBe("ready");
    expect(result.rowCount).toBe(3);
    expect(result.errorCode).toBeUndefined();
    expect(result.finishedAt).toBeDefined();
    expect(result.expiresAt).toBe((result.finishedAt ?? 0) + DETAIL_EXPORT_DEFAULTS.ttlMs);
    expect(yields).toBeGreaterThanOrEqual(2);

    const target = service.getDownloadTarget(created.exportId, "token-a");
    expect(target.filePath).toContain(`${EXPORT_JOB_PREFIX}${created.exportId}.csv`);
    const csv = await fs.readFile(target.filePath, "utf8");
    const lines = csv.split("\n");
    expect(lines[0]).toBe("name,value,note");
    expect(csv).toContain("alpha,1,'=1+1");
    expect(csv).toContain('"say ""hi"", ok"');
    expect(csv).toContain("gamma\nline");
    expect(result.bytesWritten).toBe(Buffer.byteLength(csv, "utf8"));
    expect(service.diskUsageBytes()).toBe(result.bytesWritten);

    await expect(
      service.runJob(created.exportId, "token-a", chunksOf([]), { columns: ["name"] })
    ).rejects.toMatchObject({ code: "EXPORT_STATE_INVALID", statusCode: 409 });
  });

  it("streams JSONL records and maps array rows by column", async () => {
    const service = new DetailExportJobService({ tempDir });
    const created = service.createJob({ tokenId: "token-a", format: "jsonl" });
    const result = await service.runJob(
      created.exportId,
      "token-a",
      chunksOf([{ id: 1, name: "a" }, [7, "x"]], 2),
      { columns: ["id", "name"] }
    );
    expect(result.status).toBe("ready");
    expect(result.rowCount).toBe(2);
    const file = service.getDownloadTarget(created.exportId, "token-a").filePath;
    const parsed = (await fs.readFile(file, "utf8"))
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(parsed).toEqual([
      { id: 1, name: "a" },
      { id: 7, name: "x" }
    ]);
  });

  it("fails safely and removes partial files when rows or bytes exceed limits", async () => {
    const rowLimit = new DetailExportJobService({ tempDir, maxRows: 2 });
    const rowJob = rowLimit.createJob({ tokenId: "token-a" });
    const rowResult = await rowLimit.runJob(
      rowJob.exportId,
      "token-a",
      chunksOf([["a"], ["b"], ["c"]], 3),
      { columns: ["name"] }
    );
    expect(rowResult.status).toBe("failed");
    expect(rowResult.errorCode).toBe("MAX_ROWS_EXCEEDED");
    expect(rowResult.bytesWritten).toBe(0);
    await expect(fs.readdir(tempDir)).resolves.toEqual([]);
    await expectJobError(
      () => rowLimit.getDownloadTarget(rowJob.exportId, "token-a"),
      "EXPORT_STATE_INVALID",
      409
    );

    const byteLimit = new DetailExportJobService({ tempDir, maxBytes: 50 });
    const byteJob = byteLimit.createJob({ tokenId: "token-a" });
    const byteResult = await byteLimit.runJob(
      byteJob.exportId,
      "token-a",
      chunksOf([["x".repeat(200)]]),
      { columns: ["name"] }
    );
    expect(byteResult.status).toBe("failed");
    expect(byteResult.errorCode).toBe("MAX_BYTES_EXCEEDED");
    await expect(fs.readdir(tempDir)).resolves.toEqual([]);
  });

  it("enforces the temp-directory disk quota, including pre-existing export files", async () => {
    const quota = new DetailExportJobService({ tempDir, diskQuotaBytes: 64 });
    const quotaJob = quota.createJob({ tokenId: "token-a" });
    const quotaResult = await quota.runJob(
      quotaJob.exportId,
      "token-a",
      chunksOf([["x".repeat(200)]]),
      { columns: ["name"] }
    );
    expect(quotaResult.status).toBe("failed");
    expect(quotaResult.errorCode).toBe("DISK_QUOTA_EXCEEDED");
    await expect(fs.readdir(tempDir)).resolves.toEqual([]);

    await fs.writeFile(path.join(tempDir, `${EXPORT_JOB_PREFIX}leftover.csv`), "x".repeat(30));
    const scanned = new DetailExportJobService({ tempDir, diskQuotaBytes: 40 });
    const scannedJob = scanned.createJob({ tokenId: "token-a" });
    const scannedResult = await scanned.runJob(
      scannedJob.exportId,
      "token-a",
      chunksOf([["y".repeat(20)]]),
      { columns: ["name"] }
    );
    expect(scannedResult.status).toBe("failed");
    expect(scannedResult.errorCode).toBe("DISK_QUOTA_EXCEEDED");
  });

  it("times out a stalled source and aborts on cancellation", async () => {
    const service = new DetailExportJobService({ tempDir, timeoutMs: 20 });
    const timedOutJob = service.createJob({ tokenId: "token-a" });
    const stalled: DetailExportChunkSource = {
      [Symbol.asyncIterator]() {
        return { next: () => new Promise<IteratorResult<ExportChunk>>(() => undefined) };
      }
    };
    const timedOut = await service.runJob(timedOutJob.exportId, "token-a", stalled, {
      columns: ["name"]
    });
    expect(timedOut.status).toBe("failed");
    expect(timedOut.errorCode).toBe("EXPORT_TIMEOUT");
    await expect(fs.readdir(tempDir)).resolves.toEqual([]);

    const cancelService = new DetailExportJobService({ tempDir });
    const cancelJob = cancelService.createJob({ tokenId: "token-a" });
    const controller = new AbortController();
    const pending = cancelService.runJob(
      cancelJob.exportId,
      "token-a",
      chunksOf([["a"], ["b"]], 1),
      { columns: ["name"], signal: controller.signal }
    );
    controller.abort();
    const cancelled = await pending;
    expect(cancelled.status).toBe("failed");
    expect(cancelled.errorCode).toBe("EXPORT_ABORTED");

    const preAborted = new AbortController();
    preAborted.abort();
    const preJob = cancelService.createJob({ tokenId: "token-a" });
    const preResult = await cancelService.runJob(
      preJob.exportId,
      "token-a",
      chunksOf([["a"]]),
      { columns: ["name"], signal: preAborted.signal }
    );
    expect(preResult.status).toBe("failed");
    expect(preResult.errorCode).toBe("EXPORT_ABORTED");
  });

  it("expires ready jobs on TTL sweep and deletes the physical file", async () => {
    let now = 1_000_000;
    const service = new DetailExportJobService({
      tempDir,
      now: () => now,
      ttlMs: 60_000
    });
    const created = service.createJob({ tokenId: "token-a" });
    const result = await service.runJob(created.exportId, "token-a", chunksOf([["a"]]), {
      columns: ["name"]
    });
    expect(result.status).toBe("ready");
    const target = service.getDownloadTarget(created.exportId, "token-a");

    now += 60_000;
    await expect(service.sweepExpired()).resolves.toBe(1);
    expect(service.getJob(created.exportId, "token-a").status).toBe("expired");
    expect(service.diskUsageBytes()).toBe(0);
    await expect(fs.access(target.filePath)).rejects.toBeTruthy();
    await expectJobError(
      () => service.getDownloadTarget(created.exportId, "token-a"),
      "EXPORT_STATE_INVALID",
      409
    );
  });

  it("cleans startup orphan files in the temp directory without touching unrelated files", async () => {
    await fs.writeFile(path.join(tempDir, `${EXPORT_JOB_PREFIX}old.csv.part`), "12345");
    await fs.writeFile(path.join(tempDir, `${EXPORT_JOB_PREFIX}old.jsonl`), "123");
    await fs.writeFile(path.join(tempDir, "keep.txt"), "keep");
    const service = new DetailExportJobService({ tempDir });
    const cleaned = await service.cleanupOrphans();
    expect(cleaned).toEqual({ removedFiles: 2, removedBytes: 8 });
    await expect(fs.readdir(tempDir)).resolves.toEqual(["keep.txt"]);
    expect(service.diskUsageBytes()).toBe(0);
  });

  it("guards CSV formula prefixes in individual cells", () => {
    expect(exportCsvCell("=1+1")).toBe("'=1+1");
    expect(exportCsvCell("+1")).toBe("'+1");
    expect(exportCsvCell("-1")).toBe("'-1");
    expect(exportCsvCell("@x")).toBe("'@x");
    expect(exportCsvCell(null)).toBe("");
    expect(exportCsvCell('a,b"c')).toBe('"a,b""c"');
  });
});
