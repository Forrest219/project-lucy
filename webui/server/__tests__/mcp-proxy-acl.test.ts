import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateContentPathsCache } from "../paths";

const testState = vi.hoisted(() => ({
  // The argument shape is declared explicitly: an argument-less `vi.fn(() => ...)`
  // infers an empty parameter tuple, so `mock.calls[i][0]` would not type-check
  // and reading the recorded `argsSummary` would fail to compile.
  writeLogMock: vi.fn((_entry: { argsSummary?: unknown }) => Promise.resolve()),
  writeAccessLogSourcesMock: vi.fn((_entries: unknown[]) => Promise.resolve()),
  isTokenRevokedMock: vi.fn(() => false),
  recordMcpToolsCallMock: vi.fn(() => ({ callEventId: 1, policyEventId: 2 }))
}));

// The project root is redirected through `KTX_PROJECT_ROOT` instead of
// `vi.mock("../project.js")`: the module mock never reaches the static import
// inside `proxy/identity.ts`, so `access.yaml` would be read from the real
// repository instead of this test's temporary project. `resolveProjectRoot`
// honours the env override for every consumer (identity, paths, acl).
vi.mock("../proxy/audit.js", () => ({
  isTokenRevoked: testState.isTokenRevokedMock,
  writeLog: testState.writeLogMock,
  writeAccessLogSources: testState.writeAccessLogSourcesMock,
  writeAuthFailureLog: vi.fn(() => Promise.resolve())
}));

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => Promise.resolve({ name: "<test>" }))
}));

vi.mock("../trace/evidence.js", async () => {
  const actual = await vi.importActual<typeof import("../trace/evidence.js")>("../trace/evidence.js");
  return {
    ...actual,
    recordMcpToolsCall: testState.recordMcpToolsCallMock
  };
});

const TOKEN = "proxy-acl-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: superstore_agent
    name: Superstore Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: proxy-test
        created: 2026-06-20
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_read_source
        - lucy_query
        - dictionary_search
        - discover_data
        - sql_execution
        - sql_dialect_notes
  - id: disabled_agent
    name: Disabled Agent
    enabled: false
    tokens:
      - hash: "${tokenHash("disabled-token")}"
        label: disabled-token
        created: 2026-06-20
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_read_source
        - sql_execution
  - id: noread_agent
    name: No Read Agent
    tokens:
      - hash: "${tokenHash("noread-token")}"
        label: noread-token
        created: 2026-06-20
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_query
        - dictionary_search
        - discover_data
  - id: zero_source_agent
    name: Zero Source Agent
    tokens:
      - hash: "${tokenHash("zero-token")}"
        label: zero-token
        created: 2026-06-20
    allow:
      tables: []
      tools:
        - dictionary_search
        - discover_data
  - id: qa_no_metadata_agent
    name: QA Without Metadata Search
    tokens:
      - hash: "${tokenHash("qa-no-meta-token")}"
        label: qa-no-meta-token
        created: 2026-06-20
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
  - id: wildcard_agent
    name: Wildcard Agent
    tokens:
      - hash: "${tokenHash("wildcard-token")}"
        label: wildcard-token
        created: 2026-06-20
    allow:
      tables: ["*"]
      tools: ["*"]
defaults:
  deny_tools:
    - sql_execution
    - sql_dialect_notes
  sensitive_table_prefixes:
    - dataforai.kx_
`;

const SCHEMA_YAML = `tables:
  kx_fact_financial_amount:
    table: dataforai.kx_fact_financial_amount
  superstore_orders:
    table: dataforai.superstore_orders
`;

let projectRoot: string;
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-mcp-proxy-acl-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML, "utf8");
  return root;
}

beforeEach(async () => {
  testState.writeLogMock.mockClear();
  testState.writeAccessLogSourcesMock.mockClear();
  testState.isTokenRevokedMock.mockReset();
  testState.isTokenRevokedMock.mockReturnValue(false);
  testState.recordMcpToolsCallMock.mockClear();
  testState.recordMcpToolsCallMock.mockReturnValue({ callEventId: 1, policyEventId: 2 });
  projectRoot = await makeProject();
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
  invalidateContentPathsCache();
});

afterEach(async () => {
  invalidateContentPathsCache();
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("MCP proxy ACL enforcement", () => {
  async function withProxy(run: (port: number) => Promise<void>) {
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

  async function callTool(port: number, token: string, id: string, name: string, args: unknown) {
    return fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args }
      })
    });
  }

  async function expectDenied(port: number, input: {
    token?: string;
    id: string;
    name: string;
    args: unknown;
    reason: string;
    userId?: string;
    argsSummary?: Record<string, unknown>;
  }) {
    const res = await callTool(port, input.token ?? TOKEN, input.id, input.name, input.args);
    if (input.reason === "agent_disabled") {
      // T0A-3: disabled Agents are rejected at the entry with HTTP 403 + JSON-RPC error.
      expect(res.status).toBe(403);
      const denied = await res.json() as { id?: string; error?: { code?: number; message?: string } };
      expect(denied.id).toBe(input.id);
      expect(denied.error).toEqual({ code: -32003, message: "Access denied: agent_disabled" });
    } else {
      expect(res.status).toBe(200);
      const body = await res.json() as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
      expect(body.result?.isError).toBe(true);
      const visible = body.result?.content?.[0]?.text ?? "";
      if (input.reason.startsWith("explicit_table_required:") && input.reason !== "explicit_table_required:<empty>") {
        expect(visible).toContain("该资产需管理员逐表授权");
        expect(visible).not.toContain(input.reason.slice("explicit_table_required:".length));
      } else {
        expect(visible).toContain(`Access denied: ${input.reason}`);
      }
    }
    expect(testState.writeLogMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: input.userId ?? "superstore_agent",
      tool: input.name,
      ...(input.argsSummary ? { argsSummary: input.argsSummary } : {}),
      outcome: "denied",
      errorDetail: input.reason,
      requestId: input.id
    }));
  }

  it("uses localhost as the default proxy bind host", async () => {
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { host } = buildProxy();
    expect(host).toBe("127.0.0.1");
  });

  it("denies unauthorized KX table access before forwarding and writes audit", async () => {
    await withProxy(async (port) => {
      await expectDenied(port, {
        id: "proxy-deny-kx-1",
        name: "lucy_read_source",
        args: { connectionId: "mysql-aliyun", sourceName: "kx_fact_financial_amount" },
        reason: "explicit_table_required:dataforai.kx_fact_financial_amount"
      });
    });
  });

  it("attaches a sensitive-metadata repair payload with identity-filtered nextTools and a single source list (P1-88 SC-03)", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, TOKEN, "proxy-repair-sensitive", "dictionary_search", { query: "financial" });
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      expect(body.result?.isError).toBe(true);
      const text = body.result?.content?.[0]?.text ?? "";
      expect(text).toContain("Access denied: unscoped_metadata_requires_full_inventory");
      // 区分「全局搜索受限」与「已授权数据源可查」。
      expect(text).toContain("全局元数据搜索当前不可用");
      expect(text).toContain("不影响已授权数据源查询");
      // 来源清单只拼接一次（不再重复输出第二遍全量列表）。
      expect(text.split("可用来源：").length - 1).toBe(1);
      // `nextTools` 按身份 `allowedToolNames` 过滤：未授 `lucy_catalog` 不得推荐。
      expect(body.result?.data).toMatchObject({
        reason: "unscoped_metadata_requires_full_inventory",
        failureDimension: "权限拒绝"
      });
      expect([...((body.result?.data?.nextTools ?? []) as string[])].sort())
        .toEqual(["lucy_query", "lucy_read_source"]);
      // 不泄露未授权表名。
      expect(JSON.stringify(body)).not.toContain("kx_fact_financial_amount");
    });
  });

  it("omits lucy_read_source from nextTools when the role does not grant it (P1-88 SC-03)", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, "noread-token", "proxy-repair-noread", "discover_data", {});
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      const text = body.result?.content?.[0]?.text ?? "";
      expect(text).toContain("unscoped_metadata_requires_full_inventory");
      expect(text).not.toContain("lucy_read_source");
      expect(body.result?.data).toMatchObject({ nextTools: ["lucy_query"] });
    });
  });

  it("falls back to the B15 factual error without a dead-end source list when no sources are authorized (P1-88 SC-03)", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, "zero-token", "proxy-repair-zero", "discover_data", {});
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      const text = body.result?.content?.[0]?.text ?? "";
      expect(text).toContain("unscoped_metadata_requires_full_inventory");
      // B15 事实性兜底：明确「暂无已授权来源」，不出现「可用来源」死路引导。
      expect(text).toContain("暂无已授权来源");
      expect(text).not.toContain("可用来源：");
      expect(body.result?.data).toMatchObject({ sources: [], connections: [] });
    });
  });

  it("guides the agent away from unchecked discover_data / dictionary_search toward lucy_catalog -> lucy_read_source -> lucy_query", async () => {
    await withProxy(async (port) => {
      for (const tool of ["discover_data", "dictionary_search"] as const) {
        const res = await callTool(port, "qa-no-meta-token", `proxy-unchecked-${tool}`, tool, { query: "orders" });
        expect(res.status).toBe(200);
        const body = await res.json() as {
          result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
        };
        expect(body.result?.isError).toBe(true);
        const text = body.result?.content?.[0]?.text ?? "";
        expect(text).toContain("Access denied: tool_forbidden");
        expect(text).toContain(`当前角色未开放元数据搜索工具 ${tool}`);
        expect(text).toContain("请勿继续调用或重试 discover_data / dictionary_search");
        expect(text).toContain("lucy_catalog → lucy_read_source → lucy_query");
        expect(body.result?.data).toMatchObject({
          reason: "tool_forbidden",
          failureDimension: "权限拒绝",
          nextTools: ["lucy_catalog", "lucy_read_source", "lucy_query"]
        });
      }
    });
  });

  it("denies raw query/sql, metadata tools, disabled agents, global deny, and unknown tools through the proxy", async () => {
    await withProxy(async (port) => {
      await expectDenied(port, {
        id: "proxy-deny-raw-query",
        name: "lucy_query",
        args: { connectionId: "mysql-aliyun", query: "select * from dataforai.superstore_orders limit 1" },
        reason: "raw_query_forbidden"
      });

      await expectDenied(port, {
        id: "proxy-deny-metadata",
        name: "dictionary_search",
        args: { query: "financial", password: "redacted", token: "redacted", visible: "kept" },
        reason: "unscoped_metadata_requires_full_inventory",
        // Lucy v0.25 / L25-09 B28：被脱敏的参数**保留存在性**（`[REDACTED]`
        // 标记）而不保留值 —— 「参数缺失」与「参数存在但已脱敏」必须可区分。
        argsSummary: {
          query: "[REDACTED]",
          password: "[REDACTED]",
          token: "[REDACTED]",
          visible: "kept"
        }
      });
      // 脱敏值不得出现在任何写入的 args_summary 里。
      for (const call of testState.writeLogMock.mock.calls) {
        const summary = JSON.stringify((call[0] as { argsSummary?: unknown }).argsSummary ?? {});
        expect(summary).not.toContain("financial");
        expect(summary).not.toContain("redacted");
      }

      await expectDenied(port, {
        id: "proxy-deny-disabled",
        token: "disabled-token",
        name: "sql_execution",
        args: {},
        reason: "agent_disabled",
        userId: "disabled_agent"
      });

      await expectDenied(port, {
        id: "proxy-deny-global-tool",
        name: "sql_execution",
        args: {},
        reason: "tool_absolute_deny:sql_execution"
      });

      await expectDenied(port, {
        id: "proxy-deny-global-dialect-tool",
        name: "sql_dialect_notes",
        args: { connectionId: "mysql-aliyun" },
        reason: "tool_absolute_deny:sql_dialect_notes"
      });

      await expectDenied(port, {
        id: "proxy-deny-unknown-tool",
        token: "wildcard-token",
        name: "future_table_export",
        args: {},
        reason: "tool_unclassified:future_table_export",
        userId: "wildcard_agent"
      });
    });
  });

  it("returns 401 for revoked tokens", async () => {
    testState.isTokenRevokedMock.mockReturnValue(true);

    await withProxy(async (port) => {
      const res = await callTool(port, TOKEN, "proxy-revoked-token", "lucy_read_source", {
        connectionId: "mysql-aliyun",
        sourceName: "superstore_orders"
      });
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: { message: "Unauthorized" } });
      expect(testState.writeLogMock).not.toHaveBeenCalled();
    });
  });

  it("rejects oversized request bodies", async () => {
    await withProxy(async (port) => {
      const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: "x".repeat(1_048_577)
      });

      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({ error: "Proxy error" });
    });
  });

  it("does not expose raw upstream error details in MCP upstream failure responses", async () => {
    const previousPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
    process.env.LUCY_PROXY_UPSTREAM_PORT = "1";
    vi.resetModules();

    try {
      await withProxy(async (port) => {
        const res = await callTool(port, TOKEN, "proxy-upstream-error", "lucy_read_source", {
          connectionId: "mysql-aliyun",
          sourceName: "superstore_orders"
        });
        expect(res.status).toBe(200);
        const body = await res.json() as { error?: { message?: string; data?: { reason?: string } } };
        expect(body).toMatchObject({
          jsonrpc: "2.0",
          id: "proxy-upstream-error",
          error: {
            message: "KTX upstream unavailable",
            data: { reason: "upstream_unavailable" }
          }
        });
        expect(JSON.stringify(body)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1:1/);
      });
    } finally {
      if (previousPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
      else process.env.LUCY_PROXY_UPSTREAM_PORT = previousPort;
      vi.resetModules();
    }
  });
});
