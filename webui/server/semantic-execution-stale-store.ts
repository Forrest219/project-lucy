/**
 * REQ-0292 — shared parser for the REQ-0148 stale-gate store.
 *
 * Two readers parse the same file:
 *   - `semantic-execution-settle.ts` (`readStaleFileStrict` / cached hot read)
 *   - `publish-authority.ts` (`readOwnedStateFile` + gate check)
 *
 * They must agree on every structural rule. The per-source entry is extended
 * with the waiting semantic digest / generation recorded when the gate is
 * armed; both fields stay optional so legacy `{releaseId, armedAt}` entries
 * remain readable.
 */

export type StaleStoreSource = {
  releaseId: string;
  armedAt: string;
  /** Digest of the accepted semantic definitions the source is waiting for. */
  waitingDigest?: string | null;
  /** Generation identifier the source is waiting for (e.g. `gen-<releaseId>`). */
  waitingGeneration?: string | null;
};

export type StaleStoreData = {
  version: 1;
  sources: Record<string, StaleStoreSource>;
};

export type StaleStoreParseResult =
  | { ok: true; store: StaleStoreData }
  | { ok: false };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function optionalStringOrNull(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function parseSourceEntry(value: unknown): StaleStoreSource | null {
  if (!isPlainObject(value)) return null;
  if (typeof value.releaseId !== "string" || !value.releaseId) return null;
  if (typeof value.armedAt !== "string" || !value.armedAt) return null;
  if (!optionalStringOrNull(value.waitingDigest)) return null;
  if (!optionalStringOrNull(value.waitingGeneration)) return null;
  const entry: StaleStoreSource = {
    releaseId: value.releaseId,
    armedAt: value.armedAt
  };
  if (typeof value.waitingDigest === "string") entry.waitingDigest = value.waitingDigest;
  else if (value.waitingDigest === null) entry.waitingDigest = null;
  if (typeof value.waitingGeneration === "string") entry.waitingGeneration = value.waitingGeneration;
  else if (value.waitingGeneration === null) entry.waitingGeneration = null;
  return entry;
}

/** Parse and normalize the gate store text. Any structural error fails closed. */
export function parseStaleStoreText(text: string): StaleStoreParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  if (!isPlainObject(parsed)) return { ok: false };
  if (parsed.version !== undefined && parsed.version !== 1) return { ok: false };
  if (!isPlainObject(parsed.sources)) return { ok: false };
  const sources: Record<string, StaleStoreSource> = {};
  for (const [key, raw] of Object.entries(parsed.sources)) {
    const entry = parseSourceEntry(raw);
    if (!entry) return { ok: false };
    sources[key] = entry;
  }
  return { ok: true, store: { version: 1, sources } };
}
