import type { UdsIpcClient } from "../ipc/uds-provider.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { ACCESS_GUARD_CUTOFF, ACCESS_GUARD_PROCESS, ACCESS_GUARD_RELEASE } from "./access-guard-channel.js";
import { awaitDataPlaneGuardActive } from "./access-guard-ack.js";
import type { NarrowingGuard } from "./authorization-write-liveness.js";

export const ACCESS_POLICY_ACTIVATE = "policyRevision.activate";
export const ACCESS_POLICY_CONFIRM_CURRENT = "policyRevision.confirmCurrent";
/** Legacy YAML authority: activate by digest/version when cold snapshots lack policyRevision. */
export const ACCESS_POLICY_LEGACY_SWITCH = "policyLegacy.switch";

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

async function requestWithEpoch<T>(
  client: Pick<UdsIpcClient, "call">,
  method: string,
  payload: Record<string, unknown>,
  budgetMs: number
): Promise<{ dataPlaneEpoch: string; deadline: number; signal: AbortSignal; result: T }> {
  const deadline = performance.now() + budgetMs;
  const signal = AbortSignal.timeout(budgetMs);
  const dataPlaneEpoch = await readEpoch(client, budgetMs, signal);
  const timeoutMs = Math.floor(deadline - performance.now());
  if (timeoutMs <= 0) throw new Error("access_guard_deadline");
  return {
    dataPlaneEpoch,
    deadline,
    signal,
    result: await client.call<T>(method, { dataPlaneEpoch, ...payload }, { timeoutMs, signal })
  };
}

/** The release exchange needs only the identity of the guard, never its scope. */
export type GuardRef = Pick<NarrowingGuard, "operationId" | "writerGeneration">;

async function releaseGuardViaProxy(
  client: Pick<UdsIpcClient, "call">,
  guard: GuardRef,
  legacyAuditId?: number
): Promise<void> {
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
    async releaseUncommitted(guard: GuardRef, legacyAuditId?: number) {
      await releaseGuardViaProxy(client, guard, legacyAuditId);
    },
    async confirmCommittedPolicy(input: {
      expectedVersion: string;
      expectedDigest: string;
      operationId?: string;
      legacyAuditId?: number;
    }): Promise<{ runtimeAck: boolean; policyRev?: number }> {
      try {
        const { dataPlaneEpoch, deadline, signal, result } = await requestWithEpoch<{
          status?: unknown; version?: unknown; digest?: unknown; policyRev?: unknown; dataPlaneEpoch?: unknown;
        }>(client, ACCESS_POLICY_LEGACY_SWITCH, {
          expectedVersion: input.expectedVersion,
          expectedDigest: input.expectedDigest,
          operationId: input.operationId,
          legacyAuditId: input.legacyAuditId
        }, 3_000);
        const policyRev = result?.policyRev;
        const ok = !signal.aborted && beforeDeadline(deadline) && result?.status === "activated" &&
          result.dataPlaneEpoch === dataPlaneEpoch &&
          result.version === input.expectedVersion &&
          result.digest === input.expectedDigest &&
          typeof policyRev === "number" && Number.isSafeInteger(policyRev) && policyRev >= 1;
        return ok ? { runtimeAck: true, policyRev } : { runtimeAck: false };
      } catch {
        return { runtimeAck: false };
      }
    },
    async confirmCutoff(guard: NarrowingGuard, legacyAuditId: number, policyRev: number): Promise<boolean> {
      try {
        const { operationId, writerGeneration } = guard;
        const { result, dataPlaneEpoch, deadline, signal } = await requestWithEpoch<{
          status?: unknown; operationId?: unknown; writerGeneration?: unknown; dataPlaneEpoch?: unknown; policyRev?: unknown;
        }>(client, ACCESS_GUARD_CUTOFF, { operationId, writerGeneration, policyRev, legacyAuditId }, 2_000);
        return !signal.aborted && beforeDeadline(deadline) && result?.status === "downstream_cut" &&
          result.operationId === operationId && result.writerGeneration === writerGeneration &&
          result.policyRev === policyRev && result.dataPlaneEpoch === dataPlaneEpoch;
      } catch {
        return false;
      }
    },
    async releaseCommitted(guard: NarrowingGuard, legacyAuditId?: number): Promise<void> {
      await releaseGuardViaProxy(client, guard, legacyAuditId);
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

/**
 * REQ-0171 D171-02: release, in the data plane, the guards a writer start proved
 * not committed. Each guard is retried until the data plane confirms it. The
 * `not_committed` release is idempotent, so retries and a proxy that never held
 * the guard are both safe. Never throws; returns how many were confirmed.
 * `onReleased` runs once per confirmed guard; a throwing callback does not
 * count that guard as confirmed.
 */
export async function releaseSweptGuards(
  sync: { releaseUncommitted(guard: GuardRef): Promise<void> },
  guards: readonly GuardRef[],
  options: { attempts?: number; intervalMs?: number; onReleased?: (guard: GuardRef) => void } = {}
): Promise<number> {
  const attempts = options.attempts ?? 60;
  const intervalMs = options.intervalMs ?? 1_000;
  let confirmed = 0;
  for (const guard of guards) {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        await sync.releaseUncommitted(guard);
      } catch {
        if (attempt < attempts) await new Promise<void>((resolve) => setTimeout(resolve, intervalMs).unref());
        continue;
      }
      try {
        options.onReleased?.(guard);
        confirmed += 1;
      } catch {
        // The data plane let go, but the durable marker did not land: the next
        // writer start re-sends this idempotent release.
      }
      break;
    }
  }
  return confirmed;
}

export function createWalDataPlaneActivation(client: Pick<UdsIpcClient, "call">): WalDataPlaneActivation {
  const guardSync = createAccessWriteGuardSync(client);
  return {
    installGuard: (guard) => guardSync.activate(guard),
    async activatePolicy(notice) {
      try {
        const { dataPlaneEpoch, deadline, signal, result } = await requestWithEpoch<{
          status?: unknown; operationId?: unknown; rev?: unknown; dataPlaneEpoch?: unknown;
        }>(client, ACCESS_POLICY_ACTIVATE, { notice }, 3_000);
        return !signal.aborted && beforeDeadline(deadline) && result?.status === "activated" && result.dataPlaneEpoch === dataPlaneEpoch &&
          result.operationId === notice.operationId && result.rev === notice.newRev;
      } catch {
        return false;
      }
    },
    async confirmCutoff({ operationId, writerGeneration }, policyRev) {
      try {
        const { result, dataPlaneEpoch, deadline, signal } = await requestWithEpoch<{
          status?: unknown; operationId?: unknown; writerGeneration?: unknown; dataPlaneEpoch?: unknown; policyRev?: unknown;
        }>(client, ACCESS_GUARD_CUTOFF, { operationId, writerGeneration, policyRev }, 2_000);
        return !signal.aborted && beforeDeadline(deadline) && result?.status === "downstream_cut" && result.operationId === operationId &&
          result.writerGeneration === writerGeneration && result.policyRev === policyRev && result.dataPlaneEpoch === dataPlaneEpoch;
      } catch {
        return false;
      }
    },
    confirmCurrent: (expected) => confirmCurrentWalPolicy(client, expected, new AbortController().signal),
    reconcileGuard: (guard) => guardSync.releaseUncommitted(guard)
  };
}
