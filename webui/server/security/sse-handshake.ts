import type { ReleasePolicy } from "./response-commit.js";
import type { ServerResponse } from "node:http";
import { digestBody, type ReleaseLedger, type ReleaseOperationContext } from "./ledger.js";
import { writeAuditUnavailable } from "./response-commit.js";

/**
 * T07 / Spec §5.1 — durable handshake for authenticated SSE subscriptions.
 *
 * A subscription cannot buffer to `end` like the finite gate in
 * response-commit.ts, so the handshake itself is the release decision:
 *
 *   admit → recheck → durable `response_prepared` (empty-body digest) →
 *   synchronous recheck → 200 + flushed SSE headers (never `end` here).
 *
 * Fail-closed: a ledger failure before the handshake surfaces only the
 * sanitized 503 `AUDIT_UNAVAILABLE`; a revoke or close is recorded as a
 * terminal `response_failed` and never answered with a 200. Frame writes
 * afterwards still pass through the revocation barrier's send-time guard.
 */

export type SseHandshakeInput = {
  ledger: ReleaseLedger;
  context: ReleaseOperationContext;
  /** The dispatch path already completed a durable admit before contacting KTX. */
  admitted?: true;
  /** False once a narrowing committed after admission (T04-3 barrier). */
  isCurrent: () => boolean;
  releasePolicy?: ReleasePolicy;
  /** JSON-RPC id echoed in gate-generated errors; `null` when unknown. */
  requestId?: string | number | null;
};

const SSE_HEADERS = {
  "content-type": "text/event-stream",
  "cache-control": "no-store"
} as const;

/** True when the downstream can no longer accept the 200 handshake. */
function unusable(res: ServerResponse): boolean {
  return res.writableEnded || res.destroyed || res.headersSent;
}

/** Returns true only once the 200 SSE handshake has actually been flushed. */
export async function openDurableSseHandshake(res: ServerResponse, input: SseHandshakeInput): Promise<boolean> {
  const { ledger, context, isCurrent } = input;

  if (!input.admitted) {
    const admitted = await ledger.admit(context, "sse");
    if (!admitted.ok) {
      writeAuditUnavailable(res, input.requestId);
      return false;
    }
  }

  const refuse = async (reason: string): Promise<false> => {
    if (!res.destroyed && !res.writableEnded) res.destroy();
    await ledger.failed(context, reason);
    return false;
  };

  if (unusable(res)) return refuse("client_closed");
  if (!isCurrent()) return refuse("authorization_revoked");

  const prepared = await ledger.prepare(context, { status: 200, bytes: 0, sha256: digestBody(Buffer.alloc(0)) });
  if (!prepared.ok) {
    console.error(`[lucy-proxy] audit prepare failed op=${context.operationId} reason=${prepared.code}`);
    writeAuditUnavailable(res, input.requestId);
    await ledger.failed(context, "audit_prepare_failed");
    return false;
  }

  const policy = input.releasePolicy;
  if (policy && !policy.current()) await policy.refresh().catch(() => undefined);
  if (unusable(res)) return refuse("client_closed_before_send");
  if (!isCurrent() || (policy && !policy.current())) return refuse("authorization_revoked_after_prepare");

  // Synchronous from here: rechecks done above, nothing before the release.
  try {
    res.writeHead(200, SSE_HEADERS);
    if (res.destroyed || res.writableEnded || res.statusCode !== 200) return refuse("handshake_blocked_at_send");
    res.flushHeaders();
    return true;
  } catch {
    return refuse("handshake_send_failed");
  }
}
