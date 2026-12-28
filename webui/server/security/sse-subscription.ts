import type { IncomingMessage, ServerResponse } from "node:http";
import { digestBody, type CleanupReceipt, type ReleaseLedger, type ReleaseOperationContext } from "./ledger.js";
import { openDurableSseHandshake } from "./sse-handshake.js";
import { SseSubscriptionFrames } from "./sse-subscription-frames.js";

const MAX_FRAME_BYTES = 64 * 1024;
const FRAME_BUDGET_MS = 30_000;

export type SubscriptionFailure =
  | "subscription_client_closed" | "subscription_upstream_reset" | "subscription_partial_frame"
  | "subscription_invalid_frame" | "subscription_frame_not_released" | "subscription_admission_revoked"
  | "subscription_delete_failed" | "subscription_timeout" | "subscription_handshake_failed" | "subscription_unknown_close";

type Subscription = {
  onFailure?: (reason: SubscriptionFailure) => void;
  ledger: ReleaseLedger;
  context: ReleaseOperationContext;
  isCurrent: () => boolean;
  onSettled?: () => void;
  /** Ownership is removed immediately on DELETE. The barrier still applies to EOF. */
  isAuthorized?: () => boolean;
  watchDelete?: (listener: (result: Promise<boolean>) => void) => () => void;
  /** The proxy ended this stream for a planned runtime reload notice (REQ-0319). */
  isGracefulReload?: () => boolean;
  /** Called after the durable handshake has committed response headers. */
  onHandshakeOpen?: () => void;
  /** Per-session in-flight RPC counter; when supplied, durable cleanup receipts are persisted. */
  sessionInFlight?: () => number;
  /** Optional teardown hook invoked during close; returning false marks releaseFailed. */
  onCleanup?: () => boolean;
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
    } else await ledger.failed(context, "subscription_frame_not_released");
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
  const revoked = () => input.isAuthorized?.() === false;
  const onAbort = () => {
    if (!res.writableFinished) fail(revoked() ? "subscription_admission_revoked" : "subscription_upstream_reset");
  };
  let deleting: Promise<boolean> | undefined;
  let deleteTimer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const unwatch = input.watchDelete?.(result => {
    // Neither DELETE nor EOF alone proves the stream was delivered. Bound
    // both orders, and never turn a failed or interrupted frame into success.
    deleting = result;
    if (inFlight || frames.hasPartialFrame) {
      fail(inFlight ? "subscription_frame_not_released" : "subscription_partial_frame");
      kill();
      return;
    }
    deleteTimer = setTimeout(() => {
      fail("subscription_timeout");
      kill();
    }, FRAME_BUDGET_MS);
    deleteTimer.unref();
    void result.then(ok => {
      if (!ok && !closed) {
        fail("subscription_delete_failed");
        kill();
      }
    });
  });
  const onClose = () => {
    if (!res.writableFinished) {
      if (inFlight) fail("subscription_frame_not_released");
      else if (frames.hasPartialFrame) fail("subscription_partial_frame");
      else if (revoked() || (!deleting && !input.isCurrent())) fail("subscription_admission_revoked");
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
          if (deleting || !await releaseFrame(res, input, frame, ++sequence)) {
            fail(!revoked() && (deleting || input.isCurrent()) ? "subscription_frame_not_released" : "subscription_admission_revoked");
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
    if (deleting) {
      const ok = await Promise.race([deleting, new Promise<boolean>(resolve => {
        if (res.destroyed) resolve(false);
        else res.once("close", () => resolve(false));
      })]);
      if (!ok) return fail("subscription_delete_failed");
      if (!input.isAuthorized?.()) return fail("subscription_admission_revoked");
    } else if (!input.isCurrent()) return fail("subscription_admission_revoked");
    if (failure || res.destroyed || res.writableEnded) return;
    delivered = await new Promise<boolean>((resolve) => {
      res.once("close", () => resolve(false));
      res.end(() => resolve(res.writableFinished));
    });
  } catch {
    if (!open) fail("subscription_handshake_failed");
    else if (!res.writableFinished) fail("subscription_upstream_reset");
  } finally {
    closed = true;
    let releaseFailed = false;
    try { unwatch?.(); } catch { releaseFailed = true; }
    clearTimeout(deleteTimer);
    res.off("close", onClose);
    upstream.off("aborted", onAbort);
    const reload = input.isGracefulReload?.() && res.writableFinished && !inFlight && !frames.hasPartialFrame;
    if (!failure && (delivered || reload)) clearTimeout(timer);
    else {
      fail(open ? "subscription_unknown_close" : "subscription_handshake_failed");
      try { kill(); } catch { releaseFailed = true; }
    }
    if (input.onCleanup) {
      try {
        if (input.onCleanup() === false) releaseFailed = true;
      } catch {
        releaseFailed = true;
      }
    }
    let cleanup: CleanupReceipt | undefined;
    if (input.sessionInFlight) {
      let sessionInflight = 0;
      try {
        const count = input.sessionInFlight();
        if (Number.isInteger(count) && count >= 0) sessionInflight = count;
        else releaseFailed = true;
      } catch {
        releaseFailed = true;
      }
      const leaked = inFlight || frames.hasPartialFrame;
      const upstreamDestroyed = upstream.destroyed || upstream.complete;
      const timersCleared = true;
      cleanup = {
        sessionInflight,
        released: !releaseFailed && !leaked && upstreamDestroyed && timersCleared,
        leaked,
        releaseFailed,
        upstreamDestroyed,
        timersCleared,
        deleteTriggered: Boolean(deleting)
      };
    }
    try {
      if (failure) {
        input.onFailure?.(failure);
        if (open) {
          if (cleanup) await input.ledger.failed(input.context, failure, cleanup);
          else await input.ledger.failed(input.context, failure);
        }
      } else if (cleanup) await input.ledger.delivered(input.context, cleanup);
      else await input.ledger.delivered(input.context);
    } finally {
      input.onSettled?.();
    }
  }
}
