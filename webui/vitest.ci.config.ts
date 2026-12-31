// Daily CI only. Keep Vitest's normal within-shard ordering and worker isolation.
import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";
import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";
import weights from "./vitest.ci.weights.json";

const durations = new Map(Object.entries(weights));

class BalancedSequencer extends BaseSequencer {
  async shard(files: TestSpecification[]) {
    const { root, shard } = this.ctx.config;
    if (!shard || ![3, 4].includes(shard.count) || !Number.isInteger(shard.index) || shard.index < 1 || shard.index > shard.count) {
      throw new Error("Expected a valid index for a three- or four-way daily CI shard");
    }
    // Include suite startup even for tiny or newly discovered files. Every
    // runner must derive the same assignment regardless of directory order.
    const work = files.map(spec => {
      const file = relative(root, spec.moduleId).replaceAll("\\", "/");
      const weight = (durations.get(file) ?? 300) + (file.endsWith(".tsx") ? 900 : 400);
      return { file, weight, spec };
    });
    work.sort((a, b) => b.weight - a.weight || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    const groups = Array.from({ length: shard.count }, () => ({ cost: 0, specs: [] as TestSpecification[] }));
    for (const item of work) {
      const lightest = groups.reduce((a, b) => a.cost <= b.cost ? a : b);
      lightest.specs.push(item.spec);
      lightest.cost += item.weight;
    }
    return groups[shard.index - 1].specs;
  }
}

export default mergeConfig(base, defineConfig({ test: { sequence: { sequencer: BalancedSequencer } } }));
