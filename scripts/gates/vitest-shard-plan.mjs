#!/usr/bin/env node
// Consult Vitest's installed sequencer and project config. "list --filesOnly"
// alone ignores --shard, so it cannot prove either partition (REQ-0274).
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REPO_ROOT, parseArgv } from "../e2e/lib/common.mjs";

export function assertVitestShardPlan({ files, shards }, count = 2) {
  if (shards.length !== count || shards.some(s => !s.length)) throw new Error("missing or empty shard");
  const remaining = new Set(files);
  if (remaining.size !== files.length) throw new Error("duplicate test specification");
  for (const file of shards.flat()) {
    if (!remaining.delete(file)) throw new Error("duplicate or unexpected test file: " + file);
  }
  if (remaining.size) throw new Error("unassigned tests: " + [...remaining].join(", "));
}

export async function planVitestShards() {
  const root = path.join(REPO_ROOT, "webui");
  const { createVitest } = await import(createRequire(path.join(root, "package.json")).resolve("vitest/node"));
  const ctx = await createVitest("test", { root, watch: false, maxWorkers: 1 });
  try {
    const specs = await ctx.globTestSpecifications();
    const paths = items => items.map(spec => path.relative(root, spec.moduleId));
    const shards = [];
    for (const index of [1, 2]) {
      const config = { ...ctx.config, shard: { index, count: 2 } };
      const sequencer = new config.sequence.sequencer({ config });
      shards.push(paths(await sequencer.shard([...specs])));
    }
    return { files: paths(specs), shards };
  } finally {
    await ctx.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgv(process.argv.slice(2), { check: "boolean", shards: "value" });
  if (args.shards !== "2" || !args.check) throw new Error("expected --check --shards 2");
  const plan = await planVitestShards();
  assertVitestShardPlan(plan);
  console.log("Vitest test files:", plan.files.length, "shards:", plan.shards.map(s => s.length));
}
