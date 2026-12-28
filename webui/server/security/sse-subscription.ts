import type { IncomingMessage, ServerResponse } from "node:http";
import { digestBody, type ReleaseLedger, type ReleaseOperationContext } from "./ledger.js";
import { openDurableSseHandshake } from "./sse-handshake.js";
import { SseSubscriptionFrames } from "./sse-subscription-frames.js";

const MAX_FRAME_BYTES = 64 * 1024;
const FRAME_BUDGET_MS = 30_000;

export type SubscriptionFailure =
  | "subscription_client_closed" | "subscription_upstream_reset" | "subscription_partial_frame"
  | "subscription_invalid_frame" | "subscription_frame_not_released" | "subscription_admission_revoked"
  | "subscription_timeout" | "subscription_handshake_failed" | "subscription_unknown_close";

type Subscription = {
  onFailure?: (reason: SubscriptionFailure) => void;
  ledger: ReleaseLedger;
  context: ReleaseOperationContext;
  isCurrent: () => boolean;
  onSettled?: () => void;
  /** The proxy ended this stream for a planned runtime reload notice (REQ-0319). */
  isGracefulReload?: () => boolean;
  /** Called after the durable handshake has committed response headers. */
  onHandshakeOpen?: () => void;
};

function writable(res: ServerResponse, input: Subscription): boolean {
  return !res.destroyed && !res.writableEnded && input.isCurrent();
}

async function releaseFrame(
  res: ServerResponse,
  parent: Subscription,
  bytes: Buffer,
  sequence: number
): Promise<boolean> {
  if (!writable(res, parent) || bytes.byteLength > MAX_FRAME_BYTES) return false;
  const context = { ...parent.context, operationId: `${parent.context.operationId}.event.${sequence}`, method: "GET/SSE" };
  const { ledger } = parent;
  const admitted = await ledger.admit(context);
  if (!admitted.ok) return false;

  let handoff = false;
  try {
    if (!writable(res, parent)) return false;
    const proof = await ledger.prepare(context, { status: 200, bytes: bytes.byteLength, sha256: digestBody(bytes) });
    if (!proof.ok || !writable(res, parent)) return false;
    // The same authorization barrier wraps the actual write synchronously.
    handoff = await new Promise<boolean>((resolve) => {
      const closed = () => resolve(false);
      res.once("close", closed);
      res.write(bytes, (error) => {
        res.off("close", closed);
        resolve(!error && !res.destroyed);
      });
    });
    return handoff;
  } finally {
    if (handoff) {
      if (!(await ledger.delivered(context)).ok) throw new Error("subscription_frame_not_released");
    }
    else await ledger.failed(context, "subscription_frame_not_released");
  }
}

/** Valid only for an already admitted GET on an owned SSE session. */
export async function forwardDurableSubscription(
  upstream: IncomingMessage,
  res: ServerResponse,
  input: Subscription
): Promise<void> {
  const frames = new SseSubscriptionFrames(MAX_FRAME_BYTES);
  let failure: SubscriptionFailure | undefined;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Latch the first observation before destroying either socket. An aborted
  // upstream after local destroy is not evidence that KTX initiated the close.
  const fail = (reason: SubscriptionFailure) => { failure ??= reason; };
  const stop = () => {
    clearTimeout(timer);
    upstream.destroy();
  };
  const kill = () => {
    stop();
    if (!res.writableEnded && !res.destroyed) res.destroy();
  };
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      fail("subscription_timeout");
      kill();
    }, FRAME_BUDGET_MS);
    timer.unref();
  };
  const onAbort = () => {
    if (!res.writableFinished) fail("subscription_upstream_reset");
  };
  const onClose = () => {
    if (!res.writableFinished) {
      if (inFlight) fail("subscription_frame_not_released");
      else if (frames.hasPartialFrame) fail("subscription_partial_frame");
      else if (!input.isCurrent()) fail("subscription_admission_revoked");
      else if (upstream.readableLength > 0 || res.writableEnded) fail("subscription_unknown_close");
      else fail("subscription_client_closed");
    }
    stop();
  };
  let open = false;
  let sequence = 0;
  let delivered = false;
  arm();
  try {
    open = await openDurableSseHandshake(res, { ...input, admitted: true });
    if (!open) return; // Handshake owns its own failure terminal.
    clearTimeout(timer);
    timer = undefined;
    res.once("close", onClose);
    upstream.once("aborted", onAbort);
    try {
      input.onHandshakeOpen?.();
    } catch {
      /* best-effort reload notice re-check */
    }
    for await (const raw of upstream) {
      try {
        for (const frame of frames.read(Buffer.isBuffer(raw) ? raw : Buffer.from(raw))) {
          arm();
          inFlight = true;
          if (!await releaseFrame(res, input, frame, ++sequence)) {
            fail(input.isCurrent() ? "subscription_frame_not_released" : "subscription_admission_revoked");
            return;
          }
          inFlight = false;
          clearTimeout(timer);
          timer = undefined;
        }
      } catch {
        fail(inFlight ? "subscription_frame_not_released" : "subscription_invalid_frame");
        return;
      }
      if (frames.hasPartialFrame && !timer) arm();
      else if (!frames.hasPartialFrame) {
        clearTimeout(timer);
        timer = undefined;
      }
    }
    if (frames.hasPartialFrame) return fail("subscription_partial_frame");
    if (!upstream.complete) return fail("subscription_upstream_reset");
    if (!input.isCurrent()) return fail("subscription_admission_revoked");
    if (failure || res.destroyed || res.writableEnded) return;
    delivered = await new Promise<boolean>((resolve) => {
      res.once("close", () => resolve(false));
      res.end(() => resolve(res.writableFinished));
    });
  } catch {
    if (!open) fail("subscription_handshake_failed");
    else if (!res.writableFinished) fail("subscription_upstream_reset");
  } finally {
    res.off("close", onClose);
    upstream.off("aborted", onAbort);
    const reload = input.isGracefulReload?.() && res.writableFinished && !inFlight && !frames.hasPartialFrame;
    if (!failure && (delivered || reload)) clearTimeout(timer);
    else {
      fail(open ? "subscription_unknown_close" : "subscription_handshake_failed");
      kill();
    }
    try {
      if (failure) {
        input.onFailure?.(failure);
        if (open) await input.ledger.failed(input.context, failure);
      } else await input.ledger.delivered(input.context);
    } finally {
      input.onSettled?.();
    }
  }
}
