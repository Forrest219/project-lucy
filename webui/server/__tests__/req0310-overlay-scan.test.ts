import { mkdir, mkdtemp, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPlainCatalogSlot } from "../catalog-yaml-cache.js";
import { readEntryPerfCounters, resetEntryPerfCounters } from "../entry-performance-timing.js";
import { invalidateContentPathsCache } from "../paths.js";
import { buildMatchableSourcesForGate } from "../proxy/source-ambiguity-gate.js";
import { listSources } from "../semantic-layer.js";

// Cross the 16 MiB source-byte cap using comments, not huge parsed documents.
// The final 160+ overlays fit. Sequential scans in manifest order used to evict
// most of them before the next revision check.
const N = 200;
const sources = Array.from({ length: N }, (_, i) => {
  const sourceName = "t" + String(i).padStart(3, "0");
  return { connectionId: "demo", schema: "db", sourceName, table: "db." + sourceName };
});
const padding = "# " + "x".repeat(96 * 1024);
const overlay = (name: string, prefix = "m") =>
  `name: ${name}\ntable: db.${name}\nmeasures:\n  - name: ${prefix}_${name}\n    expr: count(*)\n${padding}\n`;
let root: string;
let layer: string;
const file = (name: string) => path.join(layer, "demo", name + ".yaml");

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "req0310-overlay-")));
  layer = path.join(root, "semantic-layer");
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_CONTENT_ROOT", ".");
  invalidateContentPathsCache();
  await mkdir(path.join(root, "webui"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n");
  await mkdir(path.join(layer, "demo", "_schema"), { recursive: true });
  await writeFile(path.join(layer, "demo", "_schema", "db.yaml"),
    "tables:\n" + sources.map(s => `  ${s.sourceName}: {table: ${s.table}}\n`).join(""));
  for (const { sourceName } of sources) await writeFile(file(sourceName), overlay(sourceName));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  invalidateContentPathsCache();
  await rm(root, { recursive: true, force: true });
});

describe("REQ-0310 ordinary query overlay passes", () => {
  it("keeps hot overlays during a full gate scan and admits a narrow read under pressure", async () => {
    const load = () => buildMatchableSourcesForGate(sources, { semanticLayerRoot: layer });
    await load();
    resetEntryPerfCounters();
    const second = await load();
    expect(second.matchableSources.map(s => s.measureNames)).toEqual(sources.map(s => ["m_" + s.sourceName]));
    expect(readEntryPerfCounters().catalogYamlParses).toBeLessThan(50);

    const connDir = await realpath(path.join(layer, "demo"));
    const resident = (name: string) => hasPlainCatalogSlot(path.join(connDir, name + ".yaml"));
    const cold = sources.find(s => !resident(s.sourceName))!;
    expect(cold).toBeDefined();
    const narrow = await buildMatchableSourcesForGate([cold], { semanticLayerRoot: layer });
    expect(narrow.matchableSources.map(s => s.sourceName)).toEqual([cold.sourceName]);
    expect(resident(cold.sourceName)).toBe(true);

    const prior = await stat(file("t198"));
    const next = path.join(root, "next");
    await writeFile(next, overlay("t198", "z"));
    await utimes(next, prior.atime, prior.mtime);
    await rename(next, file("t198"));
    await rm(file("t199"));
    await writeFile(file("t197"), "x: [");
    const mixed = await load();
    expect(mixed.matchableSources[198]?.measureNames).toEqual(["z_t198"]);
    expect(mixed.matchableSources[199]?.measureNames).toEqual([]);
    expect(mixed.matchableSources[197]?.readPartial).toBe(true);
  });

  it("keeps all list facts, revalidates revisions and rejects broken overlays", async () => {
    const list = () => listSources(root, { skipAuthorizedCounts: true });
    const first = await list();
    resetEntryPerfCounters();
    expect(await list()).toEqual(first);
    expect(first.map(s => s.table)).toEqual(sources.map(s => s.sourceName));
    expect(readEntryPerfCounters().catalogYamlParses).toBeLessThan(50);
    await writeFile(file("t198"), "measures: [");
    await expect(list()).rejects.toThrow();
    await rm(file("t198"));
    expect((await list())[198]?.measureCount).toBe(0);
    await writeFile(file("t198"), overlay("t198"));
    expect((await list())[198]?.measureCount).toBe(1);
  });
});
