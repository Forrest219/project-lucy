import {
  getProcessLifecyclePhase,
  markProcessServing,
  resetProcessDrainForTests
} from "./process-drain.js";

let ready = false;
let controlPlaneReady = false;
const readyWaiters = new Set<() => void>();

function notifyReadyWaiters(): void {
  for (const resolve of readyWaiters) resolve();
  readyWaiters.clear();
}

/** Called only after both the HTTP listener and the MCP listener are bound. */
export function markWebuiWarmupComplete(): void {
  ready = true;
  markProcessServing();
  notifyReadyWaiters();
}

/**
 * REQ-0171 T05b — control-plane-only start (startControlPlane): this process
 * owns no MCP listener, so the legacy mark-after-both never applies. Marked
 * once the control plane's own WebUI readiness is reached.
 */
export function markControlPlaneReady(): void {
  controlPlaneReady = true;
  markProcessServing();
  notifyReadyWaiters();
}

export function resetWebuiWarmupForTests(): void {
  ready = false;
  controlPlaneReady = false;
  resetProcessDrainForTests();
  readyWaiters.clear();
}

/**
 * Resolves once startup warmup (or control-plane readiness) completes.
 * Background maintenance uses this outside Vitest so cold boot avoids competing
 * with prewarmDisplaySnapshots() for CPU and SQLite/disk I/O under 2C/4Gi.
 */
export function whenWebuiReady(): Promise<void> {
  if (ready || controlPlaneReady) return Promise.resolve();
  return new Promise<void>((resolve) => {
    readyWaiters.add(resolve);
  });
}

/**
 * Elapsed startup time cannot establish that the MCP listener is available.
 * DRAINING/STOPPING/STOPPED also keep readiness false (P1-63).
 */
export function isWebuiReady(): boolean {
  return (ready || controlPlaneReady) && getProcessLifecyclePhase() === "SERVING";
}
