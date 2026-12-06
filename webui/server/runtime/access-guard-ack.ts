import { IpcError, type UdsIpcClient } from "../ipc/uds-provider.js";
import { ACCESS_GUARD_INSTALL, narrowingGuardDigest } from "./access-guard-channel.js";
import type { NarrowingGuard } from "./authorization-write-liveness.js";

const GUARD_ACK_BUDGET_MS = 3_000;

export type GuardAck =
  | { status: "active"; mode: "installed" | "safe_closed" }
  | { status: "unknown" }
  | { status: "unavailable" };

/** An elapsed or interrupted exchange has no authority about the outcome of the write. */
export function awaitDataPlaneGuardActive(input: {
  client: Pick<UdsIpcClient, "call">;
  guard: NarrowingGuard;
  dataPlaneEpoch: string;
  legacyAuditId?: number;
  now?: () => number;
  budgetMs?: number;
}): Promise<GuardAck> {
  const now = input.now ?? (() => performance.now());
  const start = now();
  const budget = Math.min(GUARD_ACK_BUDGET_MS, Math.floor(input.budgetMs ?? GUARD_ACK_BUDGET_MS));
  const { operationId, writerGeneration } = input.guard;
  const { dataPlaneEpoch, legacyAuditId } = input;
  if (!Number.isFinite(start) || !Number.isFinite(budget) || budget <= 0 ||
    !dataPlaneEpoch || !operationId || !Number.isSafeInteger(writerGeneration) || writerGeneration < 0) {
    return Promise.resolve({ status: "unavailable" });
  }

  const deadline = start + budget;
  const guardDigest = narrowingGuardDigest(input.guard);
  const cancellation = new AbortController();
  return new Promise<GuardAck>((resolve) => {
    let settled = false;
    const finish = (result: GuardAck) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const currentTime = now();
      if (!Number.isFinite(currentTime) || currentTime >= deadline || result.status === "unknown") {
        cancellation.abort();
        resolve({ status: "unknown" });
        return;
      }
      resolve(result);
    };
    const timer = setTimeout(() => finish({ status: "unknown" }), budget);

    async function verify() {
      // A refusal to connect can be retried once. The retry never gets a fresh budget.
      for (let attempt = 0; attempt < 2 && !settled; attempt += 1) {
        const timeoutMs = Math.floor(deadline - now());
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return finish({ status: "unknown" });
        try {
          const value: unknown = await input.client.call(ACCESS_GUARD_INSTALL, {
            guardRef: { operationId, writerGeneration }, guardDigest, dataPlaneEpoch,
            ...(legacyAuditId === undefined ? {} : { legacyAuditId })
          }, { timeoutMs, signal: cancellation.signal });
          const ack = value && typeof value === "object"
            ? value as { operationId?: unknown; writerGeneration?: unknown; dataPlaneEpoch?: unknown; status?: unknown }
            : undefined;
          if (ack?.operationId === operationId && ack.writerGeneration === writerGeneration &&
            ack.dataPlaneEpoch === dataPlaneEpoch && (ack.status === "installed" || ack.status === "safe_closed")) {
            return finish({ status: "active", mode: ack.status });
          }
          return finish({ status: "unavailable" });
        } catch (error) {
          if (error instanceof IpcError && error.code === "UNAVAILABLE" && error.retryable && attempt === 0) {
            continue;
          }
          return finish(error instanceof IpcError && error.code === "ACCESS_GUARD_SYNC_UNAVAILABLE"
            ? { status: "unavailable" }
            : { status: "unknown" });
        }
      }
    }

    void verify();
  });
}
