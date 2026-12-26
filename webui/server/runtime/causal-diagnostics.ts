/**
 * REQ-0141 SC-06 / RSR-06 — Bounded persistent causal diagnostic ring.
 *
 * Stores correlated incident evidence across process restarts in a single
 * bounded JSONL file under `.ktx-ui/causal-diagnostics.jsonl`:
 *  - Retention: 24 hours
 *  - Rotation: 10,000 entries OR 8 MiB (whichever hits first)
 *  - Async non-blocking writes; write failures warn and never block business work
 *  - Strictly sanitized: never records tokens, passwords, cookies, request bodies,
 *    SQL statements, or business data rows
 */
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveProjectRoot } from "../project.js";

// 已冻结（2026-12-01 委托人终裁，见 docs/reviews/2026-12-01-s3-wave1-coder-review.md D1）：24h／10,000 条／8 MiB 环容量，依据 docs/reviews/2026-12-01-req0141-param-freeze-record.md 参数四。
export const CAUSAL_DIAGNOSTICS_RETENTION_MS = 24 * 60 * 60 * 1000;
export const CAUSAL_DIAGNOSTICS_MAX_ENTRIES = 10_000;
export const CAUSAL_DIAGNOSTICS_MAX_BYTES = 8 * 1024 * 1024;

export const PROCESS_RUN_ID = randomUUID();

export type CausalDiagnosticKind =
  | "role_save"
  | "ktx_reload"
  | "watchdog_event"
  | "display_degraded"
  | "probe_congestion"
  | "policy_compile"
  | "process_exit"
  | "unclean_exit_detected"
  | "event_loop_stall";

export type CausalFaultDomain =
  | "local_congestion"
  | "upstream"
  | "display"
  | "role_save"
  | "watcher"
  | "uncertain";

export type CausalDiagnosticTimings = {
  /** Common-fence acquisition through the writer's observed first durable boundary. */
  lockedVerifyMs?: number;
  /** Route-only prefix; never substitutes for a missing writer boundary. */
  lockedRouteVerifyMs?: number;
  /** Common-fence admission wait, separate from locked verification. */
  publishWaitMs?: number;
  /** Common-fence acquisition through commit / activation completion. */
  lockedTotalMs?: number;
  verifyMs?: number;
  compileMs?: number;
  commitMs?: number;
  totalMs?: number;
  scheduleLagMs?: number;
  elapsedMs?: number;
  eventLoopP99Ms?: number;
  maxObservedSliceMs?: number;
  maxSliceMs?: number;
};

export type CausalDiagnosticInput = {
  kind: CausalDiagnosticKind;
  faultDomain?: CausalFaultDomain;
  requestId?: string;
  operationId?: string;
  reloadId?: string;
  roleId?: string;
  origin?: string;
  outcome?: string;
  timingsMs?: CausalDiagnosticTimings;
  evidence?: Record<string, unknown>;
  /** Optional explicit timestamp (ms) for deterministic tests. */
  tsMs?: number;
  /** Optional explicit projectRoot; avoids async resolution when already known. */
  projectRoot?: string;
};

export type CausalDiagnosticEntry = {
  ts: string;
  tsMs: number;
  processRunId: string;
  kind: CausalDiagnosticKind;
  faultDomain?: CausalFaultDomain;
  requestId?: string;
  operationId?: string;
  reloadId?: string;
  roleId?: string;
  origin?: string;
  outcome?: string;
  timingsMs?: CausalDiagnosticTimings;
  evidence?: Record<string, string | number | boolean | null>;
};

export type CausalDiagnosticQuery = {
  projectRoot?: string;
  sinceMs?: number;
  kind?: CausalDiagnosticKind;
  faultDomain?: CausalFaultDomain;
  operationId?: string;
  requestId?: string;
  reloadId?: string;
  processRunId?: string;
  limit?: number;
  nowMs?: number;
};

export type CausalDiagnosticLimits = {
  retentionMs: number;
  maxEntries: number;
  maxBytes: number;
};

const FORBIDDEN_KEY_RE =
  /token|secret|password|passwd|cookie|authorization|auth_header|credential|sql|query_text|body|rows|payload|bearer/i;
const MAX_STRING_LEN = 256;
const MAX_EVIDENCE_KEYS = 24;

let customFilePathForTests: string | null = null;
let limitsOverrideForTests: CausalDiagnosticLimits | null = null;
let writeTail: Promise<void> = Promise.resolve();
let lastWarnAtMs = 0;

function activeLimits(): CausalDiagnosticLimits {
  return limitsOverrideForTests ?? {
    retentionMs: CAUSAL_DIAGNOSTICS_RETENTION_MS,
    maxEntries: CAUSAL_DIAGNOSTICS_MAX_ENTRIES,
    maxBytes: CAUSAL_DIAGNOSTICS_MAX_BYTES
  };
}

function sanitizeString(value: string): string {
  const cleaned = value.replace(/[\r\n\t]+/g, " ").trim();
  return cleaned.length > MAX_STRING_LEN ? `${cleaned.slice(0, MAX_STRING_LEN - 1)}…` : cleaned;
}

function sanitizeId(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return sanitizeString(trimmed);
}

function sanitizeTimings(timings: CausalDiagnosticTimings | undefined): CausalDiagnosticTimings | undefined {
  if (!timings) return undefined;
  const out: CausalDiagnosticTimings = {};
  const keys: Array<keyof CausalDiagnosticTimings> = [
    "lockedVerifyMs",
    "lockedRouteVerifyMs",
    "publishWaitMs",
    "lockedTotalMs",
    "verifyMs",
    "compileMs",
    "commitMs",
    "totalMs",
    "scheduleLagMs",
    "elapsedMs",
    "eventLoopP99Ms",
    "maxObservedSliceMs",
    "maxSliceMs"
  ];
  let count = 0;
  for (const key of keys) {
    const val = timings[key];
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
      out[key] = Math.round(val * 10) / 10;
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

export function sanitizeCausalEvidence(
  raw: Record<string, unknown> | undefined
): Record<string, string | number | boolean | null> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= MAX_EVIDENCE_KEYS) break;
    if (!key || FORBIDDEN_KEY_RE.test(key)) continue;
    if (value === null) {
      out[key] = null;
      count += 1;
    } else if (typeof value === "boolean") {
      out[key] = value;
      count += 1;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = Math.round(value * 100) / 100;
      count += 1;
    } else if (typeof value === "string") {
      // Never persist bearer tokens or SQL fragments even under benign keys.
      if (/bearer\s+[a-z0-9._-]+/i.test(value) || /\bselect\b[\s\S]+\bfrom\b/i.test(value)) {
        out[key] = "[redacted]";
      } else {
        out[key] = sanitizeString(value);
      }
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

async function resolveRingFilePath(projectRoot?: string): Promise<string> {
  if (customFilePathForTests) return customFilePathForTests;
  const root = projectRoot ?? (await resolveProjectRoot());
  return path.join(root, ".ktx-ui", "causal-diagnostics.jsonl");
}

function warnWriteFailure(error: unknown): void {
  const now = Date.now();
  if (now - lastWarnAtMs < 30_000) return;
  lastWarnAtMs = now;
  const msg = error instanceof Error ? error.message : String(error);
  console.warn(`[causal-diagnostics] write skipped (non-blocking): ${sanitizeString(msg)}`);
}

function buildEntry(input: CausalDiagnosticInput): CausalDiagnosticEntry {
  const tsMs = typeof input.tsMs === "number" && Number.isFinite(input.tsMs) ? input.tsMs : Date.now();
  const timingsMs = sanitizeTimings(input.timingsMs);
  const evidence = sanitizeCausalEvidence(input.evidence);
  const entry: CausalDiagnosticEntry = {
    ts: new Date(tsMs).toISOString(),
    tsMs,
    processRunId: PROCESS_RUN_ID,
    kind: input.kind
  };
  if (input.faultDomain) entry.faultDomain = input.faultDomain;
  const requestId = sanitizeId(input.requestId);
  if (requestId) entry.requestId = requestId;
  const operationId = sanitizeId(input.operationId);
  if (operationId) entry.operationId = operationId;
  const reloadId = sanitizeId(input.reloadId);
  if (reloadId) entry.reloadId = reloadId;
  const roleId = sanitizeId(input.roleId);
  if (roleId) entry.roleId = roleId;
  const origin = sanitizeId(input.origin);
  if (origin) entry.origin = origin;
  const outcome = sanitizeId(input.outcome);
  if (outcome) entry.outcome = outcome;
  if (timingsMs) entry.timingsMs = timingsMs;
  if (evidence) entry.evidence = evidence;
  return entry;
}

function parseLines(raw: string, cutoffMs: number): Array<{ entry: CausalDiagnosticEntry; line: string; bytes: number }> {
  const parsed: Array<{ entry: CausalDiagnosticEntry; line: string; bytes: number }> = [];
  for (const rawLine of raw.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as Partial<CausalDiagnosticEntry>;
      if (!obj || typeof obj !== "object" || typeof obj.tsMs !== "number" || typeof obj.kind !== "string") continue;
      if (obj.tsMs < cutoffMs) continue;
      const line = `${trimmed}\n`;
      parsed.push({
        entry: obj as CausalDiagnosticEntry,
        line,
        bytes: Buffer.byteLength(line, "utf8")
      });
    } catch {
      // Ignore corrupt trailing or truncated lines.
    }
  }
  return parsed;
}

function trimToLimits(
  items: Array<{ entry: CausalDiagnosticEntry; line: string; bytes: number }>,
  limits: CausalDiagnosticLimits
): Array<{ entry: CausalDiagnosticEntry; line: string; bytes: number }> {
  let start = items.length > limits.maxEntries ? items.length - limits.maxEntries : 0;
  let totalBytes = 0;
  for (let i = start; i < items.length; i += 1) totalBytes += items[i]!.bytes;
  while (start < items.length && totalBytes > limits.maxBytes) {
    totalBytes -= items[start]!.bytes;
    start += 1;
  }
  return start > 0 ? items.slice(start) : items;
}

async function appendAndRotate(filePath: string, entry: CausalDiagnosticEntry): Promise<void> {
  const limits = activeLimits();
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const line = `${JSON.stringify(entry)}\n`;
  const lineBytes = Buffer.byteLength(line, "utf8");
  if (lineBytes > limits.maxBytes) return;

  let currentBytes = 0;
  try {
    const info = await stat(filePath);
    currentBytes = info.size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  // Fast path: append directly when comfortably below byte limit; compact when nearing
  // byte limit or when entry count may exceed maxEntries.
  const needsCompact = currentBytes + lineBytes > limits.maxBytes || currentBytes > limits.maxBytes * 0.9;
  if (!needsCompact) {
    await appendFile(filePath, line, "utf8");
    // Check approximate line count compaction only when file is non-trivial or limits are tiny (tests).
    if (limits.maxEntries < 500 || currentBytes > limits.maxEntries * 80) {
      await compactRingFile(filePath, entry.tsMs, limits);
    }
    return;
  }

  await appendFile(filePath, line, "utf8");
  await compactRingFile(filePath, entry.tsMs, limits);
}

async function compactRingFile(filePath: string, nowMs: number, limits: CausalDiagnosticLimits): Promise<void> {
  const raw = await readFile(filePath, "utf8");
  const cutoffMs = nowMs - limits.retentionMs;
  const valid = parseLines(raw, cutoffMs);
  const kept = trimToLimits(valid, limits);
  const nextText = kept.map((item) => item.line).join("");
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomUUID().slice(0, 8)}`;
  await writeFile(tmpPath, nextText, "utf8");
  await rename(tmpPath, filePath);
}

/**
 * Enqueue a persistent causal diagnostic entry.
 * Always returns synchronously and never throws or blocks the caller.
 */
export function recordCausalDiagnostic(input: CausalDiagnosticInput): void {
  const entry = buildEntry(input);
  writeTail = writeTail
    .then(async () => {
      const filePath = await resolveRingFilePath(input.projectRoot);
      await appendAndRotate(filePath, entry);
    })
    .catch((error) => {
      warnWriteFailure(error);
    });
}

/**
 * Read correlated causal diagnostics directly from disk (survives process restarts).
 */
export async function readCausalDiagnostics(query: CausalDiagnosticQuery = {}): Promise<{
  entries: CausalDiagnosticEntry[];
  totalMatched: number;
  processRunId: string;
  limits: CausalDiagnosticLimits;
}> {
  const limits = activeLimits();
  const nowMs = query.nowMs ?? Date.now();
  const cutoffMs = Math.max(nowMs - limits.retentionMs, query.sinceMs ?? 0);
  const filePath = await resolveRingFilePath(query.projectRoot);

  let raw = "";
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { entries: [], totalMatched: 0, processRunId: PROCESS_RUN_ID, limits };
    }
    throw error;
  }

  const parsed = trimToLimits(parseLines(raw, cutoffMs), limits);
  const filtered = parsed
    .map((item) => item.entry)
    .filter((entry) => {
      if (query.kind && entry.kind !== query.kind) return false;
      if (query.faultDomain && entry.faultDomain !== query.faultDomain) return false;
      if (query.operationId && entry.operationId !== query.operationId) return false;
      if (query.requestId && entry.requestId !== query.requestId) return false;
      if (query.reloadId && entry.reloadId !== query.reloadId) return false;
      if (query.processRunId && entry.processRunId !== query.processRunId) return false;
      return true;
    });

  const limit = Math.max(1, Math.min(query.limit ?? 200, 1000));
  const slice = filtered.length > limit ? filtered.slice(filtered.length - limit) : filtered;
  return {
    entries: slice.reverse(), // newest first for operator triage
    totalMatched: filtered.length,
    processRunId: PROCESS_RUN_ID,
    limits
  };
}

export type CausalReadV2Query = {
  projectRoot?: string;
  /** Exact match; passed explicitly, never inferred from the window. */
  requestId?: string;
  sinceMs?: number;
  /** Inclusive upper bound. */
  untilMs?: number;
  limit: number;
  nowMs?: number;
};

export type CausalReadV2Result =
  | { status: "store_missing" }
  | { status: "read_failed" }
  | {
      status: "ok";
      entries: CausalDiagnosticEntry[];
      rowsSkipped: number;
      truncated: boolean;
      /** Only present when the ring can prove where eviction cut off; the current ring cannot. */
      evictionBoundaryMs?: number;
    };

function parseRowsCountingBad(raw: string): { rows: CausalDiagnosticEntry[]; skipped: number } {
  const rows: CausalDiagnosticEntry[] = [];
  let skipped = 0;
  for (const rawLine of raw.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as Partial<CausalDiagnosticEntry> | null;
      if (obj && typeof obj === "object" && typeof obj.tsMs === "number" && typeof obj.kind === "string") {
        rows.push(obj as CausalDiagnosticEntry);
        continue;
      }
    } catch {
      // counted below
    }
    skipped += 1;
  }
  return { rows, skipped };
}

/**
 * REQ-0228 B.2 — read-only port for `lucy_ops_diagnose`. Unlike `readCausalDiagnostics`
 * (kept unchanged for the Admin route), it distinguishes a missing ring from a failed read,
 * honours an `until` bound, counts corrupt rows and reports truncation. Never writes.
 */
export async function readCausalDiagnosticsV2(query: CausalReadV2Query): Promise<CausalReadV2Result> {
  const limits = activeLimits();
  let raw: string;
  try {
    raw = await readFile(await resolveRingFilePath(query.projectRoot), "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? { status: "store_missing" } : { status: "read_failed" };
  }
  const { rows, skipped } = parseRowsCountingBad(raw);
  const scanned = rows.length > limits.maxEntries ? rows.slice(rows.length - limits.maxEntries) : rows;
  const lower = Math.max((query.nowMs ?? Date.now()) - limits.retentionMs, query.sinceMs ?? 0);
  const upper = query.untilMs ?? Number.POSITIVE_INFINITY;
  const matched = scanned
    .filter((row) => row.tsMs >= lower && row.tsMs <= upper)
    .filter((row) => query.requestId === undefined || row.requestId === query.requestId)
    .sort((a, b) => b.tsMs - a.tsMs);
  const limit =
    Number.isFinite(query.limit) && query.limit >= 1
      ? Math.floor(query.limit)
      : CAUSAL_DIAGNOSTICS_MAX_ENTRIES;
  return {
    status: "ok",
    entries: matched.slice(0, limit),
    rowsSkipped: skipped,
    truncated: scanned.length < rows.length || matched.length > limit
  };
}

/** Test hook: await all queued async writes before asserting on disk. */
export async function flushCausalDiagnosticsForTests(): Promise<void> {
  await writeTail;
}

/** Test hook: redirect ring storage and optionally override rotation limits. */
export function configureCausalDiagnosticsForTests(options: {
  filePath?: string | null;
  limits?: CausalDiagnosticLimits | null;
}): void {
  if (options.filePath !== undefined) customFilePathForTests = options.filePath;
  if (options.limits !== undefined) limitsOverrideForTests = options.limits;
  lastWarnAtMs = 0;
}
