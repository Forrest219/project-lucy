/**
 * REQ-0213 SC-02 / SC-03 / SC-04 — admission, deadline and same-key coalescing
 * for interactive heavy admin work (row-policy preview, template batch).
 *
 * - SC-02: a request-level budget (strictly below the 60 s gateway timeout).
 *   Expiry and client disconnect share ONE AbortSignal chain; compute stops
 *   cooperatively and the route answers `408 REQUEST_BUDGET_EXCEEDED`.
 * - SC-03: every flight takes a permit from the independent interactive lane
 *   (`heavy-work-capacity.ts`), never from audit_* / schema_discovery.
 * - SC-04: concurrent requests with the same key share ONE computation.
 *   Only the computation is shared. Callers must mint anything
 *   identity-bound (previewProof) per subscriber after the shared result.
 *   The computation aborts only when EVERY subscriber has gone.
 */
import type { FastifyReply } from "fastify";
import { acquireInteractiveHeavyPermit, WorkloadCapacityBusyError } from "./heavy-work-capacity.js";

/** Must stay below the 60 s gateway timeout. */
export const REQUEST_BUDGET_MS = 25_000;
export const REQUEST_BUDGET_EXCEEDED = "REQUEST_BUDGET_EXCEEDED";
export const REQUEST_BUDGET_RETRY_AFTER_SECONDS = 5;

export class RequestBudgetExceededError extends Error {
  code = REQUEST_BUDGET_EXCEEDED;
  statusCode = 408;
  retryAfterSeconds = REQUEST_BUDGET_RETRY_AFTER_SECONDS;

  constructor() {
    super("request budget exceeded");
    this.name = "RequestBudgetExceededError";
  }
}

/** The requesting client disconnected: nothing to deliver. */
export class InteractiveClientGoneError extends Error {
  constructor() {
    super("interactive request client gone");
    this.name = "InteractiveClientGoneError";
  }
}

export interface RequestBudget {
  readonly signal: AbortSignal;
  abortClientGone(): void;
  /** Stop the deadline timer (compute finished; response streaming is not budgeted). */
  dispose(): void;
}

export function startRequestBudget(budgetMs: number = REQUEST_BUDGET_MS): RequestBudget {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) controller.abort(new RequestBudgetExceededError());
  }, budgetMs);
  timer.unref?.();
  return {
    signal: controller.signal,
    abortClientGone: () => {
      if (!controller.signal.aborted) controller.abort(new InteractiveClientGoneError());
    },
    dispose: () => clearTimeout(timer)
  };
}

type Flight<T> = {
  controller: AbortController;
  promise: Promise<T>;
  subscribers: number;
  done: boolean;
};

export class InteractiveSingleFlight {
  private readonly flights = new Map<string, Flight<unknown>>();

  /**
   * Join the in-flight computation for `key`, or start it (permit first, then
   * `compute`). `subscriberSignal` is this request's budget/client-gone chain.
   */
  run<T>(key: string, subscriberSignal: AbortSignal, compute: (flightSignal: AbortSignal) => Promise<T>): Promise<T> {
    // An already-cancelled subscriber never creates or joins a flight.
    if (subscriberSignal.aborted) return Promise.reject(subscriberSignal.reason);
    let flight = this.flights.get(key) as Flight<T> | undefined;
    if (!flight || flight.controller.signal.aborted) flight = this.start(key, compute);
    const joined = flight;
    joined.subscribers += 1;
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true;
        subscriberSignal.removeEventListener("abort", onAbort);
        joined.subscribers -= 1;
        action();
      };
      const onAbort = () => {
        finish(() => {
          // Last subscriber gone: cooperatively stop the shared computation.
          if (joined.subscribers === 0 && !joined.done) {
            if (this.flights.get(key) === joined) this.flights.delete(key);
            joined.controller.abort(subscriberSignal.reason);
          }
          reject(subscriberSignal.reason);
        });
      };
      if (subscriberSignal.aborted) {
        onAbort();
        return;
      }
      subscriberSignal.addEventListener("abort", onAbort, { once: true });
      joined.promise.then(
        (value) => finish(() => resolve(value)),
        (error) => finish(() => reject(error))
      );
    });
  }

  inflightCount(): number {
    return this.flights.size;
  }

  private start<T>(key: string, compute: (flightSignal: AbortSignal) => Promise<T>): Flight<T> {
    const flight = { controller: new AbortController(), subscribers: 0, done: false } as Flight<T>;
    this.flights.set(key, flight as Flight<unknown>);
    flight.promise = (async () => {
      try {
        const permit = await acquireInteractiveHeavyPermit(flight.controller.signal);
        try {
          // Everyone left while we waited for the permit: do not start.
          if (flight.controller.signal.aborted) throw flight.controller.signal.reason;
          return await compute(flight.controller.signal);
        } finally {
          permit.release();
        }
      } finally {
        flight.done = true;
        if (this.flights.get(key) === (flight as Flight<unknown>)) this.flights.delete(key);
      }
    })();
    // The flight's own promise must never become an unhandled rejection,
    // whenever (or whether) subscribers are attached.
    flight.promise.catch(() => undefined);
    return flight;
  }
}

export const interactiveSingleFlight = new InteractiveSingleFlight();

/**
 * Map an interactive-heavy failure to its Lucy JSON reply. Returns the reply
 * for a mapped failure (408 / 429 / client-gone), or `null` for anything else
 * (the caller rethrows).
 */
export function replyInteractiveHeavyFailure(reply: FastifyReply, requestId: string, error: unknown): FastifyReply | null {
  if (error instanceof RequestBudgetExceededError) {
    return reply
      .header("Retry-After", String(error.retryAfterSeconds))
      .header("X-Request-Id", requestId)
      .status(error.statusCode)
      .send({
        ok: false,
        error: {
          code: error.code,
          message: `本次计算耗时过长，已停止。请稍后重试，或缩小范围。（请求编号：${requestId}）`,
          requestId
        }
      });
  }
  if (error instanceof WorkloadCapacityBusyError) {
    return reply
      .header("Retry-After", String(error.retryAfterSeconds))
      .status(error.statusCode)
      .send({ ok: false, error: { code: error.code, message: error.message } });
  }
  if (error instanceof InteractiveClientGoneError) return reply;
  return null;
}
