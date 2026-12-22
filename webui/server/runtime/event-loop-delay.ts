import { monitorEventLoopDelay } from "node:perf_hooks";
import { readCgroupMemoryLimitMb } from "./cgroup-memory.js";
import { flattenInFlightForCausalEvidence, inFlightCount, snapshotInFlightRequests } from "./in-flight-requests.js";
import { recordCausalDiagnostic } from "./causal-diagnostics.js";

const WINDOW_MS = 60_000;
const histogram = monitorEventLoopDelay({ resolution: 20 });
histogram.enable();

let closed = { p99Ms: 0, maxMs: 0 };
let windowStarted = Date.now();

function nanosToMs(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round((value / 1e6) * 1000) / 1000;
}

function rotate(now = Date.now()): void {
  if (now - windowStarted < WINDOW_MS) return;
  closed = {
    p99Ms: nanosToMs(histogram.percentile(99)),
    maxMs: nanosToMs(histogram.max)
  };
  histogram.reset();
  windowStarted = now;
}

/** In-memory event-loop delay. Nothing is written to disk. */
export function eventLoopDelaySnapshot(): { p99Ms: number; maxMs: number; windowSeconds: number } {
  rotate();
  return {
    p99Ms: Math.max(closed.p99Ms, nanosToMs(histogram.percentile(99))),
    maxMs: Math.max(closed.maxMs, nanosToMs(histogram.max)),
    windowSeconds: 60
  };
}

// --- event loop stall detection ---

const DEFAULT_STALL_THRESHOLD_MS = 1_000;
const STALL_COOLDOWN_MS = 10_000;
const STALL_PROBE_INTERVAL_MS = 250;

let stallThresholdMs = DEFAULT_STALL_THRESHOLD_MS;
let lastStallLogAtMs = 0;
let suppressedCount = 0;
let stallTimer: NodeJS.Timeout | null = null;

async function detectStall(expectedMs: number, actualMs: number): Promise<void> {
  const stallMs = actualMs - expectedMs;
  if (stallMs < stallThresholdMs) return;

  const now = Date.now();
  const sinceLast = now - lastStallLogAtMs;

  if (sinceLast < STALL_COOLDOWN_MS && lastStallLogAtMs > 0) {
    suppressedCount += 1;
    return;
  }

  const sc = suppressedCount;
  suppressedCount = 0;
  lastStallLogAtMs = now;

  const nowSnap = now;
  const inFlight = snapshotInFlightRequests(nowSnap, 10);
  const flat = flattenInFlightForCausalEvidence(inFlight);
  const mem = process.memoryUsage();
  const rssMb = Math.round((mem.rss / 1024 / 1024) * 10) / 10;
  // Cooldown bookkeeping above is synchronous; only the async cgroup read suspends.
  const cgroupMemoryLimitMb = await readCgroupMemoryLimitMb();

  const evidence: Record<string, string | number | boolean | null> = {
    stallMs: Math.round(stallMs),
    rssMb,
    cgroupMemoryLimitMb,
    suppressedCount: sc,
    ...flat,
  };

  recordCausalDiagnostic({ kind: "event_loop_stall", evidence });
}

function startStallDetection(): void {
  if (stallTimer) return;
  stallThresholdMs = Number(process.env.LUCY_EVENT_LOOP_STALL_THRESHOLD_MS ?? DEFAULT_STALL_THRESHOLD_MS);
  if (!Number.isFinite(stallThresholdMs) || stallThresholdMs <= 0) {
    stallThresholdMs = DEFAULT_STALL_THRESHOLD_MS;
  }

  let lastTickMs = Date.now();
  stallTimer = setInterval(() => {
    const now = Date.now();
    const elapsed = now - lastTickMs;
    lastTickMs = now;
    // Best-effort async diagnostic; a rejected write must never break the probe timer.
    void detectStall(STALL_PROBE_INTERVAL_MS, elapsed).catch(() => { /* ignore */ });
  }, STALL_PROBE_INTERVAL_MS);
  stallTimer.unref();
}

/** Start stall detection (called during server startup). Idempotent. */
export function initEventLoopStallDetection(): void {
  startStallDetection();
}

/** Test hook: reset stall state and optionally override threshold. */
export function resetEventLoopStallForTests(options?: {
  thresholdMs?: number;
  cooldownMs?: number;
}): void {
  if (stallTimer) {
    clearInterval(stallTimer);
    stallTimer = null;
  }
  lastStallLogAtMs = 0;
  suppressedCount = 0;
  if (options?.thresholdMs !== undefined) stallThresholdMs = options.thresholdMs;
}

/** For testing: expose internal state. */
export function getStallDetectionStateForTests(): {
  thresholdMs: number;
  lastStallLogAtMs: number;
  suppressedCount: number;
} {
  return { thresholdMs: stallThresholdMs, lastStallLogAtMs, suppressedCount };
}

/** For testing: manually fire the stall detection logic with custom elapsed. */
export function triggerStallCheckForTests(expectedMs: number, actualMs: number): Promise<void> {
  return detectStall(expectedMs, actualMs);
}
