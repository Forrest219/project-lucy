import { describe, expect, it } from "vitest";
import { BatchHandoffDenied, batchConsumption, coversBatch, hasPublishGrants, publishConnections } from "../semantic-batch-handoff.js";
import { type OpsGrant } from "../ops/ops-grants.js";

describe("semantic batch consumption authority", () => {
  const grant: OpsGrant = { tools: ["gov_semantic_publish"], asset_kinds: ["semantic", "publish"], connections: ["a"] };
  it("requires a whole grant per target, admits separate complete grants for separate connections", () => {
    const ids = publishConnections(["semantic-layer/a/one.yaml", "semantic-layer/b/_schema/main.yaml"]);
    expect(ids).toEqual(["a", "b"]);
    expect(hasPublishGrants([grant], ids)).toBe(false);
    expect(hasPublishGrants([grant, { ...grant, tools: ["lucy_ops_semantic_publish"], connections: ["b"] }], ids)).toBe(true);
    expect(hasPublishGrants([{ ...grant, asset_kinds: ["semantic"] }, { ...grant, asset_kinds: ["publish"] }], ["a"])).toBe(false);
    for (const change of [{ tools: ["lucy_ops_publish_status"] }, { connections: ["*"] },
      { instance_scope: "read_only" }, { connections: undefined }]) {
      expect(hasPublishGrants([{ ...grant, ...change }], ["a"])).toBe(false);
    }
  });
  it("does not stitch different basic duties or subjects into one bound delegation", () => {
    const duty = (grant_id: string, subject_account_uid: string, connection_ids: string[]) => ({
      grant_id, subject_account_uid, revision: 1, scope: { connection_ids, object_keys: ["batch:plan"] },
      capabilities: [batchConsumption]
    });
    const ids = ["a", "b"];
    const partial = [duty("one", "owner", ["a"]), duty("two", "owner", ["b"]), duty("three", "other", ids)];
    expect(coversBatch(partial, "owner", "batch:plan", ids)).toBe(false);
    expect(coversBatch(partial, "other", "batch:plan", ids)).toBe(true);
    expect(coversBatch(partial, "other", "batch:different", ids)).toBe(false);
  });
  it("rejects the entire set on unrelated, unknown or empty scope", () => {
    for (const path of ["wiki/a/text.md", "semantic-layer/../x.yaml", "semantic-layer/a/_exposure/foo.yaml",
      "semantic-layer/a/%2f.yaml", "semantic-layer/a/nested/name.yaml"]) {
      expect(() => publishConnections(["semantic-layer/a/one.yaml", path])).toThrow(BatchHandoffDenied);
    }
    expect(() => publishConnections([])).toThrow(BatchHandoffDenied);
  });
});
