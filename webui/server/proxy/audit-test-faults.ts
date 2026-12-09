/**
 * REQ-0219 D4 — test-only fault points.
 *
 * There is no HTTP surface. The registry is inert unless the process is a test
 * run (`NODE_ENV=test`) or explicitly opted in with `LUCY_AUDIT_TEST_FAULTS=1`.
 * Production callers must never observe a thrown stop point.
 */

export type AuditTestStopPoint = "response_handed_to_transport_before_projection";

export type AuditTestFaultConfig = {
  /** Fail the next N projection writes. */
  projectionWriteFailures?: number;
  /** Fail the next N terminal-state writes. */
  terminalWriteFailures?: number;
  /** Keep the projection scheduler paused so the cursor lags. */
  pauseProjectionScheduler?: boolean;
  /** Throw when the named stop point is reached. */
  stopAt?: ReadonlyArray<AuditTestStopPoint>;
};

export class AuditTestFaultError extends Error {
  constructor(readonly stopPoint: AuditTestStopPoint) {
    super(`audit_test_stop_point:${stopPoint}`);
    this.name = "AuditTestFaultError";
  }
}

function enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === "test" || env.LUCY_AUDIT_TEST_FAULTS === "1";
}

let config: AuditTestFaultConfig = {};

export function configureAuditTestFaultsForTests(
  input: AuditTestFaultConfig,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (!enabled(env)) return false;
  config = { ...input };
  return true;
}

export function resetAuditTestFaultsForTests(): void {
  config = {};
}

export function consumeProjectionWriteFailure(): boolean {
  if (!config.projectionWriteFailures || config.projectionWriteFailures <= 0) return false;
  config.projectionWriteFailures -= 1;
  return true;
}

export function consumeTerminalWriteFailure(): boolean {
  if (!config.terminalWriteFailures || config.terminalWriteFailures <= 0) return false;
  config.terminalWriteFailures -= 1;
  return true;
}

export function projectionSchedulerPaused(): boolean {
  return config.pauseProjectionScheduler === true;
}

export function hitAuditTestStopPoint(stopPoint: AuditTestStopPoint): void {
  if (config.stopAt?.includes(stopPoint)) throw new AuditTestFaultError(stopPoint);
}
