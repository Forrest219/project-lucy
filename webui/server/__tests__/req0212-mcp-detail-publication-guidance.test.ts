/**
 * REQ-0212 — real MCP production entry for publication guidance on missing proof.
 * Exercises buildProxy → /mcp tools/call (not a mocked recovery helper).
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLISH_COORDINATOR_LOCK_REL } from "../publish-coordinator.js";
import { publishDetailFixture } from "./helpers/detail-publish.js";

const TOKEN_A = "pg-mcp-token-a";
const INTERNAL_TOKEN = "pg-mcp-internal";
const hash = (token: string) => "sha256:" + createHash("sha256").update(token).digest("hex");

const ACCESS_YAML = `users:
  - id: agent_a
    name: Agent A
    enabled: true
    tokens:
      - hash: "${hash(TOKEN_A)}"
        label: a
        created: 2026-12-14
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: row_id
      - name: region
      - name: sales
      - name: secret
`;

let projectRoot: string;
const saved: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_AUDIT_DB",
  "KTX_INTERNAL_TOKEN",
  "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT",
  "LUCY_CONTENT_ROOT"
] as const;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-pg-mcp-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    SCHEMA_YAML,
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"),
    "name: superstore_orders\ngrain:\n  - row_id\n",
    "utf8"
  );
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.LUCY_CONTENT_ROOT = ".";
  delete process.env.LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION;
  delete process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
});

afterEach(async () => {
  try {
    const { publicationGuidanceTestHooks } = await import("../proxy/mcp-proxy");
    delete publicationGuidanceTestHooks.beforeOutboundRecheck;
    delete publicationGuidanceTestHooks.forceOutboundAclUnverifiable;
  } catch {
    // Module may not have been imported in this case.
  }
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  await rm(projectRoot, { recursive: true, force: true });
});

const ACCESS_YAML_REVOKED = `users:
  - id: agent_a
    name: Agent A
    enabled: true
    tokens:
      - hash: "${hash(TOKEN_A)}"
        label: a
        created: 2026-12-14
    allow:
      connections:
        - mysql-aliyun
      tables: []
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
defaults:
  deny_tools: []
`;

async function revokeAgentTableAccess(root: string): Promise<void> {
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML_REVOKED, "utf8");
  const { invalidateAccessConfigCache } = await import("../proxy/identity.js");
  invalidateAccessConfigCache();
  // Mid-flight revoke must rebuild the effective policy snapshot, not only drop YAML cache.
  const { commitEffectivePolicy } = await import("../proxy/acl.js");
  await commitEffectivePolicy();
}

async function latestDeniedAudit(): Promise<{ outcome: string; error_detail: string | null } | undefined> {
  await new Promise((resolve) => setTimeout(resolve, 80));
  const { getAuditDb } = await import("../admin/audit.js");
  const db = await getAuditDb();
  return db
    .prepare(
      "SELECT outcome, error_detail FROM access_log WHERE user_id = ? AND tool = ? ORDER BY id DESC LIMIT 1"
    )
    .get("agent_a", "lucy_query") as { outcome: string; error_detail: string | null } | undefined;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

type Seen = { toolName?: string };

async function startProxy(
  seen: Seen[] = [],
  options: { publish?: boolean } = {}
): Promise<{ close: () => Promise<void>; port: number }> {
  if (options.publish !== false) await publishDetailFixture(projectRoot);
  const upstream: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const raw = await readBody(req);
    let body: Record<string, unknown> | undefined;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      body = undefined;
    }
    const params = body?.params as { name?: string } | undefined;
    seen.push({ toolName: params?.name });
    if (body?.method === "initialize") {
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "ktx-s1" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion: "2024-11-05",
            serverInfo: { name: "ktx", version: "0" },
            capabilities: { tools: {} }
          }
        })
      );
      return;
    }
    if (body?.method === "notifications/initialized") {
      res.writeHead(202);
      res.end();
      return;
    }
    if (body?.method === "tools/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            tools: [
              { name: "sl_query", description: "internal", inputSchema: { type: "object" } },
              { name: "sl_read_source", description: "internal", inputSchema: { type: "object" } }
            ]
          }
        })
      );
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: body?.id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify({ rows: [{ region: "East", sales: 1 }], truncated: false })
            }
          ]
        }
      })
    );
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  };
}

async function call(
  port: number,
  id: string,
  name: string,
  args?: unknown
): Promise<{ text: string; data?: Record<string, unknown> }> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN_A}`,
      "mcp-session-id": "sess-pg"
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, ...(args === undefined ? {} : { arguments: args }) }
    })
  });
  const body = (await res.json()) as {
    result?: { content?: Array<{ text?: string }>; data?: Record<string, unknown> };
  };
  return { text: body.result?.content?.[0]?.text ?? "", data: body.result?.data };
}

async function writeActiveReleaseAndLock(
  root: string,
  releaseId: string,
  scope: { connectionId: string; sourceName: string }
): Promise<void> {
  await writeFile(
    path.join(root, ".ktx-ui", "semantic-asset-releases.json"),
    JSON.stringify({
      version: 1,
      records: [
        {
          id: releaseId,
          createdAt: "2026-12-14T08:08:42.000Z",
          actor: "admin",
          status: "reindexing",
          connectionIds: [scope.connectionId],
          files: [],
          changedSources: [scope],
          validation: { ok: true, results: [] }
        }
      ]
    }),
    "utf8"
  );
  await writeFile(
    path.join(root, PUBLISH_COORDINATOR_LOCK_REL),
    JSON.stringify({
      kind: "batch_import",
      operationId: "op-reindex",
      acquiredAt: new Date().toISOString(),
      pid: process.pid,
      releaseId,
      phase: "reindexing"
    }),
    "utf8"
  );
}

const DETAIL_ARGS = {
  connectionId: "mysql-aliyun",
  dimensions: [{ field: "superstore_orders.region" }],
  limit: 10
};

const MEASURE_ARGS = {
  connectionId: "mysql-aliyun",
  measures: ["superstore_orders.sales"],
  dimensions: [{ field: "superstore_orders.region" }]
};

describe("REQ-0212 MCP production entry · publication guidance", () => {
  it("missing proof without active release → governance handoff, no sync advice", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen, { publish: false });
    try {
      const out = await call(proxy.port, "missing-proof", "lucy_query", DETAIL_ARGS);
      expect(out.data?.detail_reason).toBe("definition_or_generation_unavailable");
      expect(out.data?.recovery).toMatchObject({
        owner: "governance",
        action: "handoff",
        phase: "planning",
        executionStatus: "not_executed"
      });
      expect(String((out.data?.recovery as { hint?: string })?.hint ?? out.text)).toContain("治理人员");
      expect(out.text).not.toMatch(/执行「同步索引」|run_sync_index/);
      expect(JSON.stringify(out)).not.toMatch(/rel_\d|check_release_status/);
      expect((out.data?.next_step as { retryable?: boolean } | undefined)?.retryable).toBe(false);
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
    } finally {
      await proxy.close();
    }
  });

  it("related active reindex → wait hint, asker retry, no batch leak or sync advice", async () => {
    const releaseId = "rel_20261214_080842_683_d50aa74c";
    await writeActiveReleaseAndLock(projectRoot, releaseId, {
      connectionId: "mysql-aliyun",
      sourceName: "superstore_orders"
    });
    const seen: Seen[] = [];
    const proxy = await startProxy(seen, { publish: false });
    try {
      const out = await call(proxy.port, "active-reindex", "lucy_query", DETAIL_ARGS);
      expect(out.data?.detail_reason).toBe("definition_or_generation_unavailable");
      expect(out.data?.recovery).toMatchObject({
        owner: "asker",
        action: "retry_same_request",
        phase: "planning",
        executionStatus: "not_executed"
      });
      expect(String((out.data?.recovery as { hint?: string }).hint)).toContain("正在发布");
      expect(out.text).toContain("正在发布");
      expect(out.text).not.toMatch(/同步索引/);
      expect(JSON.stringify(out)).not.toContain(releaseId);
      expect((out.data?.next_step as { retryable?: boolean }).retryable).toBe(true);
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
    } finally {
      await proxy.close();
    }
  });

  it("same-name release on another connection does not become a wait hint", async () => {
    const releaseId = "rel_cross_name_only";
    await writeActiveReleaseAndLock(projectRoot, releaseId, {
      connectionId: "hive-jd",
      sourceName: "superstore_orders"
    });
    const proxy = await startProxy([], { publish: false });
    try {
      const out = await call(proxy.port, "cross-name", "lucy_query", DETAIL_ARGS);
      expect(out.data?.detail_reason).toBe("definition_or_generation_unavailable");
      expect(out.data?.recovery).toMatchObject({
        owner: "governance",
        action: "handoff",
        phase: "planning",
        executionStatus: "not_executed"
      });
      expect(String((out.data?.recovery as { hint?: string }).hint)).toContain("无法确认");
      expect(out.text).not.toContain("正在发布");
      expect(JSON.stringify(out)).not.toContain(releaseId);
    } finally {
      await proxy.close();
    }
  });

  it("field exposure denial is not rewritten as missing publication proof", async () => {
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"),
      "name: superstore_orders\ngrain:\n  - secret\n",
      "utf8"
    );
    await publishDetailFixture(projectRoot, {
      ["mysql-aliyun\0dataforai\0superstore_orders"]: JSON.stringify({
        version: 1,
        source: {
          connectionId: "mysql-aliyun",
          schema: "dataforai",
          sourceName: "superstore_orders"
        },
        excluded_columns: ["secret"]
      })
    });
    const seen: Seen[] = [];
    const proxy = await startProxy(seen, { publish: false });
    try {
      const out = await call(proxy.port, "hidden-grain", "lucy_query", DETAIL_ARGS);
      expect(out.data?.detail_reason).toBe("grain_not_exposed");
      expect(out.data?.recovery).toBeUndefined();
      expect(out.text).not.toContain("正在发布");
      expect(out.text).not.toContain("治理人员");
      expect(JSON.stringify(out)).not.toContain("secret");
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
    } finally {
      await proxy.close();
    }
  });

  it("authorized aggregate query remains available when publication is proven", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen, { publish: true });
    try {
      const out = await call(proxy.port, "aggregate-ok", "lucy_query", MEASURE_ARGS);
      expect(out.text).not.toContain("Access denied");
      expect(out.data?.detail_reason).toBeUndefined();
      expect(seen.some((s) => s.toolName === "sl_query")).toBe(true);
    } finally {
      await proxy.close();
    }
  });

  it("pre-send revoke during related publish wait → library auth denial, no guidance/batch", async () => {
    const releaseId = "rel_20261214_presend_revoke";
    await writeActiveReleaseAndLock(projectRoot, releaseId, {
      connectionId: "mysql-aliyun",
      sourceName: "superstore_orders"
    });
    const seen: Seen[] = [];
    const proxy = await startProxy(seen, { publish: false });
    const mcp = await import("../proxy/mcp-proxy");
    mcp.publicationGuidanceTestHooks.beforeOutboundRecheck = async () => {
      await revokeAgentTableAccess(projectRoot);
    };
    try {
      const out = await call(proxy.port, "presend-revoke", "lucy_query", DETAIL_ARGS);
      expect(out.text).toMatch(/^Access denied: table_forbidden:/);
      expect(out.text).not.toContain("正在发布");
      expect(out.text).not.toContain("治理人员");
      expect(out.data?.recovery).toBeUndefined();
      expect(out.data?.detail_reason).toBeUndefined();
      expect((out.data as { next_step?: unknown } | undefined)?.next_step).toBeUndefined();
      expect(JSON.stringify(out)).not.toContain(releaseId);
      expect(JSON.stringify(out)).not.toMatch(/check_release_status|run_sync_index/);
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
      const audit = await latestDeniedAudit();
      expect(audit?.outcome).toBe("denied");
      expect(String(audit?.error_detail ?? "")).toMatch(/^table_forbidden:/);
    } finally {
      await proxy.close();
    }
  });

  it("cold table revoke matches pre-send revoke denial shape (no governance handoff)", async () => {
    await revokeAgentTableAccess(projectRoot);
    const proxy = await startProxy([], { publish: false });
    try {
      const out = await call(proxy.port, "cold-revoke", "lucy_query", DETAIL_ARGS);
      expect(out.text).toMatch(/^Access denied: table_forbidden:/);
      expect(out.data?.recovery).toBeUndefined();
      expect(out.text).not.toContain("正在发布");
      expect(out.text).not.toContain("治理人员");
      const audit = await latestDeniedAudit();
      expect(audit?.outcome).toBe("denied");
      expect(String(audit?.error_detail ?? "")).toMatch(/^table_forbidden:/);
    } finally {
      await proxy.close();
    }
  });

  it("outbound ACL unverifiable after publish wait keeps base recovery (does not deny)", async () => {
    const releaseId = "rel_20261214_acl_unverifiable";
    await writeActiveReleaseAndLock(projectRoot, releaseId, {
      connectionId: "mysql-aliyun",
      sourceName: "superstore_orders"
    });
    const proxy = await startProxy([], { publish: false });
    const mcp = await import("../proxy/mcp-proxy");
    mcp.publicationGuidanceTestHooks.forceOutboundAclUnverifiable = true;
    try {
      const out = await call(proxy.port, "acl-unverifiable", "lucy_query", DETAIL_ARGS);
      // Unverifiable outbound ACL must not project wait guidance or invent auth denial.
      expect(out.data?.detail_reason).toBe("definition_or_generation_unavailable");
      expect(out.data?.recovery).toMatchObject({
        owner: "governance",
        action: "handoff",
        phase: "planning",
        executionStatus: "not_executed"
      });
      // Must not project wait guidance; base planning recovery stays (not asker retry).
      expect(out.text).not.toContain("正在发布");
      expect((out.data?.recovery as { action?: string }).action).not.toBe("retry_same_request");
      expect(JSON.stringify(out)).not.toContain(releaseId);
    } finally {
      await proxy.close();
    }
  });
});
