import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateContentPathsCache } from "../paths";
import { resetFieldExposureRuntimeForTests } from "../proxy/field-exposure";
import { beginInstanceShutdown, markProcessServing, processDrainInFlightCount, resetProcessDrainForTests } from "../runtime/process-drain";
import type { BuildProxyOptions } from "../proxy/mcp-proxy";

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
  writeAuthFailureLog: vi.fn(() => Promise.resolve()),
  markIngressLive: vi.fn(),
  markIngressSettled: vi.fn(),
  // P0-01：buildProxy 装配时补登 attribution journal baseline（proxy/mcp-proxy.ts）
  ensureAttributionJournalBaseline: vi.fn(() => Promise.resolve())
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

function expectFailureFeedback(body: unknown, reason: string, category = "authorization"): void {
  const reply = body as { result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: unknown } };
  expect(reply.result?.isError).toBe(true);
  expect(reply.result?.data).toMatchObject({ reason, feedback: { version: 1, category } });
  const text = reply.result?.content?.[0]?.text ?? "";
  expect(text).toMatch(/[一-龥]/);
  expect(text).toContain("下一步");
}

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
  - id: admin_like_agent
    name: Lucy Admin
    enabled: true
    tokens:
      - hash: "${tokenHash("admin-like-token")}"
        label: admin-like-token
        created: 2026-12-01
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - entity_details
        - sl_validate
        - discover_data
        - dictionary_search
  - id: full_inventory_agent
    name: Full Inventory Admin
    enabled: true
    tokens:
      - hash: "${tokenHash("full-inv-token")}"
        label: full-inv-token
        created: 2026-12-01
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
        - dataforai.kx_fact_financial_amount
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - entity_details
        - discover_data
  - id: exposure_blocked_agent
    name: Exposure Blocked Admin
    enabled: true
    tokens:
      - hash: "${tokenHash("exposure-blocked-token")}"
        label: exposure-blocked-token
        created: 2026-12-01
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
        - dataforai.kx_fact_financial_amount
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - entity_details
        - sl_validate
        - discover_data
        - dictionary_search
  - id: conn_no_source_agent
    name: Conn No Source Agent
    enabled: true
    tokens:
      - hash: "${tokenHash("conn-no-source-token")}"
        label: conn-no-source-token
        created: 2026-12-01
    allow:
      connections:
        - mysql-aliyun
      tables: []
      tools:
        - discover_data
        - sl_validate
  - id: row_scoped_agent
    name: Row Scoped QA
    enabled: true
    role: row_scoped_qa
    tokens:
      - hash: "${tokenHash("row-scoped-token")}"
        label: row-scoped-token
        created: 2026-12-01
  - id: wildcard_agent
    name: Wildcard Agent
    tokens:
      - hash: "${tokenHash("wildcard-token")}"
        label: wildcard-token
        created: 2026-06-20
    allow:
      tables: ["*"]
      tools: ["*"]
roles:
  row_scoped_qa:
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders, kx_fact_financial_amount]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - entity_details
        - sl_validate
        - discover_data
        - dictionary_search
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
    columns:
      - name: region
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: region
`;

let projectRoot: string;
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-mcp-proxy-acl-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  // REQ-0147 — 显式启用表使 full-inventory 判定的连接／表覆盖条件可满足；
  // 未全覆盖的身份（表范围不全、行权限 scoped、字段暴露非 OPEN）仍被拒。
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
      - dataforai.kx_fact_financial_amount
`,
    "utf8"
  );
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
  resetFieldExposureRuntimeForTests();
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("MCP proxy ACL enforcement", () => {
  async function withProxy(run: (port: number) => Promise<void>, options?: BuildProxyOptions) {
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy(options);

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

  it("serves standalone probes from local admission state without starting MCP work", async () => {
    resetProcessDrainForTests();
    let ready = false;
    const isReady = vi.fn(() => ready);
    const identifyBearer = vi.fn(async () => ({ ok: false, reason: "missing_bearer" } as const));
    try {
      await withProxy(async (port) => {
        const base = `http://127.0.0.1:${port}`;
        expect((await fetch(base + "/livez")).status).toBe(200);
        expect((await fetch(base + "/readyz")).status).toBe(503);
        expect((await fetch(base + "/mcp")).status).toBe(503);
        expect(isReady).not.toHaveBeenCalled();

        markProcessServing();
        expect((await fetch(base + "/readyz")).status).toBe(503);
        const refused = await callTool(port, TOKEN, "refused", "lucy_query", {});
        expect(refused.status).toBe(503);
        expect(await refused.json()).toMatchObject({ error: { code: "ACCESS_RECOVERY_REQUIRED" } });
        expect(processDrainInFlightCount()).toBe(0);

        ready = true;
        const head = await fetch(base + "/readyz?probe=1", { method: "HEAD" });
        expect(head.status).toBe(200);
        expect(await head.text()).toBe("");
        expect((await fetch(base + "/mcp")).status).toBe(401);
        expect(identifyBearer).toHaveBeenCalledTimes(1);
        expect((await fetch(base + "/mcp/host/source-ambiguity/confirm", { method: "POST" })).status).toBe(401);
        expect(identifyBearer).toHaveBeenCalledTimes(2);

        isReady.mockImplementationOnce(() => { throw new Error("state unavailable"); });
        expect((await fetch(base + "/readyz")).status).toBe(503);
        expect((await fetch(base + "/readyz")).status).toBe(200);
        expect(processDrainInFlightCount()).toBe(0);

        await beginInstanceShutdown();
        expect((await fetch(base + "/livez")).status).toBe(200);
        expect((await fetch(base + "/readyz")).status).toBe(503);
      }, { dataPlane: { isReady, identifyBearer } });
    } finally {
      resetProcessDrainForTests();
    }
  });

  async function expectDenied(port: number, input: {
    token?: string;
    id: string;
    name: string;
    args: unknown;
    reason: string;
    category?: string;
    userId?: string;
    argsSummary?: Record<string, unknown>;
    errorDetail?: string;
  }) {
    const res = await callTool(port, input.token ?? TOKEN, input.id, input.name, input.args);
    if (input.reason === "agent_disabled") {
      // T0A-3: disabled Agents are rejected at the entry with HTTP 403 + JSON-RPC error.
      expect(res.status).toBe(403);
      const denied = await res.json() as {
        id?: string;
        error?: { code?: number; message?: string; data?: { feedback?: { category?: string } } };
      };
      expect(denied.id).toBe(input.id);
      // REQ-0259：准入拒绝的**可见文本**改为固定中文（原因／影响／下一步），
      // 数字码、id 与审计判定不变；反馈进 error.data.feedback。
      expect(denied.error?.code).toBe(-32003);
      expect(denied.error?.message).toMatch(/[一-龥]/);
      expect(denied.error?.data?.feedback?.category).toBe("authorization");
    } else {
      expect(res.status).toBe(200);
      const body = await res.json() as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
      expect(body.result?.isError).toBe(true);
      const visible = body.result?.content?.[0]?.text ?? "";
      if (input.reason.startsWith("explicit_table_required:") && input.reason !== "explicit_table_required:<empty>") {
        expect(visible).toContain("该资产需管理员逐表授权");
        expect(visible).not.toContain(input.reason.slice("explicit_table_required:".length));
      } else {
        // REQ-0282 §3.5 — unauthorized and nonexistent read-source names are
        // indistinguishable and classified as `input`.
        expectFailureFeedback(
          body,
          input.reason.split(":")[0],
          input.category ?? (
            input.reason.startsWith("tool_unclassified:") || input.reason.startsWith("source_not_found")
              ? "input"
              : "authorization"
          )
        );
      }
    }
    const expected = {
      userId: input.userId ?? "superstore_agent",
      tool: input.name,
      ...(input.argsSummary ? { argsSummary: input.argsSummary } : {}),
      outcome: "denied",
      errorDetail: input.errorDetail ?? input.reason,
      requestId: input.id
    };
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (testState.writeLogMock.mock.calls.some(([entry]) =>
        Object.entries(expected).every(([key, value]) =>
          key === "argsSummary"
            ? JSON.stringify((entry as { argsSummary?: unknown }).argsSummary) === JSON.stringify(value)
            : (entry as Record<string, unknown>)[key] === value
        ))) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(testState.writeLogMock).toHaveBeenCalledWith(expect.objectContaining(expected));
  }

  it("uses localhost as the default proxy bind host", async () => {
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { host } = buildProxy();
    expect(host).toBe("127.0.0.1");
  });

  it("denies unauthorized KX table access before forwarding and writes audit", async () => {
    await withProxy(async (port) => {
      // REQ-0282 — an unauthorized read-source target is denied with the unified
      // `source_not_found`; the hidden table name never appears.
      await expectDenied(port, {
        id: "proxy-deny-kx-1",
        name: "lucy_read_source",
        args: { connectionId: "mysql-aliyun", sourceName: "kx_fact_financial_amount" },
        reason: "source_not_found",
        // REQ-0282 §3.5.2 — internal audit collapses the raw ACL code and
        // never carries the hidden table name.
        errorDetail: "target_acl_denied"
      });
    });
  });

  it("keeps the dedicated source-not-found repair text for a missing source (REQ-0338)", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, TOKEN, "proxy-missing-source-req0338", "lucy_read_source", {
        connectionId: "mysql-aliyun",
        sourceName: "no_such_source_req0338"
      });
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data?.reason).toBe("source_not_found");
      const text = body.result?.content?.[0]?.text ?? "";
      // REQ-0338 — 专属修复文案必须进入正文，不能被通用 input 信封完全覆盖；
      // 否则调用方会以为「再精确一点」而不是「该来源不存在」。
      expect(text).toContain("未找到与请求匹配的语义来源");
      expect(text).toContain("继续调整过滤条件或参数无法解决");
    });
  });

  it("attaches the no-source-list denial text with identity-filtered nextTools for an unscoped metadata denial (REQ-0147 SC-02)", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, TOKEN, "proxy-repair-sensitive", "dictionary_search", { query: "financial" });
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      expect(body.result?.isError).toBe(true);
      const text = body.result?.content?.[0]?.text ?? "";
      expectFailureFeedback(body, "unscoped_metadata_requires_full_inventory");
      // REQ-0147 D4 — 未过全库清单时正文不出现来源清单／连接清单。
      expect(text).toContain("不要调用 entity_details、sl_validate、discover_data、dictionary_search");
      expect(text).toContain("不影响已授权数据源查询");
      expect(text).not.toContain("可用来源");
      expect(text).not.toContain("可用连接");
      // 结构化字段里的名字不得作为子串写进正文。
      expect(text).not.toContain("superstore_orders");
      expect(text).not.toContain("mysql-aliyun");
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
      expectFailureFeedback(body, "unscoped_metadata_requires_full_inventory");
      expect(text).not.toContain("lucy_read_source");
      expect(body.result?.data).toMatchObject({ nextTools: ["lucy_query"] });
    });
  });

  it("falls back to the B15 factual error without a dead-end source list when no sources are authorized (P1-88 SC-03 / REQ-0147 SC-07)", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, "zero-token", "proxy-repair-zero", "discover_data", {});
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      const text = body.result?.content?.[0]?.text ?? "";
      expectFailureFeedback(body, "unscoped_metadata_requires_full_inventory");
      // REQ-0147 D5 — 零来源臂只保留 B15 事实性兜底这句话本身。
      expect(text).toContain("当前没有可用的合法目标");
      expect(text).not.toContain("可用来源");
      expect(text).not.toContain("可用连接");
      // LUCY-037：拒绝响应不再附带全量连接/source 清单。
      expect(body.result?.data).not.toHaveProperty("sources");
      expect(body.result?.data).not.toHaveProperty("connections");
    });
  });

  it("keeps the B15 factual error clean even when the identity still has an authorized connection (REQ-0147 SC-07)", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, "conn-no-source-token", "proxy-repair-conn-zero", "discover_data", {});
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      expect(body.result?.isError).toBe(true);
      const text = body.result?.content?.[0]?.text ?? "";
      expectFailureFeedback(body, "unscoped_metadata_requires_full_inventory");
      // 有已授权连接也不拼「可用连接」／「可用来源」／连接名。
      expect(text).toContain("当前没有可用的合法目标");
      expect(text).not.toContain("可用连接");
      expect(text).not.toContain("可用来源");
      expect(text).not.toContain("mysql-aliyun");
      // LUCY-037：结构化字段也不再附带全量连接与来源清单。
      expect(body.result?.data).not.toHaveProperty("sources");
      expect(body.result?.data).not.toHaveProperty("connections");
      expect(JSON.stringify(body)).not.toContain("mysql-aliyun");
    });
  });

  it("guides the agent away from unchecked metadata tools without listing sources or connections (REQ-0147 D4)", async () => {
    await withProxy(async (port) => {
      for (const tool of ["discover_data", "dictionary_search", "entity_details", "sl_validate"] as const) {
        const res = await callTool(port, "qa-no-meta-token", `proxy-unchecked-${tool}`, tool, { query: "orders" });
        expect(res.status).toBe(200);
        const body = await res.json() as {
          result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
        };
        expect(body.result?.isError).toBe(true);
        const text = body.result?.content?.[0]?.text ?? "";
        expectFailureFeedback(body, "tool_forbidden");
        // REQ-0147 D4 — 未过全库清单时未授予的直调也走无来源清单正文。
        expect(text).toContain("不要调用 entity_details、sl_validate、discover_data、dictionary_search");
        expect(text).toContain("不影响已授权数据源查询");
        expect(text).not.toContain("可用来源");
        expect(text).not.toContain("可用连接");
        expect(text).not.toContain("superstore_orders");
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
        reason: "raw_query_forbidden",
        category: "input"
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

  // ─── REQ-0147 普通查数不走全域元数据工具 ──────────────────────────────────

  const GATE_TOOLS = ["entity_details", "sl_validate", "discover_data", "dictionary_search"] as const;

  async function listTools(port: number, token: string, id: string): Promise<string[]> {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list", params: {} })
    });
    const raw = await res.text();
    expect(res.status, `tools/list ${id} -> ${res.status}: ${raw}`).toBe(200);
    const body = JSON.parse(raw) as { result?: { tools?: Array<{ name?: string }> } };
    return (body.result?.tools ?? []).map((tool) => tool.name ?? "").filter(Boolean);
  }

  /** 字段暴露非 OPEN：把 serving 快照写成 DRAINING，使 REQ-0142 §3.2 条件 6 不成立。 */
  async function writeDrainingExposure() {
    const uiDir = path.join(projectRoot, ".ktx-ui", "field-exposure");
    await mkdir(uiDir, { recursive: true });
    await writeFile(
      path.join(uiDir, "serving-generation.json"),
      JSON.stringify({
        generationId: "gen-oqm",
        upstreamExecutionGenerationId: "gen-oqm",
        activatedAt: new Date().toISOString(),
        admissionMode: "DRAINING",
        expectedSetRequired: false,
        semanticDefinitionDigest: "d",
        indexConsumptionDigest: "d",
        ledgers: {}
      }),
      "utf8"
    );
    resetFieldExposureRuntimeForTests();
  }

  it("SC-01: hides all four gate tools from the allowed tool list for every failed full-inventory condition", async () => {
    // tools/list 与 initialize 的可见工具都来自 allowedToolNames；`discover_data`／
    // `dictionary_search` 没有本地 builder，直查 allowedToolNames 才能覆盖全部四个。
    const { allowedToolNames } = await import("../proxy/acl");
    const identityOf = (userId: string) => ({ userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" });
    // 表范围不全；角色名像管理员；显式授予了 sl_validate 也必须被藏。
    const adminLike = await allowedToolNames(identityOf("admin_like_agent"));
    for (const tool of GATE_TOOLS) expect(adminLike).not.toContain(tool);
    expect(adminLike).toContain("lucy_read_source");
    // 最终行权限不是不限制（v2 Role scoped 行策略）。
    const rowScoped = await allowedToolNames(identityOf("row_scoped_agent"));
    for (const tool of GATE_TOOLS) expect(rowScoped).not.toContain(tool);
    expect(rowScoped).toContain("lucy_read_source");
    // 字段暴露非 OPEN：表／连接全覆盖也不放行。
    await writeDrainingExposure();
    const exposureBlocked = await allowedToolNames(identityOf("exposure_blocked_agent"));
    for (const tool of GATE_TOOLS) expect(exposureBlocked).not.toContain(tool);
    expect(exposureBlocked).toContain("lucy_read_source");
  });

  it("SC-02: denies a granted gate tool with unscoped before table resolution, without listing sources", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, "admin-like-token", "oqm-call-entity", "entity_details", {
        entities: [{ table: "dataforai.superstore_orders" }]
      });
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      expect(body.result?.isError).toBe(true);
      const text = body.result?.content?.[0]?.text ?? "";
      expectFailureFeedback(body, "unscoped_metadata_requires_full_inventory");
      expect(text).not.toContain("field_exposure_unavailable");
      expect(text).toContain("不要调用 entity_details、sl_validate、discover_data、dictionary_search");
      expect(text).toContain("不影响已授权数据源查询");
      expect(text).toContain("lucy_catalog → lucy_read_source → lucy_query");
      expect(text).not.toContain("可用来源");
      expect(text).not.toContain("可用连接");
      // 结构化 connections／sources 里的名字不进正文。
      expect(text).not.toContain("superstore_orders");
      expect(text).not.toContain("mysql-aliyun");
      expect(body.result?.data).toMatchObject({
        reason: "unscoped_metadata_requires_full_inventory",
        failureDimension: "权限拒绝",
        nextTools: ["lucy_catalog", "lucy_read_source", "lucy_query"]
      });
      // 审计为拒绝且未执行，argsSummary 仍保留入参摘要。
      expect(testState.writeLogMock).toHaveBeenCalledWith(expect.objectContaining({
        userId: "admin_like_agent",
        tool: "entity_details",
        outcome: "denied",
        errorDetail: "unscoped_metadata_requires_full_inventory",
        argsSummary: expect.anything(),
        executionEvidence: expect.objectContaining({ authorizationDenied: true, notExecuted: true })
      }));
    });
  });

  it("SC-02: granted sl_validate direct call carries the same no-source-list repair payload", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, "admin-like-token", "oqm-call-sl-validate", "sl_validate", {
        sourceName: "superstore_orders"
      });
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      expect(body.result?.isError).toBe(true);
      const text = body.result?.content?.[0]?.text ?? "";
      expectFailureFeedback(body, "unscoped_metadata_requires_full_inventory");
      expect(text).toContain("不要调用 entity_details、sl_validate、discover_data、dictionary_search");
      expect(text).not.toContain("可用来源");
      expect(text).not.toContain("可用连接");
      expect(text).not.toContain("superstore_orders");
      expect(body.result?.data).toMatchObject({
        reason: "unscoped_metadata_requires_full_inventory",
        nextTools: ["lucy_catalog", "lucy_read_source", "lucy_query"]
      });
    });
  });

  it("SC-02: field-exposure admission cannot preempt the unscoped denial", async () => {
    await withProxy(async (port) => {
      await writeDrainingExposure();
      const res = await callTool(port, "admin-like-token", "oqm-call-draining", "entity_details", {
        entities: [{ table: "dataforai.superstore_orders" }]
      });
      expect(res.status).toBe(200);
      const body = await res.json() as { result?: { content?: Array<{ text?: string }> } };
      const text = body.result?.content?.[0]?.text ?? "";
      expectFailureFeedback(body, "unscoped_metadata_requires_full_inventory");
      expect(text).not.toContain("field_exposure_unavailable");
    });
  });

  it("SC-03: a full-inventory identity keeps discover_data and entity_details visible and callable", async () => {
    // discover_data／dictionary_search 无本地 builder：可见性直查 allowedToolNames。
    const { allowedToolNames } = await import("../proxy/acl");
    const visible = await allowedToolNames({ userId: "full_inventory_agent", tokenLabel: "unit-test", tokenHashPrefix: "unit-test" });
    expect(visible).toContain("discover_data");
    expect(visible).toContain("entity_details");
    await withProxy(async (port) => {
      // 直调不被本条拒绝码拦住（上游不可达的转发失败不属本条门禁）。
      for (const [tool, args] of [
        ["entity_details", { entities: [{ table: "dataforai.superstore_orders" }] }],
        ["discover_data", {}]
      ] as const) {
        const res = await callTool(port, "full-inv-token", `oqm-full-${tool}`, tool, args);
        expect(res.status).toBe(200);
        const body = await res.json() as unknown;
        expect(JSON.stringify(body)).not.toContain("unscoped_metadata_requires_full_inventory");
      }
      // 已过全库清单、仅角色未开放 dictionary_search：保持引导正文但不附带全量来源清单。
      const denied = await callTool(port, "full-inv-token", "oqm-full-dict", "dictionary_search", { query: "x" });
      expect(denied.status).toBe(200);
      const deniedBody = await denied.json() as {
        result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      expect(deniedBody.result?.isError).toBe(true);
      const deniedText = deniedBody.result?.content?.[0]?.text ?? "";
      expectFailureFeedback(deniedBody, "tool_forbidden");
      expect(deniedText).toContain("当前角色未开放元数据搜索工具 dictionary_search");
      expect(deniedText).toContain("请勿继续调用或重试 discover_data / dictionary_search");
      expect(deniedText).not.toContain("可用来源");
      expect(deniedText).not.toContain("可用连接");
      expect(deniedBody.result?.data).toMatchObject({
        reason: "tool_forbidden",
        nextTools: ["lucy_catalog", "lucy_read_source", "lucy_query"]
      });
    });
  });

  it("checks revocation after the shared index switch, without admitting blocked work", async () => {
    const work = await import("../runtime/mcp-process-work.js");
    markProcessServing();
    await withProxy(async port => {
      const gate = work.beginSharedIndexSwitch();
      try {
        const response = callTool(port, TOKEN, "switch-revoke", "lucy_read_source", {
          connectionId: "mysql-aliyun", sourceName: "superstore_orders"
        });
        await vi.waitFor(() => expect(gate.queued).toBe(1));
        expect(work.mcpRpcInFlightCount()).toBe(0);
        expect(testState.isTokenRevokedMock).not.toHaveBeenCalled();
        testState.isTokenRevokedMock.mockReturnValue(true);
        gate.finish("ready");
        expect((await response).status).toBe(401);
        expect(testState.isTokenRevokedMock).toHaveBeenCalled();
      } finally {
        gate.finish("failed");
      }
    });
  });

  it("fails closed when activation fails and provides retry guidance", async () => {
    const work = await import("../runtime/mcp-process-work.js");
    markProcessServing();
    await withProxy(async port => {
      const gate = work.beginSharedIndexSwitch();
      try {
        const response = callTool(port, TOKEN, "switch-failed", "lucy_read_source", {
          connectionId: "mysql-aliyun", sourceName: "superstore_orders"
        });
        await vi.waitFor(() => expect(gate.queued).toBe(1));
        gate.finish("failed");
        const res = await response;
        expect(res.status).toBe(503);
        expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
        expect(res.headers.get("cache-control")).toContain("no-store");
        expect(testState.isTokenRevokedMock).not.toHaveBeenCalled();
      } finally {
        gate.finish("failed");
      }
    });
  });

  it("returns 401 for revoked tokens", async () => {    testState.isTokenRevokedMock.mockReturnValue(true);

    await withProxy(async (port) => {
      const res = await callTool(port, TOKEN, "proxy-revoked-token", "lucy_read_source", {
        connectionId: "mysql-aliyun",
        sourceName: "superstore_orders"
      });
      expect(res.status).toBe(401);
      const body = await res.json() as {
        id?: unknown;
        error?: { code?: number; message?: string; data?: { feedback?: { category?: string } } };
      };
      // REQ-0259：可见文本改为固定中文；数字码、id 与审计判定不变。
      expect(body.error?.code).toBe(-32001);
      expect(body.id).toBeNull();
      expect(body.error?.message).toMatch(/[一-龥]/);
      expect(body.error?.data?.feedback?.category).toBe("authentication");
      expect(testState.writeLogMock).toHaveBeenCalledWith(expect.objectContaining({
        outcome: "denied",
        errorDetail: "token_revoked",
        directWrite: true,
        operationId: expect.stringMatching(/^mcp_/)
      }));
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
      expect(await res.json()).toMatchObject({ detail: "request_body_too_large", feedback: { category: "unsupported", version: 1 }, error: expect.stringMatching(/[一-龥]/) });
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
            message: expect.stringMatching(/[一-龥]/),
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

  it("REQ-0196 SC-09: enforces sqlserver readonly guard at proxy/acl for write/DML/GO/no-semicolon multi-SELECT without false positives on legal bracketed columns", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  mysql-aliyun:
    driver: mysql
    host: localhost
    port: 3306
    database: dataforai
    username: reader
    password: secret
    schemas:
      - dataforai
    enabled_tables:
      - dataforai.superstore_orders
  sql-dw:
    driver: sqlserver
    readonly: true
    host: localhost
    port: 1433
    database: dw
    username: lucy_ro
    password: secret
    schemas:
      - dbo
    enabled_tables:
      - dbo.orders
setup:
  database_connection_ids:
    - mysql-aliyun
    - sql-dw
`,
      "utf8"
    );

    const { authorizeAndRewrite, resetEffectivePolicyForTests } = await import("../proxy/acl");
    resetEffectivePolicyForTests();
    const identity = {
      userId: "superstore_agent",
      tokenLabel: "proxy-test",
      tokenHashPrefix: "proxy-test"
    };

    const badQueries = [
      "INSERT INTO dbo.orders VALUES (7, 1, 'East', 100, '2026-01-01')",
      "DROP TABLE dbo.orders",
      "SELECT * INTO #tmp FROM dbo.orders",
      "WITH c AS (SELECT 1 AS a) DELETE FROM dbo.orders",
      "EXEC sp_who",
      "SP_EXECUTESQL N'SELECT 1'",
      "SELECT * FROM OPENROWSET('SQLNCLI', 'Server=x', 'SELECT 1')",
      "USE master",
      "DBCC CHECKDB",
      "DECLARE @x INT; SELECT @x",
      "SELECT 1\nGO\nSELECT 2",
      "SELECT [a]]; DROP TABLE dbo.orders; --] FROM dbo.orders",
      "SELECT 1; SELECT 2",
      "SELECT 1 SELECT * FROM dbo.people"
    ];

    for (const sql of badQueries) {
      const decision = await authorizeAndRewrite(
        identity,
        "lucy_query",
        { connectionId: "sql-dw", sql }
      );
      expect(decision, `expected SQLSERVER_READONLY_VIOLATION for: ${sql}`).toEqual({
        allowed: false,
        reason: "SQLSERVER_READONLY_VIOLATION"
      });
    }

    const explainDecision = await authorizeAndRewrite(
      {
        userId: "wildcard_agent",
        tokenLabel: "wildcard-token",
        tokenHashPrefix: "wildcard-token"
      },
      "lucy_explain_query",
      { connectionId: "sql-dw", query: "DROP TABLE dbo.orders" }
    );
    expect(explainDecision).toEqual({
      allowed: false,
      reason: "SQLSERVER_READONLY_VIOLATION"
    });

    // Legal bracketed reserved-word columns & UNION ALL must pass the readonly guard
    // and only hit the normal raw_query_forbidden check (not SQLSERVER_READONLY_VIOLATION).
    const legalDecision = await authorizeAndRewrite(
      identity,
      "lucy_query",
      {
        connectionId: "sql-dw",
        sql: "SELECT [enable], [save], [send], [begin] FROM dbo.orders UNION ALL SELECT [enable], [save], [send], [begin] FROM dbo.orders"
      }
    );
    expect(legalDecision).toEqual({
      allowed: false,
      reason: "raw_query_forbidden"
    });

    await withProxy(async (port) => {
      await expectDenied(port, {
        id: "proxy-deny-sqlserver-write",
        name: "lucy_query",
        args: { connectionId: "sql-dw", sql: "DROP TABLE dbo.orders" },
        reason: "SQLSERVER_READONLY_VIOLATION",
        category: "input"
      });
    });
  });
});
