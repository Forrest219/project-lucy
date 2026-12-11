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
  | { allowed: true }
  | { allowed: false; retryAfterMs: number };

const CIRCUIT_FAILURE_PATTERN =
  /(?:^|[^a-z])(?:timeout|timed out|aborted|ECONNRESET|ECONNREFUSED|EPIPE|socket hang up|upstream_inactivity_timeout|hive_jdbc_timeout)(?:[^a-z]|$)/i;

/**
 * Reuse one classification for both the response failure path and the breaker.
 * `reason` is the proxy's machine reason; `detail` is the upstream text.
 */
export function isConnectionCircuitFailure(reason: string, detail?: string): boolean {
  if (reason === "source_timeout" || reason === "upstream_unavailable") {
    return reason === "source_timeout" || CIRCUIT_FAILURE_PATTERN.test(detail ?? "");
  }
  return CIRCUIT_FAILURE_PATTERN.test(reason) || CIRCUIT_FAILURE_PATTERN.test(detail ?? "");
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
    return { allowed: true };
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
