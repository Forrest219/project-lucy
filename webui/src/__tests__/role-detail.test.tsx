// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { RoleDetail } from "../pages/admin/RoleDetail";
import { BUSINESS_QA_PRESET, READONLY_QA_PRESET } from "../lib/rolePermissionDraft";
import type { RoleDetail as RoleDetailType, RoleRowPolicyPredicate } from "../lib/types";

vi.mock("sonner", () => ({
  toast: {
    message: vi.fn(),
    error: vi.fn(),
    success: vi.fn()
  }
}));

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(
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
  // The client is returned so a test can refresh a candidate query without
  // reaching into the component tree.
  return { ...result, client };
}

function makeRole(overrides: Partial<RoleDetailType> = {}): RoleDetailType {
  return {
    id: "analyst",
    version: "v-detail",
    description: "Analyst role",
    source: "yaml",
    tools: ["lucy_query"],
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
        tools: ["lucy_query"],
        tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"] }],
      },
    },
    effectivePermissions: {
      roleIds: ["analyst"],
      snapshotHash: "abc",
      sourceMapVersion: "v1",
      tools: ["lucy_query"],
      connections: ["mysql-aliyun"],
      sources: [{ connectionId: "mysql-aliyun", schema: "dataforai", sourceName: "superstore_orders", table: "dataforai.superstore_orders" }],
      legacyAllow: false,
      capabilities: [],
    },
    ...overrides,
  };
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
      return new Response(JSON.stringify({ ok: true, data: { connections: [{ id: "mysql-aliyun", schemas: ["dataforai"], enabledTables: ["dataforai.superstore_orders"] }] } }));
    }
    if (url === "/api/connections/mysql-aliyun/tables") {
      return new Response(JSON.stringify({ ok: true, data: { tables: ["dataforai.superstore_orders", "dataforai.superstore_returns"] } }));
    }
    if (url === "/api/admin/mcp-tools") {
      return new Response(JSON.stringify({ ok: true, data: { tools: [
        { name: "sl_query", globalDenied: true },
        { name: "lucy_query", globalDenied: false },
        { name: "lucy_catalog", globalDenied: false },
        { name: "lucy_read_source", globalDenied: false },
        { name: "lucy_explain_query", globalDenied: false },
        { name: "lucy_freshness", globalDenied: false },
        { name: "lucy_begin_question", globalDenied: false },
        { name: "lucy_continue_question", globalDenied: false },
        { name: "wiki_search", globalDenied: false },
        { name: "wiki_read", globalDenied: false },
        { name: "lucy_skill_search", globalDenied: false },
        { name: "lucy_skill_read", globalDenied: false },
        { name: "entity_details", globalDenied: false },
        { name: "sl_validate", globalDenied: false },
      ] } }));
    }
    if (url === "/api/sources/mysql-aliyun/dataforai/superstore_orders") {
      return new Response(JSON.stringify({ ok: true, data: {
        model: {
          conn: "mysql-aliyun", schema: "dataforai", table: "superstore_orders", filePath: "semantic-layer/demo.yaml",
          descriptions: {}, columns: [{ name: "region", type: "string", descriptions: {} }, { name: "order_id", type: "string", descriptions: {} }],
          measures: [{ name: "total_sales", expr: "sum(sales)" }],
        },
        rawYaml: "", completion: "done",
      } }));
    }
    return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(toast.message).mockClear();
});

describe("RoleDetail Spec 150", () => {
  it("renders four independent create surfaces and an initially clean shared draft", async () => {
    installFetch();
    renderAt("/admin/roles/new");
    expect(await screen.findByRole("heading", { name: "新建 Role" })).toBeInTheDocument();
    for (const name of ["基本信息", "可访问的表", "允许的 MCP 工具", "行级策略（可选）"]) {
      expect(screen.getByRole("tab", { name: new RegExp(name) })).toBeInTheDocument();
    }
    expect(screen.queryByRole("tab", { name: "权限配置" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "生效边界" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "变更预览" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("role-dirty-bar")).not.toBeInTheDocument();
    expect(screen.getByTestId("role-boundary-summary")).toBeInTheDocument();
  });

  it("REQ-0170 SC-03 create wizard marks access-role purpose and rejects site-tier framing", async () => {
    installFetch();
    renderAt("/admin/roles/new");
    expect(await screen.findByRole("heading", { name: "新建 Role" })).toBeInTheDocument();

    const purpose = screen.getByTestId("access-role-purpose-callout");
    expect(purpose).toHaveTextContent("授权角色");
    expect(purpose).toHaveTextContent("全启用表");
    expect(purpose).toHaveTextContent("Platform Explorer");
    expect(purpose).toHaveTextContent("Explorer");
    expect(purpose).toHaveTextContent("不可把站点三档");
    expect(purpose).toHaveTextContent("Consumer");
    expect(purpose).toHaveTextContent("Tableau Explorer");

    // No site-tier picker masquerading as access-role choice.
    expect(screen.queryByRole("option", { name: /^Admin（所有者）$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /^Ops（运维）$/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^站点角色$/)).not.toBeInTheDocument();
  });

  it("keeps table and tool edits in one draft across surfaces", async () => {
    installFetch();
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "new_role" } });
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_orders" }));
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    // E48：候选加载期间预设按钮禁用，必须等其实际可用后再点击。
    const readonlyPreset = await screen.findByRole("button", { name: "只读问答" });
    await waitFor(() => expect(readonlyPreset).toBeEnabled());
    fireEvent.click(readonlyPreset);
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    expect(screen.getByRole("checkbox", { name: "superstore_orders" })).toBeChecked();
    // 只读问答预设现在含 7 个工具（新增 lucy_continue_question）。
    const summary = screen.getByTestId("role-boundary-summary");
    const toolsTerm = within(summary).getByText("MCP 工具");
    expect(toolsTerm.parentElement?.querySelector("dd")).toHaveTextContent(/^7$/);
    // 工具页选中的工具集合必须恰好等于只读问答预设的 7 项，不得多也不得少。
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByText("当前与只读问答一致")).toBeInTheDocument();
    const chips = screen.getByRole("list", { name: "当前选择的 MCP 工具" });
    const selectedTools = within(chips).getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(selectedTools).toHaveLength(7);
    expect([...selectedTools].sort()).toEqual([...READONLY_QA_PRESET].sort());
    expect(screen.getByTestId("role-dirty-bar")).toBeInTheDocument();
  });

  it("maps the legacy permissions deep link to 可访问的表", async () => {
    installFetch(makeRole());
    renderAt("/admin/roles/analyst?tab=permissions");
    expect(await screen.findByRole("tab", { name: /可访问的表/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("role-table-grants")).toBeInTheDocument();
  });

  it("runs create dryRun before opening the review Drawer and confirms the exact payload", async () => {
    const calls: Array<{ dryRun: boolean; body: any }> = [];
    installFetch(null, (url, init) => {
      if (url === "/api/admin/roles" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        calls.push({ dryRun: body.dryRun, body });
        if (body.dryRun) return new Response(JSON.stringify({ ok: true, data: { diff: "+ role", proposedYaml: "roles: {}" } }));
        return new Response(JSON.stringify({ ok: true, data: { written: true, runtimeAck: true } }));
      }
      if (url === "/api/admin/roles/new_role") return new Response(JSON.stringify({ ok: true, data: makeRole({ id: "new_role" }) }));
    });
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "new_role" } });
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_orders" }));
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    fireEvent.click(screen.getByRole("button", { name: "只读问答" }));
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    expect(within(drawer).getByText("确认权限变更")).toBeInTheDocument();
    expect(within(drawer).getByText("完整 YAML diff")).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.dryRun).toBe(true);
    expect(calls[0]!.body.role.permission_model_version).toBe(2);
    expect(JSON.stringify(calls[0]!.body)).not.toContain("prefix");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(calls.some((call) => call.dryRun === false)).toBe(true));
    expect(calls[1]!.body.role).toEqual(calls[0]!.body.role);
  });

  it("omits permission_model_version and allow from a description-only edit patch", async () => {
    let patchBody: { patch?: Record<string, unknown>; version?: string } | undefined;
    installFetch(makeRole(), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        patchBody = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ ok: true, data: { diff: "+ change", proposedYaml: "yaml", version: "v-preview" } }));
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "Changed" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await screen.findByTestId("role-permission-review-drawer");
    expect(patchBody?.patch).toBeDefined();
    expect(patchBody?.patch).not.toHaveProperty("permission_model_version");
    expect(patchBody?.patch?.description).toBe("Changed");
    // REQ-0389 SC-01 — 仅改备注不携带 patch.allow；普通入口沿用 version。
    expect(patchBody?.patch).toEqual({ description: "Changed" });
    expect(patchBody?.version).toBe("v-detail");
  });

  it("invalidates a preview after the Drawer is closed and the draft changes", async () => {
    installFetch(makeRole(), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        return new Response(JSON.stringify({ ok: true, data: { diff: "+ change", proposedYaml: "yaml", version: "v-preview" } }));
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "Changed" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "取消" }));
    fireEvent.change(screen.getByLabelText("说明"), { target: { value: "Changed again" } });
    expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument();
  });

  it("requires catalog_bound confirmation and disables row policy while following enabled tables", async () => {
    const fetchMock = installFetch();
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "catalog_role" } });
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    const followToggle = screen.getAllByRole("checkbox", { name: /跟随此连接的启用表/ })[0];
    expect(followToggle).toBeTruthy();
    fireEvent.click(followToggle!);
    expect(screen.getByRole("alertdialog", { name: "确认切换表范围模式" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认切换" }));
    expect(screen.getByTestId("catalog-bound-scope-note")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /行级策略/ }));
    expect(screen.getByTestId("row-policy-catalog-bound-disabled")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some((call) => String(call[0]) === "/api/admin/roles")).toBe(false);
  });

  it("edits row policy in a focused Drawer with physical columns only", async () => {
    installFetch(makeRole({
      tools: ["lucy_query", "lucy_read_source"],
      role: {
        description: "Analyst role",
        allow: {
          connections: ["mysql-aliyun"],
          tools: ["lucy_query", "lucy_read_source"],
          tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"] }],
        },
      },
    }));
    renderAt("/admin/roles/analyst?tab=rowPolicy");
    fireEvent.click(await screen.findByRole("button", { name: "编辑 superstore_orders 行级策略" }));
    const drawer = await screen.findByTestId("row-policy-drawer");
    fireEvent.click(await within(drawer).findByRole("button", { name: "添加条件" }));
    const field = within(drawer).getByLabelText("superstore_orders 条件 1 字段");
    expect(within(field).getByRole("option", { name: "region" })).toBeInTheDocument();
    expect(within(field).queryByRole("option", { name: "total_sales" })).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: "region" } });
    fireEvent.change(within(drawer).getByLabelText("superstore_orders 条件 1 取值"), { target: { value: "East" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "应用" }));
    expect(await screen.findByText("已配置 1 条条件")).toBeInTheDocument();
    expect(screen.getByTestId("row-policy-tool-warning")).toBeInTheDocument();
  });

  it("REQ-0172 CR-02 — read-back scalars survive an untouched drawer apply and the real save payload", async () => {
    // 服务端读回的混合标量谓词：number、带空白字符串、混合有序 in、boolean。
    const serverPredicates: RoleRowPolicyPredicate[] = [
      { field: "order_id", op: "eq", value: 1001 },
      { field: "region", op: "eq", value: "  East  " },
      { field: "region", op: "in", values: [3, 1, "2"] },
      { field: "order_id", op: "eq", value: false },
    ];
    let previewBody: any;
    installFetch(makeRole({
      role: {
        description: "Analyst role",
        allow: {
          connections: ["mysql-aliyun"],
          tools: ["lucy_query"],
          tableSelectors: [{
            connection: "mysql-aliyun",
            schema: "dataforai",
            names: ["superstore_orders"],
            row_access: "scoped",
            row_policy: { predicates: serverPredicates },
          }],
        },
      },
    }), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        previewBody = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ ok: true, data: { diff: "+ change", proposedYaml: "yaml", version: "v-preview" } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=rowPolicy");
    // 打开策略 Drawer 后一个字符都不改，直接应用：未编辑成员不得被变型。
    fireEvent.click(await screen.findByRole("button", { name: "编辑 superstore_orders 行级策略" }));
    const drawer = await screen.findByTestId("row-policy-drawer");
    const applyButton = await within(drawer).findByRole("button", { name: "应用" });
    await waitFor(() => expect(applyButton).toBeEnabled());
    fireEvent.click(applyButton);
    expect(await screen.findByText("已配置 4 条条件")).toBeInTheDocument();
    // REQ-0389 SC-01 — 未改动行策略仅改备注时不再提交 allow；这里再改一个工具
    // 制造真实授权变更，验证读回标量随 allow 载荷逐字节保留。
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    const catalogTool = await screen.findByRole("checkbox", { name: "lucy_catalog" });
    await waitFor(() => expect(catalogTool).toBeEnabled());
    fireEvent.click(catalogTool);
    fireEvent.click(screen.getByRole("tab", { name: /概览/ }));
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "Changed" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await screen.findByTestId("role-permission-review-drawer");
    const selectors = previewBody.patch.allow.tableSelectors;
    expect(selectors).toHaveLength(1);
    expect(selectors[0].row_access).toBe("scoped");
    expect(selectors[0].row_policy).toEqual({ predicates: serverPredicates });
  });

  it("migrates a resolvable legacy prefix and never sends prefix in v2 payload", async () => {
    const legacy = makeRole({
      role: { description: "Legacy", allow: { tools: ["lucy_query"], connections: ["mysql-aliyun"], tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", prefix: "superstore_" }] } },
      effectivePermissions: { ...makeRole().effectivePermissions!, sources: [{ connectionId: "mysql-aliyun", schema: "dataforai", sourceName: "superstore_orders", table: "dataforai.superstore_orders" }] },
    });
    let previewBody: any;
    installFetch(legacy, (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        previewBody = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ ok: true, data: { diff: "+ migration", proposedYaml: "yaml", version: "v2" } }));
      }
    });
    renderAt("/admin/roles/analyst");
    expect(await screen.findByTestId("legacy-prefix-migration")).toHaveTextContent("展开为当前明确表清单");
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await screen.findByTestId("role-permission-review-drawer");
    expect(JSON.stringify(previewBody)).not.toContain("prefix");
    expect(previewBody.patch.allow.tableSelectors[0].names).toContain("superstore_orders");
  });

  it("keeps templates read-only and exposes only copy", async () => {
    const template = makeRole({ id: "wiki_only", source: "template", usageCount: 0, role: { description: "Wiki template", allow: { tools: ["wiki_search", "wiki_read"] } } });
    installFetch(template);
    renderAt("/admin/roles/wiki_only");
    expect(await screen.findByDisplayValue("Wiki template")).toBeDisabled();
    expect(screen.getByRole("link", { name: "基于此模板创建 Role" })).toHaveAttribute("href", "/admin/roles/wiki_only?mode=copy&tab=overview");
    expect(screen.queryByRole("button", { name: "删除 Role" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("role-dirty-bar")).not.toBeInTheDocument();
  });

  it("hides delete for formal lucy_admin and ignores delete deep link", async () => {
    const calls: boolean[] = [];
    installFetch(
      makeRole({
        id: "lucy_admin",
        description: "平台运维数据面（非 WebUI 登录账户）",
        usageCount: 0,
        role: {
          description: "平台运维数据面（非 WebUI 登录账户）",
          allow: {
            connections: ["mysql-aliyun"],
            source_scope: "catalog_bound",
            tools: ["lucy_query"]
          }
        }
      }),
      (url, init) => {
        if (url === "/api/admin/roles/lucy_admin" && init?.method === "DELETE") {
          calls.push(true);
          return new Response(JSON.stringify({ ok: false, error: { code: "PROTECTED_ROLE", message: "protected" } }), { status: 403 });
        }
      }
    );
    renderAt("/admin/roles/lucy_admin?mode=delete");
    expect(await screen.findByDisplayValue("平台运维数据面（非 WebUI 登录账户）")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "删除 Role" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("uses a delete impact Drawer and blocks deletion while referenced", async () => {
    const used = makeRole({ usageCount: 1, users: [{ id: "agent-1", name: "Agent 1", enabled: true, tokenCount: 1 }] });
    installFetch(used);
    renderAt("/admin/roles/analyst");
    expect(await screen.findByRole("button", { name: "删除 Role" })).toBeDisabled();
    expect(screen.getByTestId("role-delete-blocked-reason")).toHaveTextContent("无法删除：仍被 Agent「Agent 1」引用。请先解除该 Agent 的引用后再删除。");

    cleanup();
    const calls: boolean[] = [];
    installFetch(makeRole(), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "DELETE") {
        const body = JSON.parse(String(init.body));
        calls.push(body.dryRun);
        return body.dryRun
          ? new Response(JSON.stringify({ ok: true, data: { diff: "- analyst", proposedYaml: "roles: {}", version: "delete-preview" } }))
          : new Response(JSON.stringify({ ok: true, data: { written: true, runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.click(await screen.findByRole("button", { name: "删除 Role" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    expect(within(drawer).getByText("确认删除 Role")).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(calls).toEqual([true, false]));
  });

  it("converts the legacy delete deep link into an overview dryRun Drawer", async () => {
    const calls: boolean[] = [];
    installFetch(makeRole(), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "DELETE") {
        const body = JSON.parse(String(init.body));
        calls.push(body.dryRun);
        return new Response(JSON.stringify({ ok: true, data: { diff: "- analyst", proposedYaml: "roles: {}", version: "delete-preview" } }));
      }
    });
    renderAt("/admin/roles/analyst?mode=delete");
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    expect(within(drawer).getByText("确认删除 Role")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "概览", hidden: true })).toHaveAttribute("aria-selected", "true");
    expect(calls).toEqual([true]);
    expect(toast.message).not.toHaveBeenCalled();
  });

  it("explains a referenced delete deep link without opening the review drawer", async () => {
    const calls: string[] = [];
    installFetch(
      makeRole({ usageCount: 1, users: [{ id: "invest-uat", name: "Invest UAT", enabled: true, tokenCount: 1 }] }),
      (url, init) => {
        if (init?.method === "DELETE") calls.push(String(url));
      }
    );
    renderAt("/admin/roles/analyst?mode=delete");
    expect(await screen.findByTestId("role-delete-blocked-reason")).toHaveTextContent("Invest UAT");
    expect(screen.getByRole("button", { name: "删除 Role" })).toBeDisabled();
    expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument();
    expect(calls).toEqual([]);
    await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
  });

  it("retains the draft and review Drawer when runtimeAck is false", async () => {
    installFetch(makeRole(), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        return body.dryRun
          ? new Response(JSON.stringify({ ok: true, data: { diff: "+ desc", proposedYaml: "yaml", version: "preview" } }))
          : new Response(JSON.stringify({ ok: true, data: { written: false, runtimeAck: false } }));
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "Keep me" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(screen.getByTestId("role-permission-review-drawer")).toBeInTheDocument());
    expect(screen.getByDisplayValue("Keep me")).toBeInTheDocument();
    expect(screen.getByTestId("role-dirty-bar")).toBeInTheDocument();
  });

  it("lists referencing agents on the usage surface", async () => {
    installFetch(makeRole({ usageCount: 1, users: [{ id: "agent-1", name: "运营问数", enabled: true, tokenCount: 2 }] }));
    renderAt("/admin/roles/analyst?tab=usage");
    const agentLink = await screen.findByRole("link", { name: /运营问数/ });
    expect(agentLink).toHaveAttribute("href", "/admin/agents/agent-1");
    expect(agentLink).toHaveTextContent("agent-1");
  });
});

describe("Spec 149 — 运维问数角色的高权限警示（SC-23）", () => {
  it("运维问数角色的详情可见「运维问数角色可查看生成 SQL」，且不含禁用词", async () => {
    installFetch(
      makeRole({
        id: "lucy_ops_reader",
        description: "运维问数角色",
        usageCount: 0,
        connections: ["lucy-ops"],
        sourceNames: ["ops_calls", "ops_call_tables"],
        sourceCount: 2,
        role: {
          description: "运维问数角色",
          allow: {
            connections: ["lucy-ops"],
            tableSelectors: [
              { connection: "lucy-ops", schema: "main", names: ["ops_calls", "ops_call_tables"], row_access: "all" }
            ],
            tools: ["lucy_query", "wiki_search", "wiki_read", "lucy_skill_search", "lucy_skill_read"]
          }
        }
      })
    );
    renderAt("/admin/roles/lucy_ops_reader");

    const warning = await screen.findByTestId("ops-evidence-role-warning");
    expect(warning).toHaveTextContent("运维问数角色可查看生成 SQL");
    for (const forbidden of ["所有者", "登录管理员", "超管"]) {
      expect(warning.textContent ?? "").not.toContain(forbidden);
    }
  });

  it("其它角色不显示该警示", async () => {
    installFetch(makeRole());
    renderAt("/admin/roles/analyst");
    expect(await screen.findByDisplayValue("Analyst role")).toBeInTheDocument();
    expect(screen.queryByTestId("ops-evidence-role-warning")).not.toBeInTheDocument();
  });
});

/**
 * 新建角色默认业务问答工具 Spec（lucy-20261104）。
 *
 * 默认集合的唯一事实源是 `BUSINESS_QA_PRESET`；测试只引用该常量，
 * 不另抄一份工具名单。
 */
describe("新建角色默认业务问答工具 Spec", () => {
  /** 生效边界摘要里某个指标的值。 */
  function summaryValue(summary: HTMLElement, label: string): string {
    const term = within(summary).getByText(label);
    return term.parentElement?.querySelector("dd")?.textContent ?? "";
  }

  /** 工具页当前选中的工具名（按芯片列表读，不依赖候选接口的计数文案）。 */
  function selectedToolNames(): string[] {
    const chips = screen.getByRole("list", { name: "当前选择的 MCP 工具" });
    return within(chips).getAllByRole("listitem").map((item) => item.textContent ?? "");
  }

  /** 勾选状态与候选列表解耦：默认工具的取消只发生在复选框上。 */
  async function uncheckAllDefaultTools() {
    for (const tool of BUSINESS_QA_PRESET) {
      fireEvent.click(await screen.findByRole("checkbox", { name: tool }));
    }
  }

  it("RD-01 新建页默认预选业务问答全集，初始无未保存修改提示", async () => {
    installFetch();
    renderAt("/admin/roles/new");
    await screen.findByRole("heading", { name: "新建 Role" });

    const summary = screen.getByTestId("role-boundary-summary");
    expect(summaryValue(summary, "MCP 工具")).toBe(String(BUSINESS_QA_PRESET.length));
    expect(summaryValue(summary, "允许的连接")).toBe("0");
    expect(summaryValue(summary, "可访问的表")).toBe("0");
    expect(screen.queryByTestId("role-dirty-bar")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByText("当前与业务问答一致")).toBeInTheDocument();
    expect(selectedToolNames().sort()).toEqual([...BUSINESS_QA_PRESET].sort());
  });

  it("RD-02 无需点击预设即可发起 dryRun，摘要与 Drawer 计入全部默认工具", async () => {
    const calls: Array<{ dryRun: boolean; body: any }> = [];
    installFetch(null, (url, init) => {
      if (url === "/api/admin/roles" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        calls.push({ dryRun: body.dryRun, body });
        if (body.dryRun) return new Response(JSON.stringify({ ok: true, data: { diff: "+ role", proposedYaml: "roles: {}" } }));
        return new Response(JSON.stringify({ ok: true, data: { written: true, runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "new_role" } });
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_orders" }));
    // 故意不点击「业务问答」预设。
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));

    const drawer = await screen.findByTestId("role-permission-review-drawer");
    const added = within(drawer).getByText("新增 MCP 工具").parentElement!;
    const addedTools = within(added).getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(addedTools.sort()).toEqual([...BUSINESS_QA_PRESET].sort());

    expect(calls).toHaveLength(1);
    expect(calls[0]!.dryRun).toBe(true);
    expect([...(calls[0]!.body.role.allow.tools as string[])].sort()).toEqual([...BUSINESS_QA_PRESET].sort());

    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(calls.some((call) => call.dryRun === false)).toBe(true));
    expect(calls[1]!.body.role).toEqual(calls[0]!.body.role);
  });

  it("RD-03 取消默认工具后跨 Tab 与候选刷新都保留用户选择，保存不补回", async () => {
    const calls: any[] = [];
    installFetch(null, (url, init) => {
      if (url === "/api/admin/roles" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        calls.push(body);
        if (body.dryRun) return new Response(JSON.stringify({ ok: true, data: { diff: "+ role", proposedYaml: "roles: {}" } }));
        return new Response(JSON.stringify({ ok: true, data: { written: true, runtimeAck: true } }));
      }
    });
    const { client } = renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "new_role" } });
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    const freshness = await screen.findByRole("checkbox", { name: "lucy_freshness" });
    expect(freshness).toBeChecked();
    fireEvent.click(freshness);
    expect(freshness).not.toBeChecked();

    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(screen.getByRole("checkbox", { name: "lucy_freshness" })).not.toBeChecked();

    await client.invalidateQueries({ queryKey: ["admin", "mcp-tools"] });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "lucy_freshness" })).not.toBeChecked());
    expect(selectedToolNames()).not.toContain("lucy_freshness");

    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await screen.findByTestId("role-permission-review-drawer");
    expect(calls[0].role.allow.tools).not.toContain("lucy_freshness");
    expect(calls[0].role.allow.tools).toHaveLength(BUSINESS_QA_PRESET.length - 1);
  });

  it("RD-04 放弃修改恢复默认工具与空输入，新的新建生命周期不受污染", async () => {
    installFetch();
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "new_role" } });
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "superstore_orders" }));
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "lucy_freshness" }));
    expect(screen.getByTestId("role-dirty-bar")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));

    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(screen.getByRole("checkbox", { name: "lucy_freshness" })).toBeChecked();
    expect(await screen.findByText("当前与业务问答一致")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    expect(screen.getByRole("checkbox", { name: "superstore_orders" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("tab", { name: /基本信息/ }));
    expect(screen.getByLabelText(/角色标识/)).toHaveValue("");
    expect(screen.queryByTestId("role-dirty-bar")).not.toBeInTheDocument();

    // 新的新建生命周期拿到的是完整默认集合，不是上一个草稿的残留。
    cleanup();
    renderAt("/admin/roles/new");
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByRole("checkbox", { name: "lucy_freshness" })).toBeChecked();
    expect(await screen.findByText("当前与业务问答一致")).toBeInTheDocument();
    expect(selectedToolNames().sort()).toEqual([...BUSINESS_QA_PRESET].sort());
  });

  it("RD-05 清空可授予工具后保存被就地阻断，不发 dryRun、不打开 Drawer", async () => {
    const fetchMock = installFetch();
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "new_role" } });
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    await uncheckAllDefaultTools();
    expect(screen.getByText("当前未授权任何工具。")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));

    const alert = await screen.findByTestId("role-tools-empty-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("请至少选择一个 MCP 工具。常规场景可选择“业务问答”。");
    expect(screen.getByRole("tab", { name: /允许的 MCP 工具/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]) === "/api/admin/roles" && (call[1] as RequestInit | undefined)?.method === "POST")
    ).toBe(false);
    expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument();
  });

  it("RD-05 只含系统禁止工具时同样阻断，不发 dryRun", async () => {
    const fetchMock = installFetch(null, (url) => {
      if (url === "/api/admin/mcp-tools") {
        return new Response(JSON.stringify({ ok: false, error: { code: "TOOLS_UNAVAILABLE", message: "boom" } }), { status: 500 });
      }
    });
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "new_role" } });
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    // 候选不可用时走既有手工输入入口：移除全部默认工具，再填一个系统禁止工具。
    for (const tool of BUSINESS_QA_PRESET) {
      fireEvent.click(await screen.findByRole("button", { name: `移除标签 ${tool}` }));
    }
    const input = screen.getByLabelText("添加标签");
    fireEvent.change(input, { target: { value: "sl_query" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(selectedToolNames()).toEqual(["sl_query"]));

    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    expect(await screen.findByTestId("role-tools-empty-error")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]) === "/api/admin/roles" && (call[1] as RequestInit | undefined)?.method === "POST")
    ).toBe(false);
    expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument();
  });

  it("RD-06 选回一个有效工具后页内提示消除，可继续进入 dryRun", async () => {
    const calls: any[] = [];
    installFetch(null, (url, init) => {
      if (url === "/api/admin/roles" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        calls.push(body);
        if (body.dryRun) return new Response(JSON.stringify({ ok: true, data: { diff: "+ role", proposedYaml: "roles: {}" } }));
        return new Response(JSON.stringify({ ok: true, data: { written: true, runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/new");
    fireEvent.change(await screen.findByLabelText(/角色标识/), { target: { value: "new_role" } });
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    await uncheckAllDefaultTools();
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    expect(await screen.findByTestId("role-tools-empty-error")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "lucy_query" }));
    await waitFor(() => expect(screen.queryByTestId("role-tools-empty-error")).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await screen.findByTestId("role-permission-review-drawer");
    expect(calls).toHaveLength(1);
    expect(calls[0].dryRun).toBe(true);
    expect(calls[0].role.allow.tools).toEqual(["lucy_query"]);
  });

  it("RD-07 编辑与复制不会自动补齐默认工具", async () => {
    const wikiOnly = makeRole({
      id: "wiki_only",
      role: { description: "Wiki role", allow: { connections: [], tools: ["wiki_search"], tableSelectors: [] } },
    });
    installFetch(wikiOnly);
    renderAt("/admin/roles/wiki_only");
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByText(/已选 1 个/)).toBeInTheDocument();
    expect(screen.queryByText("当前与业务问答一致")).not.toBeInTheDocument();
    expect(selectedToolNames()).toEqual(["wiki_search"]);

    cleanup();
    installFetch(wikiOnly);
    renderAt("/admin/roles/wiki_only?mode=copy");
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByText(/已选 1 个/)).toBeInTheDocument();
    expect(screen.queryByText("当前与业务问答一致")).not.toBeInTheDocument();
    expect(selectedToolNames()).toEqual(["wiki_search"]);
  });

  it("RD-08 候选接口失败不丢失默认工具，手工输入入口仍可用", async () => {
    installFetch(null, (url) => {
      if (url === "/api/admin/mcp-tools") {
        return new Response(JSON.stringify({ ok: false, error: { code: "TOOLS_UNAVAILABLE", message: "boom" } }), { status: 500 });
      }
    });
    renderAt("/admin/roles/new");
    fireEvent.click(await screen.findByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByText("工具候选暂不可用，可手工填写工具 ID。")).toBeInTheDocument();
    // 候选失败不删减默认集合。
    expect(selectedToolNames().sort()).toEqual([...BUSINESS_QA_PRESET].sort());

    const input = screen.getByLabelText("添加标签");
    fireEvent.change(input, { target: { value: "custom_probe" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(selectedToolNames()).toContain("custom_probe"));
    expect(selectedToolNames().sort()).toEqual([...BUSINESS_QA_PRESET, "custom_probe"].sort());
  });

  it("RD-09 新建不会自动获得连接或表范围", async () => {
    installFetch();
    renderAt("/admin/roles/new");
    await screen.findByRole("heading", { name: "新建 Role" });
    const summary = screen.getByTestId("role-boundary-summary");
    expect(summaryValue(summary, "允许的连接")).toBe("0");
    expect(summaryValue(summary, "可访问的表")).toBe("0");
    expect(summaryValue(summary, "限定行表")).toBe("0");
  });

  it("RD-10 基本信息有默认能力引导，计数与错误提示一致", async () => {
    installFetch();
    renderAt("/admin/roles/new");
    const hint = await screen.findByTestId("role-create-default-tools-hint");
    expect(hint).toHaveTextContent("已默认启用业务问答工具，请选择可访问的表");
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByText(new RegExp(`已选 ${BUSINESS_QA_PRESET.length} 个`))).toBeInTheDocument();
  });
});

describe("P1-59 RoleDetail concurrent edit", () => {
  it("shows publish-busy copy and keeps the in-memory draft", async () => {
    installFetch(makeRole({ baseObjectVersion: "role/analyst@deadbeef" }), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        if (body.dryRun) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                diff: "+ change",
                proposedYaml: "roles: {}",
                baseObjectVersion: "role/analyst@deadbeef",
                previewToken: "racs-preview-token"
              }
            })
          );
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "PUBLISH_COORDINATOR_BUSY", message: "window busy" } }),
          { status: 503 }
        );
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "并发占用测试" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    // 审阅抽屉必须关闭，否则 modal 遮罩会挡住主页面上的恢复面板
    await waitFor(() => expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument());
    const panel = await screen.findByTestId("access-write-recovery-panel");
    expect(panel).toHaveTextContent("有变更正在保存，请稍后重试");
    expect(screen.getByLabelText("说明")).toHaveValue("并发占用测试");
  });

  it("closes the review drawer on version conflict so the recovery panel is reachable", async () => {
    installFetch(makeRole({ baseObjectVersion: "role/analyst@deadbeef" }), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        if (body.dryRun) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                diff: "+ change",
                proposedYaml: "roles: {}",
                baseObjectVersion: "role/analyst@deadbeef",
                previewToken: "racs-preview-token"
              }
            })
          );
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "VERSION_CONFLICT", message: "stale", detail: { conflictKind: "object_version" } } }),
          { status: 409 }
        );
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "冲突草稿" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument());
    const panel = await screen.findByTestId("access-write-recovery-panel");
    expect(panel).toHaveTextContent("配置已变化");
    expect(screen.getByLabelText("说明")).toHaveValue("冲突草稿");
  });

  it("sends RACS fields on confirm when dryRun returned previewToken", async () => {
    const writes: unknown[] = [];
    installFetch(makeRole({ baseObjectVersion: "role/analyst@deadbeef" }), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (body.dryRun) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                diff: "+ change",
                proposedYaml: "roles: {}",
                baseObjectVersion: "role/analyst@deadbeef",
                previewToken: "racs-preview-token"
              }
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "RACS save" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    const confirmBody = writes[1] as Record<string, unknown>;
    expect(confirmBody.previewToken).toBe("racs-preview-token");
    expect(confirmBody.baseObjectVersion).toBe("role/analyst@deadbeef");
    expect(confirmBody.version).toBeUndefined();
    expect(String(confirmBody.operationId)).toMatch(/^[0-9a-f-]{36}$/i);
  });
});

// REQ-0151 角色详情概览轻量读取 — 概览零 /tables（含 focus 探针）、按需候选、上下文异步区。
describe("REQ-0151 role detail overview light read", () => {
  function tablesCalls(fetchMock: ReturnType<typeof installFetch>) {
    return fetchMock.mock.calls.filter((call) => /\/api\/connections\/[^/]+\/tables$/.test(String(call[0])));
  }
  /** SC-02 focus 探针：blur → visibilitychange → focus，触发 React Query 的窗口焦点 refetch。 */
  function fireFocusProbe() {
    fireEvent.blur(window);
    fireEvent(window, new Event("visibilitychange"));
    fireEvent.focus(window);
  }

  it("概览挂载与 blur→focus 探针后均零 /api/connections/*/tables", async () => {
    const fetchMock = installFetch(makeRole(), (url) => {
      if (url === "/api/admin/roles/analyst/context-access") {
        return new Response(JSON.stringify({ ok: true, data: { skillAccess: null, wikiAccess: null } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=overview");
    await screen.findByDisplayValue("analyst");
    expect(tablesCalls(fetchMock)).toHaveLength(0);
    fireFocusProbe();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(tablesCalls(fetchMock)).toHaveLength(0);
  });

  it("SPA 切到「可访问的表」后才请求 /tables 并达 candidatesReady", async () => {
    const fetchMock = installFetch(makeRole(), (url) => {
      if (url === "/api/admin/roles/analyst/context-access") {
        return new Response(JSON.stringify({ ok: true, data: { skillAccess: null, wikiAccess: null } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=overview");
    await screen.findByDisplayValue("analyst");
    expect(tablesCalls(fetchMock)).toHaveLength(0);
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    await waitFor(() => expect(tablesCalls(fetchMock).length).toBeGreaterThan(0));
    expect(await screen.findByRole("checkbox", { name: "superstore_orders" })).toBeEnabled();
    expect(screen.queryByText("候选表加载中…")).not.toBeInTheDocument();
  });

  it("单连接 /tables 报错时不永久卡在「候选表加载中…」（SC-03）", async () => {
    installFetch(makeRole(), (url) => {
      if (url === "/api/connections/mysql-aliyun/tables") {
        return new Response(JSON.stringify({ ok: false, error: { code: "X", message: "boom" } }), { status: 500 });
      }
      if (url === "/api/admin/roles/analyst/context-access") {
        return new Response(JSON.stringify({ ok: true, data: { skillAccess: null, wikiAccess: null } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=tables");
    await screen.findByRole("tab", { name: /可访问的表/ });
    await waitFor(() => expect(screen.queryByText("候选表加载中…")).not.toBeInTheDocument(), { timeout: 3000 });
    expect(screen.getByText("候选表加载失败")).toBeInTheDocument();
    expect(screen.queryByText("没有匹配的表")).not.toBeInTheDocument();
  });

  it("连接 /tables 失败时不把既有授权误判为失效授权（评审 P1）", async () => {
    installFetch(makeRole(), (url) => {
      if (url === "/api/connections/mysql-aliyun/tables") {
        return new Response(JSON.stringify({ ok: false, error: { code: "X", message: "boom" } }), { status: 500 });
      }
      if (url === "/api/admin/roles/analyst/context-access") {
        return new Response(JSON.stringify({ ok: true, data: { skillAccess: null, wikiAccess: null } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=tables");
    await waitFor(() => expect(screen.queryByText("候选表加载中…")).not.toBeInTheDocument(), { timeout: 3000 });
    expect(screen.queryByText(/失效授权/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "清除全部失效授权" })).not.toBeInTheDocument();
  });

  it("deep link ?tab=tables 冷进能加载候选并展示已授权表", async () => {
    const fetchMock = installFetch(makeRole(), (url) => {
      if (url === "/api/admin/roles/analyst/context-access") {
        return new Response(JSON.stringify({ ok: true, data: { skillAccess: null, wikiAccess: null } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=tables");
    await waitFor(() => expect(tablesCalls(fetchMock).length).toBeGreaterThan(0));
    expect(await screen.findByRole("checkbox", { name: "superstore_orders" })).toBeEnabled();
    expect(screen.queryByText("候选表加载中…")).not.toBeInTheDocument();
  });

  it("上下文可见范围失败写明原因且不打倒概览主体", async () => {
    installFetch(makeRole(), (url) => {
      if (url === "/api/admin/roles/analyst/context-access") {
        return new Response(JSON.stringify({ ok: false, error: { code: "X", message: "boom" } }), { status: 500 });
      }
    });
    renderAt("/admin/roles/analyst?tab=overview");
    await screen.findByDisplayValue("analyst");
    expect(await screen.findByTestId("role-context-access-error")).toBeInTheDocument();
    expect(screen.getByTestId("role-context-access-error")).toHaveTextContent(/上下文可见范围/);
    expect(screen.getByTestId("role-boundary-summary")).toBeInTheDocument();
  });

  it("上下文可见范围成功展示 Wiki／Skill 汇总", async () => {
    installFetch(makeRole(), (url) => {
      if (url === "/api/admin/roles/analyst/context-access") {
        return new Response(JSON.stringify({ ok: true, data: {
          skillAccess: { discoverEnabled: true, readEnabled: true, declared: [], discoverable: ["s1"], readable: ["s1"], declaredWithoutChannel: [] },
          wikiAccess: { discoverEnabled: true, readEnabled: false, declared: [], discoverable: ["w1"], readable: [], declaredWithoutChannel: [] },
        } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=overview");
    const section = await screen.findByTestId("role-context-access");
    expect(section).toHaveTextContent(/业务 Skill/);
    expect(section).toHaveTextContent(/业务 Wiki/);
  });
});

describe("REQ-0151 v1.5 — 调度门闩／mcp-tools 推迟／骨架（CR P1-2）", () => {
  /** 手控 fetch：返回未决 promise，由测试显式 resolve。 */
  function installDeferredFetch(role: RoleDetailType) {
    const pending: Record<string, (value: Response) => void> = {};
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === `/api/admin/roles/${role.id}`) {
        return new Response(JSON.stringify({ ok: true, data: role }));
      }
      if (url === "/api/connections") {
        return new Response(JSON.stringify({ ok: true, data: { connections: [] } }));
      }
      if (url.endsWith("/context-access")) {
        return new Promise<Response>((resolve) => { pending["context-access"] = resolve; });
      }
      if (url === "/api/admin/mcp-tools") {
        return new Promise<Response>((resolve) => { pending["mcp-tools"] = resolve; });
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    return { fetchMock, calls, pending };
  }

  it("概览挂载不发 mcp-tools；切 tools tab 才请求且在途显示「工具候选：正在加载…」", async () => {
    const { fetchMock, pending } = installDeferredFetch(makeRole());
    renderAt("/admin/roles/analyst?tab=overview");
    await screen.findByDisplayValue("analyst");
    expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/admin/mcp-tools")).toBe(false);

    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    await waitFor(() => expect(pending["mcp-tools"]).toBeDefined());
    expect(screen.getByText("工具候选：正在加载…")).toBeInTheDocument();
    expect(screen.queryByText(/已选 \d+ 个/)).not.toBeInTheDocument();

    pending["mcp-tools"](new Response(JSON.stringify({ ok: true, data: { tools: [{ name: "lucy_query", globalDenied: false }] } })));
    expect(await screen.findByText(/已选 1 个/)).toBeInTheDocument();
  });

  it("侧栏在 enrichment 就绪前渲染固定占位骨架，就绪后骨架消失", async () => {
    const { pending } = installDeferredFetch(makeRole());
    renderAt("/admin/roles/analyst?tab=overview");
    // detail 已就绪＋门闩两帧后 context-access 已发出且未决 → 骨架在位
    await waitFor(() => expect(pending["context-access"]).toBeDefined());
    expect(screen.getByTestId("role-context-access-skeleton")).toBeInTheDocument();

    pending["context-access"](new Response(JSON.stringify({ ok: true, data: {
      skillAccess: null,
      wikiAccess: { discoverEnabled: true, readEnabled: true, declared: ["global/a"], discoverable: ["global/a"], readable: ["global/a"], declaredWithoutChannel: [] },
    } })));
    await screen.findByTestId("role-context-access");
    expect(screen.queryByTestId("role-context-access-skeleton")).not.toBeInTheDocument();
  });

  it("context-access 不抢发：detail 未返回时不请求，detail 就绪＋首帧提交后才发出", async () => {
    const pending: Record<string, (value: Response) => void> = {};
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/admin/roles/analyst") {
        return new Promise<Response>((resolve) => { pending["role"] = resolve; });
      }
      if (url.endsWith("/context-access")) {
        return new Promise<Response>((resolve) => { pending["context-access"] = resolve; });
      }
      return new Response(JSON.stringify({ ok: true, data: { connections: [] } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAt("/admin/roles/analyst?tab=overview");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(pending["role"]).toBeDefined();
    // detail 未返回：主区为 AsyncRegion 占位，无 context-access 请求
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/context-access"))).toBe(false);

    pending["role"](new Response(JSON.stringify({ ok: true, data: makeRole() })));
    await waitFor(() => expect(pending["context-access"]).toBeDefined());
    // detail 就绪＋门闩两帧后骨架在位（不含已就绪正文）
    expect(screen.getByTestId("role-context-access-skeleton")).toBeInTheDocument();
  });
});

// REQ-0389 角色保存无损与非授权编辑隔离（前端侧：SC-01、SC-03 三入口、E4/E5/E7）。
describe("REQ-0389 角色保存无损（前端最小载荷与边界提示）", () => {
  function makeLosslessRole(overrides: Partial<RoleDetailType> = {}): RoleDetailType {
    return makeRole({
      version: "v-lossless",
      baseObjectVersion: "role/analyst@deadbeef",
      role: {
        description: "Analyst role",
        allow: {
          connections: ["mysql-aliyun"],
          tableSelectors: [
            { connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], row_access: "all" },
          ],
          tools: ["sl_validate", "wiki_search", "lucy_query"],
          ops: [{ tools: ["gov_semantic_publish"], asset_kinds: ["semantic"], connections: ["mysql-aliyun"] }],
        },
      },
      ...overrides,
    });
  }

  it("SC-01 对象版本模式仅改备注：只发 patch.description，沿用 baseObjectVersion、RACS 预演绑定与 operationId", async () => {
    const bodies: any[] = [];
    installFetch(makeLosslessRole(), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if (body.dryRun) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                diff: "- description: Analyst role\n+ description: 只改备注",
                proposedYaml: "roles:\n  analyst:\n    description: 只改备注",
                version: "v-lossless",
                baseObjectVersion: "role/analyst@deadbeef",
                previewToken: "pt-lossless",
                compileInputsDigest: "digest-lossless",
              },
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "只改备注" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    expect(await within(drawer).findByTestId("role-review-description-only")).toHaveTextContent("仅更新备注");
    expect(within(drawer).getByTestId("role-diff").textContent).toBe(
      "- description: Analyst role\n+ description: 只改备注"
    );
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.dryRun).toBe(true);
    expect(bodies[0]!.patch).toEqual({ description: "只改备注" });
    expect(bodies[0]!.patch).not.toHaveProperty("allow");
    expect(bodies[0]!.baseObjectVersion).toBe("role/analyst@deadbeef");
    expect(bodies[0]!).not.toHaveProperty("version");
    expect(bodies[0]!).not.toHaveProperty("rowPolicyConfirmation");

    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]!.dryRun).toBe(false);
    expect(bodies[1]!.patch).toEqual({ description: "只改备注" });
    expect(bodies[1]!.patch).not.toHaveProperty("allow");
    expect(bodies[1]!.baseObjectVersion).toBe("role/analyst@deadbeef");
    expect(bodies[1]!.previewToken).toBe("pt-lossless");
    expect(bodies[1]!.compileInputsDigest).toBe("digest-lossless");
    expect(typeof bodies[1]!.operationId).toBe("string");
    expect(bodies[1]!.operationId.length).toBeGreaterThan(0);
    expect(bodies[1]!).not.toHaveProperty("version");
    expect(bodies[1]!).not.toHaveProperty("rowPolicyConfirmation");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("SC-03 对象版本模式保留行策略确认：仅改备注的真写仍沿用 rowPolicyConfirmation", async () => {
    const bodies: any[] = [];
    let previewCalls = 0;
    const confirmation = {
      vocabularyVersion: "v0.25-row-policy-confirmation-1",
      candidateDigest: "candidate-1",
      baseAccessVersion: "access-1",
      basePolicyVersion: "policy-1",
      compileInputsDigest: "inputs-1",
      impactDigest: "impact-1",
      affectedTables: [{ connectionId: "mysql-aliyun", schema: "dataforai", sourceName: "superstore_orders" }],
      affectedAgentIds: ["zhangsan"],
    };
    const role = makeRole({
      version: "v-scoped",
      baseObjectVersion: "role/analyst@scoped",
      role: {
        description: "Analyst role",
        allow: {
          connections: ["mysql-aliyun"],
          tableSelectors: [
            {
              connection: "mysql-aliyun",
              schema: "dataforai",
              names: ["superstore_orders"],
              row_access: "scoped",
              row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] },
            },
          ],
          tools: ["lucy_query"],
        },
      },
    });
    installFetch(role, (url, init) => {
      if (url === "/api/admin/roles/preview-row-policy") {
        previewCalls += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            data: { ok: true, candidateDigest: "candidate-1", basePolicyVersion: "policy-1", confirmation, tables: [] },
          })
        );
      }
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if (body.dryRun) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                diff: "- description: Analyst role\n+ description: 改备注",
                proposedYaml: "roles: {}",
                version: "v-scoped",
                baseObjectVersion: "role/analyst@scoped",
                previewToken: "pt-scoped",
              },
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    const { client } = renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "改备注" } });
    await waitFor(() => expect(previewCalls).toBeGreaterThan(0));
    // 等行策略确认进入 React Query 状态后再发起保存。
    await waitFor(() =>
      expect(
        client
          .getQueryCache()
          .findAll({ queryKey: ["row-policy-preview"] })
          .some((query) => (query.state.data as { confirmation?: unknown } | undefined)?.confirmation)
      ).toBe(true)
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "保存权限配置" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.patch).toEqual({ description: "改备注" });
    expect(bodies[0]!.baseObjectVersion).toBe("role/analyst@scoped");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]!.patch).toEqual({ description: "改备注" });
    expect(bodies[1]!.baseObjectVersion).toBe("role/analyst@scoped");
    expect(bodies[1]!.previewToken).toBe("pt-scoped");
    expect(typeof bodies[1]!.operationId).toBe("string");
    expect(bodies[1]!.rowPolicyConfirmation).toEqual(confirmation);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("SC-03 专用备注入口对照（GET 省略 baseObjectVersion）：白名单只收 dryRun/version/patch.description，预演与真写均成功", async () => {
    const bodies: any[] = [];
    const badRequest = (message: string) =>
      new Response(JSON.stringify({ ok: false, error: { code: "BAD_REQUEST", message } }), { status: 400 });
    installFetch(makeLosslessRole({ version: "wal-1-aaaa", baseObjectVersion: undefined }), (url, init) => {
      if (url !== "/api/admin/roles/analyst" || init?.method !== "PATCH") return undefined;
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      for (const key of Object.keys(body)) {
        if (!["dryRun", "version", "operationId", "patch"].includes(key)) {
          return badRequest(`body.${key} is not editable`);
        }
      }
      for (const key of Object.keys(body.patch ?? {})) {
        if (key !== "description") return badRequest(`patch.${key} is not editable`);
      }
      if (body.dryRun === false && typeof body.version !== "string") return badRequest("version is required");
      if (body.dryRun !== false) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              diff: "- description: Analyst role\n+ description: 专用入口备注",
              proposedYaml: "roles: {}",
              version: "wal-1-aaaa",
              policyRev: 1,
            },
          })
        );
      }
      return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "专用入口备注" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0]!.version).toBe("wal-1-aaaa");
    expect(bodies[0]!.patch).toEqual({ description: "专用入口备注" });
    expect(bodies[1]!.version).toBe("wal-1-aaaa");
    expect(bodies[1]!.patch).toEqual({ description: "专用入口备注" });
    expect(bodies[1]!).not.toHaveProperty("baseObjectVersion");
    expect(bodies[1]!).not.toHaveProperty("rowPolicyConfirmation");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("SC-03 陈旧版本 409：不写入不自动重试，保留草稿并出现刷新恢复入口", async () => {
    const bodies: any[] = [];
    installFetch(makeLosslessRole(), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if (body.dryRun) {
          return new Response(
            JSON.stringify({ ok: true, data: { diff: "+ 冲突备注", proposedYaml: "roles: {}", version: "v-lossless" } })
          );
        }
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" },
          }),
          { status: 409 }
        );
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "冲突备注" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument());
    const panel = await screen.findByTestId("access-write-recovery-panel");
    expect(panel).toHaveTextContent("配置已变化");
    expect(screen.getByTestId("access-write-refresh-current")).toBeInTheDocument();
    expect(screen.getByLabelText("说明")).toHaveValue("冲突备注");
    expect(bodies.map((body) => body.dryRun)).toEqual([true, false]);
  });

  it("E4 残缺载荷 400：保留草稿并给出刷新恢复入口", async () => {
    installFetch(makeLosslessRole(), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        return new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: "BAD_REQUEST",
              message: "allow.tools contains forbidden tool (tool_unclassified:unknown_custom_x)",
            },
          }),
          { status: 400 }
        );
      }
    });
    renderAt("/admin/roles/analyst");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "保留草稿" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const panel = await screen.findByTestId("access-write-recovery-panel");
    expect(panel).toHaveTextContent("unknown_custom_x");
    expect(screen.getByTestId("access-write-refresh-current")).toBeInTheDocument();
    expect(screen.getByLabelText("说明")).toHaveValue("保留草稿");
    expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument();
  });

  it("授权变更时仍发送完整 allow 与对象版本，且不出现仅更新备注提示", async () => {
    const bodies: any[] = [];
    installFetch(makeLosslessRole(), (url, init) => {
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if (body.dryRun) {
          return new Response(
            JSON.stringify({ ok: true, data: { diff: "+ allow", proposedYaml: "roles: {}", version: "v-lossless" } })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=tools");
    const catalogCheckbox = await screen.findByRole("checkbox", { name: "lucy_catalog" });
    await waitFor(() => expect(catalogCheckbox).toBeEnabled());
    fireEvent.click(catalogCheckbox);
    fireEvent.click(screen.getByRole("tab", { name: "概览" }));
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "改了工具也改备注" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    expect(within(drawer).queryByTestId("role-review-description-only")).not.toBeInTheDocument();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.patch.allow).toBeDefined();
    expect(bodies[0]!.patch.allow.tools).toContain("lucy_catalog");
    expect(bodies[0]!.baseObjectVersion).toBe("role/analyst@deadbeef");
    expect(bodies[0]!).not.toHaveProperty("version");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]!.patch.allow.tools).toContain("lucy_catalog");
    expect(bodies[1]!.baseObjectVersion).toBe("role/analyst@deadbeef");
  });

  it("SC-04/E7 历史未分类工具提示边界且仅改备注保留原授权（不发 allow）", async () => {
    const bodies: any[] = [];
    const role = makeRole({
      version: "v-unknown",
      role: {
        description: "历史工具角色",
        allow: {
          connections: ["mysql-aliyun"],
          tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"] }],
          tools: ["lucy_query", "unknown_custom_x"],
        },
      },
    });
    installFetch(role, (url, init) => {
      if (url === "/api/admin/mcp-tools") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              tools: [
                {
                  name: "lucy_query",
                  globalDenied: false,
                  canonicalName: "data_query_run",
                  capabilityId: "cap.data.query.run",
                  domain: "data",
                  legacyAliases: ["lucy_query"],
                },
                { name: "unknown_custom_x", globalDenied: false },
              ],
              capabilities: [
                {
                  capabilityId: "cap.data.query.run",
                  canonicalName: "data_query_run",
                  title: "受控语义查询",
                  domain: "data",
                  toolClass: "DataPlane",
                  legacyAliases: ["lucy_query"],
                  allKnownNames: ["data_query_run", "lucy_query"],
                },
              ],
              mappingVersion: "2027-01-01.v1",
              supportedToolModes: ["capability", "request", "record"],
            },
          })
        );
      }
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if (body.dryRun) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                diff: "- description: 历史工具角色\n+ description: 仅备注",
                proposedYaml: "roles: {}",
                version: "v-unknown",
              },
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=tools");
    const warning = await screen.findByTestId("role-unclassified-tools-warning");
    expect(warning).toHaveTextContent("unknown_custom_x");
    expect(warning).toHaveTextContent("原样保留");
    // 合法历史别名 lucy_query 映射到 data_query_run，不得误报为未分类工具；原键提示照常显示。
    expect(warning).not.toHaveTextContent("lucy_query");
    expect(screen.getAllByText(/原键 lucy_query/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("tab", { name: "概览" }));
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "仅备注" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    expect(await within(drawer).findByTestId("role-review-unclassified-tools")).toHaveTextContent(
      "unknown_custom_x"
    );
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.patch).toEqual({ description: "仅备注" });
    expect(bodies[0]!.patch).not.toHaveProperty("allow");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]!.patch).toEqual({ description: "仅备注" });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("SC-04 合法历史别名（capabilities.legacyAliases）不误报为未分类工具", async () => {
    const role = makeRole({
      version: "v-alias",
      role: {
        description: "别名角色",
        allow: {
          connections: ["mysql-aliyun"],
          tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"] }],
          tools: ["sl_validate", "ops_semantic_publish"],
          ops: [{ tools: ["gov_semantic_publish"], asset_kinds: ["semantic"], connections: ["mysql-aliyun"] }],
        },
      },
    });
    installFetch(role, (url) => {
      if (url === "/api/admin/mcp-tools") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              tools: [
                { name: "sl_validate", globalDenied: false, canonicalName: "gov_semantic_validate", capabilityId: "cap.gov.semantic.validate", legacyAliases: ["sl_validate"] },
                { name: "ops_semantic_publish", globalDenied: false, canonicalName: "gov_semantic_publish", capabilityId: "cap.gov.semantic.publish", legacyAliases: ["ops_semantic_publish"] },
              ],
              capabilities: [
                {
                  capabilityId: "cap.gov.semantic.validate",
                  canonicalName: "gov_semantic_validate",
                  title: "语义层定义校验",
                  domain: "governance",
                  toolClass: "ControlPlane",
                  legacyAliases: ["sl_validate"],
                  allKnownNames: ["gov_semantic_validate", "sl_validate"],
                },
                {
                  capabilityId: "cap.gov.semantic.publish",
                  canonicalName: "gov_semantic_publish",
                  title: "整批发布已交接的语义资产",
                  domain: "governance",
                  toolClass: "ControlPlane",
                  legacyAliases: ["ops_semantic_publish"],
                  allKnownNames: ["gov_semantic_publish", "ops_semantic_publish"],
                },
              ],
              mappingVersion: "2027-01-01.v1",
              supportedToolModes: ["capability", "request", "record"],
            },
          })
        );
      }
    });
    renderAt("/admin/roles/analyst?tab=tools");
    await waitFor(() => expect(screen.getAllByText(/原键 sl_validate/).length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getAllByText(/原键 ops_semantic_publish/).length).toBeGreaterThan(0));
    expect(screen.queryByTestId("role-unclassified-tools-warning")).not.toBeInTheDocument();
  });

  it("E7 /api/admin/mcp-tools 503：角色详情 unclassifiedTools 字段仍驱动历史未分类提示与确认抽屉", async () => {
    const bodies: any[] = [];
    const role = makeRole({
      version: "v-e7-503",
      unclassifiedTools: ["unknown_custom_x"],
      role: {
        description: "历史工具角色",
        allow: {
          connections: ["mysql-aliyun"],
          tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"] }],
          tools: ["lucy_query", "unknown_custom_x"],
        },
      },
    });
    installFetch(role, (url, init) => {
      if (url === "/api/admin/mcp-tools") {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置读取暂不可用" } }),
          { status: 503 }
        );
      }
      if (url === "/api/admin/roles/analyst" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if (body.dryRun) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                diff: "- description: 历史工具角色\n+ description: 仅备注",
                proposedYaml: "roles: {}",
                version: "v-e7-503",
              },
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
    });
    renderAt("/admin/roles/analyst?tab=tools");
    const warning = await screen.findByTestId("role-unclassified-tools-warning");
    expect(warning).toHaveTextContent("unknown_custom_x");
    expect(warning).not.toHaveTextContent("lucy_query");
    fireEvent.click(screen.getByRole("tab", { name: "概览" }));
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "仅备注" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    expect(await within(drawer).findByTestId("role-review-unclassified-tools")).toHaveTextContent(
      "unknown_custom_x"
    );
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.patch).toEqual({ description: "仅备注" });
    expect(bodies[0]!.patch).not.toHaveProperty("allow");
  });

  it("E7 详情 unclassifiedTools 为空时目录 503 也不误报已知别名", async () => {
    const role = makeRole({
      version: "v-e7-empty",
      unclassifiedTools: [],
      role: {
        description: "别名角色",
        allow: {
          connections: ["mysql-aliyun"],
          tableSelectors: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"] }],
          tools: ["sl_validate", "ops_semantic_publish"],
        },
      },
    });
    installFetch(role, (url) => {
      if (url === "/api/admin/mcp-tools") {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置读取暂不可用" } }),
          { status: 503 }
        );
      }
    });
    renderAt("/admin/roles/analyst?tab=tools");
    await screen.findByTestId("role-tools-field");
    await waitFor(() => expect(screen.queryByTestId("role-unclassified-tools-warning")).not.toBeInTheDocument());
  });
});
