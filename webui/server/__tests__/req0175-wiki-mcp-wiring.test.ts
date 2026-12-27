/**
 * REQ-0175 — 真实 MCP 代理进程/路由集成（SC-01/05/08/09）。
 *
 * - tools/list 仅对持有效 allow.ops grant 的配置助手暴露 Wiki 正文 / ACL 工具；
 *   无 grant 不可见且直调拒绝；
 * - 纯 MCP：preview → commit 完成正文创建/更新，并由独立消费者经 MCP `wiki_get` 复读；
 * - 同波 `gov_wiki_access_apply` 经 MCP preview → commit 改 ACL；
 * - Wiki 变更前后，无关问数 Agent 的合法数据面调用（转发上游）仍可用（SC-09）。
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAuditDbForTests } from "../admin/audit.js";
import { getOpsDatabase } from "../ops/ops-idempotency.js";
import { invalidateAccessConfigCache } from "../proxy/identity.js";
import { closeSecurityStore } from "../security/instance.js";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const WRITER_TOKEN = "req0175-writer-token";
const ACCESS_TOKEN = "req0175-access-token";
const PLAIN_TOKEN = "req0175-plain-token";
const QUERY_TOKEN = "req0175-query-token";
const READER_TOKEN = "req0175-reader-token";

const ACCESS_YAML = `roles:
  wiki_writer:
    description: wiki content writer
    allow:
      ops:
        - tools:
            - gov_wiki_content_apply
          wiki_initial_readers: { roles: [wiki_reader], version: v1, approved_by: owner }
          asset_kinds:
            - wiki
          wiki_path_prefixes:
            - finance
  wiki_access_writer:
    description: wiki ACL writer
    allow:
      ops:
        - tools:
            - gov_wiki_access_apply
          asset_kinds:
            - wiki
          wiki_path_prefixes:
            - finance
          allowed_target_roles:
            - wiki_reader
  wiki_reader:
    description: wiki context reader
    allow:
      tools:
        - wiki_get
        - wiki_search
  query_role:
    description: data plane query agent
    permission_model_version: 2
    allow:
      connections:
        - conn_a
      tableSelectors:
        - connection: conn_a
          schema: s1
          names:
            - orders
          row_access: all
      tools:
        - lucy_catalog
        - lucy_query
  plain_role:
    description: no ops grant
    allow:
      tools:
        - lucy_catalog
users:
  - id: wiki_writer_agent
    name: Wiki Writer
    enabled: true
    roles:
      - wiki_writer
    tokens:
      - hash: "${tokenHash(WRITER_TOKEN)}"
        label: req0175-writer
        created: 2026-12-25
  - id: wiki_access_agent
    name: Wiki Access Writer
    enabled: true
    roles:
      - wiki_access_writer
    tokens:
      - hash: "${tokenHash(ACCESS_TOKEN)}"
        label: req0175-access
        created: 2026-12-25
  - id: wiki_reader_agent
    name: Wiki Reader
    enabled: true
    roles:
      - wiki_reader
    tokens:
      - hash: "${tokenHash(READER_TOKEN)}"
        label: req0175-reader
        created: 2026-12-25
  - id: query_agent
    name: Query Agent
    enabled: true
    roles:
      - query_role
    tokens:
      - hash: "${tokenHash(QUERY_TOKEN)}"
        label: req0175-query
        created: 2026-12-25
  - id: plain_agent
    name: Plain Agent
    enabled: true
    roles:
      - plain_role
    tokens:
      - hash: "${tokenHash(PLAIN_TOKEN)}"
        label: req0175-plain
        created: 2026-12-25
defaults:
  deny_tools: []
  known_tools:
    - lucy_catalog
    - lucy_query
    - wiki_get
    - wiki_search
    - gov_wiki_content_apply
    - gov_wiki_access_apply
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
const sharedAuditDb = path.join(os.tmpdir(), `req0175-mcp-audit-${process.pid}.sqlite`);

function markdown(roles: unknown, marker: string): string {
  return `---\nallowed_roles: ${JSON.stringify(roles)}\nsummary: ${marker}\n---\n# ${marker}\n\n${marker}\n`;
}

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "req0175-mcp-wiring-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "wiki", "finance"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"),
    "tables:\n  orders:\n    table: s1.orders\n    columns:\n      - name: id\n        type: integer\n",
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
  process.env.LUCY_AUDIT_DB = sharedAuditDb;
  process.env.KTX_INTERNAL_TOKEN = "req0175-internal-token";
  resetAuditDbForTests();
  const db = await getOpsDatabase();
  db.exec(
    "DELETE FROM ops_operations; DELETE FROM ops_targets; DELETE FROM ops_plans; DELETE FROM config_change_log; DELETE FROM revoked_tokens;"
  );
  invalidateAccessConfigCache();
});

afterEach(async () => {
  closeSecurityStore();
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

afterAll(async () => {
  resetAuditDbForTests();
  await rm(sharedAuditDb, { force: true });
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
    const raw = Buffer.concat(chunks).toString("utf8");
    upstreamBodies.push(raw);
    let method = "";
    let id: unknown = "upstream";
    try {
      const parsed = JSON.parse(raw) as { method?: string; id?: unknown };
      method = parsed.method ?? "";
      id = parsed.id ?? id;
    } catch {
      // ignore
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(
      method === "tools/list"
        ? {
            jsonrpc: "2.0",
            id,
            result: { tools: [{ name: "lucy_catalog", description: "upstream catalog" }] }
          }
        : {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ keys: ["conn_a:s1.orders"] }) }],
              data: { keys: ["conn_a:s1.orders"] }
            }
          }
    ));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

  const { buildProxy } = await import("../proxy/mcp-proxy.js");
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

async function rpc(
  harness: Harness,
  token: string,
  method: string,
  params: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const res = await fetch(harness.proxyUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: `req-${method}`, method, params })
  });
  return (await res.json()) as Record<string, unknown>;
}

async function listTools(harness: Harness, token: string): Promise<string[]> {
  const body = await rpc(harness, token, "tools/list", {});
  const result = body.result as { tools?: Array<{ name?: string }> } | undefined;
  return (result?.tools ?? []).map((tool) => String(tool.name));
}

async function callTool(
  harness: Harness,
  token: string,
  name: string,
  args: Record<string, unknown>
): Promise<{ isError: boolean; data: Record<string, unknown>; raw: Record<string, unknown> }> {
  const body = await rpc(harness, token, "tools/call", { name, arguments: args });
  if (body.error) {
    return { isError: true, data: body.error as Record<string, unknown>, raw: body };
  }
  const result = body.result as {
    isError?: boolean;
    data?: Record<string, unknown>;
    content?: Array<{ type?: string; text?: string }>;
  };
  let data = (result?.data ?? {}) as Record<string, unknown>;
  if (Object.keys(data).length === 0) {
    const text = (result?.content ?? []).find((item) => item.type === "text")?.text;
    if (typeof text === "string") {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      } catch {
        data = { text };
      }
    }
  }
  return {
    isError: result?.isError === true,
    data,
    raw: body
  };
}

describe("REQ-0175 MCP proxy wiring (SC-01/08/09)", () => {
  it("tools/list exposes wiki tools only to valid allow.ops grants; direct call denied without grant", async () => {
    const harness = await startHarness();
    try {
      const writerTools = await listTools(harness, WRITER_TOKEN);
      expect(writerTools).toContain("gov_wiki_content_apply");
      expect(writerTools).not.toContain("gov_wiki_access_apply");

      const accessTools = await listTools(harness, ACCESS_TOKEN);
      expect(accessTools).toContain("gov_wiki_access_apply");
      expect(accessTools).not.toContain("gov_wiki_content_apply");

      const plainTools = await listTools(harness, PLAIN_TOKEN);
      expect(plainTools).not.toContain("gov_wiki_content_apply");
      expect(plainTools).not.toContain("gov_wiki_access_apply");

      const upstreamBeforeDenied = harness.upstreamBodies.length;
      const denied = await callTool(harness, PLAIN_TOKEN, "gov_wiki_content_apply", {
        operation: "upload",
        dry_run: true,
        targets: [{ key: "finance/denied.md", markdown: markdown(["wiki_reader"], "x"), mode: "create", expected: null }]
      });
      expect(denied.isError).toBe(true);
      expect(denied.data.reason ?? denied.data.code).toMatch(/ops_not_granted/);
      expect(harness.upstreamBodies).toHaveLength(upstreamBeforeDenied);
    } finally {
      await harness.close();
    }
  });

  it("pure MCP: writer preview → commit create, independent reader rereads; query agent unaffected (SC-08/09)", async () => {
    const harness = await startHarness();
    try {
      // Baseline query agent legal catalog call succeeds, and its data-plane surface is intact.
      const queryToolsBefore = await listTools(harness, QUERY_TOKEN);
      expect(queryToolsBefore).toEqual(expect.arrayContaining(["data_catalog_list", "data_query_run"]));
      const before = await callTool(harness, QUERY_TOKEN, "data_catalog_list", {});
      expect(before.isError).toBe(false);

      const key = "finance/mcp-page.md";
      const args = {
        operation: "upload",
        targets: [
          { key, markdown: markdown(["wiki_reader"], "mcp-e2e-marker"), mode: "create", expected: null }
        ]
      };
      const preview = await callTool(harness, WRITER_TOKEN, "gov_wiki_content_apply", {
        ...args,
        dry_run: true
      });
      expect(preview.isError).toBe(false);
      expect(preview.data.mode).toBe("preview");
      const planId = preview.data.plan_id as string;
      const confirmDigest = preview.data.confirm_digest as string;
      const commitArgs = {
        ...args,
        dry_run: false,
        idempotency_key: "mcp-writer-create-1",
        plan_id: planId,
        confirm_digest: confirmDigest
      };
      const commit = await callTool(harness, WRITER_TOKEN, "gov_wiki_content_apply", commitArgs);
      expect(commit.isError).toBe(false);
      expect(commit.data).toMatchObject({ operation_state: "succeeded", persisted: true, runtimeAck: true });

      // Replay over MCP returns the original receipt without double-write.
      const replay = await callTool(harness, WRITER_TOKEN, "gov_wiki_content_apply", commitArgs);
      expect(replay.isError).toBe(false);
      expect(replay.data).toMatchObject({ replayed: true, operation_state: "succeeded" });

      // Independent consumer reads the new body via MCP (`wiki_get` canonical → wiki_read).
      const read = await callTool(harness, READER_TOKEN, "wiki_get", { key });
      expect(read.isError).toBe(false);
      expect(JSON.stringify(read.data)).toContain("mcp-e2e-marker");

      // Unauthorized object ACL consumer is refused (no implicit access).
      const plainRead = await callTool(harness, PLAIN_TOKEN, "wiki_get", { key });
      expect(plainRead.isError).toBe(true);

      // Same-key rewrite is rejected without overwriting.
      const conflict = await callTool(harness, WRITER_TOKEN, "gov_wiki_content_apply", {
        operation: "upload",
        targets: [
          { key, markdown: markdown(["wiki_reader"], "mcp-e2e-v2"), mode: "replace", expected: "sha256:stale" }
        ],
        dry_run: true
      });
      expect(conflict.isError).toBe(true);
      expect(conflict.data.code).toBe("wiki_write_conflict");

      // Query agent's legal path is still available after the Wiki change.
      const queryToolsAfter = await listTools(harness, QUERY_TOKEN);
      expect(queryToolsAfter).toEqual(expect.arrayContaining(["data_catalog_list", "data_query_run"]));
      const after = await callTool(harness, QUERY_TOKEN, "data_catalog_list", {});
      expect(after.isError).toBe(false);
    } finally {
      await harness.close();
    }
  });

  it("co-delivered gov_wiki_access_apply operates over MCP (preview → commit ACL update)", async () => {
    const harness = await startHarness();
    try {
      const key = "finance/acl-mcp.md";
      const create = await callTool(harness, WRITER_TOKEN, "gov_wiki_content_apply", {
        operation: "upload",
        targets: [
          { key, markdown: markdown(["wiki_reader"], "acl-mcp-body"), mode: "create", expected: null }
        ],
        dry_run: true
      });
      expect(create.isError).toBe(false);
      const commitCreate = await callTool(harness, WRITER_TOKEN, "gov_wiki_content_apply", {
        operation: "upload",
        targets: [
          { key, markdown: markdown(["wiki_reader"], "acl-mcp-body"), mode: "create", expected: null }
        ],
        dry_run: false,
        idempotency_key: "mcp-acl-create-1",
        plan_id: create.data.plan_id as string,
        confirm_digest: create.data.confirm_digest as string
      });
      expect(commitCreate.isError).toBe(false);

      // Read the current version hash via a preview (before state carries file_version).
      const previewAcl = await callTool(harness, ACCESS_TOKEN, "gov_wiki_access_apply", {
        items: [{ key, expected_version: "placeholder" }],
        action: { mode: "add", role_ids: ["wiki_reader"] },
        dry_run: true
      });
      // placeholder is rejected as stale; fetch actual version from the preview of content
      const actualVersion = (
        await (await import("../wiki.js")).readWiki(projectRoot, key)
      ).file_version;
      const previewAclOk = await callTool(harness, ACCESS_TOKEN, "gov_wiki_access_apply", {
        items: [{ key, expected_version: actualVersion }],
        action: { mode: "replace", allowed_roles: ["wiki_reader"] },
        dry_run: true
      });
      expect(previewAclOk.isError).toBe(false);
      const accessCommit = await callTool(harness, ACCESS_TOKEN, "gov_wiki_access_apply", {
        items: [{ key, expected_version: actualVersion }],
        action: { mode: "replace", allowed_roles: ["wiki_reader"] },
        dry_run: false,
        idempotency_key: "mcp-acl-apply-1",
        plan_id: previewAclOk.data.plan_id as string,
        confirm_digest: previewAclOk.data.confirm_digest as string
      });
      expect(accessCommit.isError).toBe(false);
      expect(accessCommit.data).toMatchObject({ operation_state: "succeeded", persisted: true, runtimeAck: true });
      void previewAcl;
    } finally {
      await harness.close();
    }
  });
});
