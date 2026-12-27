import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  evaluateSourcePublishAuthority,
  invalidateSourcePendingCache,
  readSourcePendingFlagCached
} from "../publish-authority-source.js";
import type { PublishAuthorityVerdict } from "../publish-authority.js";
import type { PublishPendingSnapshot } from "../publish-workbench-state.js";

function makeSnapshot(changes: PublishPendingSnapshot["changes"] = []): PublishPendingSnapshot {
  return {
    pendingDigest: "sha256:global-digest-123",
    baselineState: "ready",
    baselineGeneration: 12,
    currentFiles: [],
    changes,
    unresolved: [],
    complete: true
  };
}

describe("REQ-0212 publish-authority-source", () => {
  beforeEach(() => {
    invalidateSourcePendingCache();
  });

  const provenVerdict = { state: "proven", generation: 12 } as unknown as PublishAuthorityVerdict;

  it("returns no_pending_change when authority is proven and no pending changes exist", async () => {
    const res = await evaluateSourcePublishAuthority(
      "/tmp/proj",
      { connectionId: "sqlite-demo", sourceName: "orders" },
      {
        readAuthority: async () => provenVerdict,
        readPending: async () => makeSnapshot([])
      }
    );
    expect(res.state).toBe("proven");
    expect(res.detailStatus).toBe("no_pending_change");
    expect(res.detailBlocked).toBe(false);
    expect(res.servingPreviousRelease).toBe(false);
    expect(res.action).toBe("none");
  });

  it("marks servingPreviousRelease=true and detailBlocked=false when proven release still serves despite pending source edits", async () => {
    const res = await evaluateSourcePublishAuthority(
      "/tmp/proj",
      { connectionId: "sqlite-demo", sourceName: "orders" },
      {
        readAuthority: async () => provenVerdict,
        readPending: async () =>
          makeSnapshot([
            {
              logicalPath: "semantic-layer/sqlite-demo/orders.yaml",
              changeType: "modified",
              kind: "semantic_overlay",
              currentDigest: "a",
              baselineDigest: "b",
              firstVerification: false
            }
          ])
      }
    );
    expect(res.detailStatus).toBe("index_not_synced");
    expect(res.servingPreviousRelease).toBe(true);
    expect(res.detailBlocked).toBe(false);
    expect(res.action).toBe("run_sync_index");
    expect(res.globalPendingDigest).toBe("sha256:global-digest-123");
    expect(res.sourcePendingDigest).toMatch(/^sha256:/);
    expect(res.affectedSources).toEqual(["sqlite-demo/orders"]);
  });

  it("suppresses run_sync_index action when recovery_open (recovery_pending)", async () => {
    const verdict: PublishAuthorityVerdict = {
      state: "unavailable",
      reason: "recovery_open"
    };
    const res = await evaluateSourcePublishAuthority(
      "/tmp/proj",
      { connectionId: "sqlite-demo", sourceName: "orders" },
      {
        readAuthority: async () => verdict,
        readPending: async () => makeSnapshot([])
      }
    );
    expect(res.detailStatus).toBe("recovery_pending");
    expect(res.detailBlocked).toBe(true);
    expect(res.action).toBe("resolve_recovery");
    expect(res.action).not.toBe("run_sync_index");
  });

  it("maps execution_view_unconfirmed and serving_generation_mismatch accurately", async () => {
    const unconfirmed = await evaluateSourcePublishAuthority(
      "/tmp/proj",
      {},
      {
        readAuthority: async () => ({ state: "unavailable", reason: "execution_view_unconfirmed" }),
        readPending: async () => makeSnapshot([])
      }
    );
    expect(unconfirmed.detailStatus).toBe("execution_unconfirmed");
    expect(unconfirmed.detailBlocked).toBe(true);

    const mismatch = await evaluateSourcePublishAuthority(
      "/tmp/proj",
      {},
      {
        readAuthority: async () => ({ state: "unavailable", reason: "serving_generation_mismatch", observedGeneration: 11 }),
        readPending: async () => makeSnapshot([])
      }
    );
    expect(mismatch.detailStatus).toBe("generation_mismatch");
    expect(mismatch.observedGeneration).toBe(11);
  });

  it("caches source pending flag per generationKey and fails closed (returns null) on read error", async () => {
    const readSnapshot = vi.fn(async () =>
      makeSnapshot([
        {
          logicalPath: "semantic-layer/hive-prod/fct_orders.yaml",
          changeType: "added",
          kind: "semantic_overlay",
          currentDigest: "a",
          baselineDigest: null,
          firstVerification: true
        }
      ])
    );
    let now = 1000;
    const first = await readSourcePendingFlagCached(
      "/tmp/proj",
      "proof_not_proven:baseline_missing",
      "hive-prod",
      "fct_orders",
      { clock: () => now, readSnapshot }
    );
    const second = await readSourcePendingFlagCached(
      "/tmp/proj",
      "proof_not_proven:baseline_missing",
      "hive-prod",
      "other_table",
      { clock: () => now + 500, readSnapshot }
    );
    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(readSnapshot).toHaveBeenCalledTimes(1);

    const failed = await readSourcePendingFlagCached(
      "/tmp/proj",
      "proof_not_proven:other_key",
      "hive-prod",
      "fct_orders",
      {
        clock: () => now,
        readSnapshot: async () => {
          throw new Error("disk error");
        }
      }
    );
    expect(failed).toBeNull();
  });
});
