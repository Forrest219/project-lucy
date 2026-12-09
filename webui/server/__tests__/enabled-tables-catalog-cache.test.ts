/**
 * REQ-0158 — GET /api/connections/:connId/tables 读入口缓存合同：
 * hit、digest 强制 miss、TTL 过期、同键 single-flight（含在途 digest 变更不误合并）、
 * 失败不入缓存（禁负缓存）、返回隔离副本、maxEntries 淘汰、telemetry、
 * 写路径（scannedTableCatalog 默认直扫 + HTTP PUT）不经缓存。
 */
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import { readProject } from "../project";
import { resetAuditDbForTests } from "../admin/audit";
import { closeSecurityStore } from "../security/instance";
import {
  catalogCacheInternals,
  catalogCacheSizeForTests,
  catalogInflightSizeForTests,
  resetCatalogCacheForTests,
  scannedTableCatalog,
  scannedTableCatalogCached,
  setCatalogScanImplForTests,
  type CatalogCacheTelemetry,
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
  it("hit：同 (projectRoot, connId) 在 TTL 与 digest 不变内至多扫盘一次，telemetry 报 cacheHit", async () => {
    await seedManifest("conn-a");
    const counter = stubScan(() => makeCatalog("v1"));
    const telemetry: CatalogCacheTelemetry[] = [];
    const first = await scannedTableCatalogCached(projectRoot, "conn-a", {
      telemetry: (info) => telemetry.push(info)
    });
    const second = await scannedTableCatalogCached(projectRoot, "conn-a", {
      telemetry: (info) => telemetry.push(info)
    });
    expect(counter.scans()).toBe(1);
    expect(second).toEqual(first);
    expect(second.logicalNames).toEqual(["a.t1"]);
    expect(telemetry).toEqual([
      { cacheHit: false, coalesced: false, scanMs: expect.any(Number) },
      { cacheHit: true, coalesced: false, scanMs: 0 }
    ]);
  });

  it("digest miss：修改 Manifest mtime 后强制重新扫盘并刷新条目", async () => {
    await seedManifest("conn-a");
    let version = 0;
    const counter = stubScan(() => makeCatalog(`v${++version}`));
    const first = await scannedTableCatalogCached(projectRoot, "conn-a");
    // 强制 miss 口径 b：修改 Manifest mtime（内容不变也触发）。
    const manifest = path.join(schemaDir("conn-a"), "a.yaml");
    const later = new Date(Date.now() + 5_000);
    await utimes(manifest, later, later);
    const second = await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
    expect(second).not.toEqual(first);
    expect((second as TestCatalog).marker).toBe("v2");
    // digest 变化原地覆盖：缓存条目数仍为 1，不残留旧项。
    expect(catalogCacheSizeForTests()).toBe(1);
  });

  it("RWD-FUP-01：同长度改写并拨回 mtime 后不再命中旧结果", async () => {
    const dir = schemaDir("conn-a");
    await mkdir(dir, { recursive: true });
    const manifest = path.join(dir, "a.yaml");
    await writeFile(manifest, "tables:\n  t1:\n    table: p1\n");
    const pinned = new Date(Date.now() - 60_000);
    await utimes(manifest, pinned, pinned);
    const first = await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(first.physicalNames["a.t1"]).toBe("p1");
    await writeFile(manifest, "tables:\n  t1:\n    table: p2\n");
    await utimes(manifest, pinned, pinned);
    const second = await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(second.physicalNames["a.t1"]).toBe("p2");
  });

  it("RWD-FUP-01：同名删除重建、同大小并拨回 mtime 后不再命中旧结果", async () => {
    const dir = schemaDir("conn-a");
    await mkdir(dir, { recursive: true });
    const manifest = path.join(dir, "a.yaml");
    await writeFile(manifest, "tables:\n  t1:\n    table: p1\n");
    const pinned = new Date(Date.now() - 60_000);
    await utimes(manifest, pinned, pinned);
    const first = await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(first.physicalNames["a.t1"]).toBe("p1");
    await rm(manifest);
    await writeFile(manifest, "tables:\n  t1:\n    table: p3\n");
    await utimes(manifest, pinned, pinned);
    const second = await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(second.physicalNames["a.t1"]).toBe("p3");
  });

  it("TTL：条目新鲜时命中；超过 ttlMs 后强制 miss", async () => {
    await seedManifest("conn-a");
    catalogCacheInternals.ttlMs = 60_000;
    let now = 1_000_000;
    catalogCacheInternals.now = () => now;
    const counter = stubScan(() => makeCatalog("v1"));
    await scannedTableCatalogCached(projectRoot, "conn-a");
    now += 59_999;
    await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(counter.scans()).toBe(1);
    now += 2; // 越过 expiresAt
    await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
  });

  it("single-flight：同键并发共享同一扫盘，telemetry 报 1×首扫＋4×coalesced", async () => {
    await seedManifest("conn-a");
    const counter = stubScan(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return makeCatalog("v1");
    });
    const telemetry: CatalogCacheTelemetry[] = [];
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        scannedTableCatalogCached(projectRoot, "conn-a", { telemetry: (info) => telemetry.push(info) })
      )
    );
    expect(counter.scans()).toBe(1);
    for (const result of results) {
      expect(result).toEqual(results[0]);
    }
    expect(telemetry.filter((info) => info.coalesced).length).toBe(4);
    expect(telemetry.filter((info) => !info.coalesced && !info.cacheHit).length).toBe(1);
  });

  it("在途期间 Manifest 变更（digest 变化）不误合并旧结果", async () => {
    await seedManifest("conn-a");
    let releaseFirst: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let first = true;
    const counter = stubScan(async () => {
      if (first) {
        first = false;
        await gate;
        return makeCatalog("old");
      }
      return makeCatalog("new");
    });
    const firstCall = scannedTableCatalogCached(projectRoot, "conn-a");
    await vi.waitFor(() => expect(catalogInflightSizeForTests()).toBe(1));
    // 在途期间修改 Manifest mtime → 新请求 digest 变化，不得复用旧 Promise。
    const manifest = path.join(schemaDir("conn-a"), "a.yaml");
    const later = new Date(Date.now() + 5_000);
    await utimes(manifest, later, later);
    const second = await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
    expect((second as TestCatalog).marker).toBe("new");
    releaseFirst();
    expect(((await firstCall) as TestCatalog).marker).toBe("old");
  });

  it("禁负缓存：扫盘失败不写缓存、inflight 清理，下次调用重新扫盘", async () => {
    await seedManifest("conn-a");
    let fail = true;
    const counter = stubScan(async () => {
      if (fail) throw new Error("forced scan failure");
      return makeCatalog("v1");
    });
    await expect(scannedTableCatalogCached(projectRoot, "conn-a")).rejects.toThrow("forced scan failure");
    expect(catalogCacheSizeForTests()).toBe(0);
    // finally 清理：inflight 不残留，下一次调用不被卡死。
    fail = false;
    const result = await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
    expect(result.logicalNames).toEqual(["a.t1"]);
    expect(catalogCacheSizeForTests()).toBe(1);
  });

  it("隔离副本：改写命中结果不影响缓存中的共享对象", async () => {
    await seedManifest("conn-a");
    stubScan(() => makeCatalog("v1"));
    const first = await scannedTableCatalogCached(projectRoot, "conn-a");
    first.physicalNames["a.t1"] = "mutated";
    first.logicalNames.push("b.t2");
    first.physicalTables.add("b.t2");
    const second = await scannedTableCatalogCached(projectRoot, "conn-a");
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
    await scannedTableCatalogCached(projectRoot, "conn-1");
    await scannedTableCatalogCached(projectRoot, "conn-2");
    expect(catalogCacheSizeForTests()).toBe(2);
    await scannedTableCatalogCached(projectRoot, "conn-3");
    expect(catalogCacheSizeForTests()).toBe(2);
    expect(counter.scans()).toBe(3);
    // conn-1 最旧被淘汰：再次访问触发新扫盘；此次写入又把当时的最旧 conn-2 淘汰。
    await scannedTableCatalogCached(projectRoot, "conn-1");
    expect(counter.scans()).toBe(4);
    // conn-2 已被淘汰：重新扫盘；此写入又淘汰当时最旧的 conn-3。
    await scannedTableCatalogCached(projectRoot, "conn-2");
    expect(counter.scans()).toBe(5);
    // conn-1 上次刚写入（刷新插入序）：命中不再扫盘；conn-3 已被淘汰：重新扫盘。
    await scannedTableCatalogCached(projectRoot, "conn-1");
    expect(counter.scans()).toBe(5);
    await scannedTableCatalogCached(projectRoot, "conn-3");
    expect(counter.scans()).toBe(6);
  });

  it("写路径默认直扫：scannedTableCatalog 不读也不写缓存", async () => {
    await seedManifest("conn-a");
    const counter = stubScan(() => makeCatalog("v1"));
    // 先暖缓存，证明直扫不命中。
    await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(counter.scans()).toBe(1);
    expect(catalogCacheSizeForTests()).toBe(1);
    const direct = await scannedTableCatalog(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
    // 直扫也不写缓存：随后 cached 读仍命中原条目。
    expect(catalogCacheSizeForTests()).toBe(1);
    await scannedTableCatalogCached(projectRoot, "conn-a");
    expect(counter.scans()).toBe(2);
    expect(direct.logicalNames).toEqual(["a.t1"]);
  });
});

describe("REQ-0158 HTTP PUT enabled-tables bypass", () => {
  let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
  let previousAuth: string | undefined;
  let previousAuditDb: string | undefined;
  let previousDeploymentMode: string | undefined;

  beforeEach(async () => {
    previousRoot = process.env.KTX_PROJECT_ROOT;
    previousContentRoot = process.env.LUCY_CONTENT_ROOT;
    previousAuth = process.env.LUCY_WEBUI_AUTH;
    previousAuditDb = process.env.LUCY_AUDIT_DB;
    previousDeploymentMode = process.env.LUCY_DEPLOYMENT_MODE;
    // 与 access-write-status.test.ts 同布局：LUCY_CONTENT_ROOT="." → <root>/semantic-layer/...
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_WEBUI_AUTH = "off";
    process.env.LUCY_DEPLOYMENT_MODE = "development";
    process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
    await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
    resetAuditDbForTests();
  });

  afterEach(() => {
    closeSecurityStore();
    resetAuditDbForTests();
    process.env.KTX_PROJECT_ROOT = previousRoot;
    process.env.LUCY_CONTENT_ROOT = previousContentRoot;
    process.env.LUCY_WEBUI_AUTH = previousAuth;
    if (previousDeploymentMode === undefined) delete process.env.LUCY_DEPLOYMENT_MODE;
    else process.env.LUCY_DEPLOYMENT_MODE = previousDeploymentMode;
    if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
    else process.env.LUCY_AUDIT_DB = previousAuditDb;
  });

  it("PUT dryRun 校验直扫磁盘：暖缓存后新增 Manifest 表仍可见（不脏读短缓存）", async () => {
    await writeFile(path.join(projectRoot, "ktx.yaml"), `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables: []
`, "utf8");
    const dir = path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "dataforai.yaml"), "tables:\n  t1:\n");
    let extra = false;
    const counter = stubScan(() => {
      const base = makeCatalog("v1");
      if (extra) {
        base.entries.push({ logicalName: "dataforai.extra", physicalName: "dataforai.extra" });
        base.logicalNames.push("dataforai.extra");
        base.physicalNames["dataforai.extra"] = "dataforai.extra";
        base.physicalTables.add("dataforai.extra");
      }
      return base;
    });

    // 暖缓存（只含 a.t1）。
    await scannedTableCatalogCached(projectRoot, "mysql-aliyun");
    expect(counter.scans()).toBe(1);
    extra = true;

    const app = buildServer();
    await app.ready();
    try {
      // 若 PUT 校验命中短缓存，将因 dataforai.extra 不在清单而 400 TABLE_NOT_SCANNED。
      const response = await request(app.server)
        .put("/api/connections/mysql-aliyun/enabled-tables")
        .send({ dryRun: true, enabledTables: ["dataforai.extra"] })
        .expect(200);
      expect(response.body.ok).toBe(true);
      expect(response.body.data.newEnabledTables).toEqual(["dataforai.extra"]);
      expect(counter.scans()).toBe(2);
    } finally {
      await app.close();
    }
  });

  it("real scanCatalogFromDisk + readProject reflect immediate on-disk edits via readCatalogYaml", async () => {
    const ktxPath = path.join(projectRoot, "ktx.yaml");
    await writeFile(
      ktxPath,
      `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables: []
`,
      "utf8"
    );
    const dir = path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema");
    await mkdir(dir, { recursive: true });
    const schemaFile = path.join(dir, "dataforai.yaml");
    await writeFile(schemaFile, "tables:\n  t1:\n    table: dataforai.t1\n", "utf8");

    const firstCatalog = await scannedTableCatalog(projectRoot, "mysql-aliyun");
    expect(firstCatalog.logicalNames).toEqual(["dataforai.t1"]);
    const firstProject = await readProject(projectRoot);
    expect(firstProject.connections[0]?.enabledTables).toEqual([]);

    // Same-second overwrite with changed content length/size must bypass stale YAML cache entries.
    await writeFile(
      schemaFile,
      "tables:\n  t1:\n    table: dataforai.t1\n  t2:\n    table: dataforai.t2\n",
      "utf8"
    );
    await writeFile(
      ktxPath,
      `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.t1
`,
      "utf8"
    );

    const secondCatalog = await scannedTableCatalog(projectRoot, "mysql-aliyun");
    expect(secondCatalog.logicalNames).toEqual(["dataforai.t1", "dataforai.t2"]);
    const secondProject = await readProject(projectRoot);
    expect(secondProject.connections[0]?.enabledTables).toEqual(["dataforai.t1"]);
  });
});
