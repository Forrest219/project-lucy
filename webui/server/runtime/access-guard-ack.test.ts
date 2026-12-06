import { afterEach, describe, expect, it, vi } from "vitest";
import { IpcError, type UdsIpcCallOptions, type UdsIpcClient } from "../ipc/uds-provider.js";
import { awaitDataPlaneGuardActive } from "./access-guard-ack.js";
import { ACCESS_GUARD_INSTALL, narrowingGuardDigest } from "./access-guard-channel.js";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "./authorization-write-liveness.js";

const guard: NarrowingGuard = {
  schemaVersion: GUARD_SCHEMA_VERSION, operationId: "write-1", writerGeneration: 4,
  versionRef: "before", policyRef: "after", effect: "revoke", affected: [], revokedSubjects: ["fixture"]
};
const dataPlaneEpoch = "proxy-generation";
const installed = { status: "installed", operationId: guard.operationId, writerGeneration: guard.writerGeneration, dataPlaneEpoch };

function fakeClient(reply: (method: string, payload?: unknown, options?: UdsIpcCallOptions) => Promise<unknown>) {
  const call = vi.fn(reply);
  return { client: { call: call as UdsIpcClient["call"] }, call };
}

afterEach(() => vi.useRealTimers());

describe("awaitDataPlaneGuardActive", () => {
  it("only accepts an exact, explicit active reply", async () => {
    for (const mode of ["installed", "safe_closed"] as const) {
      const { client, call } = fakeClient(async () => ({ ...installed, status: mode }));
      await expect(awaitDataPlaneGuardActive({ client, guard, dataPlaneEpoch })).resolves.toEqual({ status: "active", mode });
      expect(call).toHaveBeenCalledExactlyOnceWith(
        ACCESS_GUARD_INSTALL,
        { guardRef: { operationId: guard.operationId, writerGeneration: guard.writerGeneration },
          guardDigest: narrowingGuardDigest(guard), dataPlaneEpoch },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    }
    const { client, call } = fakeClient(async () => installed);
    await awaitDataPlaneGuardActive({ client, guard, dataPlaneEpoch, legacyAuditId: 42 });
    expect(call.mock.calls[0]?.[1]).toMatchObject({ legacyAuditId: 42 });
    expect(call.mock.calls[0]?.[1]).not.toHaveProperty("guard");
    for (const invalid of [
      { ...installed, operationId: "wrong-operation" },
      { ...installed, writerGeneration: guard.writerGeneration + 1 },
      { ...installed, dataPlaneEpoch: "retired-proxy" },
      { ...installed, status: "request_received" }
    ]) {
      const { client } = fakeClient(async () => invalid);
      await expect(awaitDataPlaneGuardActive({ client, guard, dataPlaneEpoch })).resolves.toEqual({ status: "unavailable" });
    }
  });

  it("cancels a hung call and ignores a positive response after the same 3-second budget", async () => {
    vi.useFakeTimers();
    let elapsed = 0;
    let lateReply!: () => void;
    const { client, call } = fakeClient(async () => new Promise((resolve) => {
      lateReply = () => resolve(installed);
    }));
    const result = awaitDataPlaneGuardActive({ client, guard, dataPlaneEpoch, now: () => elapsed, budgetMs: 90_000 });
    expect(call.mock.calls[0][2]?.timeoutMs).toBe(3_000);
    const signal = call.mock.calls[0][2]?.signal;
    elapsed = 3_000;
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(result).resolves.toEqual({ status: "unknown" });
    expect(signal?.aborted).toBe(true);
    lateReply();
    await expect(result).resolves.toEqual({ status: "unknown" });
  });

  it("uses one monotonic deadline across retries and fences a late positive reply before the timer runs", async () => {
    let elapsed = 0;
    const { client, call } = fakeClient(async (_method, _payload, options) => {
      if (options?.timeoutMs === 3_000) {
        elapsed = 2_000;
        throw new IpcError("UNAVAILABLE", "fixture", { retryable: true });
      }
      expect(options?.timeoutMs).toBe(1_000);
      elapsed = 3_000;
      return installed;
    });
    await expect(awaitDataPlaneGuardActive({ client, guard, dataPlaneEpoch, now: () => elapsed })).resolves.toEqual({
      status: "unknown"
    });
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[0][2]?.signal).toBe(call.mock.calls[1][2]?.signal);
    expect(call.mock.calls[1][2]?.signal?.aborted).toBe(true);
  });

  it("distinguishes a verified peer refusal from an uncertain transport failure", async () => {
    const refusal = fakeClient(async () => { throw new IpcError("ACCESS_GUARD_SYNC_UNAVAILABLE", "fixture"); });
    await expect(awaitDataPlaneGuardActive({ client: refusal.client, guard, dataPlaneEpoch }))
      .resolves.toEqual({ status: "unavailable" });
    const uncertain = fakeClient(async () => { throw new Error("closed"); });
    await expect(awaitDataPlaneGuardActive({ client: uncertain.client, guard, dataPlaneEpoch }))
      .resolves.toEqual({ status: "unknown" });
  });
});
