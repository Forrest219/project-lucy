/**
 * REQ-0228 A1.0／SC-03 — 探针工具经**真实 MCP 代理**：发现（tools/list）、直调、合法成交、
 * 结构化拒绝（L1／L2）。以固定 JSON 形状作为线级基线，不靠错误文本匹配。
 */

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PROBE_TOKEN = "probe-wiring-token";
const GOV_TOKEN = "probe-gov-token";
const WIKI_TOKEN = "probe-wiki-token";
const BARE_TOKEN = "probe-bare-token";
const INV_TOKEN = "probe-inventory-token";
const DIAG_TOKEN = "probe-diagnose-token";
const INTERNAL_TOKEN = "probe-wiring-internal-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

function user(id: string, role: string | null, token: string): string {
  return `  - id: ${id}
    name: ${id}
    enabled: true
    roles: [${role ?? ""}]
    tokens:
      - hash: "${tokenHash(token)}"
        label: ${id}
        created: 2026-12-09
`;
}

const ACCESS_YAML = `roles:
  lucy_ops_probe_reader:
    allow:
      ops:
        - tools: [lucy_ops_runtime_status]
          asset_kinds: [governance]
          instance_scope: read_only
        - tools: [lucy_ops_publish_status]
          asset_kinds: [publish]
          instance_scope: read_only
  gov_only:
    allow:
      ops:
        - tools: [lucy_ops_runtime_status, lucy_ops_publish_status]
          asset_kinds: [governance]
          instance_scope: read_only
  wiki_only:
    allow:
      ops:
        - tools: [lucy_ops_runtime_status, lucy_ops_publish_status]
          asset_kinds: [wiki]
          instance_scope: read_only
  inv_reader:
    allow:
      ops:
        - tools: [lucy_ops_connection_status]
          asset_kinds: [governance]
          instance_scope: read_only
        - tools: [lucy_ops_semantic_inventory]
          asset_kinds: [semantic]
          instance_scope: read_only
        - tools: [lucy_ops_skill_inventory]
          asset_kinds: [skill]
          instance_scope: read_only
        - tools: [lucy_ops_wiki_inventory]
          asset_kinds: [wiki]
          instance_scope: read_only
  diag_reader:
    allow:
      ops:
        - tools: [lucy_ops_diagnose]
          asset_kinds: [governance]
          instance_scope: read_only
  plain_role:
    allow:
      tools: [lucy_catalog]
users:
${user("probe_agent", "lucy_ops_probe_reader", PROBE_TOKEN)}${user("gov_agent", "gov_only", GOV_TOKEN)}${user("wiki_agent", "wiki_only", WIKI_TOKEN)}${user("bare_agent", "plain_role", BARE_TOKEN)}${user("inv_agent", "inv_reader", INV_TOKEN)}${user("diag_agent", "diag_reader", DIAG_TOKEN)}defaults:
  deny_tools: []
  known_tools:
    - lucy_catalog
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;

const KTX_YAML = `connections:
  conn_a:
    driver: duckdb
    schemas:
      - s1
    enabled_tables:
      - s1.orders
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousInternalToken: string | undefined;
let previousUpstreamHost: string | undefined;
let previousUpstreamPort: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-ops-wiring-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"),
    "tables:\n  orders:\n    table: orders\n    columns:\n      - name: id\n        type: integer\n",
    "utf8"
  );
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousInternalToken = process.env.KTX_INTERNAL_TOKEN;
  previousUpstreamHost = process.env.LUCY_PROXY_UPSTREAM_HOST;
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousInternalToken === undefined) delete process.env.KTX_INTERNAL_TOKEN;
  else process.env.KTX_INTERNAL_TOKEN = previousInternalToken;
  if (previousUpstreamHost === undefined) delete process.env.LUCY_PROXY_UPSTREAM_HOST;
  else process.env.LUCY_PROXY_UPSTREAM_HOST = previousUpstreamHost;
  if (previousUpstreamPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
  else process.env.LUCY_PROXY_UPSTREAM_PORT = previousUpstreamPort;
  await rm(projectRoot, { recursive: true, force: true });
});

interface Harness {
  proxyUrl: string;
  upstreamBodies: string[];
  close: () => Promise<void>;
}

async function startHarness(): Promise<Harness> {
  const upstreamBodies: string[] = [];
  const upstream = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    upstreamBodies.push(Buffer.concat(chunks).toString("utf8"));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      id: "upstream",
      result: { tools: [{ name: "lucy_catalog", description: "upstream catalog" }] }
    }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = (upstream.address() as AddressInfo).port;
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const proxyPort = (server.address() as AddressInfo).port;

  return {
    proxyUrl: `http://127.0.0.1:${proxyPort}/mcp`,
    upstreamBodies,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      await new Promise<void>((resolve, reject) => upstream.close((err) => (err ? reject(err) : resolve())));
    }
  };
}

async function callTool(
  harness: Harness,
  token: string,
  name: string,
  args: Record<string, unknown>
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(harness.proxyUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: `call-${name}`,
      method: "tools/call",
      params: { name, arguments: args }
    })
  });
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body };
}


async function rpc(harness: Harness, token: string, method: string, params: Record<string, unknown>) {
  const res = await fetch(harness.proxyUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-mcp-tool-profile": "legacy"
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "x", method, params })
  });
  return { status: res.status, body: (await res.json()) as { result: Record<string, any> } };
}

async function listTools(harness: Harness, token: string): Promise<string[]> {
  const { body } = await rpc(harness, token, "tools/list", {});
  return ((body.result.tools ?? []) as Array<{ name?: string }>).map((tool) => String(tool.name));
}

const RUNTIME = "lucy_ops_runtime_status";
const PUBLISH = "lucy_ops_publish_status";

describe("REQ-0228 A1.0 探针经真实 MCP 代理", () => {
  it("tools/list 与调用同一判定：错域 grant 不列出，无 grant 不列出，正确角色两者都列出", async () => {
    const harness = await startHarness();
    try {
      const probe = await listTools(harness, PROBE_TOKEN);
      expect(probe).toEqual(expect.arrayContaining([RUNTIME, PUBLISH]));
      const gov = await listTools(harness, GOV_TOKEN);
      expect(gov).toContain(RUNTIME);
      expect(gov).not.toContain(PUBLISH);
      for (const token of [WIKI_TOKEN, BARE_TOKEN]) {
        const tools = await listTools(harness, token);
        expect(tools).not.toContain(RUNTIME);
        expect(tools).not.toContain(PUBLISH);
      }
    } finally {
      await harness.close();
    }
  });

  it("同一真实 Token 能发现并直调、合法成交；本地服务、零上游调用", async () => {
    const harness = await startHarness();
    try {
      for (const [tool, items] of [
        [RUNTIME, ["readiness", "version", "image_digest", "execution_layer", "audit_coverage"]],
        [PUBLISH, ["publish_authority", "pending_sync", "catalog_reload", "reindex"]]
      ] as const) {
        const { status, body } = await rpc(harness, PROBE_TOKEN, "tools/call", { name: tool, arguments: {} });
        expect(status).toBe(200);
        expect(body.result.isError).toBeUndefined();
        expect(body.result.data.tool).toBe(tool);
        expect(body.result.data.requested).toEqual(items);
        expect(Object.keys(body.result.data.items)).toEqual(items);
        expect("ok" in body.result.data).toBe(false);
      }
      expect(harness.upstreamBodies).toHaveLength(0);
    } finally {
      await harness.close();
    }
  });

  it("L1 无工具授权 → 线级结构化 ops_not_granted（稳定码＋工具名，不靠文本）", async () => {
    const harness = await startHarness();
    try {
      const { status, body } = await rpc(harness, BARE_TOKEN, "tools/call", { name: RUNTIME, arguments: {} });
      expect(status).toBe(200);
      expect(body.result.isError).toBe(true);
      expect(body.result.data).toMatchObject({ code: "ops_not_granted", detail: { tool: RUNTIME } });
      expect(harness.upstreamBodies).toHaveLength(0);
    } finally {
      await harness.close();
    }
  });

  it("L1 工具已授权但域不覆盖 → 线级结构化 ops_grant_unmatched", async () => {
    const harness = await startHarness();
    try {
      const { body } = await rpc(harness, GOV_TOKEN, "tools/call", { name: PUBLISH, arguments: {} });
      expect(body.result.isError).toBe(true);
      expect(body.result.data).toMatchObject({ code: "ops_grant_unmatched", detail: { tool: PUBLISH } });
      const wiki = await rpc(harness, WIKI_TOKEN, "tools/call", { name: RUNTIME, arguments: {} });
      expect(wiki.body.result.data).toMatchObject({ code: "ops_grant_unmatched", detail: { tool: RUNTIME } });
    } finally {
      await harness.close();
    }
  });

  it("L1 未登记的 lucy_ops_* 仍是 tool_unclassified（结构化 reason）", async () => {
    const harness = await startHarness();
    try {
      const { body } = await rpc(harness, PROBE_TOKEN, "tools/call", { name: "lucy_ops_unregistered_probe", arguments: {} });
      expect(body.result.isError).toBe(true);
      expect(body.result.data).toMatchObject({ reason: "tool_unclassified", feedback: { category: "input" } });
      expect(body.result.data).not.toHaveProperty("unknownTool");
      expect(JSON.stringify(body.result)).not.toContain("lucy_ops_unregistered_probe");
    } finally {
      await harness.close();
    }
  });

  it("L2 无效参数（含 on_demand）→ invalid_arguments，经授权之后", async () => {
    const harness = await startHarness();
    try {
      const { body } = await rpc(harness, PROBE_TOKEN, "tools/call", { name: RUNTIME, arguments: { on_demand: true } });
      expect(body.result.isError).toBe(true);
      expect(body.result.data).toMatchObject({ code: "invalid_arguments", detail: { tool: RUNTIME } });
    } finally {
      await harness.close();
    }
  });
});

const A2_TOOLS = [
  ["lucy_ops_connection_status", ["inventory", "last_test_result", "column_drift"]],
  ["lucy_ops_semantic_inventory", ["counts"]],
  ["lucy_ops_skill_inventory", ["counts"]],
  ["lucy_ops_wiki_inventory", ["pages"]]
] as const;

describe("REQ-0228 A2 库存类探针经真实 MCP 代理", () => {
  it("tools/list：四个库存探针只对持对应域授权的 Token 列出；A1 探针 Token 看不到", async () => {
    const harness = await startHarness();
    try {
      const inv = await listTools(harness, INV_TOKEN);
      for (const [name] of A2_TOOLS) expect(inv).toContain(name);
      for (const token of [PROBE_TOKEN, BARE_TOKEN]) {
        const tools = await listTools(harness, token);
        for (const [name] of A2_TOOLS) expect(tools).not.toContain(name);
      }
    } finally {
      await harness.close();
    }
  });

  it("同一真实 Token 合法成交，本地服务、零上游调用；响应没有顶层 ok／标量 worst_state", async () => {
    const harness = await startHarness();
    try {
      for (const [tool, items] of A2_TOOLS) {
        const { status, body } = await rpc(harness, INV_TOKEN, "tools/call", { name: tool, arguments: {} });
        expect(status).toBe(200);
        expect(body.result.isError, tool).toBeUndefined();
        expect(body.result.data.tool).toBe(tool);
        expect(Object.keys(body.result.data.items)).toEqual(items);
        expect("ok" in body.result.data).toBe(false);
        expect("worst_state" in body.result.data).toBe(false);
      }
      expect(harness.upstreamBodies).toHaveLength(0);
    } finally {
      await harness.close();
    }
  });

  it("L1／L2：无授权 → ops_not_granted；on_demand → invalid_arguments；均带工具名", async () => {
    const harness = await startHarness();
    try {
      const denied = await rpc(harness, PROBE_TOKEN, "tools/call", { name: "lucy_ops_wiki_inventory", arguments: {} });
      expect(denied.body.result.isError).toBe(true);
      expect(denied.body.result.data).toMatchObject({ code: "ops_not_granted", detail: { tool: "lucy_ops_wiki_inventory" } });
      const invalid = await rpc(harness, INV_TOKEN, "tools/call", { name: "lucy_ops_connection_status", arguments: { on_demand: true } });
      expect(invalid.body.result.data).toMatchObject({ code: "invalid_arguments", detail: { tool: "lucy_ops_connection_status" } });
    } finally {
      await harness.close();
    }
  });
});

const DIAGNOSE = "lucy_ops_diagnose";

describe("REQ-0228 B diagnose 经真实 MCP 代理", () => {
  it("tools/list：只对持 diagnose 授权的 Token 列出；探针角色模板 Token 与其它 governance 探针 Token 看不到", async () => {
    const harness = await startHarness();
    try {
      expect(await listTools(harness, DIAG_TOKEN)).toContain(DIAGNOSE);
      for (const token of [PROBE_TOKEN, GOV_TOKEN, INV_TOKEN, BARE_TOKEN]) {
        expect(await listTools(harness, token)).not.toContain(DIAGNOSE);
      }
    } finally {
      await harness.close();
    }
  });

  it("同一真实 Token 合法成交：单项信封、记录环缺失 → unready:store_missing；零上游调用", async () => {
    const harness = await startHarness();
    try {
      const { status, body } = await rpc(harness, DIAG_TOKEN, "tools/call", { name: DIAGNOSE, arguments: { request_id: "req-a" } });
      expect(status).toBe(200);
      expect(body.result.isError).toBeUndefined();
      expect(body.result.data.tool).toBe(DIAGNOSE);
      expect(body.result.data.requested).toEqual(["causal_records"]);
      expect(body.result.data.items.causal_records).toMatchObject({ read_state: "unready", reason: ["store_missing"], as_of: null });
      expect("ok" in body.result.data).toBe(false);
      expect(harness.upstreamBodies).toHaveLength(0);
    } finally {
      await harness.close();
    }
  });

  it("同一真实 Token 合法成交：写入记录环后 ok＋白名单 entries；零上游调用；无 evidence／堆栈", async () => {
    const harness = await startHarness();
    try {
      const tsMs = Date.now();
      const ringDir = path.join(projectRoot, ".ktx-ui");
      await mkdir(ringDir, { recursive: true });
      await writeFile(
        path.join(ringDir, "causal-diagnostics.jsonl"),
        `${JSON.stringify({
          ts: new Date(tsMs).toISOString(),
          tsMs,
          processRunId: "run-secret",
          kind: "ktx_reload",
          faultDomain: "upstream",
          requestId: "req-mcp-ok",
          evidence: { path: "/secret/path", sql: "SELECT 1" }
        })}\n`,
        "utf8"
      );
      const { status, body } = await rpc(harness, DIAG_TOKEN, "tools/call", {
        name: DIAGNOSE,
        arguments: { request_id: "req-mcp-ok" }
      });
      expect(status).toBe(200);
      expect(body.result.isError).toBeUndefined();
      const item = body.result.data.items.causal_records;
      expect(item).toMatchObject({ read_state: "ok", finding: "attention", stale: false });
      expect(item.data.entries).toEqual([
        {
          kind: "ktx_reload",
          faultDomain: "upstream",
          ts: new Date(tsMs).toISOString(),
          requestId: "req-mcp-ok"
        }
      ]);
      const serialized = JSON.stringify(body.result.data);
      expect(serialized).not.toContain("evidence");
      expect(serialized).not.toContain("/secret/path");
      expect(serialized).not.toContain("SELECT 1");
      expect(serialized).not.toContain("run-secret");
      expect(harness.upstreamBodies).toHaveLength(0);
    } finally {
      await harness.close();
    }
  });

  it("L1：仅持其它 governance 探针的 Token → ops_not_granted；L2：都不给 → invalid_arguments（带工具名）", async () => {
    const harness = await startHarness();
    try {
      const denied = await rpc(harness, GOV_TOKEN, "tools/call", { name: DIAGNOSE, arguments: { request_id: "req-a" } });
      expect(denied.body.result.isError).toBe(true);
      expect(denied.body.result.data).toMatchObject({ code: "ops_not_granted", detail: { tool: DIAGNOSE } });
      const invalid = await rpc(harness, DIAG_TOKEN, "tools/call", { name: DIAGNOSE, arguments: {} });
      expect(invalid.body.result.isError).toBe(true);
      expect(invalid.body.result.data).toMatchObject({ code: "invalid_arguments", detail: { tool: DIAGNOSE } });
    } finally {
      await harness.close();
    }
  });
});
