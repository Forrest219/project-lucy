/** Isolated RS-12 microbenchmark. One cold process per size, synthetic inputs only. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadAmbiguityCatalogFromDir } from "../server/proxy/query-guardrails.js";
import { readEntryPerfCounters, resetEntryPerfCounters } from "../server/entry-performance-timing.js";

const size = Number(process.argv[2]);
assert([200, 2000, 3400, 5000].includes(size));
const rounds = Number(process.argv[3] ?? 1);
assert(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 10);
// Pad with a YAML comment to cross the resident byte cap at a fixed file count.
const padBytes = Number(process.argv[4] ?? 0);
assert(Number.isSafeInteger(padBytes) && padBytes >= 0 && padBytes * size <= 32 * 1024 * 1024);
const padding = padBytes ? "#" + " ".repeat(padBytes - 1) : "";
const root = await mkdtemp(path.join(tmpdir(), "req0310-"));
try {
  const dir = path.join(root, "synthetic");
  await mkdir(dir);
  for (let n = 0; n < size; n++) {
    await writeFile(path.join(dir, n + ".yaml"),
      "name: source_" + n + "\ncolumns:\n" +
      Array.from({ length: 12 }, (_, i) => "  - name: col_" + i + "\n    type: string\n").join("") + padding);
  }
  const phases = ["cold", ...Array(rounds).fill("warm"), ...Array(rounds).fill("parallel")];
  for (const [index, phase] of phases.entries()) {
    resetEntryPerfCounters();
    const start = performance.now();
    const readers = phase === "parallel" ? 4 : 1;
    const results = await Promise.all(Array.from({ length: readers }, () => loadAmbiguityCatalogFromDir(root)));
    const ms = Math.round(performance.now() - start);
    for (const result of results) {
      assert.equal(result.sources.length, size);
      assert.deepEqual(result, results[0]);
    }
    const { catalogYamlParses, catalogYamlHits, catalogYamlJoins } = readEntryPerfCounters();
    console.log(JSON.stringify({ size, ...(padBytes ? { padBytes } : {}), phase, index, readers, ms,
      catalogYamlParses, catalogYamlHits, catalogYamlJoins, rss: process.memoryUsage().rss,
      heapUsed: process.memoryUsage().heapUsed }));
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
