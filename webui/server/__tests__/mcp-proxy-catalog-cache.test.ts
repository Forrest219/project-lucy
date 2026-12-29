import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commitEffectivePolicy, getPolicyRuntimeStatus } from "../proxy/acl";
import { recallObservedToolNames, resetObservedToolNamesForTests } from "../proxy/observed-tool-names";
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

function accessYaml(agentATables: string[], agentBSchema = true): string {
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
        - lucy_catalog${agentBSchema ? "\n        - lucy_read_source" : ""}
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

// Only the transport to KTX is synthetic. The proxy must list the local
// tools, project them and remember exactly what this caller received.
const upstream = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const rpc = JSON.parse(body);
  res.writeHead(rpc.method === "tools/list" ? 200 : 400, { "content-type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [] } }));
});

beforeAll(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("KTX_INTERNAL_TOKEN", randomUUID());
  vi.stubEnv("LUCY_PROXY_UPSTREAM_HOST", "127.0.0.1");
  vi.stubEnv("LUCY_PROXY_UPSTREAM_PORT", String((upstream.address() as AddressInfo).port));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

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
  resetObservedToolNamesForTests();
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

async function listedTools(port: number, token: string, profile: "legacy" | "canonical" = "canonical"): Promise<string[]> {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "x-mcp-tool-profile": profile },
    body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method: "tools/list", params: {} })
  });
  const rpc = await response.json() as { result: { tools: Array<{ name: string }> } };
  return rpc.result.tools.map(({ name }) => name).sort();
}

async function callLucyCatalog(
  port: number, token: string, id: string, profile: "legacy" | "canonical" = "canonical", name = "lucy_catalog"
): Promise<CatalogResponse> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "x-mcp-tool-profile": profile },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: {} }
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
  it("uses the current canonical tools/list for count repairs and leaves legacy guidance alone", async () => {
    await withProxy(async (port) => {
      async function count(token: string, legacy = false) {
        const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}`,
            "x-mcp-tool-profile": legacy ? "legacy" : "canonical" },
          body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method: "tools/call", params: {
            name: legacy ? "lucy_query" : "data_query_run",
            arguments: { connectionId: "mysql-aliyun", measures: [{ expr: "count(*)", name: "n" }] }
          } })
        });
        const body = await res.json() as { result: { isError?: boolean; content: Array<{ text: string }> } };
        expect(body.result.isError).toBe(true);
        expect(JSON.parse(body.result.content[0]!.text)).toMatchObject({
          reason: "count_without_source", repair: expect.stringContaining("count(<来源>.<列>)")
        });
        return JSON.stringify(body);
      }
      expect(await count(TOKEN_A)).not.toMatch(/data_schema_get|lucy_read_source/);
      expect(await listedTools(port, TOKEN_A)).toEqual(expect.arrayContaining(["data_schema_get", "data_query_run"]));
      const visible = await count(TOKEN_A);
      expect(visible).toMatch(/data_schema_get.*同一条查询/);
      expect(visible).not.toMatch(/lucy_read_source|lucy_query/);
      expect(await count(TOKEN_A, true)).toContain("lucy_read_source");
      expect(await count(TOKEN_B)).not.toMatch(/data_schema_get|lucy_read_source/);
      await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"),
        accessYaml(["dataforai.cache_alpha_src"], false), "utf8");
      await commitEffectivePolicy();
      expect(await count(TOKEN_A)).not.toMatch(/data_schema_get|lucy_read_source/);
      expect(await listedTools(port, TOKEN_B)).not.toContain("data_schema_get");
      expect(await count(TOKEN_B)).not.toMatch(/data_schema_get|lucy_read_source/);
    });
  });

  it("projects catalog examples after L2 lookup for this identity, token, policy and profile only", async () => {
    await withProxy(async (port) => {
      const agent = "catalog_cache_agent_a";
      const prefix = tokenHash(TOKEN_A).slice(0, 19);
      const version = getPolicyRuntimeStatus().policyVersion;
      const listed = await listedTools(port, TOKEN_A);
      expect(listed).toEqual(expect.arrayContaining(["data_catalog_list", "data_schema_get"]));
      expect(recallObservedToolNames(agent, prefix, version)).toEqual(listed);
      expect(recallObservedToolNames(agent, "other-token", version)).toBeUndefined();
      const first = await callLucyCatalog(port, TOKEN_A, "canonical", "canonical");
      expect(first.examples[0]).toContain('Call data_schema_get with {"connectionId":"mysql-aliyun","sourceName":"cache_alpha_src"}');
      const legacy = await callLucyCatalog(port, TOKEN_A, "legacy", "legacy");
      expect(legacy.examples[0]).toBe(first.examples[0]!.replace("data_schema_get", "lucy_read_source"));
      expect(legacy.sources).toEqual(first.sources);
      expect(catalogCacheStats().l2.hits).toBe(1);
      const peer = await callLucyCatalog(port, TOKEN_B, "peer", "canonical");
      expect(peer.examples).toEqual(["Check tools/list for available operations."]);
      await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"),
        accessYaml(["dataforai.cache_alpha_src", "dataforai.cache_beta_src"], false), "utf8");
      await commitEffectivePolicy();
      expect(getPolicyRuntimeStatus().policyVersion).not.toBe(version);
      expect((await callLucyCatalog(port, TOKEN_A, "stale", "canonical")).examples).toEqual(peer.examples);
      expect(await listedTools(port, TOKEN_B)).not.toContain("data_schema_get");
      const hidden = await callLucyCatalog(port, TOKEN_B, "hidden", "canonical");
      expect(hidden.examples.join(" ")).not.toMatch(/lucy_read_source|data_schema_get/);
      expect(hidden.examples[0]).toContain("data_query_run");
      expect(hidden.examples[0]).toContain("verified source and field identifiers");
    });
  });

  it("projects the uncached query call without rewriting a declared measure or suggesting an unlisted tool", async () => {
    process.env.LUCY_CATALOG_CACHE_DISABLED = "true";
    await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "cache_alpha_src.yaml"),
      OVERLAY_YAML + "measures:\n  - name: lucy_query\n    expr: count(*)\n", "utf8");
    await withProxy(async (port) => {
      expect(await listedTools(port, TOKEN_A)).toContain("data_query_run");
      const first = await callLucyCatalog(port, TOKEN_A, "query", "canonical");
      expect(first.examples[0]).toContain("call data_query_run with");
      expect(first.examples[0]).toContain('"cache_alpha_src.lucy_query"');
      const peer = await callLucyCatalog(port, TOKEN_B, "peer", "canonical");
      expect(peer.examples.join(" ")).not.toMatch(/lucy_query|data_query_run/);
    });
  });

  it("projects the generated read guide per request without modifying the shared L2 payload", async () => {
    await withProxy(async (port) => {
      await listedTools(port, TOKEN_A);
      const canonical = await callLucyCatalog(port, TOKEN_A, "canonical", "canonical", "data_catalog_list");
      const legacy = await callLucyCatalog(port, TOKEN_A, "legacy", "legacy");
      const again = await callLucyCatalog(port, TOKEN_A, "canonical-via-alias");
      expect(canonical.examples[0]).toMatch(/^Call data_schema_get with /);
      expect(legacy.examples).toEqual([canonical.examples[0]!.replace(/^Call data_schema_get /, "Call lucy_read_source ")]);
      expect(legacy.sources).toEqual(canonical.sources);
      expect(again).toEqual(canonical);
      expect(catalogCacheStats().l2.hits).toBe(2);
    });
  });

  it.each(["query-only", "query-and-freshness", "freshness-only"])(
    "does not advertise a source definition after read revocation (%s)", async (role) => {
      await withProxy(async (port) => {
        await listedTools(port, TOKEN_A);
        const before = await callLucyCatalog(port, TOKEN_A, "before-read-revocation");
        expect(before.examples[0]).toContain("data_schema_get");
        const tools = role === "query-only" ? ["lucy_query"] : role === "freshness-only"
          ? ["lucy_freshness"] : ["lucy_query", "lucy_freshness"];
        const yaml = accessYaml(["dataforai.cache_alpha_src", "dataforai.cache_beta_src"])
          .replace("        - lucy_read_source\n        - lucy_query", tools.map(t => `        - ${t}`).join("\n"));
        await writeFile(path.join(projectRoot, "webui/config/access.yaml"), yaml);
        await commitEffectivePolicy();
        for (const profile of ["canonical", "legacy"] as const) {
          await listedTools(port, TOKEN_A, profile);
          const result = await callLucyCatalog(port, TOKEN_A, role + profile, profile);
          expect(result.sources).toEqual(before.sources);
          expect(result.examples.join(" ")).not.toMatch(/lucy_read_source|data_schema_get/);
          if (role === "freshness-only") {
            expect(result.examples).toEqual([]);
          } else {
            const guide = result.examples.join(" ");
            expect(guide).toContain(profile === "canonical" ? "data_query_run" : "lucy_query");
            expect(guide).toContain("verified source and field identifiers");
            expect(guide).toContain("Do not guess or repeat");
          }
        }
      });
    }
  );

  it("preserves business field names in a generated query and hides it when query is revoked", async () => {
    const access = accessYaml(["dataforai.cache_alpha_src"]).replace("        - lucy_catalog", "        - kx_catalog");
    const file = path.join(projectRoot, "webui/config/access.yaml");
    await writeFile(file, access);
    await writeFile(path.join(projectRoot, "semantic-layer/mysql-aliyun/cache_alpha_src.yaml"),
      OVERLAY_YAML + "measures:\n  - name: lucy_query\ndimensions:\n  - name: lucy_read_source\n");
    await commitEffectivePolicy();
    await withProxy(async (port) => {
      await listedTools(port, TOKEN_A);
      const canonical = await callLucyCatalog(port, TOKEN_A, "query-canonical", "canonical", "kx_catalog");
      const legacy = await callLucyCatalog(port, TOKEN_A, "query-legacy", "legacy", "kx_catalog");
      expect(canonical.examples[0]).toContain(", call data_query_run with exactly this shape:");
      expect(canonical.examples[0]).toContain("cache_alpha_src.lucy_query");
      expect(canonical.examples[0]).toContain("cache_alpha_src.lucy_read_source");
      expect(legacy.examples[0]).toBe(canonical.examples[0]!.replace(", call data_query_run ", ", call lucy_query "));
      await writeFile(file, access.replace("        - lucy_query\n", ""));
      await commitEffectivePolicy();
      await listedTools(port, TOKEN_A);
      const revoked = await callLucyCatalog(port, TOKEN_A, "query-revoked", "canonical", "kx_catalog");
      expect(revoked.examples.join(" ")).not.toMatch(/lucy_query|data_query_run/);
    });
  });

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
