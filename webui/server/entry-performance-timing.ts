/**
 * Spec 174 §8 / WO T0 — request timing and structural counters.
 *
 * Server-Timing only carries fixed metric names, durations and hit/miss
 * descriptors. It never includes object names, SQL, permissions or tokens.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { isProbeTimingExemptGet } from "./runtime/probe-fast-path.js";

export const SERVER_TIMING_NAMES = [
  "manifest",
  "overlay",
  "access",
  "permissions",
  "stats",
  "serialize",
  "queue",
  "total"
] as const;
export type ServerTimingName = (typeof SERVER_TIMING_NAMES)[number];
export type DisplayCacheState = "hit" | "miss";

/**
 * P1-75 §2.5.1 / OQ-3 — degraded-read marker. The semantic fields are frozen: state, data age
 * (milliseconds; `pending` has no age and reports the continuous pending time instead) and the
 * view generation. Carrier (frozen by X3): response headers `X-Console-Display-*` (dual-written
 * with legacy `X-Lucy-Display-*` during the Wave P1 compatibility window) plus Server-Timing
 * `degraded;desc=<state>`. Never carries object names, paths or permissions.
 */
export type DisplayDegradeState = "grace" | "stale" | "pending";
export type DisplayDegradeMark = {
  state: DisplayDegradeState;
  /** Age of the served view; absent for `pending`. */
  ageMs?: number;
  /** Display generation key of the view (or of the scopes while pending). */
  generation: string;
  /** `pending` only: continuous time the view has been pending. */
  pendingMs?: number;
  /** Non-error degradation lasted beyond D_max (180 s): UI upgrades to the "long time not updated" prompt. */
  prolonged?: boolean;
  /** REQ-0132 §2.1: `write_pending` stale serves report the busy cause (`X-Lucy-Display-Reason`). */
  reason?: string;
};

export const DISPLAY_STATE_HEADER = "X-Console-Display-State";
export const DISPLAY_REASON_HEADER = "X-Console-Display-Reason";
export const DISPLAY_AGE_HEADER = "X-Console-Display-Age-Ms";
export const DISPLAY_GENERATION_HEADER = "X-Console-Display-Generation";
export const DISPLAY_PENDING_HEADER = "X-Console-Display-Pending-Ms";
export const DISPLAY_PROLONGED_HEADER = "X-Console-Display-Prolonged";

/** REQ-0262 SC-02 compatibility aliases (dual-written during the transition window). */
export const LEGACY_DISPLAY_STATE_HEADER = "X-Lucy-Display-State";
export const LEGACY_DISPLAY_REASON_HEADER = "X-Lucy-Display-Reason";
export const LEGACY_DISPLAY_AGE_HEADER = "X-Lucy-Display-Age-Ms";
export const LEGACY_DISPLAY_GENERATION_HEADER = "X-Lucy-Display-Generation";
export const LEGACY_DISPLAY_PENDING_HEADER = "X-Lucy-Display-Pending-Ms";
export const LEGACY_DISPLAY_PROLONGED_HEADER = "X-Lucy-Display-Prolonged";
const DEGRADE_RANK: Record<DisplayDegradeState, number> = { grace: 1, stale: 2, pending: 3 };

const ALLOWED_NAMES = new Set<string>(SERVER_TIMING_NAMES);

export type RequestTiming = {
  startedAt: number;
  durations: Map<ServerTimingName, number>;
  cache?: DisplayCacheState;
  /** P1-75：本次读取是受限降级（宽限内服务已提交快照），如实暴露，不改 `cache` 取值。 */
  degraded?: DisplayDegradeState;
  /** The full marker behind `degraded` (worst state of the request wins). */
  degradeMark?: DisplayDegradeMark;
  builds: number;
};

export type EntryPerfCounters = {
  manifestParses: number;
  overlayReads: number;
  catalogYamlParses: number;
  catalogYamlHits: number;
  catalogYamlJoins: number;
  sourceMapBuilds: number;
  accessReads: number;
  enabledTableReads: number;
  displayBuilds: number;
  displayHits: number;
  displayMisses: number;
  catalogPayloadBuilds: number;
  compiledManifestHits: number;
  walColdProofBuilds: number;
};

function emptyCounters(): EntryPerfCounters {
  return {
    manifestParses: 0,
    overlayReads: 0,
    catalogYamlParses: 0,
    catalogYamlHits: 0,
    catalogYamlJoins: 0,
    sourceMapBuilds: 0,
    accessReads: 0,
    enabledTableReads: 0,
    displayBuilds: 0,
    displayHits: 0,
    displayMisses: 0,
    catalogPayloadBuilds: 0,
    compiledManifestHits: 0,
    walColdProofBuilds: 0
  };
}

let counters: EntryPerfCounters = emptyCounters();
const storage = new AsyncLocalStorage<RequestTiming>();
const requestTimings = new WeakMap<FastifyRequest, RequestTiming>();

export function countEntryPerf(name: keyof EntryPerfCounters, delta = 1): void {
  counters[name] += delta;
}

export function readEntryPerfCounters(): EntryPerfCounters {
  return { ...counters };
}

export function resetEntryPerfCounters(): void {
  counters = emptyCounters();
}

export function createRequestTiming(now = performance.now()): RequestTiming {
  return { startedAt: now, durations: new Map(), builds: 0 };
}

export function currentRequestTiming(): RequestTiming | undefined {
  return storage.getStore();
}

export function addTiming(name: ServerTimingName, ms: number, timing = currentRequestTiming()): void {
  if (!timing || !ALLOWED_NAMES.has(name) || !Number.isFinite(ms)) return;
  timing.durations.set(name, (timing.durations.get(name) ?? 0) + Math.max(0, ms));
}

export async function timeAsync<T>(name: ServerTimingName, fn: () => Promise<T>): Promise<T> {
  const timing = currentRequestTiming();
  if (!timing) return fn();
  const start = performance.now();
  try {
    return await fn();
  } finally {
    addTiming(name, performance.now() - start, timing);
  }
}

export function markDisplayCache(state: DisplayCacheState, timing = currentRequestTiming()): void {
  if (timing) timing.cache = state;
}

export function markDisplayDegraded(kind: DisplayDegradeState | DisplayDegradeMark, timing = currentRequestTiming()): void {
  if (!timing) return;
  const mark: DisplayDegradeMark = typeof kind === "string" ? { state: kind, generation: "" } : kind;
  const held = timing.degradeMark;
  if (held && DEGRADE_RANK[held.state] > DEGRADE_RANK[mark.state]) return;
  if (held && held.state === mark.state) {
    timing.degradeMark = {
      ...mark,
      ...(held.ageMs !== undefined || mark.ageMs !== undefined ? { ageMs: Math.max(held.ageMs ?? 0, mark.ageMs ?? 0) } : {}),
      ...(held.prolonged || mark.prolonged ? { prolonged: true } : {})
    };
  } else {
    timing.degradeMark = mark;
  }
  timing.degraded = timing.degradeMark.state;
}

/** Emit the canonical and legacy header names with the same value (dual-write). */
function dualWriteHeader(
  headers: Record<string, string>,
  canonicalName: string,
  legacyName: string,
  value: string
): void {
  headers[canonicalName] = value;
  headers[legacyName] = value;
}

/** Headers carrying the degraded-read marker (frozen contract; see {@link DisplayDegradeMark}). */
export function degradeHeaders(mark: DisplayDegradeMark): Record<string, string> {
  const headers: Record<string, string> = {};
  dualWriteHeader(headers, DISPLAY_STATE_HEADER, LEGACY_DISPLAY_STATE_HEADER, mark.state);
  if (mark.ageMs !== undefined && mark.state !== "pending") {
    dualWriteHeader(headers, DISPLAY_AGE_HEADER, LEGACY_DISPLAY_AGE_HEADER, String(Math.max(0, Math.round(mark.ageMs))));
  }
  if (mark.generation) {
    dualWriteHeader(headers, DISPLAY_GENERATION_HEADER, LEGACY_DISPLAY_GENERATION_HEADER, mark.generation);
  }
  if (mark.state === "pending" && mark.pendingMs !== undefined) {
    dualWriteHeader(headers, DISPLAY_PENDING_HEADER, LEGACY_DISPLAY_PENDING_HEADER, String(Math.max(0, Math.round(mark.pendingMs))));
  }
  if (mark.prolonged) dualWriteHeader(headers, DISPLAY_PROLONGED_HEADER, LEGACY_DISPLAY_PROLONGED_HEADER, "1");
  if (mark.reason) dualWriteHeader(headers, DISPLAY_REASON_HEADER, LEGACY_DISPLAY_REASON_HEADER, mark.reason);
  return headers;
}

/** Mark the request the handler/error handler is answering, even outside `withRequestTiming`. */
export function markRequestDegraded(request: FastifyRequest, mark: DisplayDegradeMark): void {
  const timing = requestTimings.get(request);
  if (timing) markDisplayDegraded(mark, timing);
}

export function markDisplayBuild(timing = currentRequestTiming()): void {
  if (timing) timing.builds += 1;
}

/** Fixed-name Server-Timing header value. */
export function formatServerTiming(timing: RequestTiming, now = performance.now()): string {
  const parts: string[] = [];
  for (const name of SERVER_TIMING_NAMES) {
    if (name === "total") continue;
    const value = timing.durations.get(name);
    if (value !== undefined) parts.push(`${name};dur=${value.toFixed(1)}`);
  }
  parts.push(`total;dur=${(now - timing.startedAt).toFixed(1)}`);
  if (timing.cache) parts.push(`cache;desc=${timing.cache}`);
  if (timing.degraded) parts.push(`degraded;desc=${timing.degraded}`);
  parts.push(`builds;desc=${timing.builds}`);
  return parts.join(", ");
}

/** Run a handler with a request-scoped timing context (Server-Timing emitted in onSend). */
export function withRequestTiming<T>(request: FastifyRequest, fn: () => Promise<T>): Promise<T> {
  const timing = requestTimings.get(request) ?? createRequestTiming();
  requestTimings.set(request, timing);
  return storage.run(timing, fn);
}

export function registerEntryPerformanceTiming(app: FastifyInstance): void {
  app.addHook("onRequest", async (request) => {
    if (isProbeTimingExemptGet(request.method, request.url)) return;
    requestTimings.set(request, createRequestTiming());
  });
  app.addHook("onSend", async (request, reply, payload) => {
    const timing = requestTimings.get(request);
    if (
      timing &&
      request.url.startsWith("/api/") &&
      !isProbeTimingExemptGet(request.method, request.url)
    ) {
      reply.header("Server-Timing", formatServerTiming(timing));
      if (timing.degradeMark) reply.headers(degradeHeaders(timing.degradeMark));
    }
    return payload;
  });
}
