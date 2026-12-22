import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coldStartSliceSpent, sortColdStartSliced } from "../admin/yield-slices.js";
import { reloadCatalog } from "../catalog-reload.js";
import { invalidateContentPathsCache } from "../paths.js";
import {
  buildSourceMapFromDisk,
  loadSourceMap,
  loadSourceMapSnapshot,
  sourceMapBuildTestHooks,
  warmPreviewSourceMap
} from "../proxy/acl.js";

// REQ-0173 SC-10（Plan T13）：冷启动大集合循环按切片让出事件循环，结果不变。

let projectRoot: string;
const previous = { project: process.env.KTX_PROJECT_ROOT, content: process.env.LUCY_CONTENT_ROOT };

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-cold-start-slices-"));
  const schemaDir = path.join(projectRoot, "semantic-layer", "warehouse", "_schema");
  await mkdir(schemaDir, { recursive: true });
  const lines = ["tables:"];
  for (let i = 0; i < 2000; i += 1) lines.push(`  t_${i}:`, `    table: sales.t_${i}`);
  await writeFile(path.join(schemaDir, "sales.yaml"), lines.join("\n"));
  const enabled = Array.from({ length: 2000 }, (_, i) => `      - sales.t_${i}`).join("\n");
  await writeFile(path.join(projectRoot, "ktx.yaml"), `connections:\n  warehouse:\n    schemas: [sales]\n    enabled_tables:\n${enabled}\n      - ops.outside_scope\n`);
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  invalidateContentPathsCache();
});

afterEach(async () => {
  vi.restoreAllMocks();
  delete sourceMapBuildTestHooks.beforeDigest;
  delete sourceMapBuildTestHooks.beforeListing;
  invalidateContentPathsCache();
  if (previous.project === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previous.project;
  if (previous.content === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previous.content;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0173 SC-10 cold-start batching", () => {
  it("the slice budget is half the compile slice budget", () => {
    const now = performance.now();
    expect(coldStartSliceSpent(now)).toBe(false);
    expect(coldStartSliceSpent(now - 60)).toBe(true);
  });

  it("REQ-0260 缺陷 B — warmPreviewSourceMap builds the full map and reports the table count", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const result = await warmPreviewSourceMap();
    expect(result.tables).toBe(2000);
    expect(result.version).toMatch(/^[0-9a-f]{16}$/);
    expect(result.totalMs).toBeGreaterThanOrEqual(0);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("[lucy-acl] preview source map warm"));
  });

  it("REQ-0260 缺陷 B — warmPreviewSourceMap fills sourceMapState so later loads reuse it", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warmed = await warmPreviewSourceMap();
    const firstLoad = await loadSourceMap();
    expect(firstLoad.version).toBe(warmed.version);
    expect(firstLoad.forward.size).toBe(warmed.tables);
    // TTL 内 fresh:false 直接命中：loadedAt 不再前进，说明没有重建。
    const secondLoad = await loadSourceMap();
    expect(secondLoad.loadedAt).toBe(firstLoad.loadedAt);
  });

  async function ticksWhile<T>(work: () => Promise<T>): Promise<{ value: T; ticks: number }> {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => (clock += 10));
    let ticks = 0;
    const ticker = setInterval(() => { ticks += 1; }, 0);
    try {
      return { value: await work(), ticks };
    } finally {
      clearInterval(ticker);
      now.mockRestore();
    }
  }

  it("the sliced sort yields on its own and matches the native sort order", async () => {
    const keys = Array.from({ length: 5000 }, (_, i) => `k_${(i * 7919) % 5000}_${i % 3 ? "b" : "a"}`);
    const compare = (a: string, b: string) => a.localeCompare(b);
    const { value, ticks } = await ticksWhile(() => sortColdStartSliced(keys, compare));
    expect(value).toEqual([...keys].sort(compare));
    expect(ticks).toBeGreaterThan(10);
    expect(await sortColdStartSliced([], compare)).toEqual([]);
  });

  it("a schema-scoped catalog reload yields while filtering enabled tables and reports the same counts", async () => {
    const baseline = await reloadCatalog(projectRoot, { schema: "sales" });
    const { value: sliced, ticks } = await ticksWhile(() => reloadCatalog(projectRoot, { schema: "sales" }));
    expect(ticks).toBeGreaterThan(10);
    expect({ tables: sliced.tables, enabledTables: sliced.enabledTables, warnings: sliced.warnings })
      .toEqual({ tables: baseline.tables, enabledTables: baseline.enabledTables, warnings: baseline.warnings });
    expect(sliced.enabledTables).toBe(2000);
  });

  it("a later source map build that fails first does not block an earlier successful build", async () => {
    const schemaFile = path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "sales.yaml");
    const original = await readFile(schemaFile, "utf8");
    await writeFile(schemaFile, "tables:\n  only_old:\n    table: sales.only_old\n");
    expect((await loadSourceMapSnapshot({ fresh: true })).forward.size).toBe(1);
    await writeFile(schemaFile, original);
    const expected = await buildSourceMapFromDisk(0);
    const release = { resolve: () => {} };
    let paused = false;
    sourceMapBuildTestHooks.beforeDigest = async () => {
      if (paused) return;
      paused = true;
      await new Promise<void>((resolve) => { release.resolve = resolve; });
    };
    const earlier = loadSourceMapSnapshot({ fresh: true });
    for (let waited = 0; !paused && waited < 5000; waited += 5) await new Promise((resolve) => setTimeout(resolve, 5));
    sourceMapBuildTestHooks.beforeListing = async () => { throw new Error("listing failed"); };
    await loadSourceMapSnapshot({ fresh: true });
    delete sourceMapBuildTestHooks.beforeListing;
    release.resolve();
    await earlier;
    const current = await loadSourceMapSnapshot();
    expect(current.version).toBe(expected?.version);
    expect(current.forward.size).toBe(2000);
  });

  it("the source map build lets queued macrotasks run between slices and produces the same version", async () => {
    const baseline = await buildSourceMapFromDisk(0);
    expect(baseline?.forward.size).toBe(2000);

    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 10));
    let ticks = 0;
    const ticker = setInterval(() => { ticks += 1; }, 0);
    try {
      const sliced = await buildSourceMapFromDisk(0);
      expect(sliced?.version).toBe(baseline?.version);
      expect(sliced?.forward.size).toBe(2000);
    } finally {
      clearInterval(ticker);
    }
    expect(ticks).toBeGreaterThan(10);
  });

  it("catalog reload lets queued macrotasks run between slices and reports the same counts", async () => {
    const baseline = await reloadCatalog(projectRoot);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 10));
    let ticks = 0;
    const ticker = setInterval(() => { ticks += 1; }, 0);
    let sliced;
    try {
      sliced = await reloadCatalog(projectRoot);
    } finally {
      clearInterval(ticker);
    }
    expect(ticks).toBeGreaterThan(10);
    expect({ tables: sliced.tables, enabledTables: sliced.enabledTables, warnings: sliced.warnings })
      .toEqual({ tables: baseline.tables, enabledTables: baseline.enabledTables, warnings: baseline.warnings });
    expect(sliced.tables).toBe(2000);
  });

  it("warm-cache build with 3,500+ sources: outer-loop 20ms yield — results correct, yields confirmed", async () => {
    // The outer-loop yield (20ms budget) must NOT change the computed result.
    // We confirm it fires by counting yieldToEventLoop() invocations using the
    // fake-clock mechanism (each perf.now call advances by 25ms > 20ms budget,
    // so the outer check fires on every file processed after the first).
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const schemaDir = path.join(projectRoot, "semantic-layer", "warehouse", "_schema");
    // Add 1,500 single-table files so the fixture has 3,500 sources total.
    for (let i = 2000; i < 3500; i += 1) {
      await writeFile(
        path.join(schemaDir, `extra_${i}.yaml`),
        `tables:\n  t_${i}:\n    table: sales.t_${i}\n`
      );
    }
    // Prime YAML cache (cold-disk pass) — also capture expected version.
    const baseline = await buildSourceMapFromDisk(0);
    expect(baseline?.forward.size).toBe(3500);
    info.mockRestore();

    // Warm-cache pass with mocked clock — outer check fires every ≥1 file.
    let clock = 0;
    // 25ms/call → `now - sliceStarted` exceeds 20ms on the FIRST outer-loop
    // call (25-0=25 ≥ 20), so every file triggers a yield after the first.
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 25));

    // Count yieldToEventLoop() calls by hooking MessageChannel construction
    // (yieldToEventLoop creates a MessageChannel on each invocation).
    let yieldCount = 0;
    const OrigMC = globalThis.MessageChannel;
    class CountingMC extends OrigMC { constructor() { super(); yieldCount += 1; } }
    // Temporarily replace; must restore before next test via vi.restoreAllMocks().
    // We use a simple assignment because vi.stubGlobal isn't available here.
    (globalThis as Record<string, unknown>).MessageChannel = CountingMC;
    let result: Awaited<ReturnType<typeof buildSourceMapFromDisk>>;
    try {
      result = await buildSourceMapFromDisk(0);
    } finally {
      (globalThis as Record<string, unknown>).MessageChannel = OrigMC;
    }
    // Correctness: same version and size as baseline.
    expect(result?.forward.size).toBe(3500);
    expect(result?.version).toBe(baseline?.version);
    // 3,500 files × ≥1 outer-yield each (once slice clock exceeds 20ms).
    // Conservatively require >200 (the inner-loop coldStartSliceSpent check
    // contributes additional yields; total is much higher in practice).
    expect(yieldCount).toBeGreaterThan(200);
  });

  it("outer-loop yield: source map semantics unchanged (2,000-source fixture)", async () => {
    // Correctness regression: the outer 20ms yield must produce the same
    // version and entry count as a run without any clock advancement.
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const baseline = await buildSourceMapFromDisk(0);
    expect(baseline?.forward.size).toBe(2000);
    info.mockRestore();

    // Advance clock by 30ms per call → outer check fires on first outer-loop iteration.
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 30));

    const result = await buildSourceMapFromDisk(0);
    // Output must be bitwise-identical to baseline.
    expect(result?.version).toBe(baseline?.version);
    expect(result?.forward.size).toBe(2000);
    expect(result?.compileError).toBe(baseline?.compileError);
  });

  it("an older source map build that finishes last does not replace the newer published map", async () => {
    const schemaFile = path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "sales.yaml");
    const release = { resolve: () => {} };
    let paused = false;
    sourceMapBuildTestHooks.beforeDigest = async () => {
      if (paused) return;
      paused = true;
      await new Promise<void>((resolve) => { release.resolve = resolve; });
    };
    const stale = loadSourceMapSnapshot({ fresh: true });
    for (let waited = 0; !paused && waited < 5000; waited += 5) await new Promise((resolve) => setTimeout(resolve, 5));
    await writeFile(schemaFile, "tables:\n  only_new:\n    table: sales.only_new\n");
    const fresh = await loadSourceMapSnapshot({ fresh: true });
    expect([...fresh.forward.keys()].some((key) => key.includes("only_new"))).toBe(true);
    release.resolve();
    await stale;
    const current = await loadSourceMapSnapshot();
    expect(current.version).toBe(fresh.version);
  });
});
