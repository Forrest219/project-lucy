import type { UdsIpcClient } from "../ipc/uds-provider.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { ACCESS_GUARD_CUTOFF, ACCESS_GUARD_PROCESS, ACCESS_GUARD_RELEASE } from "./access-guard-channel.js";
import { awaitDataPlaneGuardActive } from "./access-guard-ack.js";
import type { NarrowingGuard } from "./authorization-write-liveness.js";

export const ACCESS_POLICY_ACTIVATE = "policyRevision.activate";
export const ACCESS_POLICY_CONFIRM_CURRENT = "policyRevision.confirmCurrent";

async function readEpoch(client: Pick<UdsIpcClient, "call">, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  const result = await client.call<{ dataPlaneEpoch?: unknown }>(ACCESS_GUARD_PROCESS, undefined, { timeoutMs, signal });
  if (typeof result?.dataPlaneEpoch !== "string" || result.dataPlaneEpoch.length === 0 || result.dataPlaneEpoch.length > 256) {
    throw new Error("access_guard_epoch_unverified");
  }
  return result.dataPlaneEpoch;
}

/** The exchange is over once the absolute monotonic deadline passes, even if the timeout callback is still queued (event-loop stall). */
function beforeDeadline(deadline: number): boolean {
  return performance.now() < deadline;
}

/** The epoch handshake and install share one absolute three-second budget. */
export function createAccessWriteGuardSync(client: Pick<UdsIpcClient, "call">) {
  return {
    async activate(guard: NarrowingGuard, legacyAuditId?: number) {
      const deadline = performance.now() + 3_000;
      try {
        const dataPlaneEpoch = await readEpoch(client, 3_000, AbortSignal.timeout(3_000));
        const remaining = Math.floor(deadline - performance.now());
        if (remaining <= 0) return { status: "unknown" } as const;
        return awaitDataPlaneGuardActive({ client, guard, legacyAuditId, dataPlaneEpoch, budgetMs: remaining });
      } catch {
        return { status: "unknown" } as const;
      }
    },
    async releaseUncommitted(guard: NarrowingGuard, legacyAuditId?: number) {
      const deadline = performance.now() + 250;
      const signal = AbortSignal.timeout(250);
      const dataPlaneEpoch = await readEpoch(client, 250, signal);
      const timeoutMs = Math.floor(deadline - performance.now());
      if (timeoutMs <= 0) throw new Error("access_guard_release_unconfirmed");
      const { operationId, writerGeneration } = guard;
      const result = await client.call<{
        status?: unknown; operationId?: unknown; writerGeneration?: unknown; dataPlaneEpoch?: unknown;
      }>(ACCESS_GUARD_RELEASE, { dataPlaneEpoch, operationId, writerGeneration, legacyAuditId }, { timeoutMs, signal });
      if (!beforeDeadline(deadline) ||
          result?.status !== "released" || result.operationId !== operationId ||
          result.writerGeneration !== writerGeneration || result.dataPlaneEpoch !== dataPlaneEpoch) {
        throw new Error("access_guard_release_unconfirmed");
      }
    }
  };
}

export async function confirmCurrentWalPolicy(
  client: Pick<UdsIpcClient, "call">,
  expected: { operationId: string; rev: number; version: string },
  cancel: AbortSignal
): Promise<boolean> {
  if (cancel.aborted) return false;
  const budget = 3_000;
  const deadline = performance.now() + budget;
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(budget)]);
  const dataPlaneEpoch = await readEpoch(client, budget, signal);
  const timeoutMs = Math.floor(deadline - performance.now());
  if (timeoutMs <= 0) return false;
  const result = await client.call<{
    status?: unknown; operationId?: unknown; rev?: unknown; version?: unknown; dataPlaneEpoch?: unknown;
  }>(ACCESS_POLICY_CONFIRM_CURRENT, { ...expected, dataPlaneEpoch }, { timeoutMs, signal });
  return !signal.aborted && beforeDeadline(deadline) && result?.status === "active" && result.dataPlaneEpoch === dataPlaneEpoch &&
    result.operationId === expected.operationId && result.rev === expected.rev && result.version === expected.version;
}

export function createWalDataPlaneActivation(client: Pick<UdsIpcClient, "call">): WalDataPlaneActivation {
  const guardSync = createAccessWriteGuardSync(client);
  async function request<T>(method: string, payload: Record<string, unknown>, budgetMs: number) {
    const deadline = performance.now() + budgetMs;
    const signal = AbortSignal.timeout(budgetMs);
    const dataPlaneEpoch = await readEpoch(client, budgetMs, signal);
    const timeoutMs = Math.floor(deadline - performance.now());
    if (timeoutMs <= 0) throw new Error("access_activation_deadline");
    return { dataPlaneEpoch, deadline, signal, result: await client.call<T>(method, { dataPlaneEpoch, ...payload }, { timeoutMs, signal }) };
  }
  return {
    installGuard: (guard) => guardSync.activate(guard),
    async activatePolicy(notice) {
      const { dataPlaneEpoch, deadline, signal, result } = await request<{
        status?: unknown; operationId?: unknown; rev?: unknown; dataPlaneEpoch?: unknown;
      }>(ACCESS_POLICY_ACTIVATE, { notice }, 3_000);
      return !signal.aborted && beforeDeadline(deadline) && result?.status === "activated" && result.dataPlaneEpoch === dataPlaneEpoch &&
        result.operationId === notice.operationId && result.rev === notice.newRev;
    },
    async confirmCutoff({ operationId, writerGeneration }, policyRev) {
      const { result, dataPlaneEpoch, deadline } = await request<{
        status?: unknown; operationId?: unknown; writerGeneration?: unknown; dataPlaneEpoch?: unknown; policyRev?: unknown;
      }>(ACCESS_GUARD_CUTOFF, { operationId, writerGeneration, policyRev }, 2_000);
      return beforeDeadline(deadline) && result?.status === "downstream_cut" && result.operationId === operationId &&
        result.writerGeneration === writerGeneration && result.policyRev === policyRev && result.dataPlaneEpoch === dataPlaneEpoch;
    },
    confirmCurrent: (expected) => confirmCurrentWalPolicy(client, expected, new AbortController().signal),
    reconcileGuard: (guard) => guardSync.releaseUncommitted(guard)
  };
}
