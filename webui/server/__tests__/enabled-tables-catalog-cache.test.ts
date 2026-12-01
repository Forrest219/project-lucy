/**
 * REQ-0158 — GET /api/connections/:connId/tables 读入口缓存合同：
 * hit、digest 强制 miss、TTL 过期、同键 single-flight、失败不入缓存（禁负缓存）、
 * 返回隔离副本、maxEntries 淘汰、写路径 bypassCache。
 */
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  catalogCacheInternals,
  catalogCacheSizeForTests,
  resetCatalogCacheForTests,
  scannedTableCatalog,
  setCatalogScanImplForTests,
  type ScannedTableCatalog
} from "../enabled-tables";

let projectRoot: string;

function schemaDir(connId: string): string {
  // resolveContentPaths 默认规则：<projectRoot>/config/semantic-layer/<connId>/_schema
  return path.join(projectRoot, "config", "semantic-layer", connId, "_schema");
}

async function seedManifest(connId: string, schema = "a"): Promise<void> {
  const dir = schemaDir(connId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${schema}.yaml`), "tables:\n  t1:\n");
}

type TestCatalog = ScannedTableCatalog & { marker?: string };

function makeCatalog(marker: string): TestCatalog {
  return {
    entries: [{ logicalName: "a.t1", physicalName: "a.t1" }],
    logicalNames: ["a.t1"],
    physicalNames: { "a.t1": "a.t1" },
    physicalTables: new Set(["a.t1"]),
    marker
  };
}

/** 用注入 loader 断言真实扫盘次数；digest 仍走真实 `_schema` 目录。 */
function stubScan(body: () => TestCatalog | Promise<TestCatalog>): { scans: () => number } {
  let count = 0;
  setCatalogScanImplForTests(async () => {
    count += 1;
    return body();
  });
  return { scans: () => count };
}

beforeEach(async () => {
  resetCatalogCacheForTests();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-catalog-cache-"));
});

afterEach(async () => {
  resetCatalogCacheForTests();
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0158 catalog read-entry cache", () => {
  it("hit：同 (projectRoot, connId) 在 TTL 与 digest 不变内至多扫盘一次", async () => {
    await seedManifest("conn-a");
    const counter = stubScan(() => makeCatalog("v1"));
    const first = await scannedTableCatalog(projectRoot, "conn-a");
    const second = await scannedTableCatalog(projectRoot, "conn-a");
    expect(counter.scans()).toBe(1);
    expect(second).toEqual(first);
    expect(second.logicalNames).toEqual(["a.t1"]);
  });

  it("digest miss：修改 Manifest mtime 后强制重新扫盘并原地覆盖条目", async () => {
    await seedManifest("conn-a");
    let version = 0;
    const counter = stubScan(() => makeCatalog(`v${++version}`));
    const first = await scannedTableCatalog(projectRoot, "conn-a");
    // 强制 miss 口径 b：修改 Manifest mtime（内容不变也触发）。
    const manifest = path.join(schemaDir("conn-a"), "a.yaml");
    const later = new Date(Date.now() + 5_000);
    await utimes(manifest, later, later);
    const second = await scannedTableCatalog(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
    expect(second).not.toEqual(first);
    expect((second as TestCatalog).marker).toBe("v2");
    // digest 变化原地覆盖：缓存条目数仍为 1，不残留旧项。
    expect(catalogCacheSizeForTests()).toBe(1);
  });

  it("TTL：条目新鲜时命中；超过 ttlMs 后强制 miss", async () => {
    await seedManifest("conn-a");
    catalogCacheInternals.ttlMs = 60_000;
    let now = 1_000_000;
    catalogCacheInternals.now = () => now;
    const counter = stubScan(() => makeCatalog("v1"));
    await scannedTableCatalog(projectRoot, "conn-a");
    now += 59_999;
    await scannedTableCatalog(projectRoot, "conn-a");
    expect(counter.scans()).toBe(1);
    now += 2; // 越过 expiresAt
    await scannedTableCatalog(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
  });

  it("single-flight：同键并发共享同一扫盘，全部拿到一致结果", async () => {
    await seedManifest("conn-a");
    const counter = stubScan(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return makeCatalog("v1");
    });
    const results = await Promise.all(
      Array.from({ length: 5 }, () => scannedTableCatalog(projectRoot, "conn-a"))
    );
    expect(counter.scans()).toBe(1);
    for (const result of results) {
      expect(result).toEqual(results[0]);
    }
  });

  it("禁负缓存：扫盘失败不写缓存、inflight 清理，下次调用重新扫盘", async () => {
    await seedManifest("conn-a");
    let fail = true;
    const counter = stubScan(async () => {
      if (fail) throw new Error("forced scan failure");
      return makeCatalog("v1");
    });
    await expect(scannedTableCatalog(projectRoot, "conn-a")).rejects.toThrow("forced scan failure");
    expect(catalogCacheSizeForTests()).toBe(0);
    // finally 清理：inflight 不残留，下一次调用不被卡死。
    fail = false;
    const result = await scannedTableCatalog(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
    expect(result.logicalNames).toEqual(["a.t1"]);
    expect(catalogCacheSizeForTests()).toBe(1);
  });

  it("隔离副本：改写命中结果不影响缓存中的共享对象", async () => {
    await seedManifest("conn-a");
    stubScan(() => makeCatalog("v1"));
    const first = await scannedTableCatalog(projectRoot, "conn-a");
    first.physicalNames["a.t1"] = "mutated";
    first.logicalNames.push("b.t2");
    first.physicalTables.add("b.t2");
    const second = await scannedTableCatalog(projectRoot, "conn-a");
    expect(second.physicalNames["a.t1"]).toBe("a.t1");
    expect(second.logicalNames).toEqual(["a.t1"]);
    expect([...second.physicalTables]).toEqual(["a.t1"]);
  });

  it("maxEntries 淘汰：超限后淘汰最旧，被淘汰键下次重新扫盘", async () => {
    catalogCacheInternals.maxEntries = 2;
    for (const connId of ["conn-1", "conn-2", "conn-3"]) {
      await seedManifest(connId, `s-${connId}`);
    }
    const counter = stubScan(() => makeCatalog("v1"));
    await scannedTableCatalog(projectRoot, "conn-1");
    await scannedTableCatalog(projectRoot, "conn-2");
    expect(catalogCacheSizeForTests()).toBe(2);
    await scannedTableCatalog(projectRoot, "conn-3");
    expect(catalogCacheSizeForTests()).toBe(2);
    expect(counter.scans()).toBe(3);
    // conn-1 最旧被淘汰：再次访问触发新扫盘；此次写入又把当时的最旧 conn-2 淘汰。
    await scannedTableCatalog(projectRoot, "conn-1");
    expect(counter.scans()).toBe(4);
    // conn-2 已被淘汰：重新扫盘；此写入又淘汰当时最旧的 conn-3。
    await scannedTableCatalog(projectRoot, "conn-2");
    expect(counter.scans()).toBe(5);
    // conn-1 上次刚写入：命中不再扫盘；conn-3 已被淘汰：重新扫盘。
    await scannedTableCatalog(projectRoot, "conn-1");
    expect(counter.scans()).toBe(5);
    await scannedTableCatalog(projectRoot, "conn-3");
    expect(counter.scans()).toBe(6);
  });

  it("写路径 bypassCache：绕过缓存读写，扫盘次数逐次累加", async () => {
    await seedManifest("conn-a");
    const counter = stubScan(() => makeCatalog("v1"));
    // 先暖缓存，证明 bypass 不命中。
    await scannedTableCatalog(projectRoot, "conn-a");
    expect(counter.scans()).toBe(1);
    const bypassed = await scannedTableCatalog(projectRoot, "conn-a", { bypassCache: true });
    expect(counter.scans()).toBe(2);
    // bypass 也不写缓存：size 不变，随后普通读仍命中原条目。
    expect(catalogCacheSizeForTests()).toBe(1);
    await scannedTableCatalog(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
    expect(bypassed.logicalNames).toEqual(["a.t1"]);
  });
});
