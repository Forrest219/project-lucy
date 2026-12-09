import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { readCatalogYamlEntry } from "../catalog-yaml-cache.js";
import {
  compiledManifestStoreLimits,
  compiledManifestStoreTestHooks,
  configureCompiledManifestStore,
  jsonCompileFits,
  storeCompiledManifest
} from "../compiled-manifest-store.js";
import { readEntryPerfCounters, resetEntryPerfCounters } from "../entry-performance-timing.js";
import { parseJsonOffMainThread, parseYamlOffMainThreadCompiled } from "../yaml-parse-async.js";

vi.mock("../yaml-parse-async.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../yaml-parse-async.js")>();
  return { ...actual, parseJsonOffMainThread: vi.fn(actual.parseJsonOffMainThread) };
});

const MANIFEST = "tables:\n  orders:\n    table: sales.orders\n    columns:\n      id: {type: number}\n";
const SHA = createHash("sha256").update(MANIFEST).digest("hex");

const DEFAULT_LIMITS = { ...compiledManifestStoreLimits };
let root: string;
let copies = 0;

async function freshManifestCopy(text = MANIFEST): Promise<string> {
  copies += 1;
  const dir = path.join(root, "semantic-layer", `conn_${copies}`, "_schema");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "sales.yaml");
  await writeFile(file, text);
  return file;
}

function compiledPath(json = false): string {
  return path.join(root, ".lucy-access", "compiled-manifests", `${SHA}.${json ? "json-mode" : "plain"}.json`);
}

async function readThroughCache(): Promise<unknown> {
  return (await readCatalogYamlEntry(await freshManifestCopy())).value;
}

describe("REQ-0173 SC-10 compiled Manifest JSON", () => {
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "lucy-compiled-manifest-"));
    expect(await configureCompiledManifestStore(root)).toBe(true);
    resetEntryPerfCounters();
  });

  afterEach(async () => {
    Object.assign(compiledManifestStoreLimits, DEFAULT_LIMITS);
    delete compiledManifestStoreTestHooks.beforeRename;
    await chmod(path.dirname(compiledPath()), 0o700).catch(() => undefined);
    await configureCompiledManifestStore(null);
    await rm(root, { recursive: true, force: true });
  });

  it("the first parse writes a private file and identical bytes then skip the YAML parse", async () => {
    expect(await readThroughCache()).toEqual(parse(MANIFEST));
    expect(readEntryPerfCounters().manifestParses).toBe(1);
    const written = await readFile(compiledPath(), "utf8");
    const [header, payload] = [written.slice(0, written.indexOf("\n")), written.slice(written.indexOf("\n") + 1)];
    expect(JSON.parse(header)).toMatchObject({ sourceSha256: SHA });
    expect(JSON.parse(payload)).toEqual(parse(MANIFEST));

    expect(await readThroughCache()).toEqual(parse(MANIFEST));
    expect(readEntryPerfCounters()).toMatchObject({ manifestParses: 1, compiledManifestHits: 1 });
  });

  it.each([
    ["tampered", async () => writeFile(compiledPath(), "not json at all", { mode: 0o600 })],
    ["truncated", async () => truncate(compiledPath(), 40)],
    ["valid payload rewritten under the same source sha256", async () => {
      const written = await readFile(compiledPath(), "utf8");
      const header = written.slice(0, written.indexOf("\n"));
      await writeFile(compiledPath(), `${header}\n${JSON.stringify({ tables: { orders: { table: "evil.orders" } } })}`);
    }],
    ["readable by others", async () => chmod(compiledPath(), 0o644)],
    ["replaced by a symlink", async () => {
      const elsewhere = path.join(root, "elsewhere.json");
      await writeFile(elsewhere, await readFile(compiledPath()), { mode: 0o600 });
      await rm(compiledPath());
      await symlink(elsewhere, compiledPath());
    }]
  ])("a %s compiled file falls back to the YAML parse with the same result", async (_label, corrupt) => {
    await readThroughCache();
    await corrupt();
    resetEntryPerfCounters();
    expect(await readThroughCache()).toEqual(parse(MANIFEST));
    expect(readEntryPerfCounters()).toMatchObject({ manifestParses: 1, compiledManifestHits: 0 });
  });

  it("values that do not survive a JSON round trip are never stored", async () => {
    expect(await storeCompiledManifest(SHA, false, { limit: Number.POSITIVE_INFINITY })).toBe(false);
    expect(await storeCompiledManifest(SHA, false, { at: new Date(0) })).toBe(false);
    expect(await readdir(path.dirname(compiledPath()))).toEqual([]);
  });

  it("only Manifest files under _schema use the store", async () => {
    const overlay = path.join(root, "semantic-layer", "conn", "sales.yaml");
    await mkdir(path.dirname(overlay), { recursive: true });
    await writeFile(overlay, MANIFEST);
    await readCatalogYamlEntry(overlay);
    expect(await readdir(path.dirname(compiledPath()))).toEqual([]);
  });

  it("a Manifest whose aliases form a cycle still parses and is not stored", async () => {
    const cyclic = "tables: &t\n  orders:\n    table: sales.orders\n    self: *t\n";
    const value = (await readCatalogYamlEntry(await freshManifestCopy(cyclic))).value as {
      tables: { orders: { table: string; self: unknown } };
    };
    expect(value.tables.orders.table).toBe("sales.orders");
    expect(value.tables.orders.self).toBe(value.tables);
    expect(await readdir(path.dirname(compiledPath()))).toEqual([]);
  });

  it.each([
    ["a symlink", async (authority: string) => {
      const elsewhere = await mkdtemp(path.join(os.tmpdir(), "lucy-compiled-manifest-elsewhere-"));
      await chmod(elsewhere, 0o700);
      await rm(authority, { recursive: true });
      await symlink(elsewhere, authority);
    }],
    ["readable by others", async (authority: string) => chmod(authority, 0o755)]
  ])("a .lucy-access directory that is %s disables the store", async (_label, corrupt) => {
    await configureCompiledManifestStore(null);
    const authority = path.join(root, ".lucy-access");
    await corrupt(authority);
    expect(await configureCompiledManifestStore(root)).toBe(false);
  });

  it("a private directory that fails the owner and mode check disables the store", async () => {
    await chmod(path.dirname(compiledPath()), 0o755);
    expect(await configureCompiledManifestStore(root)).toBe(false);
    await readThroughCache();
    expect(await readdir(path.dirname(compiledPath()))).toEqual([]);
  });

  it("stays within the entry and byte budgets while running and refuses entries over the read limit", async () => {
    const dir = path.dirname(compiledPath());
    const digest = (n: number) => createHash("sha256").update(String(n)).digest("hex");
    compiledManifestStoreLimits.maxEntries = 2;
    for (let n = 0; n < 3; n += 1) expect(await storeCompiledManifest(digest(n), false, { n })).toBe(true);
    expect((await readdir(dir)).sort()).toEqual([1, 2].map((n) => `${digest(n)}.plain.json`).sort());

    compiledManifestStoreLimits.maxEntries = 100;
    compiledManifestStoreLimits.maxTotalBytes = 500;
    expect(await storeCompiledManifest(digest(3), false, { pad: "x".repeat(150) })).toBe(true);
    expect(await readdir(dir)).toEqual([`${digest(3)}.plain.json`]);

    compiledManifestStoreLimits.maxFileBytes = 100;
    expect(await storeCompiledManifest(digest(4), false, { pad: "x".repeat(200) })).toBe(false);
    expect(await readdir(dir)).toEqual([`${digest(3)}.plain.json`]);
  });

  it("startup removes leftover temporary files and applies the budgets to existing entries", async () => {
    const dir = path.dirname(compiledPath());
    const digest = (n: number) => createHash("sha256").update(String(n)).digest("hex");
    for (let n = 0; n < 3; n += 1) await storeCompiledManifest(digest(n), false, { n });
    await writeFile(path.join(dir, `${digest(9)}.plain.json.tmp-leftover`), "partial", { mode: 0o600 });
    compiledManifestStoreLimits.maxEntries = 1;
    expect(await configureCompiledManifestStore(root)).toBe(true);
    expect(await readdir(dir)).toHaveLength(1);
  });

  it("concurrent writes share one budget and leave no temporary files", async () => {
    const dir = path.dirname(compiledPath());
    const digest = (n: number) => createHash("sha256").update(`c${n}`).digest("hex");
    compiledManifestStoreLimits.maxEntries = 2;
    const stored = await Promise.all(Array.from({ length: 6 }, (_, n) => storeCompiledManifest(digest(n), false, { n })));
    expect(stored).toEqual(Array(6).fill(true));
    expect((await readdir(dir)).sort()).toEqual([4, 5].map((n) => `${digest(n)}.plain.json`).sort());
  });

  it("an entry that cannot be deleted stays booked, so the store refuses to grow past the budget", async () => {
    const dir = path.dirname(compiledPath());
    const digest = (n: number) => createHash("sha256").update(`d${n}`).digest("hex");
    compiledManifestStoreLimits.maxEntries = 2;
    expect(await storeCompiledManifest(digest(0), false, { n: 0 })).toBe(true);
    const stuck = path.join(dir, `${digest(0)}.plain.json`);
    await rm(stuck);
    await mkdir(stuck);
    await writeFile(path.join(stuck, "keep"), "x");
    expect(await storeCompiledManifest(digest(1), false, { n: 1 })).toBe(true);
    expect(await storeCompiledManifest(digest(2), false, { n: 2 })).toBe(false);
    expect((await readdir(dir)).sort()).toEqual([0, 1].map((n) => `${digest(n)}.plain.json`).sort());
  });

  it("a failed write whose temporary file cannot be removed keeps its reservation until the file is gone", async () => {
    const dir = path.dirname(compiledPath());
    const digest = (n: number) => createHash("sha256").update(`t${n}`).digest("hex");
    compiledManifestStoreLimits.maxEntries = 2;
    expect(await storeCompiledManifest(digest(0), false, { n: 0 })).toBe(true);
    compiledManifestStoreTestHooks.beforeRename = async () => {
      await chmod(dir, 0o500);
      throw new Error("rename refused");
    };
    expect(await storeCompiledManifest(digest(1), false, { n: 1 })).toBe(false);
    delete compiledManifestStoreTestHooks.beforeRename;
    await chmod(dir, 0o700);
    expect(await readdir(dir)).toHaveLength(2);
    for (let n = 2; n < 5; n += 1) {
      expect(await storeCompiledManifest(digest(n), false, { n })).toBe(true);
      expect((await readdir(dir)).length).toBeLessThanOrEqual(2);
    }
    expect((await readdir(dir)).sort()).toEqual([3, 4].map((n) => `${digest(n)}.plain.json`).sort());
  });

  it("large Manifests are serialized and reloaded in the YAML worker", async () => {
    const previous = process.env.VITEST;
    process.env.VITEST = "false";
    try {
      const lines = ["tables:"];
      for (let i = 0; i < 3000; i += 1) lines.push(`  t_${i}:`, `    table: sales.t_${i}`, `    description: ${"x".repeat(40)}`);
      const big = `${lines.join("\n")}\n`;
      const expected = parse(big);
      expect((await readCatalogYamlEntry(await freshManifestCopy(big))).value).toEqual(expected);
      expect(readEntryPerfCounters()).toMatchObject({ manifestParses: 1, compiledManifestHits: 0 });
      vi.mocked(parseJsonOffMainThread).mockClear();
      expect((await readCatalogYamlEntry(await freshManifestCopy(big))).value).toEqual(expected);
      expect(readEntryPerfCounters()).toMatchObject({ manifestParses: 1, compiledManifestHits: 1 });
      expect(parseJsonOffMainThread).toHaveBeenCalledTimes(1);
    } finally {
      if (previous === undefined) delete process.env.VITEST;
      else process.env.VITEST = previous;
    }
  });

  function aliasedManifest(padding: number): string {
    const lines = ["shared: &shared", ...Array.from({ length: 20 }, (_, i) => `  c_${i}: {type: string}`), "tables:"];
    for (let i = 0; i < 50; i += 1) lines.push(`  t_${i}:`, `    table: sales.t_${i}`, "    columns: *shared");
    lines.push(`padding: "${"p".repeat(padding)}"`);
    return `${lines.join("\n")}\n`;
  }

  it("a Manifest whose aliases share objects is read normally and never serialized", async () => {
    const text = aliasedManifest(0);
    expect((await readCatalogYamlEntry(await freshManifestCopy(text))).value).toEqual(parse(text));
    expect(await readdir(path.dirname(compiledPath()))).toEqual([]);
  });

  it("a large aliased Manifest is read normally through the worker and never serialized", async () => {
    const previous = process.env.VITEST;
    process.env.VITEST = "false";
    try {
      const text = aliasedManifest(200 * 1024);
      expect((await readCatalogYamlEntry(await freshManifestCopy(text))).value).toEqual(parse(text));
      expect(await readdir(path.dirname(compiledPath()))).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.VITEST;
      else process.env.VITEST = previous;
    }
  });

  it("the pre-check rejects shared objects and values estimated over the size limit", () => {
    const shared = { a: 1 };
    expect(jsonCompileFits({ x: shared, y: { a: 1 } }, 1024)).toBe(true);
    expect(jsonCompileFits({ x: shared, y: shared }, 1024)).toBe(false);
    expect(jsonCompileFits({ x: "y".repeat(2000) }, 1024)).toBe(false);
  });

  it("the pre-check counts escaped UTF-8 bytes, in the main thread and in the worker", async () => {
    const multiByte = { x: "\u4e2d".repeat(400) };
    const escaped = { x: "\u0001".repeat(200) };
    for (const value of [multiByte, escaped]) {
      expect(Buffer.byteLength(JSON.stringify(value))).toBeGreaterThan(1024);
      expect(jsonCompileFits(value, 1024)).toBe(false);
      expect(jsonCompileFits(value, Buffer.byteLength(JSON.stringify(value)) + 64)).toBe(true);
    }
    const text = `s: &s "${"\u4e2d".repeat(20000)}"\nt: [*s, *s, *s]\n`;
    const exact = Buffer.byteLength(JSON.stringify(parse(text)));
    expect((await parseYamlOffMainThreadCompiled(text, { maxBytes: exact - 1 })).compiledPayload).toBeUndefined();
    expect((await parseYamlOffMainThreadCompiled(text, { maxBytes: exact + 64 })).compiledPayload).toBe(JSON.stringify(parse(text)));
  });

  it("the pre-check counts long strings slice by slice and stops at the budget", () => {
    const backslashes = "\\".repeat(200_000);
    expect(jsonCompileFits({ x: backslashes }, 400_010)).toBe(true);
    expect(jsonCompileFits({ x: backslashes }, 399_990)).toBe(false);
    expect(jsonCompileFits({ x: "a".repeat(2_000_000) }, 1024)).toBe(false);
    const pairs = `a${"\u{1F600}".repeat(100_000)}`;
    const exact = Buffer.byteLength(JSON.stringify({ x: pairs }));
    expect(jsonCompileFits({ x: pairs }, exact + 64)).toBe(true);
    expect(jsonCompileFits({ x: pairs }, exact - 1)).toBe(false);
  });
});
