import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const manifestParses = vi.hoisted(() => ({ count: 0 }));
vi.mock("yaml", async (importOriginal) => {
  const orig = await importOriginal<typeof import("yaml")>();
  return {
    ...orig,
    parseDocument: vi.fn((...args: Parameters<typeof orig.parseDocument>) => {
      if (typeof args[0] === "string" && args[0].startsWith("tables:\n")) manifestParses.count += 1;
      return orig.parseDocument(...args);
    })
  };
});

import {
  createRowPolicyCatalogPhase,
  disposeRowPolicyCatalogPhase,
  loadSourceFieldCatalog,
  loadSourceFieldCatalogWithProvenance,
  resetRowPolicyCatalogCacheForTests
} from "../proxy/row-policy-catalog";

/** REQ-0171 / WRC01：宽 Role 显示路径按 Manifest 文件共享一次解析，而不是每张表各解析一次。 */
const TABLES = Array.from({ length: 200 }, (_, i) => `t_${String(i + 1).padStart(4, "0")}`);
const manifestYaml = (cols: string[]) =>
  "tables:\n" +
  TABLES.map((t) => `  ${t}:\n    table: db.${t}\n    columns:\n${cols.map((c) => `      - name: ${c}\n`).join("")}`).join("");

let root = "";
let manifest = "";
let prevRoot: string | undefined;
let prevContent: string | undefined;

beforeEach(async () => {
  prevRoot = process.env.KTX_PROJECT_ROOT;
  prevContent = process.env.LUCY_CONTENT_ROOT;
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-catalog-shared-"));
  await mkdir(path.join(root, "semantic-layer", "conn", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  manifest = path.join(root, "semantic-layer", "conn", "_schema", "db.yaml");
  await writeFile(manifest, manifestYaml(["a", "b"]), "utf8");
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  resetRowPolicyCatalogCacheForTests();
  manifestParses.count = 0;
});

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT; else process.env.KTX_PROJECT_ROOT = prevRoot;
  if (prevContent === undefined) delete process.env.LUCY_CONTENT_ROOT; else process.env.LUCY_CONTENT_ROOT = prevContent;
  await rm(root, { recursive: true, force: true });
  resetRowPolicyCatalogCacheForTests();
});

async function loadAll(phase?: ReturnType<typeof createRowPolicyCatalogPhase>) {
  const out: Array<string[] | undefined> = [];
  for (let i = 0; i < TABLES.length; i += 8) {
    const batch = await Promise.all(
      TABLES.slice(i, i + 8).map((t) => loadSourceFieldCatalog("conn", t, "db", phase))
    );
    out.push(...batch.map((c) => (c ? [...c.columns].sort() : undefined)));
  }
  return out;
}

describe("row-policy catalog shared manifest parse", () => {
  it("显示路径：200 张表并发 8 读同一 Manifest 只解析一次", async () => {
    const catalogs = await loadAll();
    expect(catalogs.every((cols) => cols?.join(",") === "a,b")).toBe(true);
    expect(manifestParses.count).toBe(1);
  });

  it("显示路径：Manifest 变化后读到新字段", async () => {
    await loadAll();
    await writeFile(manifest, manifestYaml(["a", "c"]), "utf8");
    const future = new Date(Date.now() + 5_000);
    await utimes(manifest, future, future);
    const catalogs = await loadAll();
    expect(catalogs.every((cols) => cols?.join(",") === "a,c")).toBe(true);
  });

  it("请求阶段：字节与常驻解析一致时复用，不再解析；字节变化时按新字节解析", async () => {
    await loadAll();
    const parsesAfterDisplay = manifestParses.count;
    const phase = createRowPolicyCatalogPhase();
    try {
      const catalogs = await loadAll(phase);
      expect(catalogs.every((cols) => cols?.join(",") === "a,b")).toBe(true);
      expect(manifestParses.count).toBe(parsesAfterDisplay);
    } finally {
      disposeRowPolicyCatalogPhase(phase);
    }

    await writeFile(manifest, manifestYaml(["z"]), "utf8");
    const fresh = createRowPolicyCatalogPhase();
    try {
      const catalogs = await loadAll(fresh);
      expect(catalogs.every((cols) => cols?.join(",") === "z")).toBe(true);
    } finally {
      disposeRowPolicyCatalogPhase(fresh);
    }
  });

  it("显示路径与请求阶段溯源一致：清单路径、内容摘要与解析失败归因", async () => {
    const table = { connectionId: "conn", schema: "db", sourceName: TABLES[0] };
    const proven = { schemaManifestCatalogProven: true };
    const outcomes = async () => {
      const display = await loadSourceFieldCatalogWithProvenance(table, proven);
      const phase = createRowPolicyCatalogPhase();
      try {
        return { display, phased: await loadSourceFieldCatalogWithProvenance(table, proven, phase) };
      } finally {
        disposeRowPolicyCatalogPhase(phase);
      }
    };

    const loaded = await outcomes();
    expect(loaded.display.status).toBe("loaded");
    if (loaded.display.status !== "loaded" || loaded.phased.status !== "loaded") throw new Error("expected loaded");
    expect(loaded.display.manifestPath).toBe("conn/_schema/db.yaml");
    expect(loaded.phased.manifestPath).toBe(loaded.display.manifestPath);
    expect(loaded.phased.manifestContentDigest).toBe(loaded.display.manifestContentDigest);

    await writeFile(manifest, "tables:\n  t_0001:\n   - [unbalanced\n", "utf8");
    const future = new Date(Date.now() + 5_000);
    await utimes(manifest, future, future);
    const broken = await outcomes();
    for (const result of [broken.display, broken.phased]) {
      expect(result.status).toBe("manifest_unavailable");
      if (result.status !== "manifest_unavailable") continue;
      expect(result.stage).toBe("parse");
      expect(result.reason).toMatch(/^manifest_unparsable:conn\/_schema\/db\.yaml:/);
    }
  });
});
