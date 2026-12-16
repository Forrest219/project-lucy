import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertVitestShardPlan, planVitestShards, uiFilters } from "./vitest-shard-plan.mjs";

describe("vitest shard plan", () => {
  it("rejects empty, missing, overlapping, incomplete or substituted shards", () => {
    const files = ["a", "b", "c"];
    for (const shards of [
      [files, [], []], [["a"], ["b", "c"]], [["a"], ["a", "b"], ["c"]], [["a"], ["b"], ["d"]]
    ]) assert.throws(() => assertVitestShardPlan({ files, shards }));
    assert.throws(() => assertVitestShardPlan({ files: [...files, "d"], shards: [["a"], ["b"], ["c"]] }));
    assertVitestShardPlan({ files, shards: [["a"], ["b"], ["c"]] });
  });

  it("partitions the actual WebUI project with its installed Vitest sequencer", async () => {
    const plan = await planVitestShards();
    assertVitestShardPlan(plan);
    assert.deepEqual(plan.shards.flat().sort(), plan.files.sort());
    const ui = await planVitestShards(uiFilters);
    assertVitestShardPlan(ui);
    assert.deepEqual(ui.files.sort(), plan.files.filter(file => uiFilters.some(f => file.startsWith(f))));
    assert.ok(ui.files.length < plan.files.length);
  });
});
