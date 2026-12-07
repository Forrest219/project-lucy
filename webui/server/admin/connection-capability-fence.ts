/**
 * REQ-0172 B-2 — single-process connection-capability mutex with owned leases.
 *
 * Authority: docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md
 * 「快路径权威代次（B-2）」.
 *
 * Fast-path composites require BOTH the publish coordinator window and this
 * connection-capability fence to answer `managed`. Producers that register
 * capability snapshots (or 171 connection-domain owners) run inside
 * {@link withConnectionCapabilityFence}. Outside the fence the answer is
 * honest `not_managed` — never fabricate managed from registry presence,
 * TTL, or live probes alone.
 *
 * Lock order: ktx.yaml writer queue -> connection fence -> display -> publish.
 * Role/Agent saves acquire connection before publish. Legacy publish callers
 * without this fence keep strict capability resolution instead of inverting
 * that order. ALS identifies the actual current lease; it is not a lock itself.
 * Settled leases expire, so detached asynchronous work cannot inherit ownership.
 */

import { AsyncLocalStorage } from "node:async_hooks";

type Lease = { active: boolean };
const connectionCapabilityFenceHeld = new AsyncLocalStorage<Lease>();
let owner: Lease | undefined;
let tail: Promise<unknown> = Promise.resolve();
let pending = 0;

/** True only while the current async chain holds the connection-capability fence. */
export function isInsideConnectionCapabilityFence(): boolean {
  const lease = connectionCapabilityFenceHeld.getStore();
  return lease !== undefined && lease.active && lease === owner;
}

/**
 * Run `fn` under the connection-capability write fence.
 * Nested calls reuse the live owner. Foreign chains wait on the mutex, or
 * follow the caller's existing busy/refusal contract via `ifBusy`.
 */
export type ConnectionCapabilityFenceOptions = {
  ifBusy?: () => never;
  waitDeadlineAt?: number;
  onTimeout?: () => Promise<never> | never;
};

export function withConnectionCapabilityFence<T>(
  fn: () => Promise<T>, options?: ConnectionCapabilityFenceOptions
): Promise<T> {
  if (isInsideConnectionCapabilityFence()) return fn();
  const contended = Boolean(owner || pending > 0);
  if (contended && options?.ifBusy) options.ifBusy();
  if (contended && options?.waitDeadlineAt !== undefined && options.onTimeout) {
    const deadlineAt = options.waitDeadlineAt;
    const onTimeout = options.onTimeout;
    if (performance.now() >= deadlineAt) {
      return Promise.resolve().then(() => onTimeout());
    }
    pending += 1;
    let settledBeforeTurn = false;
    let rejectWaiter!: (err: unknown) => void;
    const timeoutRace = new Promise<never>((_, reject) => {
      rejectWaiter = reject;
    });
    const timer = setTimeout(() => {
      if (settledBeforeTurn) return;
      settledBeforeTurn = true;
      pending -= 1;
      Promise.resolve().then(() => onTimeout()).then(rejectWaiter, rejectWaiter);
    }, Math.max(0, deadlineAt - performance.now()));
    timer.unref?.();

    const run = tail.then(async () => {
      if (settledBeforeTurn) return timeoutRace;
      settledBeforeTurn = true;
      clearTimeout(timer);
      if (performance.now() >= deadlineAt) {
        pending -= 1;
        return await onTimeout();
      }
      const lease: Lease = { active: true };
      owner = lease;
      try {
        return await connectionCapabilityFenceHeld.run(lease, fn);
      } finally {
        lease.active = false;
        owner = undefined;
        pending -= 1;
      }
    });
    // Attach no-op handler on `run` before building `tail` so `timeoutRace` rejection never leaves an unhandled rejection on `run`.
    tail = run.then(() => undefined, () => undefined);
    return Promise.race([run, timeoutRace]);
  }
  pending += 1;

  const run = tail.then(async () => {
    const lease: Lease = { active: true };
    owner = lease;
    try {
      return await connectionCapabilityFenceHeld.run(lease, fn);
    } finally {
      lease.active = false;
      owner = undefined;
      pending -= 1;
    }
  });
  tail = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * Sync variant for register / invalidate hooks that are not async.
 * Returned thenables retain ownership until settlement. A foreign synchronous
 * producer cannot queue, so it is refused while the mutex is held or reserved.
 */
export function withConnectionCapabilityFenceSync<T>(fn: () => T): T {
  if (isInsideConnectionCapabilityFence()) return fn();
  // A synchronous producer cannot wait for an asynchronous writer. Never
  // manufacture a second owner while another chain holds the fence.
  if (owner || pending > 0) throw new Error("connection_capability_fence_busy");
  const lease: Lease = { active: true };
  owner = lease;
  let release!: () => void;
  tail = new Promise<void>((resolve) => { release = resolve; });
  const finish = () => {
    lease.active = false;
    if (owner === lease) owner = undefined;
    release();
  };
  try {
    const result = connectionCapabilityFenceHeld.run(lease, fn);
    if (result && typeof (result as { then?: unknown }).then === "function") {
      // Keep ownership until a returned thenable settles, including detached
      // continuations. A settled lease can never be inherited as managed.
      const settled = Promise.resolve(result).finally(finish);
      return settled as T;
    }
    finish();
    return result;
  } catch (error) {
    finish();
    throw error;
  }
}
