/**
 * REQ-0377 T4 — dedicated compile usage counters.
 *
 * Compile calls are tracked SEPARATELY from ordinary query usage: compile
 * attempts, denials, latency, cancellations and known deliveries never
 * increment query success, cache hits, result rows, model consumption or
 * `ops_calls`.
 */
import type { CompileDecisionReason } from "./constants.js";

export type CompileDeliveryOutcome = "prepared" | "sent" | "acknowledged" | "unknown" | "failed";

export interface CompileUsageSnapshot {
  readonly attempts: number;
  readonly successes: number;
  readonly denials: number;
  readonly errors: number;
  readonly cancellations: number;
  readonly deliveriesPrepared: number;
  readonly deliveriesKnown: number;
  readonly deliveriesUnknown: number;
  readonly deliveriesFailed: number;
  readonly latencySamples: number;
  readonly latencyTotalMs: number;
  readonly latencyMaxMs: number;
  readonly byReason: Readonly<Record<string, number>>;
}

export interface CompileUsageRecord {
  outcome: "ok" | "denied" | "error" | "canceled";
  reason?: CompileDecisionReason | string;
  durationMs: number;
  deliveryStatus?: CompileDeliveryOutcome;
}

function emptyCounters() {
  return {
    attempts: 0,
    successes: 0,
    denials: 0,
    errors: 0,
    cancellations: 0,
    deliveriesPrepared: 0,
    deliveriesKnown: 0,
    deliveriesUnknown: 0,
    deliveriesFailed: 0,
    latencySamples: 0,
    latencyTotalMs: 0,
    latencyMaxMs: 0,
    byReason: new Map<string, number>()
  };
}

export class CompileUsageRecorder {
  private counters = emptyCounters();

  record(entry: CompileUsageRecord): void {
    const c = this.counters;
    c.attempts += 1;
    const duration = Number.isFinite(entry.durationMs) && entry.durationMs >= 0 ? entry.durationMs : 0;
    c.latencySamples += 1;
    c.latencyTotalMs += duration;
    c.latencyMaxMs = Math.max(c.latencyMaxMs, duration);
    switch (entry.outcome) {
      case "ok":
        c.successes += 1;
        break;
      case "denied":
        c.denials += 1;
        break;
      case "canceled":
        c.cancellations += 1;
        break;
      case "error":
      default:
        c.errors += 1;
        break;
    }
    if (typeof entry.reason === "string" && entry.reason.length > 0) {
      c.byReason.set(entry.reason, (c.byReason.get(entry.reason) ?? 0) + 1);
    }
    if (entry.deliveryStatus) {
      switch (entry.deliveryStatus) {
        case "prepared":
          c.deliveriesPrepared += 1;
          break;
        case "sent":
        case "acknowledged":
          c.deliveriesKnown += 1;
          break;
        case "unknown":
          c.deliveriesUnknown += 1;
          break;
        case "failed":
          c.deliveriesFailed += 1;
          break;
      }
    }
  }

  snapshot(): CompileUsageSnapshot {
    const c = this.counters;
    return {
      attempts: c.attempts,
      successes: c.successes,
      denials: c.denials,
      errors: c.errors,
      cancellations: c.cancellations,
      deliveriesPrepared: c.deliveriesPrepared,
      deliveriesKnown: c.deliveriesKnown,
      deliveriesUnknown: c.deliveriesUnknown,
      deliveriesFailed: c.deliveriesFailed,
      latencySamples: c.latencySamples,
      latencyTotalMs: c.latencyTotalMs,
      latencyMaxMs: c.latencyMaxMs,
      byReason: Object.freeze(Object.fromEntries([...c.byReason.entries()].sort()))
    };
  }

  reset(): void {
    this.counters = emptyCounters();
  }
}

let defaultRecorder = new CompileUsageRecorder();

export function getCompileUsageRecorder(): CompileUsageRecorder {
  return defaultRecorder;
}

export function recordCompileUsage(entry: CompileUsageRecord): void {
  defaultRecorder.record(entry);
}

export function getCompileUsageSnapshot(): CompileUsageSnapshot {
  return defaultRecorder.snapshot();
}

export function resetCompileUsageForTests(): void {
  defaultRecorder = new CompileUsageRecorder();
}
