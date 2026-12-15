import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertVitestShardPlan, planVitestShards } from "./vitest-shard-plan.mjs";

describe("vitest shard plan", () => {
  it("rejects empty, missing, overlapping, incomplete or substituted shards", () => {
    const files = ["a", "b", "c"];
    for (const shards of [
      [files, []], [files], [["a", "b"], ["b", "c"]], [["a"], ["c"]], [["a", "b"], ["d"]]
    ]) assert.throws(() => assertVitestShardPlan({ files, shards }));
    assertVitestShardPlan({ files, shards: [["a", "b"], ["c"]] });
  });

  it("partitions the actual WebUI project with its installed Vitest sequencer", async () => {
    const plan = await planVitestShards();
    assertVitestShardPlan(plan);
    assert.deepEqual(plan.shards.flat().sort(), plan.files.sort());
  });
});
