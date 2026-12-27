import { getRequestDuty } from "../auth/duty-endpoints.js";
/**
 * REQ-0297 T4 — Admin-only incident bundle export and runtime summary.
 *
 * GET /api/admin/diagnostics/incident-bundle?hours=N
 *   Admin only (owner | operator); hours integer 1–24, default 2.
 *   Returns a streaming tar.gz with manifest, heartbeat files, causal-diagnostics
 *   slice, http-access slice (byte-capped, newest entries kept), and config-audit
 *   summary.  Protected by withHeavyWorkPermit("diagnostic_bundle").
 *
 * GET /api/admin/diagnostics/runtime-summary?hours=N
 *   Admin only; same hours validation.  Returns cheap JSON summary from
 *   causal-diagnostics and access-log counts.  No heavy-work permit required.
 *
 * Security: neither endpoint ever includes .env, certificates, SQLite files,
 * raw tokens, auth headers, or non-whitelisted query values.  Uses readline to
 * process log files line-by-line without loading entire 20 MiB files into memory.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { gzip as gzipCb } from "node:zlib";
import { promisify } from "node:util";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { trustedActorFromRequest, type TrustedActor } from "../security/request-actor.js";
import { PROCESS_RUN_ID, readCausalDiagnosticsV2 } from "../runtime/causal-diagnostics.js";
import { readExitEvidence } from "../runtime/exit-evidence.js";
import {
  getRuntimeBlackboxKtxUiDir,
  getHeartbeatFilePath,
  getPrevHeartbeatFilePath,
  getRuntimeStartedAt,
} from "../runtime/runtime-blackbox.js";
import {
  getAccessLogFilePath,
  getAccessLogRotatedFilePath,
  accessLogWriteErrorCount,
  accessLogDroppedCount,
} from "../runtime/http-access-log.js";
import { resolveLucyVersion } from "../lucy-version.js";
import { loadRuntimeRevision } from "../lucy-revision.js";
import {
  withHeavyWorkPermit,
  WorkloadCapacityBusyError,
} from "../runtime/heavy-work-capacity.js";
import {
  getAuditDb,
  queryConfigAuditSummary,
} from "./audit.js";
import { redactAuditText } from "../security/redaction.js";
import { tryReserveBackgroundHelper } from "./reconciliation-memory-budget.js";
import { readCgroupMemoryLimitMb } from "../runtime/cgroup-memory.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const gzipAsync = promisify(gzipCb);

/** Access slice byte cap (env-overridable for tests). */
const accessSliceMaxBytesRaw = process.env.LUCY_INCIDENT_BUNDLE_ACCESS_SLICE_MAX_BYTES;
const ACCESS_SLICE_MAX_BYTES =
  accessSliceMaxBytesRaw !== undefined && Number.isFinite(Number(accessSliceMaxBytesRaw)) && Number(accessSliceMaxBytesRaw) > 0
    ? Number(accessSliceMaxBytesRaw)
    : 8 * 1024 * 1024; // 8 MiB

// ─── Admin guard (matches causal-diagnostics-routes.ts) ──────────────────────

function isDiagnosticsAdmin(actor: TrustedActor): boolean {
  return actor.role === "owner" || actor.role === "operator";
}

// ─── Hours parameter parsing ──────────────────────────────────────────────────

function parseHoursParam(raw: string | undefined, defaultH = 2): number | null {
  if (raw === undefined || raw === "") return defaultH;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 24) return null;
  return n;
}

// ─── Minimal ustar tar writer (~60 lines) ────────────────────────────────────

/**
 * Build a single ustar (POSIX tar) entry block.
 * Names longer than 99 bytes are silently truncated; all our names are short.
 */
function buildTarEntry(name: string, content: Buffer): Buffer {
  const size = content.length;
  const nowS = Math.floor(Date.now() / 1000);
  const header = Buffer.alloc(512, 0);

  // 0–99: file name (null-terminated)
  Buffer.from(name.slice(0, 99), "ascii").copy(header, 0);

  // 100–107: file mode
  Buffer.from("0000644\0", "ascii").copy(header, 100);
  // 108–115: owner UID
  Buffer.from("0000000\0", "ascii").copy(header, 108);
  // 116–123: owner GID
  Buffer.from("0000000\0", "ascii").copy(header, 116);

  // 124–135: file size in octal (11 digits + \0)
  Buffer.from(size.toString(8).padStart(11, "0") + "\0", "ascii").copy(header, 124);

  // 136–147: modification time in octal (11 digits + \0)
  Buffer.from(nowS.toString(8).padStart(11, "0") + "\0", "ascii").copy(header, 136);

  // 148–155: checksum placeholder — 8 ASCII spaces (0x20)
  header.fill(0x20, 148, 156);

  // 156: link indicator '0' = regular file
  header[156] = 0x30;

  // 265–270: ustar magic "ustar\0"
  Buffer.from("ustar\0", "ascii").copy(header, 265);
  // 271–272: version "00"
  Buffer.from("00", "ascii").copy(header, 271);

  // compute unsigned sum checksum
  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += header[i] ?? 0;
  // 148–155: 6-octal-digits + \0 + space
  Buffer.from(checksum.toString(8).padStart(6, "0") + "\0 ", "ascii").copy(header, 148);

  // content padded to 512-byte blocks
  const pad = size % 512 === 0 ? 0 : 512 - (size % 512);
  return Buffer.concat([header, content, Buffer.alloc(pad, 0)]);
}

/** Two 512-byte all-zero end-of-archive blocks. */
function buildTarEof(): Buffer {
  return Buffer.alloc(1024, 0);
}

// ─── JSONL slice types ────────────────────────────────────────────────────────

type JsonlSliceResult = {
  lines: string[];
  bytes: number;
  truncated: boolean;
  retainedRange?: { from: string; to: string };
  missingFile?: true;
};

// ─── Access log slice (capped at ACCESS_SLICE_MAX_BYTES, newest kept) ─────────

async function readAccessSlice(sinceMs: number, untilMs: number): Promise<JsonlSliceResult> {
  const rotatedPath = getAccessLogRotatedFilePath();
  const currentPath = getAccessLogFilePath();

  // Files are chronological (rotated, then current); evict oldest while reading so peak memory stays near the cap.
  let ring: string[] = [];
  let head = 0;
  let totalBytes = 0;
  let truncated = false;

  for (const p of [rotatedPath, currentPath]) {
    if (!p) continue;
    try {
      if (!(await stat(p)).isFile()) continue;
    } catch {
      continue;
    }
    const rl = createInterface({
      input: createReadStream(p, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        const tsVal =
          typeof obj["ts"] === "string" ? Date.parse(obj["ts"]) : NaN;
        if (!Number.isFinite(tsVal) || tsVal < sinceMs || tsVal > untilMs) continue;
      } catch {
        continue;
      }
      const lineBytes = Buffer.byteLength(trimmed, "utf8") + 1;
      if (lineBytes > ACCESS_SLICE_MAX_BYTES) {
        truncated = true;
        continue;
      }
      ring.push(trimmed);
      totalBytes += lineBytes;
      while (totalBytes > ACCESS_SLICE_MAX_BYTES) {
        totalBytes -= Buffer.byteLength(ring[head]!, "utf8") + 1;
        head += 1;
        truncated = true;
      }
      if (head > 4096 && head * 2 > ring.length) {
        ring = ring.slice(head);
        head = 0;
      }
    }
  }
  const keptLines = ring.slice(head);

  let retainedRange: { from: string; to: string } | undefined;
  if (keptLines.length > 0) {
    const firstObj = JSON.parse(keptLines[0]!) as { ts?: string };
    const lastObj = JSON.parse(keptLines[keptLines.length - 1]!) as { ts?: string };
    if (firstObj.ts && lastObj.ts) {
      retainedRange = { from: firstObj.ts, to: lastObj.ts };
    }
  }

  return { lines: keptLines, bytes: totalBytes, truncated, retainedRange };
}

// ─── Access log counts (for runtime-summary) ─────────────────────────────────

type AccessLogCounts = { entries5xx: number; clientAborted: number };

async function countAccessLogInWindow(
  sinceMs: number,
  untilMs: number
): Promise<AccessLogCounts> {
  const rotatedPath = getAccessLogRotatedFilePath();
  const currentPath = getAccessLogFilePath();
  let entries5xx = 0;
  let clientAborted = 0;

  for (const p of [rotatedPath, currentPath]) {
    if (!p) continue;
    try {
      if (!(await stat(p)).isFile()) continue;
    } catch {
      continue;
    }
    const rl = createInterface({
      input: createReadStream(p, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        const tsVal =
          typeof obj["ts"] === "string" ? Date.parse(obj["ts"]) : NaN;
        if (!Number.isFinite(tsVal) || tsVal < sinceMs || tsVal > untilMs) continue;
        const sc = obj["statusCode"];
        if (typeof sc === "number" && sc >= 500) entries5xx++;
        if (obj["clientAborted"] === true) clientAborted++;
      } catch {
        // skip bad lines
      }
    }
  }
  return { entries5xx, clientAborted };
}

const ACCESS_COUNTS_TTL_MS = 30_000;
const accessCountsCache = new Map<number, { atMs: number; value: AccessLogCounts }>();

/** Full-file scan is not free; the audit page polls this, so reuse a result for a short TTL per window size. */
async function cachedAccessLogCounts(hours: number, sinceMs: number, untilMs: number): Promise<AccessLogCounts> {
  const hit = accessCountsCache.get(hours);
  if (hit && untilMs - hit.atMs < ACCESS_COUNTS_TTL_MS) return hit.value;
  const value = await countAccessLogInWindow(sinceMs, untilMs);
  accessCountsCache.set(hours, { atMs: untilMs, value });
  return value;
}
// ─── Config-audit summary (window-scoped) ────────────────────────────────────

type ConfigAuditSummaryResult = {
  counts: Array<{ write_status: string; cnt: number; latest_ts: string | null }>;
  recentNonCommitted: Array<{
    ts: string;
    actor: string;
    action: string | null;
    target: string | null;
    writeStatus: string;
    errorReason: string | null;
  }>;
  error?: string;
};

async function buildConfigAuditSummary(
  since: string,
  until: string
): Promise<ConfigAuditSummaryResult> {
  try {
    const database = await getAuditDb();
    const counts = queryConfigAuditSummary(database, { since, until, writeStatus: "all" });

    // Up to 200 most recent non-committed (failed / pending / rolled_back) entries
    const rows = database
      .prepare(
        `SELECT ts, actor, change_type, target_id, write_status, error_reason
         FROM config_change_log
         WHERE write_status IN ('failed','pending','rolled_back')
           AND ts >= @since
           AND ts <= @until
         ORDER BY ts DESC
         LIMIT 200`
      )
      .all({ since, until }) as Array<{
        ts: string;
        actor: string;
        change_type: string | null;
        target_id: string | null;
        write_status: string;
        error_reason: string | null;
      }>;

    const recentNonCommitted = rows.map((r) => ({
      ts: r.ts,
      actor: r.actor,
      action: r.change_type,
      target: r.target_id,
      writeStatus: r.write_status,
      errorReason: r.error_reason ? redactAuditText(r.error_reason).slice(0, 500) : null,
    }));

    return { counts, recentNonCommitted };
  } catch {
    return { counts: [], recentNonCommitted: [], error: "AUDIT_UNAVAILABLE" };
  }
}

// ─── Timestamp helpers ────────────────────────────────────────────────────────

/** Format a Date as YYYYMMDDTHHMMSSZ for use in tar.gz filenames. */
function formatBundleTs(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

// ─── Incident bundle assembly ─────────────────────────────────────────────────

interface FileMeta {
  name: string;
  entries: number;
  bytes: number;
  truncated: boolean;
  retainedRange?: { from: string; to: string };
}

async function assembleIncidentBundle(hours: number): Promise<Buffer> {
  const now = new Date();
  const untilMs = now.getTime();
  const sinceMs = untilMs - hours * 3600_000;
  const since = new Date(sinceMs).toISOString();
  const until = now.toISOString();

  const missingFiles: string[] = [];
  const zeroEntryNotes: Record<string, string> = {};
  const fileMetas: FileMeta[] = [];
  let overallTruncated = false;

  // ── 1. runtime-heartbeat.json ──────────────────────────────────────────────
  const heartbeatPath = getHeartbeatFilePath();
  let heartbeatContent = Buffer.alloc(0);
  if (heartbeatPath) {
    try {
      await stat(heartbeatPath);
      const { createReadStream: crs } = await import("node:fs");
      const chunks: Buffer[] = [];
      for await (const chunk of crs(heartbeatPath)) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
      }
      heartbeatContent = Buffer.concat(chunks);
    } catch {
      missingFiles.push("runtime-heartbeat.json");
    }
  } else {
    missingFiles.push("runtime-heartbeat.json");
  }
  if (heartbeatContent.length > 0) {
    fileMetas.push({ name: "runtime-heartbeat.json", entries: 1, bytes: heartbeatContent.length, truncated: false });
  }

  // ── 2. runtime-heartbeat.prev.json ────────────────────────────────────────
  const prevHeartbeatPath = getPrevHeartbeatFilePath();
  let prevHeartbeatContent = Buffer.alloc(0);
  if (prevHeartbeatPath) {
    try {
      await stat(prevHeartbeatPath);
      const { createReadStream: crs } = await import("node:fs");
      const chunks: Buffer[] = [];
      for await (const chunk of crs(prevHeartbeatPath)) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
      }
      prevHeartbeatContent = Buffer.concat(chunks);
    } catch {
      missingFiles.push("runtime-heartbeat.prev.json");
    }
  } else {
    missingFiles.push("runtime-heartbeat.prev.json");
  }
  if (prevHeartbeatContent.length > 0) {
    fileMetas.push({
      name: "runtime-heartbeat.prev.json",
      entries: 1,
      bytes: prevHeartbeatContent.length,
      truncated: false,
    });
  }

  // ── 3. causal-diagnostics.slice.jsonl ────────────────────────────────────
  // Use causal-diagnostics V2 reader for window-bounded streaming
  const causalResult = await readCausalDiagnosticsV2({
    sinceMs,
    untilMs,
    limit: 10_000,
  });

  let causalLines: string[] = [];
  const causalTruncated = causalResult.status === "ok" && causalResult.truncated === true;
  if (causalTruncated) overallTruncated = true;
  if (causalResult.status === "ok") {
    // entries are newest-first; reverse for chronological JSONL output
    causalLines = [...causalResult.entries].reverse().map((e) => JSON.stringify(e));
  }
  const causalContent = Buffer.from(causalLines.map((l) => l + "\n").join(""), "utf8");
  if (causalLines.length === 0) {
    zeroEntryNotes["causal-diagnostics.slice.jsonl"] = "窗口内 0 条记录";
  }
  fileMetas.push({
    name: "causal-diagnostics.slice.jsonl",
    entries: causalLines.length,
    bytes: causalContent.length,
    truncated: causalTruncated,
  });

  // ── 4. http-access.slice.jsonl ────────────────────────────────────────────
  const accessSlice = await readAccessSlice(sinceMs, untilMs);
  const accessContent = Buffer.from(accessSlice.lines.map((l) => l + "\n").join(""), "utf8");
  if (accessSlice.lines.length === 0) {
    zeroEntryNotes["http-access.slice.jsonl"] = "窗口内 0 条记录";
  }
  if (accessSlice.truncated) overallTruncated = true;
  const accessMeta: FileMeta = {
    name: "http-access.slice.jsonl",
    entries: accessSlice.lines.length,
    bytes: accessContent.length,
    truncated: accessSlice.truncated,
  };
  if (accessSlice.retainedRange) accessMeta.retainedRange = accessSlice.retainedRange;
  fileMetas.push(accessMeta);

  // ── 5. config-audit-summary.json ─────────────────────────────────────────
  const configAuditSummary = await buildConfigAuditSummary(since, until);
  const configAuditContent = Buffer.from(JSON.stringify(configAuditSummary, null, 2), "utf8");
  if (configAuditSummary.counts.length === 0 && configAuditSummary.recentNonCommitted.length === 0) {
    zeroEntryNotes["config-audit-summary.json"] = "窗口内 0 条记录";
  }
  fileMetas.push({
    name: "config-audit-summary.json",
    entries: configAuditSummary.recentNonCommitted.length,
    bytes: configAuditContent.length,
    truncated: false,
  });

  const exits = await readExitEvidence(getRuntimeBlackboxKtxUiDir(), sinceMs, untilMs);
  const exitContent = Buffer.from(JSON.stringify(exits));
  fileMetas.push({ name: "runtime-exits.json", entries: exits.rows.length,
    bytes: exitContent.length, truncated: exits.rejected > 0 });
  if (exits.rejected) overallTruncated = true;

  // ── 6. manifest.json ──────────────────────────────────────────────────────
  const mem = process.memoryUsage();
  const startedAt = getRuntimeStartedAt();
  const uptimeS = Math.round(((now.getTime() - Date.parse(startedAt)) / 1000) * 10) / 10;
  const revision = loadRuntimeRevision();

  const manifest = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    lucyVersion: resolveLucyVersion(),
    gitSha: revision.gitSha,
    window: { since, until, hours },
    processRunId: PROCESS_RUN_ID,
    uptimeS,
    memory: {
      rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      cgroupMemoryLimitMb: await readCgroupMemoryLimitMb(),
    },
    accessLogWriteErrors: accessLogWriteErrorCount(),
    accessLogDropped: accessLogDroppedCount(),
    files: fileMetas,
    truncated: overallTruncated,
    missingFiles,
    zeroEntryNotes,
  };
  const manifestContent = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");

  // ── 7. Assemble tar archive ────────────────────────────────────────────────
  const parts: Buffer[] = [];
  parts.push(buildTarEntry("manifest.json", manifestContent));
  parts.push(buildTarEntry("runtime-exits.json", exitContent));
  if (heartbeatContent.length > 0) {
    parts.push(buildTarEntry("runtime-heartbeat.json", heartbeatContent));
  }
  if (prevHeartbeatContent.length > 0) {
    parts.push(buildTarEntry("runtime-heartbeat.prev.json", prevHeartbeatContent));
  }
  parts.push(buildTarEntry("causal-diagnostics.slice.jsonl", causalContent));
  parts.push(buildTarEntry("http-access.slice.jsonl", accessContent));
  parts.push(buildTarEntry("config-audit-summary.json", configAuditContent));
  parts.push(buildTarEof());

  const tar = Buffer.concat(parts);
  return gzipAsync(tar) as Promise<Buffer>;
}

// ─── Route handlers ───────────────────────────────────────────────────────────

type DiagnosticsQuerystring = { hours?: string };

export function registerDiagnosticsIncidentBundleRoutes(app: FastifyInstance): void {
  // ── GET /api/admin/diagnostics/incident-bundle ──────────────────────────
  app.get<{ Querystring: DiagnosticsQuerystring }>(
    "/api/admin/diagnostics/incident-bundle",
    async (
      request: FastifyRequest<{ Querystring: DiagnosticsQuerystring }>,
      reply: FastifyReply
    ) => {
      // Admin guard
      let actor: TrustedActor;
      try {
        actor = trustedActorFromRequest(request);
      } catch {
        return reply.status(401).send({
          ok: false,
          error: { code: "AUTH_REQUIRED", message: "需要管理员登录。" },
        });
      }
      if (!isDiagnosticsAdmin(actor)) {
        return reply.status(403).send({
          ok: false,
          error: { code: "FORBIDDEN", message: "仅管理员可导出诊断包。" },
        });
      }

      // Hours validation
      const hours = parseHoursParam(request.query.hours);
      if (hours === null) {
        const requested = Number(request.query.hours);
        return reply.status(400).send({
          ok: false,
          error: {
            code: "DIAGNOSTIC_RANGE_EXCEEDED",
            message: "诊断包导出时间窗必须在 1–24 小时之间。",
            detail: { maxHours: 24, minHours: 1, requestedHours: Number.isFinite(requested) ? requested : request.query.hours },
          },
        });
      }

      // Abort signal for heavy-work permit release on client disconnect
      const ac = new AbortController();
      request.raw.on("close", () => { ac.abort(); });

      try {
        const gzippedBundle = await withHeavyWorkPermit({
          class: "diagnostic_bundle",
          identity: actor.actorId,
          signal: ac.signal,
          run: async () => {
            // REQ-0289 F09: diagnostic bundle shares the memory reserve table.
            const admission = await tryReserveBackgroundHelper("diagnostic_bundle");
            if (!admission.ok) throw new WorkloadCapacityBusyError();
            try {
              return await assembleIncidentBundle(hours);
            } finally {
              admission.release();
            }
          },
        });

        const ts = formatBundleTs(new Date());
        reply.header("Content-Type", "application/gzip");
        reply.header(
          "Content-Disposition",
          `attachment; filename="lucy-incident-bundle-${ts}.tar.gz"`
        );
        reply.header("Cache-Control", "no-store");
        return reply.status(200).send(gzippedBundle);
      } catch (err) {
        if (err instanceof WorkloadCapacityBusyError) {
          reply.header("Retry-After", "3");
          return reply.status(503).send({
            ok: false,
            error: {
              code: "DIAGNOSTIC_EXPORT_BUSY",
              message: "诊断包正在生成，请稍后重试。",
              detail: { retryAfterSeconds: 3 },
            },
          });
        }
        throw err;
      }
    }
  );

  // ── GET /api/admin/diagnostics/runtime-summary ───────────────────────────
  app.get<{ Querystring: DiagnosticsQuerystring }>(
    "/api/admin/diagnostics/runtime-summary",
    async (
      request: FastifyRequest<{ Querystring: DiagnosticsQuerystring }>,
      reply: FastifyReply
    ) => {
      // Admin guard
      let actor: TrustedActor;
      try {
        actor = trustedActorFromRequest(request);
      } catch {
        return reply.status(401).send({
          ok: false,
          error: { code: "AUTH_REQUIRED", message: "需要管理员登录。" },
        });
      }
      if (!isDiagnosticsAdmin(actor)) {
        return reply.status(403).send({
          ok: false,
          error: { code: "FORBIDDEN", message: "仅管理员可查看运行时摘要。" },
        });
      }

      // Hours validation
      const hours = parseHoursParam(request.query.hours);
      if (hours === null) {
        const requested = Number(request.query.hours);
        return reply.status(400).send({
          ok: false,
          error: {
            code: "DIAGNOSTIC_RANGE_EXCEEDED",
            message: "诊断包导出时间窗必须在 1–24 小时之间。",
            detail: { maxHours: 24, minHours: 1, requestedHours: Number.isFinite(requested) ? requested : request.query.hours },
          },
        });
      }

      const now = Date.now();
      const untilMs = now;
      const sinceMs = untilMs - hours * 3600_000;
      const since = new Date(sinceMs).toISOString();
      const until = new Date(untilMs).toISOString();

      // Read causal-diagnostics within window (bounded by ring limits)
      const causalResult = await readCausalDiagnosticsV2({
        sinceMs,
        untilMs,
        limit: 10_000,
      });

      const entries = causalResult.status === "ok" ? causalResult.entries : [];

      // Find most recent unclean_exit_detected
      const uncleanExit = entries.find((e) => e.kind === "unclean_exit_detected");
      let lastUncleanExit: null | Record<string, unknown> = null;
      if (uncleanExit?.evidence) {
        const ev = uncleanExit.evidence;
        lastUncleanExit = {
          detectedAt: uncleanExit.ts,
          prevRunId: ev["prevRunId"] ?? null,
          lastHeartbeatAt: ev["lastHeartbeatAt"] ?? null,
          lastRssMb: ev["lastRssMb"] ?? null,
          cgroupMemoryLimitMb: ev["cgroupMemoryLimitMb"] ?? null,
          memoryUtilizationRatio: ev["memoryUtilizationRatio"] ?? null,
          lastEventLoopMaxMs: ev["lastEventLoopMaxMs"] ?? null,
          inFlightCount: ev["inFlightCount"] ?? null,
          topInFlightRoute: getRequestDuty(request) ? null : ev["topInFlightRoute"] ?? null,
          topInFlightElapsedMs: ev["topInFlightElapsedMs"] ?? null,
        };
      }

      // Find most recent process_exit
      const processExit = entries.find((e) => e.kind === "process_exit");
      let lastProcessExit: null | Record<string, unknown> = null;
      if (processExit?.evidence) {
        const ev = processExit.evidence;
        lastProcessExit = {
          ts: processExit.ts,
          signal: ev["signal"] ?? null,
          uptimeS: ev["uptimeS"] ?? null,
          rssMb: ev["rssMb"] ?? null,
        };
      }

      // Aggregate event_loop_stall entries
      const stallEntries = entries.filter((e) => e.kind === "event_loop_stall");
      let maxStallMs = 0;
      let latestStallAt: string | null = null;
      for (const e of stallEntries) {
        const sm = e.evidence?.["stallMs"];
        if (typeof sm === "number" && sm > maxStallMs) maxStallMs = sm;
        if (latestStallAt === null || e.ts > latestStallAt) latestStallAt = e.ts;
      }

      // Count access log entries in window
      const accessCounts = await cachedAccessLogCounts(hours, sinceMs, untilMs);

      const startedAt = getRuntimeStartedAt();
      const uptimeS = Math.round(((now - Date.parse(startedAt)) / 1000) * 10) / 10;

      return reply.send({
        ok: true,
        data: {
          processRunId: PROCESS_RUN_ID,
          startedAt,
          uptimeS,
          window: { since, until, hours },
          lastUncleanExit,
          lastProcessExit,
          eventLoopStalls: {
            count: stallEntries.length,
            maxStallMs: stallEntries.length > 0 ? maxStallMs : 0,
            latestAt: latestStallAt,
          },
          accessLog: {
            entries5xx: accessCounts.entries5xx,
            clientAborted: accessCounts.clientAborted,
            writeErrors: accessLogWriteErrorCount(),
            dropped: accessLogDroppedCount(),
          },
        },
      });
    }
  );
}
