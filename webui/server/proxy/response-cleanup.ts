/**
 * REQ-0316 G-04 — one close listener and one finish listener per ServerResponse.
 * Callers register cleanup callbacks through {@link onResponseCleanup}; the
 * response object itself never accumulates a listener per call site.
 */
import type { ServerResponse } from "node:http";

type CleanupFn = () => void;

type ResponseCleanupRegistry = {
  callbacks: Set<CleanupFn>;
  flushed: boolean;
};

const cleanupMap = new WeakMap<ServerResponse, ResponseCleanupRegistry>();

function flushRegistry(res: ServerResponse): void {
  const registry = cleanupMap.get(res);
  if (!registry || registry.flushed) return;
  registry.flushed = true;
  const callbacks = [...registry.callbacks];
  registry.callbacks.clear();
  for (const callback of callbacks) {
    try {
      callback();
    } catch {
      // Cleanup must not throw into the HTTP close path.
    }
  }
}

/**
 * Register `fn` to run exactly once when `res` finishes or closes.
 * The first registration installs a single `close` and a single `finish`
 * listener; later registrations reuse that pair.
 */
export function onResponseCleanup(res: ServerResponse, fn: CleanupFn): void {
  let registry = cleanupMap.get(res);
  if (!registry) {
    registry = { callbacks: new Set(), flushed: false };
    cleanupMap.set(res, registry);
    const flush = () => flushRegistry(res);
    res.once("close", flush);
    res.once("finish", flush);
  }
  if (registry.flushed) {
    try {
      fn();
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
