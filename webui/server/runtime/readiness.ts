import {
  getProcessLifecyclePhase,
  markProcessServing,
  resetProcessDrainForTests
} from "./process-drain.js";

let ready = false;
let controlPlaneReady = false;

/** Called only after both the HTTP listener and the MCP listener are bound. */
export function markWebuiWarmupComplete(): void {
  ready = true;
  markProcessServing();
}

/**
 * REQ-0171 T05b — control-plane-only start (startControlPlane): this process
 * owns no MCP listener, so the legacy mark-after-both never applies. Marked
 * once the control plane's own WebUI readiness is reached.
 */
export function markControlPlaneReady(): void {
  controlPlaneReady = true;
  markProcessServing();
}

export function resetWebuiWarmupForTests(): void {
  ready = false;
  controlPlaneReady = false;
  resetProcessDrainForTests();
}

/**
 * Elapsed startup time cannot establish that the MCP listener is available.
 * DRAINING/STOPPING/STOPPED also keep readiness false (P1-63).
 */
export function isWebuiReady(): boolean {
  return (ready || controlPlaneReady) && getProcessLifecyclePhase() === "SERVING";
}
