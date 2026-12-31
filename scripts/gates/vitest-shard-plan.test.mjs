import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assertVitestShardPlan, planVitestShards, uiFilters } from "./vitest-shard-plan.mjs";

describe("vitest shard plan", () => {
  it("rejects empty, missing, overlapping, incomplete or substituted shards", () => {
    for (const tier of ["full", "runtime", "ui"]) {
      const files = tier === "ui" ? ["a", "b", "c"] : ["a", "b", "c", "d"];
      const groups = files.map(f => [f]);
      assertVitestShardPlan({ files, shards: groups }, tier);
      const rest = groups.slice(1);
      for (const shards of [rest, [[], ...rest], [["a", "b"], ...rest], [["x"], ...rest], [...groups, ["x"]]])
        assert.throws(() => assertVitestShardPlan({ files, shards }, tier));
      assert.throws(() => assertVitestShardPlan({ files: [...files, "x"], shards: groups }, tier));
    }
  });

  it("partitions the actual WebUI project with its installed Vitest sequencer", async () => {
    const plan = await planVitestShards();
    assert.equal(plan.shards.length, 4);
    assertVitestShardPlan(plan);
    assert.deepEqual(plan.shards.flat().sort(), plan.files.sort());
    const ui = await planVitestShards(uiFilters);
    assert.equal(ui.shards.length, 3);
    assertVitestShardPlan(ui, "ui");
    assert.deepEqual(ui.files.sort(), plan.files.filter(file => uiFilters.some(f => file.startsWith(f))));
    assert.ok(ui.files.length < plan.files.length);
  });
});

it("keeps the daily file set identical to the unmodified Vitest project", async () => {
  const { createRequire } = await import("node:module");
  const root = fileURLToPath(new URL("../../webui/", import.meta.url));
  const { createVitest } = await import(createRequire(root + "package.json").resolve("vitest/node"));
  const original = await createVitest("test", { root, watch: false, maxWorkers: 1 });
  try {
    const { relative } = await import("node:path");
    for (const filters of [[], uiFilters]) {
      const expected = (await original.globTestSpecifications(filters)).map(spec => relative(root, spec.moduleId));
      const plan = await planVitestShards(filters);
      assertVitestShardPlan({ files: expected, shards: plan.shards }, filters.length ? "ui" : "full");
    }
  } finally {
    await original.close();
  }
});

it("rejects a workflow matrix inconsistent with the selected tier", () => {
  const cli = fileURLToPath(new URL("./vitest-shard-plan.mjs", import.meta.url));
  for (const [tier, matrix] of [["full", "[1,2,3]"], ["runtime", "[1,2,3,3]"], ["ui", "[1,2,3,4]"]]) {
    const result = spawnSync(process.execPath, [cli, "--check"], {
      env: { ...process.env, CI_TIER: tier, CI_SHARDS: matrix }, encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Workflow matrix does not match Vitest plan/);
  }
});
