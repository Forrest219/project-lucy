#!/usr/bin/env node
// Consult Vitest's installed sequencer and project config. "list --filesOnly"
// alone ignores --shard, so it cannot prove each partition (REQ-0274).
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REPO_ROOT, parseArgv } from "../e2e/lib/common.mjs";

const count = 3;

export function assertVitestShardPlan({ files, shards }) {
  if (shards.length !== count || shards.some(s => !s.length)) throw new Error("missing or empty shard");
  const remaining = new Set(files);
  if (remaining.size !== files.length) throw new Error("duplicate test specification");
  for (const file of shards.flat()) {
    if (!remaining.delete(file)) throw new Error("duplicate or unexpected test file: " + file);
  }
  if (remaining.size) throw new Error("unassigned tests: " + [...remaining].join(", "));
}

export const uiFilters = ["src/", "server/__tests__/acl-capability.test.ts", "server/__tests__/api-version-route.test.ts"];

export async function planVitestShards(filters = []) {
  const root = path.join(REPO_ROOT, "webui");
  const { createVitest } = await import(createRequire(path.join(root, "package.json")).resolve("vitest/node"));
  const ctx = await createVitest("test", { root, config: path.join(root, "vitest.ci.config.ts"), watch: false, maxWorkers: 1 });
  try {
    const specs = await ctx.globTestSpecifications(filters);
    const paths = items => items.map(spec => path.relative(root, spec.moduleId));
    if (filters.length) {
      const files = paths(specs);
      for (const filter of filters) {
        if (!files.some(file => file.startsWith(filter))) throw new Error("Missing UI test group: " + filter);
      }
    }
    const shards = [];
    for (let index = 1; index <= count; index++) {
      const config = { ...ctx.config, shard: { index, count } };
      const sequencer = new config.sequence.sequencer({ config });
      const assigned = paths(await sequencer.shard([...specs]));
      const reversed = paths(await sequencer.shard([...specs].reverse()));
      if (JSON.stringify(assigned) !== JSON.stringify(reversed)) throw new Error("Non-deterministic shard");
      shards.push(assigned);
    }
    return { files: paths(specs), shards };
  } finally {
    await ctx.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length === 3 && process.argv[2] === "--ui-filters") {
    console.log(uiFilters.join(" "));
    process.exit(0);
  }
  const args = parseArgv(process.argv.slice(2), { check: "boolean", shards: "value" });
  if (args.shards !== String(count) || !args.check) throw new Error("expected --check --shards 3");
  const plan = await planVitestShards(process.env.CI_TIER === "ui" ? uiFilters : []);
  assertVitestShardPlan(plan);
  console.log("Vitest test files:", plan.files.length, "shards:", plan.shards.map(s => s.length));
}
