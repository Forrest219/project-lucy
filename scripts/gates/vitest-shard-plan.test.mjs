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

it("keeps the daily file set identical to the unmodified Vitest project", async () => {
  const { createRequire } = await import("node:module");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../../webui/", import.meta.url));
  const { createVitest } = await import(createRequire(root + "package.json").resolve("vitest/node"));
  const original = await createVitest("test", { root, watch: false, maxWorkers: 1 });
  try {
    const { relative } = await import("node:path");
    for (const filters of [[], uiFilters]) {
      const expected = (await original.globTestSpecifications(filters)).map(spec => relative(root, spec.moduleId));
      const plan = await planVitestShards(filters);
      assertVitestShardPlan({ files: expected, shards: plan.shards });
    }
  } finally {
    await original.close();
  }
});
