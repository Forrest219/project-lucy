import type { DurableGuardState, GuardIdentity } from "../access-store/types.js";
import { stableJson } from "../config-digest.js";
import { IpcError, type IpcMethodHandler } from "../ipc/uds-provider.js";
import {
  awaitAffectedOldStreamsDrained, AWL_GUARD_SUMMARY_KEY, closeRequestsCoveredByGuard,
  fenceCommittedGuard, parseNarrowingGuardFromSummary
} from "../proxy/authorization-barrier.js";
import {
  activeNarrowingGuards, putNarrowingGuard, releaseNarrowingGuard,
  type NarrowingGuard
} from "./authorization-write-liveness.js";

export const ACCESS_GUARD_PROCESS = "accessGuard.process";
export const ACCESS_GUARD_INSTALL = "accessGuard.install";
export const ACCESS_GUARD_CUTOFF = "accessGuard.cutoff";
export const ACCESS_GUARD_RELEASE = "accessGuard.release";

type AccessGuardChannelOptions = {
  dataPlaneEpoch: string;
  /** Check the exact operation and generation against the authoritative carrier. */
  readDurableState: (identity: GuardIdentity) => Promise<DurableGuardState | null>;
  hasActivatedPolicy?: (policyRev: number) => boolean;
  /** Prove this process activated the recorded policy and cut the covered downstream streams. */
  canReleaseCommitted: (identity: GuardIdentity, policyRev: number) => boolean;
};

function isGuardIdentity(value: unknown): value is GuardIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const key = value as Partial<GuardIdentity>;
  return typeof key.operationId === "string" && key.operationId.length > 0 && key.operationId.length <= 256 &&
    typeof key.writerGeneration === "number" && Number.isSafeInteger(key.writerGeneration) && key.writerGeneration >= 0;
}

function parseAuditLocator(input: Record<string, unknown>): number | undefined {
  const id = input.legacyAuditId;
  if (id === undefined) return undefined;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return unavailable();
  return id;
}

function sameWrite(left: GuardIdentity, right: GuardIdentity): boolean {
  return left.operationId === right.operationId && left.writerGeneration === right.writerGeneration;
}

function unavailable(): never {
  throw new IpcError("ACCESS_GUARD_SYNC_UNAVAILABLE", "无法确认访问控制保护状态", { retryable: true });
}

function parseRequest(input: unknown, epoch: string): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return unavailable();
  const payload = input as Record<string, unknown>;
  if (payload.dataPlaneEpoch !== epoch) return unavailable();
  return payload;
}

/** Run install and release for one operation in arrival order within this process. */
export function createAccessGuardHandlers(options: AccessGuardChannelOptions): Readonly<Record<string, IpcMethodHandler>> {
  const { dataPlaneEpoch, readDurableState, canReleaseCommitted, hasActivatedPolicy } = options;
  if (typeof dataPlaneEpoch !== "string" || dataPlaneEpoch.length === 0 || dataPlaneEpoch.length > 256) {
    throw new Error("invalid_data_plane_epoch");
  }

  const pending = new Map<string, Promise<unknown>>();
  function serialize<T>(operationId: string, work: () => Promise<T>): Promise<T> {
    const previous = pending.get(operationId) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(work);
    pending.set(operationId, result);
    function clean() {
      if (pending.get(operationId) === result) pending.delete(operationId);
    }
    void result.then(clean, clean);
    return result;
  }

  return {
    [ACCESS_GUARD_PROCESS]: () => ({ dataPlaneEpoch }),
    [ACCESS_GUARD_INSTALL]: (input, { signal }) => {
      const payload = parseRequest(input, dataPlaneEpoch);
      const requested = parseNarrowingGuardFromSummary({ [AWL_GUARD_SUMMARY_KEY]: payload.guard });
      if (!isGuardIdentity(requested)) return unavailable();
      const identity = {
        operationId: requested.operationId, writerGeneration: requested.writerGeneration,
        legacyAuditId: parseAuditLocator(payload)
      };
      return serialize(requested.operationId, async () => {
        if (signal.aborted) return unavailable();
        const proven = await readDurableState(identity);
        if (signal.aborted || proven?.state !== "pending" ||
          stableJson(proven.guard) !== stableJson(requested)) return unavailable();
        const current = activeNarrowingGuards().find((guard) => guard.operationId === requested.operationId);
        if (current && stableJson(current) !== stableJson(proven.guard)) return unavailable();
        if (!current) putNarrowingGuard(proven.guard);
        closeRequestsCoveredByGuard(proven.guard);
        return {
          status: "installed",
          operationId: proven.guard.operationId, writerGeneration: proven.guard.writerGeneration, dataPlaneEpoch
        };
      });
    },
    [ACCESS_GUARD_RELEASE]: (input, { signal }) => {
      const payload = parseRequest(input, dataPlaneEpoch);
      if (!isGuardIdentity(payload)) return unavailable();
      const { operationId, writerGeneration } = payload;
      const identity = { operationId, writerGeneration, legacyAuditId: parseAuditLocator(payload) };
      return serialize(identity.operationId, async () => {
        if (signal.aborted) return unavailable();
        const proven = await readDurableState(identity);
        if (signal.aborted || (proven?.state !== "not_committed" && proven?.state !== "committed_and_drained") ||
          !isGuardIdentity(proven.identity) || !sameWrite(proven.identity, identity)) return unavailable();
        if (proven.state === "committed_and_drained" &&
          (!Number.isSafeInteger(proven.policyRev) || proven.policyRev < 0 || !canReleaseCommitted(identity, proven.policyRev))) {
          return unavailable();
        }
        const current = activeNarrowingGuards().find((guard) => guard.operationId === identity.operationId);
        if (current && current.writerGeneration === identity.writerGeneration && proven.state === "committed_and_drained") {
          fenceCommittedGuard(current);
        }
        if (current && !releaseNarrowingGuard(identity.operationId, identity.writerGeneration)) return unavailable();
        return { status: "released", operationId, writerGeneration, dataPlaneEpoch };
      });
    },
    [ACCESS_GUARD_CUTOFF]: (input, { signal }) => {
      const payload = parseRequest(input, dataPlaneEpoch);
      const policyRev = payload.policyRev;
      if (!isGuardIdentity(payload) || typeof policyRev !== "number" ||
          !Number.isSafeInteger(policyRev) || policyRev < 1) return unavailable();
      const { operationId, writerGeneration } = payload;
      const identity = { operationId, writerGeneration, legacyAuditId: parseAuditLocator(payload) };
      return serialize(operationId, async () => {
        if (signal.aborted || !hasActivatedPolicy?.(policyRev)) return unavailable();
        const proven = await readDurableState(identity);
        if (signal.aborted || proven?.state !== "committed_pending_cutoff" || proven.policyRev !== policyRev ||
            !sameWrite(proven.guard, identity)) return unavailable();
        const active = activeNarrowingGuards().find((guard) => guard.operationId === operationId);
        if (!active || stableJson(active) !== stableJson(proven.guard)) return unavailable();
        const cut = await awaitAffectedOldStreamsDrained(active);
        if (signal.aborted || !cut || !hasActivatedPolicy(policyRev)) return unavailable();
        return { status: "downstream_cut", ...identity, dataPlaneEpoch, policyRev };
      });
    }
  };
}
