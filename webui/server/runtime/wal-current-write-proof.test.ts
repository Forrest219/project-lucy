import { describe, expect, it, vi } from "vitest";
import type { AccessDataPlaneReader } from "../access-store/types.js";
import type { UdsIpcClient } from "../ipc/uds-provider.js";
import { ACCESS_GUARD_PROCESS } from "./access-guard-channel.js";
import { ACCESS_POLICY_CONFIRM_CURRENT, confirmCurrentWalPolicy } from "./access-guard-client.js";
import { createCurrentWalWriteProof } from "./wal-current-write-proof.js";

const request = { operationId: "fixture-op", policyRev: 4, version: "wal-4-valid" };
const epoch = "fixture-proxy";

function fixture(options?: { runtimeAck?: boolean; changeDuringIpc?: boolean }) {
  let version = request.version;
  const read = vi.fn(async () => ({
    status: "ok",
    snapshot: {
      version,
      policyRev: request.policyRev,
      policyRevision: { operationId: request.operationId },
      recovery: { required: false },
      guards: []
    }
  })) as unknown as AccessDataPlaneReader["loadColdProof"];
  const call = vi.fn(async (method: string) => {
    if (method === ACCESS_GUARD_PROCESS) return { dataPlaneEpoch: epoch };
    if (method !== ACCESS_POLICY_CONFIRM_CURRENT) throw new Error("unexpected_method");
    if (options?.changeDuringIpc) version = "wal-5-current";
    return {
      status: "active", dataPlaneEpoch: epoch, operationId: request.operationId,
      rev: request.policyRev, version: request.version
    };
  });
  const authorize = createCurrentWalWriteProof({
    reader: { loadColdProof: read },
    receipts: {
      lookupOperationReceipt: () => ({
        kind: "committed", claimActor: "account:fixture",
        operationId: request.operationId, policyRev: request.policyRev, runtimeAck: options?.runtimeAck ?? true
      })
    },
    confirmCurrent: (expected) => confirmCurrentWalPolicy(
      { call: call as UdsIpcClient["call"] }, expected, new AbortController().signal
    )
  });
  return { authorize, call };
}

describe("current WAL data-plane proof for Ops writes", () => {
  it("requires the independently active exact revision and confirmed durable receipt", async () => {
    const { authorize, call } = fixture();
    expect(await authorize(request)).toBe(true);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("refuses an unacknowledged or superseded generation", async () => {
    const pending = fixture({ runtimeAck: false });
    expect(await pending.authorize(request)).toBe(false);
    expect(pending.call).not.toHaveBeenCalled();
    const superseded = fixture({ changeDuringIpc: true });
    expect(await superseded.authorize(request)).toBe(false);
  });
});
