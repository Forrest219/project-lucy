/**
 * REQ-0297 T2 — in-memory in-flight request registry.
 * Shared between the access-log hooks (T2), heartbeat (T1), and stall capture (T3).
 * Only sanitized route template / method / elapsed time are stored; no headers,
 * cookies, auth tokens, or raw query values.
 */

export type InFlightMeta = {
  requestId: string;
  route: string; // sanitized route template, e.g. /api/admin/roles/:id
  method: string;
  startMs: number;
  hasSince?: boolean;
};

export type InFlightSnapshot = {
  requestId?: string;
  phase?: "in_flight";
  route: string;
  method: string;
  elapsedMs: number;
  hasSince?: boolean;
};

const registry = new Map<string, InFlightMeta>();

export function registerInFlight(meta: InFlightMeta): void {
  registry.set(meta.requestId, meta);
}

export function unregisterInFlight(requestId: string): void {
  registry.delete(requestId);
}

/** Returns up to `cap` entries sorted by descending elapsed time. */
export function snapshotInFlightRequests(
  nowMs?: number,
  cap = 100,
  correlate = false
): InFlightSnapshot[] {
  const now = nowMs ?? Date.now();
  const entries: InFlightSnapshot[] = [];
  for (const meta of registry.values()) {
    const entry: InFlightSnapshot = {
      route: meta.route,
      method: meta.method,
      elapsedMs: Math.max(0, Math.round(now - meta.startMs)),
    };
    if (meta.hasSince !== undefined) entry.hasSince = meta.hasSince;
    if (correlate) {
      entry.phase = "in_flight";
      if (/^(?:req-[a-z0-9]{1,16}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/.test(meta.requestId)) {
        entry.requestId = meta.requestId;
      }
    }
    entries.push(entry);
  }
  entries.sort((a, b) => b.elapsedMs - a.elapsedMs);
  return entries.slice(0, cap);
}

export function inFlightCount(): number {
  return registry.size;
}

/** Builds flattened top-request evidence fields for causal diagnostic entries. */
export function flattenInFlightForCausalEvidence(
  entries: InFlightSnapshot[]
): {
  inFlightCount: number;
  topInFlightRoute: string | null;
  topInFlightMethod: string | null;
  topInFlightElapsedMs: number | null;
  inFlightSummary: string | null;
} {
  const top = entries[0] ?? null;
  const summary = entries
    .slice(0, 5)
    .map((r) => `${r.method} ${r.route} ${r.elapsedMs}ms`)
    .join("; ");
  return {
    inFlightCount: entries.length,
    topInFlightRoute: top?.route ?? null,
    topInFlightMethod: top?.method ?? null,
    topInFlightElapsedMs: top?.elapsedMs ?? null,
    inFlightSummary: summary.length > 256 ? `${summary.slice(0, 255)}\u2026` : summary || null,
  };
}
