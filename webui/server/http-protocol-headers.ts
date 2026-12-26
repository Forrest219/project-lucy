import { timingSafeEqual } from "node:crypto";

/**
 * REQ-0262 Wave P1 — HTTP protocol header dual-read / dual-write contract.
 *
 * Inbound gateway headers accept the canonical `X-Gateway-*` name and the legacy
 * `x-lucy-*` name. When BOTH are present their values must be byte-for-byte
 * identical (constant-time for sensitive credentials); a mismatch fails closed
 * with HTTP 400 `AMBIGUOUS_PROTOCOL_HEADER`.
 *
 * Errors and logs carry ONLY header names and the error code — never header values
 * (tokens, attestations, ids).
 */

export const AMBIGUOUS_PROTOCOL_HEADER = "AMBIGUOUS_PROTOCOL_HEADER" as const;

export type ProtocolHeaderSource =
  | Record<string, string | string[] | undefined>
  | { get(name: string): string | null }
  | null
  | undefined;

/** Thrown when canonical and legacy protocol headers carry different values. */
export class AmbiguousProtocolHeaderError extends Error {
  readonly code = AMBIGUOUS_PROTOCOL_HEADER;
  readonly statusCode = 400;
  readonly canonicalHeader: string;
  readonly legacyHeader: string;
  readonly detail: { canonicalHeader: string; legacyHeader: string };

  constructor(canonicalHeader: string, legacyHeader: string) {
    // Header names only — never include either header's value.
    super(`Conflicting values for protocol headers ${canonicalHeader} and ${legacyHeader}`);
    this.name = "AmbiguousProtocolHeaderError";
    this.canonicalHeader = canonicalHeader;
    this.legacyHeader = legacyHeader;
    this.detail = { canonicalHeader, legacyHeader };
  }
}

function lookupHeader(headers: ProtocolHeaderSource, name: string): string | undefined {
  if (!headers) return undefined;
  const getter = (headers as { get?: unknown }).get;
  if (typeof getter === "function") {
    const value = (headers as { get(name: string): string | null }).get(name);
    return value === null || value === undefined ? undefined : value;
  }
  const record = headers as Record<string, string | string[] | undefined>;
  const lower = name.toLowerCase();
  let raw = record[lower];
  if (raw === undefined) {
    for (const [key, value] of Object.entries(record)) {
      if (key.toLowerCase() === lower) {
        raw = value;
        break;
      }
    }
  }
  if (raw === undefined) return undefined;
  return Array.isArray(raw) ? raw[0] : raw;
}

function byteEqual(left: string, right: string, sensitive: boolean): boolean {
  if (!sensitive) return left === right;
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length) {
    // Still perform a constant-time compare on equal-length buffers so length
    // difference does not short-circuit the function's work profile.
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * Resolve a canonical/legacy header pair.
 *
 * - only canonical: returns canonical value
 * - only legacy: returns legacy value
 * - both present and byte-equal: returns canonical value
 * - both present and different: throws `AmbiguousProtocolHeaderError` (HTTP 400)
 * - neither: returns null
 */
export function resolveHeaderPairOrReject400(
  headers: ProtocolHeaderSource,
  canonicalName: string,
  legacyName: string,
  options?: { sensitive?: boolean }
): string | null {
  const canonical = lookupHeader(headers, canonicalName);
  const legacy = lookupHeader(headers, legacyName);
  if (canonical !== undefined && legacy !== undefined) {
    if (!byteEqual(canonical, legacy, options?.sensitive === true)) {
      throw new AmbiguousProtocolHeaderError(canonicalName, legacyName);
    }
    return canonical;
  }
  if (canonical !== undefined) return canonical;
  if (legacy !== undefined) return legacy;
  return null;
}

/** All 10 Wave P1 inbound gateway header pairs (canonical ← legacy). */
export const INBOUND_GATEWAY_HEADER_PAIRS = [
  { canonical: "X-Gateway-Bootstrap-Token", legacy: "x-lucy-bootstrap-token", sensitive: true },
  { canonical: "X-Gateway-Turn-Id", legacy: "x-lucy-turn-id", sensitive: false },
  { canonical: "X-Gateway-Session-Id", legacy: "x-lucy-session-id", sensitive: false },
  { canonical: "X-Gateway-Platform", legacy: "x-lucy-platform", sensitive: false },
  { canonical: "X-Gateway-Device-Name", legacy: "x-lucy-device-name", sensitive: false },
  { canonical: "X-Gateway-Question-Continue", legacy: "x-lucy-question-continue", sensitive: false },
  { canonical: "X-Gateway-Attempt-Id", legacy: "x-lucy-attempt-id", sensitive: false },
  { canonical: "X-Gateway-Event-Id", legacy: "x-lucy-event-id", sensitive: false },
  { canonical: "X-Gateway-Operation-Id", legacy: "x-lucy-operation-id", sensitive: false },
  { canonical: "X-Gateway-Host-Attestation", legacy: "x-lucy-host-attestation", sensitive: true }
] as const;

/**
 * Validate every inbound gateway header pair on a request. Unused headers are
 * still checked so a conflicting duplicate cannot slip past fail-closed.
 */
export function assertNoAmbiguousInboundGatewayHeaders(headers: ProtocolHeaderSource): void {
  for (const pair of INBOUND_GATEWAY_HEADER_PAIRS) {
    resolveHeaderPairOrReject400(headers, pair.canonical, pair.legacy, { sensitive: pair.sensitive });
  }
}

/** Log-safe fields for an ambiguity rejection (names + code only). */
export function ambiguousHeaderLogFields(error: AmbiguousProtocolHeaderError): {
  code: string;
  canonicalHeader: string;
  legacyHeader: string;
} {
  return {
    code: AMBIGUOUS_PROTOCOL_HEADER,
    canonicalHeader: error.canonicalHeader,
    legacyHeader: error.legacyHeader
  };
}
