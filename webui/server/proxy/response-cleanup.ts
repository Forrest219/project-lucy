/**
 * REQ-0316 G-04 — one close listener and one finish listener per ServerResponse.
 * Callers register cleanup callbacks through {@link onResponseCleanup}; the
 * response object itself never accumulates a listener per call site.
 */
import type { ServerResponse } from "node:http";

type CleanupTarget = Pick<NodeJS.EventEmitter, "once" | "off">;
type ResponseEnd = "close" | "finish";
type CleanupFn = (event: ResponseEnd) => void;

type ResponseCleanupRegistry = {
  callbacks: Set<CleanupFn>;
  flushed?: ResponseEnd;
  closeListener: () => void;
  finishListener: () => void;
};

const cleanupMap = new WeakMap<CleanupTarget, ResponseCleanupRegistry>();

function detachListeners(res: CleanupTarget, registry: ResponseCleanupRegistry): void {
  res.off("close", registry.closeListener);
  res.off("finish", registry.finishListener);
}

function flushRegistry(res: CleanupTarget, event: ResponseEnd): void {
  const registry = cleanupMap.get(res);
  if (!registry || registry.flushed) return;
  registry.flushed = event;
  detachListeners(res, registry);
  const callbacks = [...registry.callbacks];
  registry.callbacks.clear();
  for (const callback of callbacks) {
    try {
      callback(event);
    } catch {
      // Cleanup must not throw into the HTTP close path.
    }
  }
}

/**
 * Register `fn` once with the first terminal event, including for late subscribers.
 * The first registration installs a single `close` and a single `finish`
 * listener; later registrations reuse that pair.
 */
export function onResponseCleanup(res: CleanupTarget, fn: CleanupFn): void {
  let registry = cleanupMap.get(res);
  if (!registry) {
    registry = {
      callbacks: new Set(),
      closeListener: () => flushRegistry(res, "close"),
      finishListener: () => flushRegistry(res, "finish")
    };
    cleanupMap.set(res, registry);
    res.once("close", registry.closeListener);
    res.once("finish", registry.finishListener);
  }
  if (registry.flushed) {
    try {
      fn(registry.flushed);
    } catch {
      // Same fail-open contract as the flush path.
    }
    return;
  }
  registry.callbacks.add(fn);
}

export function responseCloseListenerCount(res: ServerResponse): number {
  return res.listenerCount("close");
}

export function responseFinishListenerCount(res: ServerResponse): number {
  return res.listenerCount("finish");
}

/**
 * Unregister a cleanup callback. When the last pending callback is removed
 * before the response settles, the shared wrapper listeners are detached so
 * an abandoned request/response pair does not retain the registry or keep
 * listener counts non-zero (e.g. semantic read-wait close()).
 */
export function offResponseCleanup(res: CleanupTarget, fn: CleanupFn): void {
  const registry = cleanupMap.get(res);
  if (!registry || registry.flushed) return;
  registry.callbacks.delete(fn);
  if (registry.callbacks.size === 0) {
    detachListeners(res, registry);
    cleanupMap.delete(res);
  }
}
