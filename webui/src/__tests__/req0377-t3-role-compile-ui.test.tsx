// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { RoleDetail } from "../pages/admin/RoleDetail";
import { RoleToolGrants } from "../components/RoleToolGrants";
import { BUSINESS_QA_PRESET, READONLY_QA_PRESET } from "../lib/rolePermissionDraft";
import type { McpToolInfo, RoleDetail as RoleDetailType } from "../lib/types";

vi.mock("sonner", () => ({
  toast: {
    message: vi.fn(),
    error: vi.fn(),
    success: vi.fn()
  }
}));

const COMPILE_TOOL: McpToolInfo = {
  name: "data_query_compile",
  description: "compile semantic query to SQL without executing",
  globalDenied: false
};

const TOOL_CANDIDATES: McpToolInfo[] = [
  { name: "lucy_query", description: "query", globalDenied: false },
  { name: "lucy_catalog", description: "catalog", globalDenied: false },
  { name: "lucy_read_source", description: "read source", globalDenied: false },
  { name: "lucy_explain_query", description: "explain", globalDenied: false },
  { name: "lucy_freshness", description: "freshness", globalDenied: false },
  { name: "lucy_begin_question", description: "begin", globalDenied: false },
  { name: "lucy_continue_question", description: "continue", globalDenied: false },
  { name: "wiki_search", description: "wiki search", globalDenied: false },
  { name: "wiki_read", description: "wiki read", globalDenied: false },
  { name: "lucy_skill_search", description: "skill search", globalDenied: false },
  { name: "lucy_skill_read", description: "skill read", globalDenied: false },
  { name: "sl_validate", description: "validate", globalDenied: false },
  COMPILE_TOOL
];

function previewItem(sourceName: string, overrides: Record<string, unknown> = {}) {
  return {
    connectionId: "mysql-aliyun",
    sourceName,
    physicalMapping: {
      engine: "mysql",
      instanceId: "inst-t3",
      catalog: "",
      database: "dataforai",
      table: sourceName,
      tableType: "BASE TABLE",
      evidenceKind: "mysql_information_schema",
      routingMarker: "mysql",
      physicalTable: `dataforai.${sourceName}`
    },
    formulas: [{ name: "total_sales", column: "sales", aggregation: "SUM" }],
    visibleColumns: [
      { name: "region", type: "varchar(32)" },
      { name: "sales", type: "decimal(12,2)" }
    ],
    disclosableRowPredicate: { kind: "full_row" },
    definitionDigest: "a".repeat(64),
    status: "stale",
    ...overrides
  };
}

function compilePreviewData(sources: string[], overrides: Record<string, unknown> = {}) {
  return {
    diff: "+ change",
    proposedYaml: "roles: {}",
    version: "v-detail",
    baseObjectVersion: "role/analyst@base",
    previewToken: "compile-v1-preview:token-1",
    compileInputsDigest: "b".repeat(64),
    expiresAt: "2026-12-31T00:05:00.000Z",
    compilePreview: sources.map((source: string) => previewItem(source)),
    ...overrides
  };
}

function makeRole(overrides: Partial<RoleDetailType> = {}): RoleDetailType {
  return {
    id: "analyst",
    version: "v-detail",
    baseObjectVersion: "role/analyst@base",
    description: "Analyst role",
    source: "yaml",
    tools: ["data_query_compile", "lucy_query"],
    connections: ["mysql-aliyun"],
    sourceNames: ["superstore_orders"],
    sourceCount: 1,
    invalid: false,
    warnings: [],
    usageCount: 0,
    users: [],
    role: {
      description: "Analyst role",
      allow: {
        connections: ["mysql-aliyun"],
        tools: ["data_query_compile", "lucy_query"],
        tableSelectors: [
          { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" }
        ]
      }
    },
    compileStatus: [],
    effectivePermissions: {
      roleIds: ["analyst"],
      snapshotHash: "abc",
      sourceMapVersion: "v1",
      tools: ["data_query_compile", "lucy_query"],
      connections: ["mysql-aliyun"],
      sources: [
        {
          connectionId: "mysql-aliyun",
          schema: "dataforai",
          sourceName: "superstore_orders",
          table: "dataforai.superstore_orders"
        }
      ],
      legacyAllow: false,
      capabilities: []
    },
    ...overrides
  };
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/roles/new" element={<RoleDetail mode="create" />} />
          <Route path="/admin/roles/:roleId" element={<RoleDetail />} />
          <Route path="/admin/roles" element={<div>roles</div>} />
          <Route path="/admin/agents/:userId" element={<div>agent</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response> | undefined;

function installFetch(role: RoleDetailType | null = null, handler?: FetchHandler) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const handled = await handler?.(url, init);
    if (handled) return handled;
    if (role && url === `/api/admin/roles/${role.id}` && (!init?.method || init.method === "GET")) {
      return new Response(JSON.stringify({ ok: true, data: role }));
    }
    if (url === "/api/connections") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            connections: [
              {
                id: "mysql-aliyun",
                schemas: ["dataforai"],
                enabledTables: ["dataforai.superstore_orders", "dataforai.superstore_returns"]
              }
            ]
          }
        })
      );
    }
    if (url === "/api/connections/mysql-aliyun/tables") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: { tables: ["dataforai.superstore_orders", "dataforai.superstore_returns"] }
        })
      );
    }
    if (url === "/api/admin/mcp-tools") {
      return new Response(JSON.stringify({ ok: true, data: { tools: TOOL_CANDIDATES } }));
    }
    return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function requestBodies(fetchMock: ReturnType<typeof installFetch>, urlSuffix: string, method = "POST") {
  return fetchMock.mock.calls
    .filter((call) => {
      const url = String(call[0]);
      const init = call[1] as RequestInit | undefined;
      return init?.method === method && url.endsWith(urlSuffix);
    })
    .map((call) => JSON.parse(String((call[1] as RequestInit).body)));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("REQ-0377 T3 — RoleToolGrants E1/E10", () => {
  function Controlled({ initial = [] as string[], compileDisabled = false }: { initial?: string[]; compileDisabled?: boolean }) {
    const [value, setValue] = useState(initial);
    return (
      <>
        <div data-testid="selected-value">{JSON.stringify(value)}</div>
        <RoleToolGrants
          candidates={TOOL_CANDIDATES}
          value={value}
          onChange={setValue}
          compileDisabled={compileDisabled}
        />
      </>
    );
  }
  const selected = () =>
    JSON.parse(screen.getByTestId("selected-value").textContent ?? "[]") as string[];

  it("E1 首访 SQL 编译独立未选，预设不新增也不删除显式选择", () => {
    render(<Controlled />);
    const compileBox = screen.getByRole("checkbox", { name: /SQL 编译/ });
    expect(compileBox).not.toBeChecked();
    expect(screen.getByText("可看到物理表和公式，不执行查询。其他工具仍按各自授权生效")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "业务问答" }));
    expect(selected().sort()).toEqual([...BUSINESS_QA_PRESET].sort());
    expect(selected()).not.toContain("data_query_compile");
    fireEvent.click(screen.getByRole("button", { name: "只读问答" }));
    expect(selected().sort()).toEqual([...READONLY_QA_PRESET].sort());

    fireEvent.click(compileBox);
    expect(selected()).toContain("data_query_compile");
    fireEvent.click(screen.getByRole("button", { name: "业务问答" }));
    expect(selected()).toContain("data_query_compile");
    expect(selected().filter((t) => t === "data_query_compile")).toHaveLength(1);
  });

  it("E10 全选（不含 SQL 编译）的判定、禁用与写入使用同一集合，保留显式编译", () => {
    render(<Controlled initial={[]} />);
    const selectAll = screen.getByRole("button", { name: "全选（不含 SQL 编译）" });
    fireEvent.click(selectAll);
    expect(selected()).not.toContain("data_query_compile");
    expect(selected()).toEqual(expect.arrayContaining(["lucy_query", "lucy_catalog", "sl_validate"]));
    expect(selectAll).toBeDisabled();

    // Explicit compile selection is preserved by select-all and can be revoked independently.
    fireEvent.click(screen.getByRole("checkbox", { name: /SQL 编译/ }));
    expect(selected()).toContain("data_query_compile");
    fireEvent.click(selectAll);
    expect(selected()).toContain("data_query_compile");
    fireEvent.click(screen.getByRole("checkbox", { name: /SQL 编译/ }));
    expect(selected()).not.toContain("data_query_compile");
    expect(selectAll).toBeDisabled();
  });

  it("E2 无范围时禁用 SQL 编译并提示选择具体适用数据范围", () => {
    render(<Controlled compileDisabled />);
    expect(screen.getByRole("checkbox", { name: /SQL 编译/ })).toBeDisabled();
    expect(screen.getByTestId("role-compile-scope-required")).toHaveTextContent("请选择具体适用数据范围");
  });
});

describe("REQ-0377 T3 — RoleDetail E2–E9", () => {
  it("E2 新建角色未选择具体来源时禁用 SQL 编译，选择表后可用", async () => {
    installFetch();
    renderAt("/admin/roles/new");
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    const compileBox = await screen.findByRole("checkbox", { name: /SQL 编译/ });
    expect(compileBox).toBeDisabled();
    expect(screen.getByTestId("role-compile-scope-required")).toHaveTextContent("请选择具体适用数据范围");
    expect(screen.queryByTestId("role-compile-disclosure")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_orders" }));
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByRole("checkbox", { name: /SQL 编译/ })).not.toBeDisabled();
  });

  it("E3 加载态不显示虚假零项，也不以空集合覆盖旧授权", async () => {
    let resolveRole: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveRole = resolve;
    });
    installFetch(null, (url, init) => {
      if (url === "/api/admin/roles/analyst" && (!init?.method || init.method === "GET")) {
        return pending;
      }
    });
    renderAt("/admin/roles/analyst");
    expect(await screen.findByText(/角色详情/)).toBeInTheDocument();
    expect(screen.queryByText(/已选 \d+ 个/)).not.toBeInTheDocument();
    resolveRole(new Response(JSON.stringify({ ok: true, data: makeRole() })));
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByRole("checkbox", { name: /SQL 编译/ })).toBeChecked();
    expect(screen.getByText(/已选 2 个/)).toBeInTheDocument();
  });

  it("E4 错误态可重试并保留原授权", async () => {
    let attempts = 0;
    installFetch(null, (url, init) => {
      if (url === "/api/admin/roles/analyst" && (!init?.method || init.method === "GET")) {
        attempts += 1;
        if (attempts === 1) {
          return new Response(JSON.stringify({ ok: false, error: { code: "INTERNAL", message: "boom" } }), {
            status: 500
          });
        }
        return new Response(JSON.stringify({ ok: true, data: makeRole() }));
      }
    });
    renderAt("/admin/roles/analyst");
    expect(await screen.findByTestId("role-detail-load-error")).toHaveTextContent("加载失败");
    fireEvent.click(screen.getByTestId("role-detail-retry"));
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByRole("checkbox", { name: /SQL 编译/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /lucy_query/ })).toBeChecked();
  });

  it("E5 0 候选有明确提示，保存不会清空既有授权", async () => {
    const writes: Array<Record<string, unknown>> = [];
    installFetch(makeRole(), (url, init) => {
      if (url === "/api/admin/mcp-tools") {
        return new Response(JSON.stringify({ ok: true, data: { tools: [] } }));
      }
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (body.dryRun) return new Response(JSON.stringify({ ok: true, data: compilePreviewData(["superstore_orders"]) }));
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByTestId("role-compile-empty-candidates")).toHaveTextContent("当前没有可选的");
    fireEvent.click(screen.getByRole("tab", { name: /概览/ }));
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "keep tools" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await waitFor(() => expect(writes.length).toBeGreaterThan(0));
    const patch = writes[0]!.patch as { allow: { tools: string[] } };
    expect(patch.allow.tools).toEqual(expect.arrayContaining(["data_query_compile", "lucy_query"]));
  });

  it("E8 披露确认面板展示物理映射/公式/列/条件与摘要；改范围立即清空并重新预览；未确认不能保存；取消不提交", async () => {
    const writes: unknown[] = [];
    installFetch(null, (url, init) => {
      if (url === "/api/admin/roles" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (body.dryRun) {
          const sources = (body.compileIntent?.sources ?? []).map((item: any) => item.sourceName);
          return new Response(JSON.stringify({ ok: true, data: compilePreviewData(sources.length ? sources : ["superstore_orders"]) }));
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "compile_new" } });
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_orders" }));
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /SQL 编译/ }));

    const panel = await screen.findByTestId("role-compile-disclosure");
    await waitFor(() => expect(within(panel).getAllByTestId("role-compile-preview-item")).toHaveLength(1));
    expect(panel).toHaveTextContent("dataforai.superstore_orders");
    expect(panel).toHaveTextContent("total_sales");
    expect(panel).toHaveTextContent("SUM(sales)");
    expect(panel).toHaveTextContent("region");
    expect(panel).toHaveTextContent("全行");
    expect(panel).toHaveTextContent("a".repeat(64));
    // Technical identifiers carry translation defense.
    const physicalElements = within(panel).getAllByText("dataforai.superstore_orders");
    expect(physicalElements.length).toBeGreaterThan(0);
    for (const element of physicalElements) {
      expect(element).toHaveAttribute("translate", "no");
      expect(element.className).toContain("notranslate");
    }
    const digest = within(panel).getByText("a".repeat(64));
    expect(digest).toHaveAttribute("translate", "no");
    expect(digest.className).toContain("notranslate");

    // Cannot save before confirming disclosure.
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await waitFor(() =>
      expect(writes.some((body: any) => body.dryRun === false)).toBe(false)
    );
    expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument();

    // Cancel does not submit.
    fireEvent.click(screen.getByTestId("role-compile-cancel"));
    await waitFor(() => expect(screen.queryByTestId("role-compile-disclosure")).not.toBeInTheDocument());
    expect(writes.some((body: any) => body.dryRun === false)).toBe(false);

    // Re-check compile triggers fresh preview; confirm and save.
    fireEvent.click(screen.getByRole("checkbox", { name: /SQL 编译/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /SQL 编译/ }));
    await waitFor(() => expect(screen.getByTestId("role-compile-disclosure")).toBeInTheDocument());
    await screen.findByTestId("role-compile-confirm-checkbox");
    fireEvent.click(screen.getByTestId("role-compile-confirm-checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(writes.some((body: any) => body.dryRun === false)).toBe(true));
    const confirmBody = writes.find((body: any) => body.dryRun === false) as Record<string, any>;
    expect(confirmBody.compileIntent).toEqual({
      action: "grant",
      sources: [{ connectionId: "mysql-aliyun", sourceName: "superstore_orders" }]
    });
    expect(confirmBody.compileConfirmation).toEqual({
      accepted: true,
      sources: [
        {
          connectionId: "mysql-aliyun",
          sourceName: "superstore_orders",
          definitionDigest: "a".repeat(64)
        }
      ]
    });
    expect(confirmBody.previewToken).toBe("compile-v1-preview:token-1");
  });

  it("E8 修改范围立即清空旧预览并按新来源集合重新预览", async () => {
    const writes: Array<Record<string, any>> = [];
    installFetch(null, (url, init) => {
      if (url === "/api/admin/roles" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (!body.dryRun) return new Response(JSON.stringify({ ok: true, data: { written: true } }));
        const sources = (body.compileIntent?.sources ?? []).map((item: any) => item.sourceName);
        return new Response(JSON.stringify({ ok: true, data: compilePreviewData(sources) }));
      }
    });
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "compile_scope" } });
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_orders" }));
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /SQL 编译/ }));
    await waitFor(() => expect(screen.getAllByTestId("role-compile-preview-item")).toHaveLength(1));

    // Modify scope: old preview is cleared immediately, a new preview follows.
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_returns" }));
    expect(screen.queryByTestId("role-compile-disclosure")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    await waitFor(() => expect(screen.getAllByTestId("role-compile-preview-item")).toHaveLength(2));
    const latest = writes.filter((body) => body.dryRun && body.compileIntent).at(-1)!;
    expect(latest.compileIntent).toEqual({
      action: "grant",
      sources: [
        { connectionId: "mysql-aliyun", sourceName: "superstore_orders" },
        { connectionId: "mysql-aliyun", sourceName: "superstore_returns" }
      ]
    });
    expect(screen.getByTestId("role-compile-confirm-checkbox")).not.toBeChecked();
  });

  it("E8 丢弃乱序返回的旧预览响应", async () => {
    let releaseFirst: (response: Response) => void = () => undefined;
    let previewCall = 0;
    installFetch(null, (url, init) => {
      if (url === "/api/admin/roles" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        if (!body.dryRun) return new Response(JSON.stringify({ ok: true, data: { written: true } }));
        previewCall += 1;
        const sources = (body.compileIntent?.sources ?? []).map((item: any) => item.sourceName);
        if (previewCall === 1) {
          return new Promise<Response>((resolve) => {
            releaseFirst = resolve;
          });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: compilePreviewData(sources, {
              previewToken: "compile-v1-preview:token-2",
              compilePreview: sources.map((source: string, index: number) =>
                previewItem(source, { definitionDigest: String(index + 2).repeat(64) })
              )
            })
          })
        );
      }
    });
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "compile_race" } });
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_orders" }));
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /SQL 编译/ }));
    await waitFor(() => expect(previewCall).toBe(1));

    // Modify scope before the first preview resolves.
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_returns" }));
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    await waitFor(() => expect(previewCall).toBe(2));
    await waitFor(() => expect(screen.getAllByTestId("role-compile-preview-item")).toHaveLength(2));
    // Late first response must be discarded.
    releaseFirst(
      new Response(
        JSON.stringify({
          ok: true,
          data: compilePreviewData(["superstore_orders"], {
            previewToken: "compile-v1-preview:token-stale",
            compilePreview: [previewItem("superstore_orders", { definitionDigest: "f".repeat(64) })]
          })
        })
      )
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getAllByTestId("role-compile-preview-item")).toHaveLength(2);
    expect(screen.getByTestId("role-compile-disclosure")).not.toHaveTextContent("f".repeat(64));
  });

  it("E9 回读状态突出失效来源，只重签失效来源或撤销编译；不自动批准陈旧快照", async () => {
    const role = makeRole({
      id: "compile_stale",
      role: {
        description: "Analyst role",
        allow: {
          connections: ["mysql-aliyun"],
          tools: ["data_query_compile", "lucy_query"],
          tableSelectors: [
            { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" },
            { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_returns"], row_access: "all" }
          ]
        }
      },
      baseObjectVersion: "role/compile_stale@v1",
      compileStatus: [
        {
          connectionId: "mysql-aliyun",
          sourceName: "superstore_orders",
          status: "stale",
          recoverableReason: "definition_mismatch",
          confirmedAt: "2026-12-31T00:00:00.000Z",
          grantRevision: 1,
          definitionDigest: "c".repeat(64)
        },
        {
          connectionId: "mysql-aliyun",
          sourceName: "superstore_returns",
          status: "valid",
          confirmedAt: "2026-12-31T00:00:00.000Z",
          grantRevision: 2,
          definitionDigest: "d".repeat(64)
        }
      ]
    });
    const writes: Array<Record<string, any>> = [];
    installFetch(role, (url, init) => {
      if (url === "/api/admin/roles/compile_stale" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (body.dryRun) {
          const sources = (body.compileIntent?.sources ?? []).map((item: any) => item.sourceName);
          return new Response(
            JSON.stringify({
              ok: true,
              data: compilePreviewData(sources, {
                compilePreview: sources.map((source: string) =>
                  previewItem(source, {
                    definitionDigest: source === "superstore_orders" ? "e".repeat(64) : "d".repeat(64)
                  })
                )
              })
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/compile_stale");
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    const status = await screen.findByTestId("role-compile-status");
    const items = within(status).getAllByTestId("role-compile-status-item");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAttribute("data-status", "stale");
    expect(items[0]).toHaveTextContent("待重新确认");
    expect(items[1]).toHaveAttribute("data-status", "valid");
    expect(items[1]).toHaveTextContent("有效");
    // No automatic refresh/approval on load.
    expect(writes.filter((body) => body.compileIntent).length).toBe(0);
    expect(screen.queryByTestId("role-compile-disclosure")).not.toBeInTheDocument();

    // Reconfirm ONLY stale sources.
    fireEvent.click(screen.getByTestId("role-compile-reconfirm"));
    await waitFor(() => expect(writes.some((body) => body.dryRun && body.compileIntent)).toBe(true));
    const previewCall = writes.find((body) => body.dryRun && body.compileIntent)!;
    expect(previewCall.compileIntent).toEqual({
      action: "refresh",
      sources: [{ connectionId: "mysql-aliyun", sourceName: "superstore_orders" }]
    });
    const panel = await screen.findByTestId("role-compile-disclosure");
    await waitFor(() => expect(within(panel).getAllByTestId("role-compile-preview-item")).toHaveLength(1));
    expect(panel).toHaveTextContent("e".repeat(64));
    fireEvent.click(screen.getByTestId("role-compile-confirm-checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(writes.some((body) => body.dryRun === false)).toBe(true));
    const confirmBody = writes.find((body) => body.dryRun === false)!;
    expect(confirmBody.compileIntent).toEqual({
      action: "refresh",
      sources: [{ connectionId: "mysql-aliyun", sourceName: "superstore_orders" }]
    });
    expect(confirmBody.compileConfirmation.sources).toEqual([
      {
        connectionId: "mysql-aliyun",
        sourceName: "superstore_orders",
        definitionDigest: "e".repeat(64)
      }
    ]);
  });

  it("E6/E9 撤销 SQL 编译走显式撤回确认并保留其他查询授权", async () => {
    const role = makeRole({
      id: "compile_revoke",
      baseObjectVersion: "role/compile_revoke@v1",
      compileStatus: [
        {
          connectionId: "mysql-aliyun",
          sourceName: "superstore_orders",
          status: "valid",
          confirmedAt: "2026-12-31T00:00:00.000Z",
          grantRevision: 1,
          definitionDigest: "c".repeat(64)
        }
      ]
    });
    const writes: Array<Record<string, any>> = [];
    installFetch(role, (url, init) => {
      if (url === "/api/admin/roles/compile_revoke" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (body.dryRun) {
          const sources = (body.compileIntent?.sources ?? []).map((item: any) => item.sourceName);
          return new Response(
            JSON.stringify({
              ok: true,
              data: compilePreviewData(sources, {
                compilePreview: sources.map((source: string) =>
                  previewItem(source, {
                    physicalMapping: null,
                    formulas: [],
                    visibleColumns: [],
                    disclosableRowPredicate: null,
                    definitionDigest: "c".repeat(64),
                    status: "valid"
                  })
                )
              })
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/compile_revoke");
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByRole("checkbox", { name: /SQL 编译/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /lucy_query/ })).toBeChecked();
    fireEvent.click(await screen.findByTestId("role-compile-revoke"));
    expect(screen.getByRole("checkbox", { name: /SQL 编译/ })).not.toBeChecked();
    const panel = await screen.findByTestId("role-compile-disclosure");
    await waitFor(() => expect(within(panel).getAllByTestId("role-compile-preview-item")).toHaveLength(1));
    expect(panel).toHaveTextContent("仅撤销目标键");
    fireEvent.click(screen.getByTestId("role-compile-confirm-checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(writes.some((body) => body.dryRun === false)).toBe(true));
    const confirmBody = writes.find((body) => body.dryRun === false)!;
    expect(confirmBody.compileIntent).toEqual({
      action: "revoke",
      sources: [{ connectionId: "mysql-aliyun", sourceName: "superstore_orders" }]
    });
    expect(confirmBody.patch.allow.tools).toEqual(["lucy_query"]);
    expect(confirmBody.compileConfirmation).toEqual({
      accepted: true,
      sources: [{ connectionId: "mysql-aliyun", sourceName: "superstore_orders", definitionDigest: "c".repeat(64) }]
    });
  });

  it("copy 模式移除 SQL 编译并显示提示", async () => {
    const source = makeRole({ id: "source_role" });
    installFetch(source);
    renderAt("/admin/roles/source_role?mode=copy");
    expect(await screen.findByTestId("role-compile-notice")).toHaveTextContent("SQL 编译");
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByRole("checkbox", { name: /SQL 编译/ })).not.toBeChecked();
  });
});
