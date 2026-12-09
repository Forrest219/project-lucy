import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commitEffectivePolicy } from "../proxy/acl";
import {
  cachedLucyCatalog,
  catalogBuildSubscribersForTests,
  catalogCacheStats,
  catalogCacheTestHooks,
  detachedCatalogBuilds,
  resetCatalogCacheForTests
} from "../proxy/catalog-cache";
import { readEntryPerfCounters, resetEntryPerfCounters } from "../entry-performance-timing";
import { bumpCatalogEpoch, bumpPermissionGeneration } from "../proxy/epoch-counters";
import type { Identity } from "../proxy/identity";
import { invalidateContentPathsCache } from "../paths";

// REQ-0173 SC-13（Plan T09）：同代目录构建单飞。

const ACCESS_YAML = `users:
  - id: single_flight_agent
    name: Single Flight Agent
    enabled: true
    tokens:
      - hash: "sha256:${"a".repeat(64)}"
        label: single-flight
        created: 2026-12-09
    allow:
      tables:
        - dataforai.sf_alpha_src
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  sf_alpha_src:
    table: dataforai.sf_alpha_src
    descriptions:
      db: "Alpha"
`;

const OVERLAY_YAML = `name: sf_alpha_src
table: dataforai.sf_alpha_src
grain:
  - dt
`;

const IDENTITY: Identity = { userId: "single_flight_agent", tokenLabel: "single-flight", tokenHashPrefix: "sha256:aaaaaaaaaaaa" };

let projectRoot: string;
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

/** 等到在途构建的等待方分布与期望一致（按构建排序比较）。 */
async function waitForSubscribers(expected: number[]): Promise<void> {
  const want = [...expected].sort().join(",");
  for (let waited = 0; waited < 5000; waited += 5) {
    if ([...catalogBuildSubscribersForTests()].sort().join(",") === want) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`subscribers never reached ${want}: ${catalogBuildSubscribersForTests().join(",")}`);
}

beforeEach(async () => {
  resetCatalogCacheForTests();
  resetEntryPerfCounters();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-catalog-single-flight-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "sf_alpha_src.yaml"), OVERLAY_YAML, "utf8");
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  invalidateContentPathsCache();
  await commitEffectivePolicy();
});

afterEach(async () => {
  resetCatalogCacheForTests();
  invalidateContentPathsCache();
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0173 SC-13 catalog payload single-flight", () => {
  it("10 concurrent cold calls for the same agent and generation build once and get the single-build result", async () => {
    const gate = deferred();
    catalogCacheTestHooks.beforeBuild = () => gate.promise;
    const calls = Array.from({ length: 10 }, () => cachedLucyCatalog(IDENTITY));
    await waitForSubscribers([10]);
    gate.resolve();
    const results = await Promise.all(calls);
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(1);
    for (const result of results) expect(JSON.stringify(result)).toBe(JSON.stringify(results[0]));
    delete catalogCacheTestHooks.beforeBuild;
    resetCatalogCacheForTests();
    const single = await cachedLucyCatalog(IDENTITY);
    expect(JSON.stringify(single)).toBe(JSON.stringify(results[0]));
    expect(single.sources.map((source) => source.sourceName)).toEqual(["sf_alpha_src"]);
  });

  it("a failed build is removed so the next call for the same key builds again", async () => {
    const gate = deferred();
    let attempt = 0;
    catalogCacheTestHooks.beforeBuild = async () => {
      attempt += 1;
      if (attempt === 1) {
        await gate.promise;
        throw new Error("injected build failure");
      }
    };
    const pending = Promise.allSettled([cachedLucyCatalog(IDENTITY), cachedLucyCatalog(IDENTITY)]);
    await waitForSubscribers([2]);
    gate.resolve();
    const failed = await pending;
    expect(failed.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    const retried = await cachedLucyCatalog(IDENTITY);
    expect(retried.sources.map((source) => source.sourceName)).toEqual(["sf_alpha_src"]);
    expect(attempt).toBe(2);
  });

  it("an older build ending does not remove a newer in-flight build registered under the same key", async () => {
    const olderGate = deferred();
    const newerGate = deferred();
    let attempt = 0;
    const gatedBuild = async () => {
      attempt += 1;
      if (attempt === 1) {
        await olderGate.promise;
        throw new Error("injected older build failure");
      }
      await newerGate.promise;
    };
    catalogCacheTestHooks.beforeBuild = gatedBuild;
    const older = cachedLucyCatalog(IDENTITY);
    await waitForSubscribers([1]);
    resetCatalogCacheForTests();
    catalogCacheTestHooks.beforeBuild = gatedBuild;
    const newer = cachedLucyCatalog(IDENTITY);
    for (let waited = 0; attempt < 2 && waited < 5000; waited += 5) await new Promise((resolve) => setTimeout(resolve, 5));
    olderGate.resolve();
    await expect(older).rejects.toThrow("injected older build failure");
    const joined = cachedLucyCatalog(IDENTITY);
    newerGate.resolve();
    const [newerResult, joinedResult] = await Promise.all([newer, joined]);
    expect(attempt).toBe(2);
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(1);
    expect(JSON.stringify(joinedResult)).toBe(JSON.stringify(newerResult));
  });

  it("one subscriber cancelling only ends its own wait", async () => {
    const gate = deferred();
    catalogCacheTestHooks.beforeBuild = () => gate.promise;
    const controller = new AbortController();
    const cancelled = cachedLucyCatalog(IDENTITY, { signal: controller.signal });
    const survivor = cachedLucyCatalog(IDENTITY);
    await waitForSubscribers([2]);
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
    gate.resolve();
    const result = await survivor;
    expect(result.sources.map((source) => source.sourceName)).toEqual(["sf_alpha_src"]);
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(1);
  });

  it("a build that straddles a catalog generation change is neither cached nor joined by later calls", async () => {
    const gate = deferred();
    catalogCacheTestHooks.beforeBuild = () => gate.promise;
    const stale = cachedLucyCatalog(IDENTITY);
    await waitForSubscribers([1]);
    bumpCatalogEpoch();
    const fresh = cachedLucyCatalog(IDENTITY);
    await waitForSubscribers([1, 1]);
    gate.resolve();
    await Promise.all([stale, fresh]);
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(2);
    delete catalogCacheTestHooks.beforeBuild;
    const hitsBefore = catalogCacheStats().l2.hits;
    await cachedLucyCatalog(IDENTITY);
    expect(catalogCacheStats().l2.hits).toBe(hitsBefore + 1);
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(2);
  });

  it("an older-generation build finishing last never replaces the newer generation's cached payload", async () => {
    const schemaPath = path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml");
    const staleDone = deferred();
    let builds = 0;
    catalogCacheTestHooks.afterBuild = async () => {
      builds += 1;
      if (builds === 1) await staleDone.promise;
    };
    const stale = cachedLucyCatalog(IDENTITY);
    for (let waited = 0; builds < 1 && waited < 5000; waited += 5) await new Promise((resolve) => setTimeout(resolve, 5));
    await writeFile(schemaPath, SCHEMA_YAML.replace('"Alpha"', '"Beta"'), "utf8");
    bumpCatalogEpoch();
    const fresh = await cachedLucyCatalog(IDENTITY);
    staleDone.resolve();
    const staleResult = await stale;
    expect(JSON.stringify(staleResult)).toContain("Alpha");
    expect(JSON.stringify(fresh)).toContain("Beta");
    const next = await cachedLucyCatalog(IDENTITY);
    expect(next).toEqual(fresh);
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(2);
  });

  it("a build whose every waiter left still counts as detached work until it actually ends", async () => {
    const gate = deferred();
    catalogCacheTestHooks.beforeBuild = () => gate.promise;
    const controller = new AbortController();
    const waiting = cachedLucyCatalog(IDENTITY, { signal: controller.signal });
    await waitForSubscribers([1]);
    expect(detachedCatalogBuilds()).toBe(0);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    expect(detachedCatalogBuilds()).toBe(1);
    gate.resolve();
    for (let waited = 0; detachedCatalogBuilds() > 0 && waited < 5000; waited += 5) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(detachedCatalogBuilds()).toBe(0);
  });

  it("an already-cancelled caller does not start a build", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(cachedLucyCatalog(IDENTITY, { signal: controller.signal })).rejects.toBeTruthy();
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(0);
  });

  it("after a description reconcile bumps the epoch, the next call hits the entry built for the new epoch", async () => {
    await cachedLucyCatalog(IDENTITY);
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
      SCHEMA_YAML.replace("Alpha", "Alpha v2"),
      "utf8"
    );
    catalogCacheTestHooks.reconcileIntervalMs = 0;
    const epochBefore = catalogCacheStats().catalogEpoch;
    const rebuilt = await cachedLucyCatalog(IDENTITY);
    expect(catalogCacheStats().catalogEpoch).toBeGreaterThan(epochBefore);
    expect(rebuilt.sources[0]?.description).toBe("Alpha v2");
    catalogCacheTestHooks.reconcileIntervalMs = 60_000;
    const buildsBefore = readEntryPerfCounters().catalogPayloadBuilds;
    const hitsBefore = catalogCacheStats().l2.hits;
    const again = await cachedLucyCatalog(IDENTITY);
    expect(again).toEqual(rebuilt);
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(buildsBefore);
    expect(catalogCacheStats().l2.hits).toBe(hitsBefore + 1);
  });

  it("an L2 hit is not served when the permission generation moves during its reconcile await", async () => {
    const first = await cachedLucyCatalog(IDENTITY);
    expect(first.sources.map((source) => source.sourceName)).toEqual(["sf_alpha_src"]);
    const buildsBefore = readEntryPerfCounters().catalogPayloadBuilds;
    catalogCacheTestHooks.reconcileIntervalMs = 0;
    let fired = false;
    catalogCacheTestHooks.duringReconcileLoad = async () => {
      if (fired) return;
      fired = true;
      bumpPermissionGeneration();
    };
    await cachedLucyCatalog(IDENTITY);
    expect(fired).toBe(true);
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(buildsBefore + 1);
  });

  it("repeatedly joining and cancelling a slow build leaves no lingering waiters", async () => {
    const gate = deferred();
    catalogCacheTestHooks.beforeBuild = () => gate.promise;
    const anchor = new AbortController();
    const first = cachedLucyCatalog(IDENTITY, { signal: anchor.signal });
    await waitForSubscribers([1]);
    for (let i = 0; i < 50; i += 1) {
      const controller = new AbortController();
      const joined = cachedLucyCatalog(IDENTITY, { signal: controller.signal });
      await waitForSubscribers([2]);
      controller.abort();
      await expect(joined).rejects.toMatchObject({ name: "AbortError" });
      expect(catalogBuildSubscribersForTests()).toEqual([1]);
    }
    anchor.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(detachedCatalogBuilds()).toBe(1);
    gate.resolve();
    for (let waited = 0; detachedCatalogBuilds() > 0 && waited < 5000; waited += 5) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(readEntryPerfCounters().catalogPayloadBuilds).toBe(1);
  });
});
