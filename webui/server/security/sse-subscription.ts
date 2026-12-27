import type { ReleasePolicy } from "./response-commit.js";
import { reserveIngress } from "../persistence/writer.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { digestBody, type ReleaseLedger, type ReleaseOperationContext } from "./ledger.js";
import { openDurableSseHandshake } from "./sse-handshake.js";
import { SseSubscriptionFrames } from "./sse-subscription-frames.js";

const MAX_FRAME_BYTES = 64 * 1024;
const FRAME_BUDGET_MS = 30_000;

type Subscription = {
  ledger: ReleaseLedger;
  context: ReleaseOperationContext;
  isCurrent: () => boolean;
  releasePolicy?: ReleasePolicy;
  onSettled?: () => void;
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
  // Enter a child async context. The parent stream keeps its reservation.
  await Promise.resolve();
  if (!writable(res, parent) || bytes.byteLength > MAX_FRAME_BYTES) return false;
  const release = reserveIngress("frame");
  if (!release) return false;
  try {
    return await commitFrame(res, parent, bytes, sequence);
  } finally {
    release();
  }
}

async function commitFrame(
  res: ServerResponse,
  parent: Subscription,
  bytes: Buffer,
  sequence: number
): Promise<boolean> {
  const context = { ...parent.context, operationId: `${parent.context.operationId}.event.${sequence}`, method: "GET/SSE" };
  const { ledger } = parent;
  const admitted = await ledger.admit(context);
  if (!admitted.ok) return false;

  let handoff = false;
  try {
    if (!writable(res, parent)) return false;
    const proof = await ledger.prepare(context, { status: 200, bytes: bytes.byteLength, sha256: digestBody(bytes) });
    if (!proof.ok) return false;
    const policy = parent.releasePolicy;
    if (policy && !policy.current()) await policy.refresh().catch(() => undefined);
    if (!writable(res, parent) || (policy && !policy.current())) return false;
    // The same authorization barrier wraps the actual write synchronously.
    handoff = await new Promise<boolean>((resolve) => {
      const closed = () => resolve(false);
      res.once("close", closed);
      res.write(bytes, (error) => {
        res.off("close", closed);
        resolve(!error && !res.destroyed);
      });
    });
    return handoff && (await ledger.delivered(context)).ok;
  } finally {
    if (!handoff) await ledger.failed(context, "subscription_frame_not_released");
  }
}

/** Valid only for an already admitted GET on an owned SSE session. */
export async function forwardDurableSubscription(
  upstream: IncomingMessage,
  res: ServerResponse,
  input: Subscription
): Promise<void> {
  const handshakeDeadline = setTimeout(() => {
    upstream.destroy();
    if (!res.destroyed && !res.writableEnded) res.destroy();
  }, FRAME_BUDGET_MS);
  handshakeDeadline.unref();
  let open: boolean;
  try {
    open = await openDurableSseHandshake(res, { ...input, admitted: true });
  } finally {
    clearTimeout(handshakeDeadline);
  }
  if (!open) {
    upstream.destroy();
    input.onSettled?.();
    return;
  }

  const frames = new SseSubscriptionFrames(MAX_FRAME_BYTES);
  let sequence = 0;
  let partialTimer: ReturnType<typeof setTimeout> | undefined;
  const stopUpstream = () => {
    clearTimeout(partialTimer);
    upstream.destroy();
  };
  const kill = () => {
    stopUpstream();
    if (!res.writableEnded && !res.destroyed) res.destroy();
  };
  res.once("close", stopUpstream);
  let delivered = false;
  try {
    for await (const raw of upstream) {
      for (const frame of frames.read(Buffer.isBuffer(raw) ? raw : Buffer.from(raw))) {
        clearTimeout(partialTimer);
        partialTimer = setTimeout(kill, FRAME_BUDGET_MS);
        partialTimer.unref();
        if (!await releaseFrame(res, input, frame, ++sequence)) return;
        clearTimeout(partialTimer);
        partialTimer = undefined;
      }
      if (frames.hasPartialFrame && !partialTimer) {
        partialTimer = setTimeout(kill, FRAME_BUDGET_MS);
        partialTimer.unref();
      } else if (!frames.hasPartialFrame) {
        clearTimeout(partialTimer);
        partialTimer = undefined;
      }
    }
    if (frames.hasPartialFrame || !upstream.complete || !writable(res, input)) return;
    delivered = await new Promise<boolean>((resolve) => {
      res.once("close", () => resolve(false));
      res.end(() => resolve(res.writableFinished));
    });
  } finally {
    res.off("close", stopUpstream);
    if (!delivered) kill();
    else clearTimeout(partialTimer);
    try {
      if (delivered) await input.ledger.delivered(input.context);
      else await input.ledger.failed(input.context, "subscription_closed_before_finish");
    } finally {
      input.onSettled?.();
    }
  }
}
