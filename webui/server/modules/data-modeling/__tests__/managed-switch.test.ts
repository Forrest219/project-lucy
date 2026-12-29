import { expect, it } from "vitest";
import { approvalRoles } from "../managed/switch";
const batch = {
  publisher_id: "svc",
  initiator_id: "owner",
  service_owners: ["operator"],
  row_policy_verified: true
};
it("requires independent review and explicit scoped roles", () => {
  for (const actor of ["svc", "owner", "operator", ""])
    expect(() => approvalRoles(batch, actor, ["reader"], ["reader"])).toThrow();
  for (const roles of [[], ["other"], ["reader", "reader"]])
    expect(() => approvalRoles(batch, "admin", roles, ["reader"])).toThrow();
  expect(approvalRoles(batch, "admin", ["reader"], ["reader"])).toEqual(["reader"]);
});

import Database from "better-sqlite3";
import { makeVerifyInput } from "./managed-fixtures";
import { executeGovStagingSubmit, InMemoryStagingStore } from "../staging";
import { ManagedSwitch } from "../managed/switch";
import { parseLatestAttempt } from "../managed/projection";
import { createStagingManagedBase, executeManagedBatchStatus } from "../managed-batch-wiring";

it("accepts the producer's verified state and rejects unrecognized states", () => {
  const attempt = { run_id: "u1", revision_id: "a", at: "2026-12-28T10:00:00Z", state: "verified" };
  expect(parseLatestAttempt(attempt)).toEqual(attempt);
  expect(parseLatestAttempt({ ...attempt, state: "ok" })).toBe("invalid");
});

it("keeps an interrupted product closed, revalidates after restart and discards stale reads", async () => {
  const db = new Database(":memory:");
  try {
    const store = new InMemoryStagingStore();
    const input = makeVerifyInput();
    const result = await executeGovStagingSubmit(
      { userId: "svc1", tokenLabel: "service", tokenHashPrefix: "local" },
      input.raw,
      {
        config: {
          modules: { data_modeling: { enabled: true, managed_batch_v1: { enabled: true } } }
        } as never,
        deps: {
          store,
          checkToolChannel: async () => ({ allowed: true }),
          recordConfigChange: async () => 1,
          managedBatch: { resolveSubmission: () => ({ kind: "managed", context: input }) }
        }
      }
    );
    if (!result.ok) throw Error("stage failed");
    const id = result.batchId;
    let offline = true;
    let allowed = true;
    let loaded = true;
    const runtime = {
      current: async () => loaded,
      evidence: async () => makeVerifyInput(),
      approval: async () => ({ roles: ["viewer"], config: "v1" }),
      prepare: async () => ({
        proxyGeneration: 1,
        executionGeneration: offline ? 0 : 1,
        authorizedRead: true,
        unauthorizedDenied: true
      }),
      access: async () => ({ roles: allowed ? ["viewer"] : [], version: "v1" })
    };
    const before = new ManagedSwitch(db, store, runtime);
    expect(await before.review(id, "reviewer")).toEqual({ generation: 0, roles: ["viewer"], previousRoles: [] });
    await expect(before.approve(id, "owner1", ["viewer"], 0)).rejects.toThrow();
    await expect(before.approve(id, "reviewer", ["viewer"], 0)).rejects.toThrow();
    const after = new ManagedSwitch(db, store, runtime);
    const read = () => after.read("o1", "sample", "member", async () => 7);
    await expect(read()).rejects.toThrow();
    offline = false;
    expect(await after.recover()).toEqual([]);
    expect(await read()).toBe(7);
    loaded = false;
    await expect(read()).rejects.toThrow();
    loaded = true;
    await expect(after.read("o1", "sample", "member", async () => {
      loaded = false;
      return 42;
    })).rejects.toThrow();
    loaded = true;
    await expect(after.approve(id, "reviewer", ["viewer"], 0)).rejects.toThrow();
    const status = await executeManagedBatchStatus(
      { idempotency_key: input.header, receipt_id: "r1" },
      { ...input, base: createStagingManagedBase(store) }
    );
    expect(status).toMatchObject({ ok: true, payload: { state: "active", generation: 1 } });
    await expect(
      after.read("o1", "sample", "member", async () => {
        allowed = false;
        return 8;
      })
    ).rejects.toThrow();
    expect(db.prepare("SELECT COUNT(*) n FROM managed_decisions").get()).toEqual({ n: 1 });
  } finally {
    db.close();
  }
});
