/**
 * Minimal ZIP writer (STORE only, no compression). Spec 137 export-pack.
 * Avoids adding a zip dependency.
 *
 * REQ-0314 T8: adds a streaming temp-file STORE ZIP writer
 * (`createStreamingStoredZip`) using only `node:fs/promises` — incremental
 * CRC32 + SHA-256 per entry, bounded memory, hard `maxBytes` guard, and
 * guaranteed temp-file cleanup.
 */

import { createHash, randomUUID } from "node:crypto";
import { open, readdir, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

function crcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = crcTable();

/** Incremental CRC32 update: start with 0xffffffff, finalize with `(state ^ 0xffffffff) >>> 0`. */
export function crc32Update(state: number, chunk: Uint8Array): number {
  let c = state >>> 0;
  for (let i = 0; i < chunk.length; i++) c = CRC_TABLE[(c ^ chunk[i]!) & 0xff]! ^ (c >>> 8);
  return c >>> 0;
}

export function crc32(buf: Buffer): number {
  return (crc32Update(0xffffffff, buf) ^ 0xffffffff) >>> 0;
}

export function sha256Hex(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

export type ZipFileEntry = { name: string; data: Buffer };

function u16(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n, 0);
  return b;
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
}

/** Build an uncompressed (STORE) ZIP archive. */
export function buildStoredZip(files: ZipFileEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const data = file.data;
    const crc = crc32(data);
    const localHeader = Buffer.concat([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(0), // STORE
      u16(0),
      u16(0),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBuf.length),
      u16(0),
      nameBuf
    ]);
    localParts.push(localHeader, data);

    const central = Buffer.concat([
      u32(0x02014b50),
      u16(20),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBuf.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      nameBuf
    ]);
    centralParts.push(central);
    offset += localHeader.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const end = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralDir.length),
    u32(offset),
    u16(0)
  ]);

  return Buffer.concat([...localParts, centralDir, end]);
}

// ─── REQ-0314 T8: streaming temp-file STORE ZIP writer ───────────────────────

export class ZipSizeLimitExceededError extends Error {
  code = "ERR_AUDIT_EXPORT_TOO_LARGE";
  statusCode = 413;
  readonly limitBytes: number;

  constructor(limitBytes: number) {
    super(`audit export zip exceeds size limit of ${limitBytes} bytes`);
    this.name = "ZipSizeLimitExceededError";
    this.limitBytes = limitBytes;
  }
}

export type StreamingZipEntrySummary = {
  name: string;
  sha256: string;
  size: number;
};

export type StreamingStoredZipWriter = {
  readonly tmpPath: string;
  readonly totalBytesWritten: number;
  beginFile(name: string): Promise<void>;
  appendChunk(chunk: Buffer | string): Promise<void>;
  endFile(): Promise<StreamingZipEntrySummary>;
  addFile(name: string, data: Buffer | string): Promise<StreamingZipEntrySummary>;
  finish(): Promise<{ bytesWritten: number; entries: StreamingZipEntrySummary[] }>;
  abort(): Promise<void>;
};

type CentralEntry = {
  nameBuf: Buffer;
  crc: number;
  size: number;
  localOffset: number;
};

type ActiveEntry = {
  name: string;
  nameBuf: Buffer;
  localOffset: number;
  crcState: number;
  size: number;
  hash: ReturnType<typeof createHash>;
};

export const DEFAULT_STREAMING_ZIP_MAX_BYTES = 64 * 1024 * 1024;

/** Temp path helper; `LUCY_AUDIT_EXPORT_TMP_DIR` lets tests isolate the dir. */
export function newAuditExportTempZipPath(prefix = "lucy-audit-export-"): string {
  const dir = process.env.LUCY_AUDIT_EXPORT_TMP_DIR?.trim() || tmpdir();
  return path.join(dir, `${prefix}${randomUUID()}.zip`);
}

export const AUDIT_EXPORT_ORPHAN_MAX_AGE_MS = 60 * 60 * 1000;
const AUDIT_EXPORT_TEMP_PATTERN = /^lucy-audit-export-.*\.zip$/;

/**
 * REQ-0314 PR2 ASPG-10: best-effort async sweep of stale `lucy-audit-export-*.zip`
 * files left behind by a killed process (e.g. supervisor confirmed_stall).
 * Uses only `node:fs/promises` (no sync I/O), never throws, and returns the
 * number of removed files.
 */
export async function sweepStaleAuditExportTempZips(options: {
  dirs?: readonly string[];
  maxAgeMs?: number;
  now?: () => number;
} = {}): Promise<number> {
  const dirs = new Set<string>(options.dirs ?? [tmpdir()]);
  const envDir = process.env.LUCY_AUDIT_EXPORT_TMP_DIR?.trim();
  if (envDir) dirs.add(envDir);
  const maxAgeMs = options.maxAgeMs ?? AUDIT_EXPORT_ORPHAN_MAX_AGE_MS;
  const now = options.now ?? Date.now;
  let removed = 0;
  for (const dir of dirs) {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!AUDIT_EXPORT_TEMP_PATTERN.test(name)) continue;
      const full = path.join(dir, name);
      try {
        const info = await stat(full);
        if (!info.isFile()) continue;
        if (now() - info.mtimeMs < maxAgeMs) continue;
        await unlink(full);
        removed += 1;
      } catch {
        /* best-effort best-effort sweep: ignore races / permissions */
      }
    }
  }
  return removed;
}

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const EOCD_SIZE = 22;

/**
 * Create a streaming STORE ZIP writer backed by a temp file.
 * Never buffers the archive in memory; every chunk is written directly to the
 * file handle and hashed incrementally.
 */
export async function createStreamingStoredZip(
  tmpPath: string,
  options: { maxBytes?: number } = {}
): Promise<StreamingStoredZipWriter> {
  const maxBytes =
    options.maxBytes !== undefined && Number.isFinite(options.maxBytes) && options.maxBytes > 0
      ? Math.floor(options.maxBytes)
      : DEFAULT_STREAMING_ZIP_MAX_BYTES;
  const fh = await open(tmpPath, "wx+");
  let position = 0;
  let closed = false;
  let aborted = false;
  let active: ActiveEntry | null = null;
  const centralEntries: CentralEntry[] = [];
  const summaries: StreamingZipEntrySummary[] = [];

  const ensureCapacity = (additional: number): void => {
    if (position + additional > maxBytes) {
      throw new ZipSizeLimitExceededError(maxBytes);
    }
  };

  const writeAt = async (buf: Buffer, at: number): Promise<void> => {
    let offset = 0;
    while (offset < buf.length) {
      const { bytesWritten } = await fh.write(buf, offset, buf.length - offset, at + offset);
      if (bytesWritten <= 0) throw new Error("zip_store_write_failed");
      offset += bytesWritten;
    }
  };

  const appendBytes = async (buf: Buffer): Promise<void> => {
    ensureCapacity(buf.length);
    if (buf.length > 0) {
      await writeAt(buf, position);
      position += buf.length;
    }
  };

  const closeAndUnlink = async (): Promise<void> => {
    if (!closed) {
      closed = true;
      await fh.close().catch(() => undefined);
    }
    await unlink(tmpPath).catch(() => undefined);
  };

  const writer: StreamingStoredZipWriter = {
    tmpPath,
    get totalBytesWritten() {
      return position;
    },
    async beginFile(name: string): Promise<void> {
      if (aborted) throw new Error("zip_store_aborted");
      if (active) throw new Error("zip_store_entry_already_open");
      const nameBuf = Buffer.from(name, "utf8");
      const localOffset = position;
      const placeholder = Buffer.concat([
        u32(0x04034b50),
        u16(20),
        u16(0),
        u16(0), // STORE
        u16(0),
        u16(0),
        u32(0), // CRC32 placeholder
        u32(0), // compressed size placeholder
        u32(0), // uncompressed size placeholder
        u16(nameBuf.length),
        u16(0),
        nameBuf
      ]);
      await appendBytes(placeholder);
      active = {
        name,
        nameBuf,
        localOffset,
        crcState: 0xffffffff,
        size: 0,
        hash: createHash("sha256")
      };
    },
    async appendChunk(chunk: Buffer | string): Promise<void> {
      if (aborted) throw new Error("zip_store_aborted");
      if (!active) throw new Error("zip_store_no_open_entry");
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      if (buf.length === 0) return;
      active.crcState = crc32Update(active.crcState, buf);
      active.size += buf.length;
      active.hash.update(buf);
      await appendBytes(buf);
    },
    async endFile(): Promise<StreamingZipEntrySummary> {
      if (aborted) throw new Error("zip_store_aborted");
      if (!active) throw new Error("zip_store_no_open_entry");
      const entry = active;
      active = null;
      const crc = (entry.crcState ^ 0xffffffff) >>> 0;
      const patch = Buffer.alloc(12);
      patch.writeUInt32LE(crc, 0);
      patch.writeUInt32LE(entry.size >>> 0, 4);
      patch.writeUInt32LE(entry.size >>> 0, 8);
      await writeAt(patch, entry.localOffset + 14);
      centralEntries.push({
        nameBuf: entry.nameBuf,
        crc,
        size: entry.size,
        localOffset: entry.localOffset
      });
      const summary: StreamingZipEntrySummary = {
        name: entry.name,
        sha256: entry.hash.digest("hex"),
        size: entry.size
      };
      summaries.push(summary);
      return summary;
    },
    async addFile(name: string, data: Buffer | string): Promise<StreamingZipEntrySummary> {
      await writer.beginFile(name);
      await writer.appendChunk(data);
      return writer.endFile();
    },
    async finish(): Promise<{ bytesWritten: number; entries: StreamingZipEntrySummary[] }> {
      if (aborted) throw new Error("zip_store_aborted");
      if (active) throw new Error("zip_store_entry_still_open");
      const centralSize = centralEntries.reduce(
        (sum, entry) => sum + CENTRAL_HEADER_SIZE + entry.nameBuf.length,
        0
      );
      ensureCapacity(centralSize + EOCD_SIZE);
      const centralOffset = position;
      for (const entry of centralEntries) {
        const header = Buffer.concat([
          u32(0x02014b50),
          u16(20),
          u16(20),
          u16(0),
          u16(0),
          u16(0),
          u16(0),
          u32(entry.crc),
          u32(entry.size >>> 0),
          u32(entry.size >>> 0),
          u16(entry.nameBuf.length),
          u16(0),
          u16(0),
          u16(0),
          u16(0),
          u32(0),
          u32(entry.localOffset >>> 0),
          entry.nameBuf
        ]);
        await appendBytes(header);
      }
      const eocd = Buffer.concat([
        u32(0x06054b50),
        u16(0),
        u16(0),
        u16(centralEntries.length),
        u16(centralEntries.length),
        u32(centralSize),
        u32(centralOffset),
        u16(0)
      ]);
      await appendBytes(eocd);
      closed = true;
      await fh.close();
      return { bytesWritten: position, entries: [...summaries] };
    },
    async abort(): Promise<void> {
      aborted = true;
      active = null;
      await closeAndUnlink();
    }
  };

  return writer;
}
