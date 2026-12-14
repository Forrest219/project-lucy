/**
 * REQ-0208 D4 — bounded, per-connection short-term circuit breaker.
 *
 * Only upstream timeouts and connection aborts / resets count. Business SQL
 * errors, ACL denials and the large-table guard deny never open the circuit.
 * State is intentionally in-process: Lucy is single-instance today, and this is
 * not an HA or cross-replica capability.
 */

const WINDOW_MS = 60_000;
const FAILURE_THRESHOLD = 5;
const COOLDOWN_MS = 15_000;
const MAX_CONNECTIONS = 256;
const ENTRY_TTL_MS = 10 * 60_000;

type Entry = {
  failures: number[];
  openUntil: number;
  halfOpenInFlight: boolean;
  lastSeen: number;
};

export type CircuitDecision =
  | { allowed: true; permit: ConnectionCircuitPermit }
  | { allowed: false; retryAfterMs: number };

export type ConnectionCircuitPermit = {
  /** Settle only an observed upstream result, including a complete business error. */
  complete: (failed: boolean) => void;
  /** A local refusal/cancel did not probe the connection. Safe after completion. */
  cancel: () => void;
};

export type ConnectionCircuitObservation = {
  upstreamStatus?: number;
  payload?: unknown;
  transportError?: unknown;
  reason?: string;
  detail?: string;
};

const CIRCUIT_FAILURE_PATTERN =
  /(?:^|[^a-z])(?:timeout|timed out|aborted|ECONNRESET|ECONNREFUSED|EPIPE|socket hang up|upstream_inactivity_timeout|upstream hard deadline|hive_jdbc_timeout)(?:[^a-z]|$)/i;

/**
 * Inspect declared errors only. Successful row values, SQL and metadata are not
 * diagnostics even when they contain words such as "timeout" or "aborted".
 */
function errorText(value: unknown, depth = 0): string {
  if (depth > 4) return "";
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const record = value as Record<string, unknown>;
  return ["reason", "code", "message", "detail", "error", "cause", "data"]
    .map((key) => errorText(record[key], depth + 1)).filter(Boolean).join(" ");
}

function payloadErrorText(payload: unknown, depth = 0): string {
  if (depth > 4 || !payload || typeof payload !== "object" || Array.isArray(payload)) return "";
  const record = payload as Record<string, unknown>;
  if (record.error) return errorText(record.error);
  if (record.ok === false || record.isError === true) return errorText(record);
  const result = record.result && typeof record.result === "object" && !Array.isArray(record.result)
    ? record.result as Record<string, unknown> : undefined;
  if (!result) return "";
  const diagnostics = result.isError === true || result.ok === false || result.error ? [errorText(result)] : [];
  if (result.structuredContent) {
    diagnostics.push(result.isError === true
      ? errorText(result.structuredContent)
      : payloadErrorText(result.structuredContent, depth + 1));
  }
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (!item || typeof item !== "object" || (item as Record<string, unknown>).type !== "text") continue;
      const text = (item as Record<string, unknown>).text;
      if (typeof text !== "string") continue;
      // Even a failed tool can carry partial rows or generated SQL alongside
      // its diagnostic. Parse structured text and inspect error fields only.
      try {
        const nested = JSON.parse(text) as unknown;
        diagnostics.push(result.isError === true
          ? errorText(nested)
          : payloadErrorText(nested, depth + 1));
      } catch {
        if (result.isError === true) diagnostics.push(text);
      }
    }
  }
  return diagnostics.join(" ");
}

export function isConnectionCircuitFailure(
  observation: ConnectionCircuitObservation | string,
  detail?: string
): boolean {
  const input = typeof observation === "string" ? { reason: observation, detail } : observation;
  if (input.upstreamStatus === 408 || input.upstreamStatus === 504) return true;
  if (input.reason === "source_timeout") return true;
  if (input.transportError instanceof Error && input.transportError.name === "AbortError") return true;
  const diagnostic = [
    input.reason,
    input.detail,
    errorText(input.transportError),
    ...(input.upstreamStatus !== undefined && input.upstreamStatus >= 400 ? [errorText(input.payload)] : []),
    payloadErrorText(input.payload)
  ].filter(Boolean).join(" ");
  return CIRCUIT_FAILURE_PATTERN.test(diagnostic);
}

export class ConnectionCircuitBreaker {
  private readonly entries = new Map<string, Entry>();

  private entry(connectionId: string, now: number): Entry {
    let entry = this.entries.get(connectionId);
    if (!entry) {
      entry = { failures: [], openUntil: 0, halfOpenInFlight: false, lastSeen: now };
      this.entries.set(connectionId, entry);
    }
    entry.lastSeen = now;
    return entry;
  }

  private prune(now: number): void {
    for (const [connectionId, entry] of this.entries) {
      if (now - entry.lastSeen > ENTRY_TTL_MS) this.entries.delete(connectionId);
    }
    if (this.entries.size < MAX_CONNECTIONS) return;
    const oldest = [...this.entries.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen);
    for (const [connectionId] of oldest.slice(0, this.entries.size - MAX_CONNECTIONS + 1)) {
      this.entries.delete(connectionId);
    }
  }

  private recentFailures(entry: Entry, now: number): number[] {
    entry.failures = entry.failures.filter((at) => now - at < WINDOW_MS);
    return entry.failures;
  }

  allowRequest(connectionId: string, now = Date.now()): CircuitDecision {
    this.prune(now);
    const entry = this.entry(connectionId, now);
    this.recentFailures(entry, now);
    if (entry.openUntil > now) {
      return { allowed: false, retryAfterMs: entry.openUntil - now };
    }
    if (entry.openUntil > 0) {
      // Cooldown elapsed: allow exactly one half-open probe.
      if (entry.halfOpenInFlight) {
        return { allowed: false, retryAfterMs: COOLDOWN_MS };
      }
      entry.halfOpenInFlight = true;
    }
    let settled = false;
    const halfOpenProbe = entry.halfOpenInFlight;
    return {
      allowed: true,
      permit: {
        complete: (failed) => {
          if (settled) return;
          settled = true;
          if (failed) this.recordFailure(connectionId);
          else this.recordSuccess(connectionId);
        },
        cancel: () => {
          if (settled) return;
          settled = true;
          if (halfOpenProbe && this.entries.get(connectionId) === entry) {
            entry.halfOpenInFlight = false;
          }
        }
      }
    };
  }

  recordSuccess(connectionId: string): void {
    this.entries.delete(connectionId);
  }

  recordFailure(connectionId: string, now = Date.now()): void {
    this.prune(now);
    const entry = this.entry(connectionId, now);
    const failures = this.recentFailures(entry, now);
    failures.push(now);
    if (entry.halfOpenInFlight || failures.length >= FAILURE_THRESHOLD) {
      entry.openUntil = now + COOLDOWN_MS;
      entry.halfOpenInFlight = false;
      entry.failures = [];
    }
  }

  snapshot(): Record<string, { failures: number; openUntil: number; halfOpen: boolean }> {
    const now = Date.now();
    return Object.fromEntries(
      [...this.entries.entries()].map(([connectionId, entry]) => [
        connectionId,
        {
          failures: this.recentFailures(entry, now).length,
          openUntil: Math.max(0, entry.openUntil - now),
          halfOpen: entry.halfOpenInFlight
        }
      ])
    );
  }

  reset(): void {
    this.entries.clear();
  }
}

let singleton = new ConnectionCircuitBreaker();

export function getConnectionCircuitBreaker(): ConnectionCircuitBreaker {
  return singleton;
}

export function setConnectionCircuitBreakerForTests(
  breaker: ConnectionCircuitBreaker = new ConnectionCircuitBreaker()
): ConnectionCircuitBreaker {
  singleton = breaker;
  return singleton;
}
