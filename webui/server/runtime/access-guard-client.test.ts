import { afterEach, describe, expect, it, vi } from "vitest";
import type { UdsIpcCallOptions, UdsIpcClient } from "../ipc/uds-provider.js";
import type { PolicyRevisionNotice } from "../access-store/policy-revisions.js";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "./authorization-write-liveness.js";
import { ACCESS_GUARD_CUTOFF, ACCESS_GUARD_PROCESS, ACCESS_GUARD_RELEASE } from "./access-guard-channel.js";
import {
  ACCESS_POLICY_ACTIVATE, ACCESS_POLICY_CONFIRM_CURRENT, ACCESS_POLICY_LEGACY_SWITCH,
  confirmCurrentWalPolicy, createAccessWriteGuardSync, createWalDataPlaneActivation, releaseSweptGuards
} from "./access-guard-client.js";

const dataPlaneEpoch = "proxy-generation";
const notice: PolicyRevisionNotice = {
  operationId: "op-activate", baseRev: 3, newRev: 4,
  changedRoleIds: ["role-a"], changedAgentIds: [],
  deps: { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables", rowPolicyTemplateRev: 0 },
  guardWatermark: 1
};
const activated = { status: "activated", operationId: notice.operationId, rev: notice.newRev, dataPlaneEpoch };

function activationPeer(reply: (payload: unknown, options?: UdsIpcCallOptions) => unknown) {
  const call = vi.fn(async (method: string, payload?: unknown, options?: UdsIpcCallOptions) => {
    if (method === ACCESS_GUARD_PROCESS) return { dataPlaneEpoch };
    if (method === ACCESS_POLICY_ACTIVATE) return reply(payload, options);
    throw new Error(`unexpected_method:${method}`);
  });
  return { client: { call: call as UdsIpcClient["call"] }, call };
}

afterEach(() => vi.useRealTimers());

/**
 * REQ-0171 T09 R2 — a same-epoch reply that lands only after the ABSOLUTE
 * monotonic deadline carries no authority: the timeout signal's callback may
 * still be queued behind a stalled event loop. These regressions freeze
 * `performance.now` (not the timer queue) so every matching envelope above
 * arrives "on time" for the timers but too late for the deadline.
 */
describe("IPC exchanges refuse replies that land after their absolute monotonic deadline", () => {
  function deadlinePeer(method: string, pastDeadline: number, envelope: unknown) {
    let tick = 1_000;
    const now = vi.spyOn(performance, "now").mockImplementation(() => tick);
    const call = vi.fn(async (requestMethod: string) => {
      if (requestMethod === ACCESS_GUARD_PROCESS) return { dataPlaneEpoch };
      if (requestMethod === method) {
        // 事件循环卡滞：回包到达时单调时钟已越过绝对截止，但 3s/2s/250ms 计时器尚未触发。
        tick = pastDeadline;
        return envelope;
      }
      throw new Error(`unexpected_method:${requestMethod}`);
    });
    return { now, client: { call: call as UdsIpcClient["call"] } };
  }

  it("activatePolicy refuses a matching envelope returning after its 3s deadline", async () => {
    const { now, client } = deadlinePeer(ACCESS_POLICY_ACTIVATE, 5_000, activated);
    try {
      await expect(createWalDataPlaneActivation(client).activatePolicy(notice)).resolves.toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  it("confirmCurrentWalPolicy refuses a matching envelope returning after its 3s deadline", async () => {
    const expected = { operationId: "op-confirm", rev: 7, version: "wal-7-digest" };
    const { now, client } = deadlinePeer(ACCESS_POLICY_CONFIRM_CURRENT, 5_000,
      { status: "active", ...expected, dataPlaneEpoch });
    try {
      await expect(confirmCurrentWalPolicy(client, expected, new AbortController().signal)).resolves.toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  it("confirmCutoff refuses a matching envelope returning after its 2s deadline", async () => {
    const guard: NarrowingGuard = { schemaVersion: GUARD_SCHEMA_VERSION, operationId: "op-cutoff", writerGeneration: 9,
      versionRef: "before", policyRef: "after", affected: [], effect: "revoke", revokedSubjects: ["alice"] };
    const { now, client } = deadlinePeer(ACCESS_GUARD_CUTOFF, 4_000,
      { status: "downstream_cut", operationId: guard.operationId, writerGeneration: guard.writerGeneration,
        policyRev: 12, dataPlaneEpoch });
    try {
      await expect(createWalDataPlaneActivation(client).confirmCutoff(guard, 12)).resolves.toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  it("releaseUncommitted throws when the matching release lands after the 250ms deadline", async () => {
    const guard: NarrowingGuard = { schemaVersion: GUARD_SCHEMA_VERSION, operationId: "op-release", writerGeneration: 4,
      versionRef: "before", policyRef: "after", affected: [], effect: "revoke", revokedSubjects: ["alice"] };
    const { now, client } = deadlinePeer(ACCESS_GUARD_RELEASE, 2_000,
      { status: "released", operationId: guard.operationId, writerGeneration: guard.writerGeneration, dataPlaneEpoch });
    try {
      await expect(createAccessWriteGuardSync(client).releaseUncommitted(guard))
        .rejects.toThrow("access_guard_release_unconfirmed");
    } finally {
      now.mockRestore();
    }
  });
});

describe("createWalDataPlaneActivation.activatePolicy", () => {
  it("accepts only the exact activated envelope from the same data plane generation", async () => {
    const { client, call } = activationPeer(() => activated);
    await expect(createWalDataPlaneActivation(client).activatePolicy(notice)).resolves.toBe(true);
    expect(call).toHaveBeenLastCalledWith(
      ACCESS_POLICY_ACTIVATE, { dataPlaneEpoch, notice }, expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("refuses an envelope from a retired data plane generation or one without an epoch", async () => {
    const { status, operationId, rev } = activated;
    for (const reply of [{ ...activated, dataPlaneEpoch: "retired-proxy" }, { status, operationId, rev }]) {
      const { client } = activationPeer(() => reply);
      await expect(createWalDataPlaneActivation(client).activatePolicy(notice)).resolves.toBe(false);
    }
  });

  it("refuses an envelope pinned to another operation, revision or a non-activated status", async () => {
    for (const reply of [
      { ...activated, operationId: "other-operation" },
      { ...activated, rev: notice.newRev - 1 },
      { status: "unavailable", currentRev: notice.newRev, dataPlaneEpoch }
    ]) {
      const { client } = activationPeer(() => reply);
      await expect(createWalDataPlaneActivation(client).activatePolicy(notice)).resolves.toBe(false);
    }
  });

  it("ignores an exact envelope that lands only after the activation deadline aborts", async () => {
    vi.useFakeTimers();
    let signalSeen: AbortSignal | undefined;
    const { client } = activationPeer((_payload, options) => new Promise((resolve) => {
      signalSeen = options?.signal;
      options?.signal?.addEventListener("abort", () => resolve(activated));
    }));
    const result = createWalDataPlaneActivation(client).activatePolicy(notice);
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(result).resolves.toBe(false);
    expect(signalSeen?.aborted).toBe(true);
  });
});

describe("createWalDataPlaneActivation.confirmCurrent", () => {
  const expected = { operationId: "op-confirm", rev: 7, version: "wal-7-digest" };

  function confirmPeer(reply: unknown) {
    const call = vi.fn(async (method: string) => {
      if (method === ACCESS_GUARD_PROCESS) return { dataPlaneEpoch };
      if (method === ACCESS_POLICY_CONFIRM_CURRENT) return reply;
      throw new Error(`unexpected_method:${method}`);
    });
    return { client: { call: call as UdsIpcClient["call"] }, call };
  }

  it("accepts only the exact current envelope of the same data plane generation", async () => {
    const { client, call } = confirmPeer({ status: "active", ...expected, dataPlaneEpoch });
    await expect(createWalDataPlaneActivation(client).confirmCurrent?.(expected)).resolves.toBe(true);
    expect(call).toHaveBeenLastCalledWith(
      ACCESS_POLICY_CONFIRM_CURRENT, { ...expected, dataPlaneEpoch }, expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    for (const reply of [
      { status: "active", ...expected, dataPlaneEpoch: "retired-proxy" },
      { status: "active", ...expected, rev: expected.rev - 1, dataPlaneEpoch },
      { status: "active", ...expected, operationId: "other-operation", dataPlaneEpoch },
      { status: "inactive", ...expected, dataPlaneEpoch }
    ]) {
      await expect(createWalDataPlaneActivation(confirmPeer(reply).client).confirmCurrent?.(expected)).resolves.toBe(false);
    }
  });
});

describe("createAccessWriteGuardSync.confirmCommittedPolicy (N-01)", () => {
  const expected = { expectedVersion: "yaml-v1", expectedDigest: "digest-v1", operationId: "op-legacy", legacyAuditId: 42 };

  function switchPeer(reply: unknown) {
    const call = vi.fn(async (method: string) => {
      if (method === ACCESS_GUARD_PROCESS) return { dataPlaneEpoch };
      if (method === ACCESS_POLICY_LEGACY_SWITCH) return reply;
      throw new Error(`unexpected_method:${method}`);
    });
    return { client: { call: call as UdsIpcClient["call"] }, call };
  }

  it("accepts only an exact activated envelope for the expected digest/version", async () => {
    const { client, call } = switchPeer({
      status: "activated", version: expected.expectedVersion, digest: expected.expectedDigest,
      policyRev: 3, dataPlaneEpoch
    });
    await expect(createAccessWriteGuardSync(client).confirmCommittedPolicy(expected))
      .resolves.toEqual({ runtimeAck: true, policyRev: 3 });
    expect(call).toHaveBeenLastCalledWith(
      ACCESS_POLICY_LEGACY_SWITCH,
      { dataPlaneEpoch, ...expected },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("refuses mismatched digest, version, epoch or a non-activated status", async () => {
    for (const reply of [
      { status: "activated", version: expected.expectedVersion, digest: "other", policyRev: 1, dataPlaneEpoch },
      { status: "activated", version: "other", digest: expected.expectedDigest, policyRev: 1, dataPlaneEpoch },
      { status: "activated", version: expected.expectedVersion, digest: expected.expectedDigest, policyRev: 1, dataPlaneEpoch: "retired" },
      { status: "unavailable", version: expected.expectedVersion, digest: expected.expectedDigest, policyRev: 1, dataPlaneEpoch }
    ]) {
      await expect(createAccessWriteGuardSync(switchPeer(reply).client).confirmCommittedPolicy(expected))
        .resolves.toEqual({ runtimeAck: false });
    }
  });
});

describe("releaseSweptGuards — REQ-0171 D171-02", () => {
  const swept = [{ operationId: "op-swept", writerGeneration: 1 }];

  it("retries a refused release until the data plane confirms it", async () => {
    const releaseUncommitted = vi.fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce(undefined);
    await expect(releaseSweptGuards({ releaseUncommitted }, swept, { intervalMs: 0 })).resolves.toBe(1);
    expect(releaseUncommitted).toHaveBeenCalledTimes(3);
    expect(releaseUncommitted).toHaveBeenCalledWith(swept[0]);
  });

  it("stops after the bounded attempts and reports nothing confirmed", async () => {
    const releaseUncommitted = vi.fn().mockRejectedValue(new Error("unavailable"));
    const onReleased = vi.fn();
    await expect(releaseSweptGuards({ releaseUncommitted }, swept, { attempts: 3, intervalMs: 0, onReleased }))
      .resolves.toBe(0);
    expect(releaseUncommitted).toHaveBeenCalledTimes(3);
    expect(onReleased).not.toHaveBeenCalled();
  });

  it("reports each confirmed release once, and a failed marker leaves the guard unconfirmed", async () => {
    const guards = [{ operationId: "op-a", writerGeneration: 1 }, { operationId: "op-b", writerGeneration: 2 }];
    const releaseUncommitted = vi.fn().mockResolvedValue(undefined);
    const onReleased = vi.fn((guard: { operationId: string }) => {
      if (guard.operationId === "op-b") throw new Error("authority closed");
    });
    await expect(releaseSweptGuards({ releaseUncommitted }, guards, { intervalMs: 0, onReleased })).resolves.toBe(1);
    expect(onReleased.mock.calls).toEqual([[guards[0]], [guards[1]]]);
    expect(releaseUncommitted).toHaveBeenCalledTimes(2);
  });
});
