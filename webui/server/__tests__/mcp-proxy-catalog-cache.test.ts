import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commitEffectivePolicy } from "../proxy/acl";
import { catalogCacheStats, catalogCacheTestHooks, resetCatalogCacheForTests } from "../proxy/catalog-cache";
import { invalidateContentPathsCache } from "../paths";

// REQ-0133 Phase B / SC-02：lucy_catalog L1/L2 缓存行为验证。
// - 同 Agent 命中与未命中返回 100% 一致的 source 集合；
// - 撤权（access.yaml 写提交 → permissionGeneration 递增）后首次调用不得返回已撤 source；
// - access.yaml 变更不清 L1（L1 仅认 catalogEpoch）；
// - L1 跨 Agent 共享；低频指纹对账兜底无事件的外部描述改动；两层缓存均有硬上限。

const TOKEN_A = "catalog-cache-agent-a";
const TOKEN_B = "catalog-cache-agent-b";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

function accessYaml(agentATables: string[]): string {
  return `users:
  - id: catalog_cache_agent_a
    name: Catalog Cache Agent A
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN_A)}"
        label: cache-agent-a
        created: 2026-11-30
    allow:
      tables:
${agentATables.map((table) => `        - ${table}`).join("\n")}
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
  - id: catalog_cache_agent_b
    name: Catalog Cache Agent B
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN_B)}"
        label: cache-agent-b
        created: 2026-11-30
    allow:
      tables:
        - dataforai.cache_alpha_src
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
defaults:
  deny_tools: []
`;
}

const SCHEMA_YAML_V1 = `tables:
  cache_alpha_src:
    table: dataforai.cache_alpha_src
    descriptions:
      db: "Alpha enrichment description v1"
  cache_beta_src:
    table: dataforai.cache_beta_src
    descriptions:
      db: "Beta enrichment description v1"
`;

const SCHEMA_YAML_V2 = SCHEMA_YAML_V1.replace("Alpha enrichment description v1", "Alpha enrichment description v2");

const OVERLAY_YAML = `name: cache_alpha_src
table: dataforai.cache_alpha_src
grain:
  - dt
`;

let projectRoot: string;
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject(agentATables: string[]): Promise<void> {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-mcp-proxy-catalog-cache-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml(agentATables), "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML_V1, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "cache_alpha_src.yaml"), OVERLAY_YAML, "utf8");
}

beforeEach(async () => {
  resetCatalogCacheForTests();
  await makeProject([
    "dataforai.cache_alpha_src",
    "dataforai.cache_beta_src"
  ]);
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  invalidateContentPathsCache();
  await commitEffectivePolicy();
});

afterEach(async () => {
  invalidateContentPathsCache();
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  delete process.env.LUCY_CATALOG_CACHE_DISABLED;
  await rm(projectRoot, { recursive: true, force: true });
});

type CatalogResponse = {
  connections: string[];
  sources: Array<{ connectionId?: string; schema?: string; sourceName: string; table: string; description: string | null; descriptionState: string; grain?: string[] }>;
  examples: string[];
};

async function callLucyCatalog(port: number, token: string, id: string): Promise<CatalogResponse> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "lucy_catalog", arguments: {} }
    })
  });
  expect(res.status).toBe(200);
  const body = await res.json() as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
  expect(body.result?.isError).not.toBe(true);
  return JSON.parse(body.result?.content?.[0]?.text ?? "null") as CatalogResponse;
}

async function withProxy(run: (port: number) => Promise<void>): Promise<void> {
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  const port = (server.address() as AddressInfo).port;
  try {
    await run(port);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
}

describe("REQ-0133 Phase B lucy_catalog L1/L2 cache", () => {
  it("returns 100% identical payloads on cache hit and cache miss for the same agent (SC-02)", async () => {
    await withProxy(async (port) => {
      const first = await callLucyCatalog(port, TOKEN_A, "cache-hit-1");
      const second = await callLucyCatalog(port, TOKEN_A, "cache-hit-2");
      expect(second).toEqual(first);
      const stats = catalogCacheStats();
      expect(stats.l2.misses).toBe(1);
      expect(stats.l2.hits).toBe(1);
      const alpha = first.sources.find((source) => source.sourceName === "cache_alpha_src");
      const beta = first.sources.find((source) => source.sourceName === "cache_beta_src");
      expect(alpha?.description).toBe("Alpha enrichment description v1");
      expect(alpha?.grain).toEqual(["dt"]);
      expect(beta?.description).toBe("Beta enrichment description v1");
    });
  });

  it("never returns a revoked source after permissionGeneration bump, and L1 survives the permission change", async () => {
    await withProxy(async (port) => {
      const before = await callLucyCatalog(port, TOKEN_A, "revoke-before");
      expect(before.sources.map((source) => source.sourceName).sort()).toEqual(["cache_alpha_src", "cache_beta_src"]);
      const epochBefore = catalogCacheStats().catalogEpoch;
      const l1HitsBefore = catalogCacheStats().l1.hits;

      await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml(["dataforai.cache_alpha_src"]), "utf8");
      await commitEffectivePolicy();

      const after = await callLucyCatalog(port, TOKEN_A, "revoke-after");
      expect(after.sources.map((source) => source.sourceName)).toEqual(["cache_alpha_src"]);
      expect(JSON.stringify(after)).not.toContain("cache_beta_src");
      const stats = catalogCacheStats();
      expect(stats.permissionGeneration).toBeGreaterThan(0);
      expect(stats.catalogEpoch).toBe(epochBefore);
      expect(stats.l1.hits).toBeGreaterThan(l1HitsBefore);
      expect(after.sources[0]?.description).toBe("Alpha enrichment description v1");
    });
  });

  it("shares L1 table enrichment across agents without re-enriching per agent", async () => {
    await withProxy(async (port) => {
      await callLucyCatalog(port, TOKEN_A, "share-agent-a");
      const l1HitsBefore = catalogCacheStats().l1.hits;
      const agentB = await callLucyCatalog(port, TOKEN_B, "share-agent-b");
      expect(agentB.sources.map((source) => source.sourceName)).toEqual(["cache_alpha_src"]);
      expect(agentB.sources[0]?.description).toBe("Alpha enrichment description v1");
      expect(agentB.sources[0]?.grain).toEqual(["dt"]);
      expect(catalogCacheStats().l1.hits).toBe(l1HitsBefore + 1);
    });
  });

  it("bumps catalogEpoch via fingerprint reconciliation when a description changes without any event", async () => {
    await withProxy(async (port) => {
      catalogCacheTestHooks.reconcileIntervalMs = 0;
      const before = await callLucyCatalog(port, TOKEN_A, "reconcile-before");
      expect(before.sources[0]?.description).toBe("Alpha enrichment description v1");
      const epochBefore = catalogCacheStats().catalogEpoch;

      await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML_V2, "utf8");
      const after = await callLucyCatalog(port, TOKEN_A, "reconcile-after");
      expect(after.sources[0]?.description).toBe("Alpha enrichment description v2");
      expect(catalogCacheStats().catalogEpoch).toBeGreaterThan(epochBefore);
    });
  });

  it("keeps results correct when L1 evicts entries over the entry cap", async () => {
    catalogCacheTestHooks.l1MaxEntries = 1;
    await withProxy(async (port) => {
      await callLucyCatalog(port, TOKEN_A, "l1-cap-a");
      expect(catalogCacheStats().l1.entries).toBe(1);
      const agentB = await callLucyCatalog(port, TOKEN_B, "l1-cap-b");
      expect(agentB.sources[0]?.description).toBe("Alpha enrichment description v1");
      expect(agentB.sources[0]?.grain).toEqual(["dt"]);
    });
  });

  it("keeps results correct when the L2 entry cap evicts older views", async () => {
    catalogCacheTestHooks.l2MaxEntries = 1;
    await withProxy(async (port) => {
      const agentAFirst = await callLucyCatalog(port, TOKEN_A, "l2-cap-a1");
      expect(catalogCacheStats().l2.entries).toBe(1);
      await callLucyCatalog(port, TOKEN_B, "l2-cap-b");
      expect(catalogCacheStats().l2.entries).toBe(1);
      const agentASecond = await callLucyCatalog(port, TOKEN_A, "l2-cap-a2");
      expect(agentASecond).toEqual(agentAFirst);
    });
  });

  it("stays correct with nothing cacheable under a tiny L2 byte cap", async () => {
    catalogCacheTestHooks.l2MaxTotalBytes = 1;
    await withProxy(async (port) => {
      const first = await callLucyCatalog(port, TOKEN_A, "l2-bytes-1");
      const second = await callLucyCatalog(port, TOKEN_A, "l2-bytes-2");
      expect(second).toEqual(first);
      const stats = catalogCacheStats();
      expect(stats.l2.entries).toBe(0);
      expect(stats.l2.misses).toBe(2);
      expect(stats.l2.hits).toBe(0);
    });
  });

  it("rollback switch serves the uncached baseline path", async () => {
    process.env.LUCY_CATALOG_CACHE_DISABLED = "true";
    await withProxy(async (port) => {
      const first = await callLucyCatalog(port, TOKEN_A, "rollback-1");
      const second = await callLucyCatalog(port, TOKEN_A, "rollback-2");
      expect(second).toEqual(first);
      const stats = catalogCacheStats();
      expect(stats.l2.entries).toBe(0);
      expect(stats.l2.hits).toBe(0);
    });
  });
});
