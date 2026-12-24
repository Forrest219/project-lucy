/**
 * REQ-0230 T5 — Proxy 入口负控：连接别名、未解析、冲突、多源、未授权探测不可区分、
 * snapshot_id 拒绝。不启动 Docker，不以本文件代替 UAT。
 */

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateContentPathsCache } from "../paths";
import { resetFieldExposureRuntimeForTests } from "../proxy/field-exposure";
import { listGovernanceReaderBindingIdsForTests, resetGovernanceSnapshotStateForTests } from "../ops-evidence/governance-snapshot";
import { resetOpsEvidenceEnsureState, writeOpsEvidenceDigestStamp } from "../ops-evidence/readiness";

const OPS_TOKEN = "ops-gov-token";
const NO_OPS_TOKEN = "ops-gov-no-ops-token";
const AGENTS_ONLY_TOKEN = "ops-gov-agents-only-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

function readRequestBody(req: IncomingMessage): Promise<string> {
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

const ACCESS_YAML = `roles:
  lucy_ops_reader:
    permission_model_version: 2
    allow:
      connections: [lucy-ops]
      tableSelectors:
        - connection: lucy-ops
          schema: main
          names: [ops_calls, ops_call_tables, ops_agents, ops_tokens]
          row_access: all
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - data_query_run
        - data_schema_get
  lucy_ops_agents_only:
    permission_model_version: 2
    allow:
      connections: [lucy-ops]
      tableSelectors:
        - connection: lucy-ops
          schema: main
          names: [ops_agents]
          row_access: all
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - data_query_run
        - data_schema_get
  business_reader:
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders]
          row_access: all
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
users:
  - id: ops_agent
    name: Ops Agent
    enabled: true
    role: lucy_ops_reader
    tokens:
      - hash: "${tokenHash(OPS_TOKEN)}"
        label: ops
        created: 2026-12-24
  - id: agents_only_agent
    name: Agents Only
    enabled: true
    role: lucy_ops_agents_only
    tokens:
      - hash: "${tokenHash(AGENTS_ONLY_TOKEN)}"
        label: agents
        created: 2026-12-24
  - id: biz_agent
    name: Biz Agent
    enabled: true
    role: business_reader
    tokens:
      - hash: "${tokenHash(NO_OPS_TOKEN)}"
        label: biz
        created: 2026-12-24
`;

let projectRoot: string;
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousUpstreamHost: string | undefined;
let previousUpstreamPort: string | undefined;
let previousAuditDb: string | undefined;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-ops-gov-"));
  const auditDbPath = path.join(root, ".ktx-ui", "audit.sqlite");
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "lucy-ops", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
    schemas:
      - dataforai
  lucy-ops:
    driver: sqlite
    readonly: true
    path: ${auditDbPath}
    enabled_tables:
      - ops_calls
      - ops_call_tables
      - ops_agents
      - ops_tokens
    schemas:
      - main
setup:
  database_connection_ids:
    - mysql-aliyun
`,
    "utf8"
  );
  await writeFile(auditDbPath, "", "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: region
`,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"),
    `name: superstore_orders
grain: [region]
measures:
  - name: sales
    expr: sum(sales)
`,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "lucy-ops", "_schema", "main.yaml"),
    `tables:
  ops_calls:
    table: ops_calls
    columns:
      - name: call_id
  ops_call_tables:
    table: ops_call_tables
    columns:
      - name: table_name
  ops_agents:
    table: ops_agents
    columns:
      - name: snapshot_id
      - name: agent_id
      - name: status
  ops_tokens:
    table: ops_tokens
    columns:
      - name: snapshot_id
      - name: token_id
`,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "lucy-ops", "ops_agents.yaml"),
    `name: ops_agents
grain: [snapshot_id, agent_id]
measures:
  - name: agent_count
    expr: count(*)
`,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "lucy-ops", "ops_tokens.yaml"),
    `name: ops_tokens
grain: [snapshot_id, token_id]
measures:
  - name: available_token_count
    expr: count(*)
`,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "lucy-ops", "ops_calls.yaml"),
    `name: ops_calls
grain: [call_id]
measures:
  - name: call_count
    expr: count(*)
`,
    "utf8"
  );
  return root;
}

beforeEach(async () => {
  vi.resetModules();
  resetGovernanceSnapshotStateForTests();
  projectRoot = await makeProject();
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousUpstreamHost = process.env.LUCY_PROXY_UPSTREAM_HOST;
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  resetOpsEvidenceEnsureState();
  await writeOpsEvidenceDigestStamp(projectRoot);
  invalidateContentPathsCache();
});

afterEach(async () => {
  resetGovernanceSnapshotStateForTests();
  invalidateContentPathsCache();
  resetFieldExposureRuntimeForTests();
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousUpstreamHost === undefined) delete process.env.LUCY_PROXY_UPSTREAM_HOST;
  else process.env.LUCY_PROXY_UPSTREAM_HOST = previousUpstreamHost;
  if (previousUpstreamPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
  else process.env.LUCY_PROXY_UPSTREAM_PORT = previousUpstreamPort;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  resetOpsEvidenceEnsureState();
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0230 proxy source / ACL gates", { timeout: 20_000 }, () => {
  async function withProxy(run: (port: number, hits: { count: number }) => Promise<void>) {
    const hits = { count: 0 };
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      hits.count += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: "up", result: { content: [{ type: "text", text: "ok" }] } }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
    const port = (server.address() as AddressInfo).port;
    try {
      await run(port, hits);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      await new Promise<void>((resolve, reject) => upstream.close((err) => (err ? reject(err) : resolve())));
    }
  }

  async function callTool(port: number, token: string, id: string, name: string, args: unknown, profile?: string) {
    return fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        ...(profile ? { "x-mcp-tool-profile": profile } : {})
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args }
      })
    });
  }

  function reasonOf(body: unknown): string {
    const reply = body as { result?: { data?: { reason?: string }; content?: Array<{ text?: string }> } };
    return reply.result?.data?.reason ?? reply.result?.content?.[0]?.text ?? "";
  }

  function visibleOf(body: unknown): string {
    const reply = body as { result?: { content?: Array<{ text?: string }> } };
    return (reply.result?.content?.[0]?.text ?? "").replace(/trace_[0-9a-f-]+/gi, "trace_<id>");
  }

  it("rejects conflicting connection aliases without upstream execution", async () => {
    await withProxy(async (port, hits) => {
      const res = await callTool(port, OPS_TOKEN, "alias", "lucy_query", {
        connectionId: "lucy-ops",
        connection: "mysql-aliyun",
        measures: ["ops_agents.agent_count"]
      });
      const body = await res.json();
      expect(reasonOf(body)).toMatch(/invalid_arguments/);
      expect(hits.count).toBe(0);
    });
  });

  it("does not infer lucy-ops from field prefixes when connection is omitted", async () => {
    await withProxy(async (port, hits) => {
      const res = await callTool(port, OPS_TOKEN, "omit-conn", "lucy_query", {
        measures: ["ops_agents.agent_count"]
      });
      const body = await res.json();
      expect(JSON.stringify(body)).not.toMatch(/ops_governance_/);
      expect(hits.count).toBe(0);
    });
  });

  it("rejects unresolved omitted source without infer fallback", async () => {
    await withProxy(async (port, hits) => {
      const res = await callTool(port, OPS_TOKEN, "unresolved", "lucy_query", {
        connectionId: "lucy-ops",
        measures: ["agent_count"]
      });
      const body = await res.json();
      expect(reasonOf(body)).toBe("ops_governance_source_unresolved");
      expect(JSON.stringify(body)).toMatch(/data_schema_get|lucy_read_source/);
      expect(hits.count).toBe(0);
      expect(listGovernanceReaderBindingIdsForTests()).toEqual([]);
    });
  });

  it("rejects source alias conflict and multi-source queries", async () => {
    await withProxy(async (port, hits) => {
      const conflict = await callTool(port, OPS_TOKEN, "src-conflict", "lucy_query", {
        connectionId: "lucy-ops",
        sourceName: "ops_agents",
        table: "ops_tokens",
        measures: ["ops_agents.agent_count"]
      });
      expect(reasonOf(await conflict.json())).toBe("ops_governance_source_conflict");
      const multi = await callTool(port, OPS_TOKEN, "multi", "lucy_query", {
        connectionId: "lucy-ops",
        measures: ["ops_agents.agent_count", "ops_tokens.available_token_count"]
      });
      expect(reasonOf(await multi.json())).toBe("ops_governance_multi_source_unsupported");
      expect(hits.count).toBe(0);
    });
  });

  it("rejects OR string filters as invalid_arguments", async () => {
    await withProxy(async (port, hits) => {
      const res = await callTool(port, OPS_TOKEN, "or-filter", "lucy_query", {
        connectionId: "lucy-ops",
        sourceName: "ops_agents",
        measures: ["ops_agents.agent_count"],
        filters: ["ops_agents.status = 'active' OR 1=1"]
      });
      expect(reasonOf(await res.json())).toMatch(/invalid_arguments/);
      expect(hits.count).toBe(0);
    });
  });

  it("makes unauthorized known vs unknown source denials indistinguishable", async () => {
    await withProxy(async (port, hits) => {
      const known = await callTool(port, NO_OPS_TOKEN, "known", "lucy_query", {
        connectionId: "lucy-ops",
        sourceName: "ops_agents",
        measures: ["ops_agents.agent_count"]
      });
      const unknown = await callTool(port, NO_OPS_TOKEN, "unknown", "lucy_query", {
        connectionId: "lucy-ops",
        sourceName: "ops_not_a_source",
        measures: ["ops_not_a_source.agent_count"]
      });
      const knownBody = await known.json();
      const unknownBody = await unknown.json();
      const knownText = JSON.stringify(knownBody);
      const unknownText = JSON.stringify(unknownBody);
      expect(knownText).not.toMatch(/ops_governance_/);
      expect(unknownText).not.toMatch(/ops_governance_/);
      expect(visibleOf(knownBody)).toBe(visibleOf(unknownBody));
      expect(reasonOf(knownBody)).toBe("unknown_or_forbidden_connection");
      expect(reasonOf(unknownBody)).toBe("unknown_or_forbidden_connection");
      expect(hits.count).toBe(0);
      expect(listGovernanceReaderBindingIdsForTests()).toEqual([]);
    });
  });

  it("keeps existing ACL deny machine code when a readonly identity queries lucy-ops without sourceName", async () => {
    await withProxy(async (port, hits) => {
      const res = await callTool(port, NO_OPS_TOKEN, "mip-deny", "lucy_query", {
        connectionId: "lucy-ops",
        measures: ["ops_calls.call_count"],
        filters: []
      });
      const body = await res.json();
      expect(reasonOf(body)).toBe("unknown_or_forbidden_connection");
      expect(JSON.stringify(body)).not.toMatch(/ops_governance_/);
      expect(hits.count).toBe(0);
      expect(listGovernanceReaderBindingIdsForTests()).toEqual([]);
    });
  });

  it("denies post-resolve unauthorized source before materialization", async () => {
    await withProxy(async (port, hits) => {
      const res = await callTool(port, AGENTS_ONLY_TOKEN, "post-acl", "lucy_query", {
        connectionId: "lucy-ops",
        sourceName: "ops_tokens",
        measures: ["ops_tokens.available_token_count"]
      });
      const body = await res.json();
      expect(JSON.stringify(body)).not.toMatch(/ops_governance_/);
      expect(hits.count).toBe(0);
      expect(listGovernanceReaderBindingIdsForTests()).toEqual([]);
    });
  });

  it("does not treat unique omitted-source field refs as unresolved", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, OPS_TOKEN, "omit-src", "lucy_query", {
        connectionId: "lucy-ops",
        measures: ["ops_agents.agent_count"]
      });
      const body = await res.json();
      expect(reasonOf(body)).not.toBe("ops_governance_source_unresolved");
      expect(JSON.stringify(body)).not.toMatch(/ops_governance_source_/);
    });
  });

  it("redacts snapshot_id from governance read-source metadata", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, OPS_TOKEN, "schema", "data_schema_get", {
        connectionId: "lucy-ops",
        sourceName: "ops_agents"
      });
      const text = JSON.stringify(await res.json());
      expect(text).not.toMatch(/"snapshot_id"/);
    });
  });

  it("rejects client snapshot_id and derives recovery tools from profile", async () => {
    await withProxy(async (port, hits) => {
      const canonical = await callTool(
        port,
        OPS_TOKEN,
        "snap-c",
        "data_query_run",
        {
          connectionId: "lucy-ops",
          sourceName: "ops_agents",
          measures: ["ops_agents.agent_count"],
          filters: [{ field: "ops_agents.snapshot_id", op: "eq", value: "x" }]
        }
      );
      const canonicalJson = await canonical.json();
      expect(reasonOf(canonicalJson)).toBe("ops_governance_snapshot_filter_forbidden");
      expect(JSON.stringify(canonicalJson)).toContain("data_query_run");
      const legacy = await callTool(
        port,
        OPS_TOKEN,
        "snap-l",
        "lucy_query",
        {
          connectionId: "lucy-ops",
          sourceName: "ops_agents",
          measures: ["ops_agents.agent_count"],
          filters: [{ field: "ops_agents.snapshot_id", op: "eq", value: "x" }]
        },
        "legacy"
      );
      const legacyJson = await legacy.json();
      expect(reasonOf(legacyJson)).toBe("ops_governance_snapshot_filter_forbidden");
      expect(JSON.stringify(legacyJson)).toContain("lucy_query");
      expect(hits.count).toBe(0);
      expect(listGovernanceReaderBindingIdsForTests()).toEqual([]);
    });
  });
});
