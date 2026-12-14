import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";

export type PublishDurableBoundary = "wal_operation_claim" | "access_recovery_point" | "access_audit_intent" | "access_file_write";

export type PublishVerificationTiming = {
  readonly enteredAtMs: number;
  readonly waitMs: number;
  readonly firstDurableAtMs: number | undefined;
  readonly firstDurableBoundary: PublishDurableBoundary | undefined;
};

type ObserverLease = {
  active: boolean;
  projectRoot: string;
  timing: PublishVerificationTiming;
  first?: { atMs: number; boundary: PublishDurableBoundary };
};
const observers = new AsyncLocalStorage<ObserverLease>();

/** Observation only: no writer protocol, authority or persistence is changed. */
export async function withPublishVerificationTiming<T>(
  input: { projectRoot: string; enteredAtMs: number; waitMs: number },
  fn: (timing: PublishVerificationTiming) => Promise<T>
): Promise<T> {
  const projectRoot = path.resolve(input.projectRoot);
  const inherited = observers.getStore();
  if (inherited?.active && inherited.projectRoot === projectRoot) return fn(inherited.timing);
  let lease: ObserverLease;
  const timing = Object.freeze({
    enteredAtMs: input.enteredAtMs,
    waitMs: input.waitMs,
    get firstDurableAtMs() { return lease.first?.atMs; },
    get firstDurableBoundary() { return lease.first?.boundary; }
  });
  lease = { active: true, projectRoot, timing };
  try {
    return await observers.run(lease, () => fn(timing));
  } finally {
    lease.active = false;
  }
}

/** Record the first durable boundary only; instrumentation must never reject a write. */
export function markPublishDurableBoundary(projectRoot: string, boundary: PublishDurableBoundary): void {
  try {
    const lease = observers.getStore();
    if (!lease?.active || lease.first || lease.projectRoot !== path.resolve(projectRoot)) return;
    const atMs = performance.now();
    if (Number.isFinite(atMs) && atMs >= lease.timing.enteredAtMs) lease.first = { atMs, boundary };
  } catch {
    // Missing observation remains missing evidence, never a business failure.
  }
}

/** Bind a WAL claim to this project's actual private authority, not a foreign DB. */
export function markWalPublishDurableBoundary(databasePath: string): void {
  try {
    const lease = observers.getStore();
    if (!lease?.active || path.resolve(databasePath) !== path.join(lease.projectRoot, ".lucy-access", "access.sqlite")) return;
    markPublishDurableBoundary(lease.projectRoot, "wal_operation_claim");
  } catch {
    // Observers are fail-open for diagnostics only.
  }
}
