/**
 * REQ-0219 D4 — test-only fault points (UAT suite `lucy-io-full-record`, fixture Wf).
 *
 * The registry is inert unless the process is a test run (`NODE_ENV=test`) or
 * explicitly opted in with `LUCY_AUDIT_TEST_FAULTS=1`. Production callers must
 * never observe an injected fault. Control surfaces:
 *   - in-process: `configureAuditTestFaultsForTests` / `resetAuditTestFaultsForTests`;
 *   - env: `LUCY_AUDIT_TEST_FAULTS=1` + `LUCY_AUDIT_TEST_FAULTS_CONFIG=<json>` (loaded once);
 *   - admin-only route `/api/admin/audit/test-faults`, registered only when
 *     `LUCY_AUDIT_TEST_FAULTS=1` (see `admin/routes/audit-test-faults.ts`).
 *
 * Fault points (mount site → fault):
 *   - `writeLog` (projection write)       → projectionWriteFailures, projectionWriteDelayMs, order hook
 *   - `ResponseGate.commit`               → responsePrepareFailures, responseWriteFailures, stop points
 *   - `ResponseGate.append`               → commitGateOversize
 *   - `ResponseGate.terminal`             → terminalWriteFailures, order hook
 *   - `ReleaseLedger.admit`               → ledgerAdmitFailures (post | sse)
 *   - `createProjectionScheduler.pass`    → pauseProjectionScheduler
 *   - `forwardToKtx` (tools/call only)    → upstreamRoute (REQ-0219 fixture S2: next N tool
 *                                           calls go to a standalone mock upstream instead of KTX)
 */

import type { ServerResponse } from "node:http";

export type AuditTestStopPoint =
  | "response_handed_to_transport_before_projection"
  | "response_before_send"
  | "response_prepared_hold";

export const AUDIT_TEST_STOP_POINTS: ReadonlyArray<AuditTestStopPoint> = [
  "response_handed_to_transport_before_projection",
  "response_before_send",
  "response_prepared_hold"
];

/** Which of the two writes is forced to land first for one operation. */
export type AuditTestOrder = "terminal_before_projection" | "projection_before_terminal";

export type AuditTestLedgerScope = "post" | "sse";

export type AuditTestFaultConfig = {
  /** Fail the next N projection (access_log) writes. */
  projectionWriteFailures?: number;
  /** Abort the next N access_log SQLite transactions after INSERT (before commit), proving atomic rollback. */
  auditTxAbortFailures?: number;
  /** Fail the next N terminal-state writes (delivered / failed). */
  terminalWriteFailures?: number;
  /** Keep the projection scheduler paused so the cursor lags. */
  pauseProjectionScheduler?: boolean;
  /** Fire when the named stop point is reached (see `stopAction`). */
  stopAt?: ReadonlyArray<AuditTestStopPoint>;
  /** `throw` (default, in-process) or `exit` (SIGKILL this process, for kill/restart UAT). */
  stopAction?: "throw" | "exit";
  /** Fail the next N response writes to the transport: the connection is closed, nothing is sent. */
  responseWriteFailures?: number;
  /** Fail the next N `response_prepared` ledger writes (client gets sanitized 503). */
  responsePrepareFailures?: number;
  /** Delay every projection write by this many ms (projection backlog). */
  projectionWriteDelayMs?: number;
  /** Limit the delay to the next N projection writes; unset = until reset. */
  projectionWriteDelayCount?: number;
  /** Fail the next N `ledger.admit` calls, per ingress shape. */
  ledgerAdmitFailures?: { post?: number; sse?: number };
  /** Treat the next N gated responses as over the commit-gate limit (error response path). */
  commitGateOversize?: number;
  /** Force the write order for each operation; the late side waits for the early one. */
  order?: AuditTestOrder;
  /** Send the next `calls` upstream `tools/call` requests to `host:port` (mock upstream) instead of KTX. */
  upstreamRoute?: { host: string; port: number; calls: number };
  /** Max wait for the early side before the late side proceeds anyway (default 5000). */
  orderWaitMs?: number;
  /** How long a projection write is held while a handoff stop point is armed (default 5000). */
  stopHoldMs?: number;
};

export type AuditTestFaultKind =
  | "projection_write_failure"
  | "audit_tx_abort_failure"
  | "terminal_write_failure"
  | "response_write_failure"
  | "response_prepare_failure"
  | "projection_write_delay"
  | "ledger_admit_failure_post"
  | "ledger_admit_failure_sse"
  | "commit_gate_oversize"
  | "upstream_route"
  | "stop_point"
  | "order_wait";

export type AuditTestFaultEvent = {
  kind: AuditTestFaultKind;
  operationId?: string;
  detail?: string;
  at: number;
};

export class AuditTestFaultError extends Error {
  constructor(readonly stopPoint: AuditTestStopPoint | "projection_write_failure" | "projection_suppressed" | "audit_tx_abort_failure") {
    super(`audit_test_stop_point:${stopPoint}`);
    this.name = "AuditTestFaultError";
  }
}

export const AUDIT_TEST_FAULTS_ENV = "LUCY_AUDIT_TEST_FAULTS";
export const AUDIT_TEST_FAULTS_CONFIG_ENV = "LUCY_AUDIT_TEST_FAULTS_CONFIG";

const UPSTREAM_ROUTE_HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const DEFAULT_ORDER_WAIT_MS = 5_000;
const DEFAULT_STOP_HOLD_MS = 5_000;
const EVENT_LIMIT = 500;
const ORDER_STATE_LIMIT = 1_000;

export function auditTestFaultsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === "test" || env[AUDIT_TEST_FAULTS_ENV] === "1";
}

let config: AuditTestFaultConfig = {};
let envLoaded = false;
let events: AuditTestFaultEvent[] = [];

// ── config parsing ───────────────────────────────────────────────────────────

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

/** Keep only known, well-typed keys; used for env and HTTP input. */
export function normalizeAuditTestFaultConfig(raw: unknown): AuditTestFaultConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const input = raw as Record<string, unknown>;
  const out: AuditTestFaultConfig = {};
  const numeric = [
    "projectionWriteFailures", "auditTxAbortFailures", "terminalWriteFailures", "responseWriteFailures", "responsePrepareFailures",
    "projectionWriteDelayMs", "projectionWriteDelayCount", "commitGateOversize", "orderWaitMs", "stopHoldMs"
  ] as const;
  for (const key of numeric) {
    const value = count(input[key]);
    if (value !== undefined) out[key] = value;
  }
  if (input.pauseProjectionScheduler === true) out.pauseProjectionScheduler = true;
  if (Array.isArray(input.stopAt)) {
    const stops = input.stopAt.filter((point): point is AuditTestStopPoint =>
      AUDIT_TEST_STOP_POINTS.includes(point as AuditTestStopPoint));
    if (stops.length > 0) out.stopAt = stops;
  }
  if (input.stopAction === "throw" || input.stopAction === "exit") out.stopAction = input.stopAction;
  if (input.order === "terminal_before_projection" || input.order === "projection_before_terminal") {
    out.order = input.order;
  }
  const route = input.upstreamRoute;
  if (route && typeof route === "object" && !Array.isArray(route)) {
    const { host, port, calls } = route as Record<string, unknown>;
    const routeCalls = count(calls);
    if (
      typeof host === "string" && UPSTREAM_ROUTE_HOST_RE.test(host) &&
      typeof port === "number" && Number.isInteger(port) && port > 0 && port <= 65_535 &&
      routeCalls !== undefined
    ) {
      out.upstreamRoute = { host, port, calls: routeCalls };
    }
  }
  const admit = input.ledgerAdmitFailures;
  if (admit && typeof admit === "object" && !Array.isArray(admit)) {
    const post = count((admit as Record<string, unknown>).post);
    const sse = count((admit as Record<string, unknown>).sse);
    if (post !== undefined || sse !== undefined) {
      out.ledgerAdmitFailures = { ...(post !== undefined ? { post } : {}), ...(sse !== undefined ? { sse } : {}) };
    }
  }
  return out;
}

/**
 * Load `LUCY_AUDIT_TEST_FAULTS_CONFIG` (JSON). Requires the fault switch; a
 * malformed value is ignored. Returns whether a config was applied.
 */
export function loadAuditTestFaultsFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!auditTestFaultsEnabled(env)) return false;
  const text = env[AUDIT_TEST_FAULTS_CONFIG_ENV];
  if (!text) return false;
  try {
    config = normalizeAuditTestFaultConfig(JSON.parse(text));
    return true;
  } catch {
    return false;
  }
}

function active(): AuditTestFaultConfig {
  if (!envLoaded) {
    envLoaded = true;
    loadAuditTestFaultsFromEnv();
  }
  return config;
}

export function configureAuditTestFaultsForTests(
  input: AuditTestFaultConfig,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (!auditTestFaultsEnabled(env)) return false;
  envLoaded = true;
  config = {
    ...input,
    ...(input.ledgerAdmitFailures ? { ledgerAdmitFailures: { ...input.ledgerAdmitFailures } } : {}),
    ...(input.upstreamRoute ? { upstreamRoute: { ...input.upstreamRoute } } : {})
  };
  return true;
}

export function resetAuditTestFaultsForTests(): void {
  config = {};
  envLoaded = true;
  events = [];
  orderStates.clear();
  handoffWaiters.clear();
  for (const release of [...preparedWaiters.values()].flat()) release();
  preparedWaiters.clear();
  suppressedOperations.clear();
}

/** Remaining counters plus every fault actually injected (for UAT injected-key lists). */
export function readAuditTestFaultState(): { config: AuditTestFaultConfig; events: AuditTestFaultEvent[] } {
  return { config: { ...active() }, events: events.map((event) => ({ ...event })) };
}

function note(kind: AuditTestFaultKind, operationId?: string, detail?: string): void {
  events.push({ kind, ...(operationId ? { operationId } : {}), ...(detail ? { detail } : {}), at: Date.now() });
  if (events.length > EVENT_LIMIT) events.splice(0, events.length - EVENT_LIMIT);
}

function take(
  key: "projectionWriteFailures" | "auditTxAbortFailures" | "terminalWriteFailures" | "responseWriteFailures" |
    "responsePrepareFailures" | "commitGateOversize"
): boolean {
  const current = active();
  const remaining = current[key];
  if (!remaining || remaining <= 0) return false;
  current[key] = remaining - 1;
  return true;
}

// ── counted faults ───────────────────────────────────────────────────────────

export function consumeProjectionWriteFailure(operationId?: string): boolean {
  if (!take("projectionWriteFailures")) return false;
  note("projection_write_failure", operationId);
  return true;
}

export function consumeAuditTxAbortFailure(operationId?: string): boolean {
  if (!take("auditTxAbortFailures")) return false;
  note("audit_tx_abort_failure", operationId);
  return true;
}

export function consumeTerminalWriteFailure(operationId?: string): boolean {
  if (!take("terminalWriteFailures")) return false;
  note("terminal_write_failure", operationId);
  return true;
}

export function consumeResponseWriteFailure(operationId?: string): boolean {
  if (!take("responseWriteFailures")) return false;
  note("response_write_failure", operationId);
  return true;
}

export function consumeResponsePrepareFailure(operationId?: string): boolean {
  if (!take("responsePrepareFailures")) return false;
  note("response_prepare_failure", operationId);
  return true;
}

export function consumeCommitGateOversize(operationId?: string): boolean {
  if (!take("commitGateOversize")) return false;
  note("commit_gate_oversize", operationId);
  return true;
}

/** POST and SSE admission are counted separately so each ingress shape can be hit alone. */
export function consumeLedgerAdmitFailure(scope: AuditTestLedgerScope, operationId?: string): boolean {
  const admit = active().ledgerAdmitFailures;
  const remaining = admit?.[scope];
  if (!admit || !remaining || remaining <= 0) return false;
  admit[scope] = remaining - 1;
  note(scope === "post" ? "ledger_admit_failure_post" : "ledger_admit_failure_sse", operationId);
  return true;
}

/** REQ-0219 S2: claim one armed upstream `tools/call` re-route; `null` when none is armed. */
export function consumeUpstreamRoute(operationId?: string): { host: string; port: number } | null {
  const route = active().upstreamRoute;
  if (!route || route.calls <= 0) return null;
  route.calls -= 1;
  note("upstream_route", operationId, `${route.host}:${route.port}`);
  return { host: route.host, port: route.port };
}

export function projectionSchedulerPaused(): boolean {
  return active().pauseProjectionScheduler === true;
}

// ── stop points ──────────────────────────────────────────────────────────────

const handoffWaiters = new Map<string, Array<() => void>>();
const preparedWaiters = new Map<string, Array<() => void>>();
const suppressedOperations = new Set<string>();

function handoffArmed(): boolean {
  return active().stopAt?.includes("response_handed_to_transport_before_projection") === true;
}

function killProcess(): void {
  process.kill(process.pid, "SIGKILL");
}

/**
 * Reach a stop point. `throw` mode raises `AuditTestFaultError` (callers decide
 * how to simulate the crash); `exit` mode SIGKILLs the process — for the
 * handoff point only after `res` has flushed to the transport.
 */
export function hitAuditTestStopPoint(
  stopPoint: AuditTestStopPoint,
  context: { operationId?: string; res?: ServerResponse } = {}
): void {
  const current = active();
  if (!current.stopAt?.includes(stopPoint)) return;
  note("stop_point", context.operationId, stopPoint);
  if (current.stopAction === "exit") {
    const { res } = context;
    if (stopPoint === "response_handed_to_transport_before_projection" && res && !res.writableFinished) {
      res.once("finish", killProcess);
      res.once("close", killProcess);
      return;
    }
    killProcess();
    return;
  }
  if (stopPoint === "response_handed_to_transport_before_projection" && context.operationId) {
    suppressedOperations.add(context.operationId);
    for (const release of handoffWaiters.get(context.operationId) ?? []) release();
    handoffWaiters.delete(context.operationId);
  }
  throw new AuditTestFaultError(stopPoint);
}

async function holdForHandoff(operationId: string): Promise<void> {
  if (suppressedOperations.has(operationId)) throw new AuditTestFaultError("projection_suppressed");
  const waitMs = active().stopHoldMs ?? DEFAULT_STOP_HOLD_MS;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, waitMs);
    timer.unref();
    const waiters = handoffWaiters.get(operationId) ?? [];
    waiters.push(() => {
      clearTimeout(timer);
      resolve();
    });
    handoffWaiters.set(operationId, waiters);
  });
  if (suppressedOperations.has(operationId)) throw new AuditTestFaultError("projection_suppressed");
}

/**
 * Hold after the durable `response_prepared` record and before the send-time
 * revalidation. Unlike `response_before_send` (a crash simulation) this is a
 * real pause: the caller may rotate credentials / publish a new generation and
 * then release it. The post-release recheck decides the terminal state.
 */
export async function holdAtAuditTestStopPoint(
  stopPoint: AuditTestStopPoint,
  context: { operationId?: string } = {}
): Promise<boolean> {
  const current = active();
  if (!current.stopAt?.includes(stopPoint) || !context.operationId) return false;
  note("stop_point", context.operationId, stopPoint);
  const waitMs = current.stopHoldMs ?? DEFAULT_STOP_HOLD_MS;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, waitMs);
    timer.unref();
    const waiters = preparedWaiters.get(context.operationId!) ?? [];
    waiters.push(() => { clearTimeout(timer); resolve(); });
    preparedWaiters.set(context.operationId!, waiters);
  });
  preparedWaiters.delete(context.operationId);
  return true;
}

/** Release one (or every) prepared-hold waiter; returns how many were released. */
export function releaseAuditTestStopPoint(operationId?: string): number {
  const ids = operationId ? [operationId] : [...preparedWaiters.keys()];
  let released = 0;
  for (const id of ids) {
    for (const release of preparedWaiters.get(id) ?? []) {
      release();
      released += 1;
    }
    preparedWaiters.delete(id);
  }
  return released;
}

// ── order hooks ──────────────────────────────────────────────────────────────

type OrderSide = "terminal" | "projection";

type OrderState = { done: Set<OrderSide>; waiters: Map<OrderSide, Array<() => void>> };

const orderStates = new Map<string, OrderState>();

function orderState(operationId: string): OrderState {
  let state = orderStates.get(operationId);
  if (!state) {
    state = { done: new Set(), waiters: new Map() };
    orderStates.set(operationId, state);
    if (orderStates.size > ORDER_STATE_LIMIT) {
      const oldest = orderStates.keys().next().value;
      if (oldest !== undefined) orderStates.delete(oldest);
    }
  }
  return state;
}

/** Wait until the configured earlier side finished for this operation (bounded). */
export async function awaitAuditOrderTurn(side: OrderSide, operationId?: string): Promise<void> {
  const current = active();
  if (!current.order || !operationId) return;
  const early: OrderSide = current.order === "terminal_before_projection" ? "terminal" : "projection";
  if (side === early) return;
  const state = orderState(operationId);
  if (state.done.has(early)) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      note("order_wait", operationId, `${side}_timed_out_waiting_for_${early}`);
      resolve();
    }, current.orderWaitMs ?? DEFAULT_ORDER_WAIT_MS);
    timer.unref();
    const waiters = state.waiters.get(early) ?? [];
    waiters.push(() => {
      clearTimeout(timer);
      resolve();
    });
    state.waiters.set(early, waiters);
  });
}

/** Mark a side finished (whether it succeeded or was fault-injected). */
export function noteAuditOrderDone(side: OrderSide, operationId?: string): void {
  if (!active().order || !operationId) return;
  const state = orderState(operationId);
  state.done.add(side);
  for (const release of state.waiters.get(side) ?? []) release();
  state.waiters.delete(side);
  if (state.done.size === 2) orderStates.delete(operationId);
}

// ── projection write gate ────────────────────────────────────────────────────

/**
 * Wrap one projection (`writeLog`) write. Applies handoff hold, write delay,
 * order wait, then the injected failure; returns a settle callback the caller
 * must invoke when the real write finished.
 */
export async function enterAuditTestProjectionWrite(operationId?: string): Promise<() => void> {
  const done = () => noteAuditOrderDone("projection", operationId);
  const current = active();
  const hasFaults = current.stopAt || current.projectionWriteDelayMs || current.order ||
    current.projectionWriteFailures;
  if (!hasFaults) return done;
  try {
    if (operationId && handoffArmed()) await holdForHandoff(operationId);
    const delayMs = current.projectionWriteDelayMs;
    if (delayMs && delayMs > 0) {
      const limit = current.projectionWriteDelayCount;
      if (limit === undefined || limit > 0) {
        if (limit !== undefined) current.projectionWriteDelayCount = limit - 1;
        note("projection_write_delay", operationId, String(delayMs));
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      }
    }
    await awaitAuditOrderTurn("projection", operationId);
    if (consumeProjectionWriteFailure(operationId)) throw new AuditTestFaultError("projection_write_failure");
  } catch (error) {
    done();
    throw error;
  }
  return done;
}
