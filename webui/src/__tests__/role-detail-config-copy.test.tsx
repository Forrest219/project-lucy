// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { RoleDetail } from "../pages/admin/RoleDetail";
import { AuthProvider } from "../lib/auth";
import type { RoleDetail as RoleDetailType } from "../lib/types";

vi.mock("sonner", () => ({
  toast: {
    message: vi.fn(),
    error: vi.fn(),
    success: vi.fn()
  }
}));

/** REQ-0161 §5.3 — 配置运维（lucy_config）复制页的合同夹具：固定两项工具＋资产种类，授权连接待选。 */
function makeConfigRoleDetail(source: "template" | "yaml"): RoleDetailType {
  return {
    id: "lucy_config",
    source,
    description: "配置运维：经 allow.ops 在授权连接执行配置写入",
    tools: [],
    connections: [],
    sourceNames: [],
    sourceCount: 0,
    invalid: false,
    warnings: [],
    usageCount: 0,
    users: [],
    configUpdatedAt: source === "yaml" ? "2026-12-03T00:00:00.000Z" : null,
    ...(source === "yaml" ? { version: "v-config", baseObjectVersion: "role/lucy_config@commit1" } : {}),
    role: {
      description: "配置运维：经 allow.ops 在授权连接执行配置写入",
      allow: {
        ops: [
          { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"] },
          { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"] }
        ]
      }
    },
    effectivePermissions: {
      roleIds: ["lucy_config"],
      snapshotHash: "abc",
      tools: [],
      connections: [],
      sources: [],
      legacyAllow: false,
      capabilities: []
    }
  } as RoleDetailType;
}

type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response> | undefined;

function installFetch(detail: RoleDetailType | null, handler?: FetchHandler) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const handled = await handler?.(url, init);
    if (handled) return handled;
    if (detail && url === `/api/admin/roles/${detail.id}` && (!init?.method || init.method === "GET")) {
      return new Response(JSON.stringify({ ok: true, data: detail }));
    }
    if (url === "/api/connections") {
      return new Response(JSON.stringify({
        ok: true,
        data: {
          connections: [
            { id: "demo-mysql", schemas: ["demo"], enabledTables: [] },
            { id: "mysql-aliyun", schemas: ["dataforai"], enabledTables: [] }
          ]
        }
      }));
    }
    if (url === "/api/admin/mcp-tools") {
      return new Response(JSON.stringify({ ok: true, data: { tools: [
        { name: "lucy_ops_connection_tables", description: "批量维护连接的启用表范围（控制面工具）", globalDenied: false },
        { name: "lucy_ops_source_import", description: "批量导入源表语义（控制面工具）", globalDenied: false }
      ] } }));
    }
    if (url === "/api/auth/status") {
      return new Response(JSON.stringify({ ok: true, data: { mode: "open", me: null, authEnabled: false, methods: ["local"] } }));
    }
    return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderAt(path: string, { withAuthProvider = false }: { withAuthProvider?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const routes = (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/roles/new" element={<RoleDetail mode="create" />} />
        <Route path="/admin/roles/:roleId" element={<RoleDetail />} />
        <Route path="/admin/roles" element={<div>roles</div>} />
        <Route path="/connections" element={<div>connections</div>} />
      </Routes>
    </MemoryRouter>
  );
  return render(
    <QueryClientProvider client={client}>
      {withAuthProvider ? <AuthProvider>{routes}</AuthProvider> : routes}
    </QueryClientProvider>
  );
}

function copyPosts(fetchMock: ReturnType<typeof vi.fn>): Array<Record<string, unknown>> {
  return fetchMock.mock.calls
    .filter(([input, init]) => String(input) === "/api/admin/roles/lucy_config/copy" && (init as RequestInit | undefined)?.method === "POST")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("REQ-0161 §5.3 — RoleDetail 配置运维复制模式（E6/E9/E10）", () => {
  it("参考模板来源：预填固定两项工具＋资产种类（只读），授权连接初始待选，保存走现有 copy API＋确认抽屉", async () => {
    const fetchMock = installFetch(makeConfigRoleDetail("template"), (url, init) => {
      if (url === "/api/admin/roles/lucy_config/copy" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        if (body.dryRun) {
          return new Response(JSON.stringify({
            ok: true,
            data: {
              diff: "+ config_ops_a",
              proposedYaml: "roles:\n  config_ops_a: {}",
              baseObjectVersion: "role/config_ops_a@absent",
              previewToken: "racs-preview-token",
              compileInputsDigest: "digest"
            }
          }));
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
      return undefined;
    });
    renderAt("/admin/roles/lucy_config?mode=copy");

    // E6/E10 — 固定两项工具与资产种类只读展示；既有复制 Tab 与 URL 保持不变。
    const fixed = await screen.findByTestId("config-copy-fixed-grants");
    expect(fixed).toHaveTextContent("lucy_ops_connection_tables");
    expect(fixed).toHaveTextContent("lucy_ops_source_import");
    expect(fixed).toHaveTextContent("governance");
    expect(fixed).toHaveTextContent("semantic");
    // 工具说明来自现有 mcp-tools 候选接口（异步第二查询）
    expect(await screen.findByTestId("config-copy-tool-desc-lucy_ops_connection_tables"))
      .toHaveTextContent("批量维护连接的启用表范围（控制面工具）");
    // 导航 IA 不变更：既有复制页的四个 Tab 原样保留（不增、不隐、不改名）。
    expect(screen.getByRole("tab", { name: "基本信息" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /可访问的表/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /允许的 MCP 工具/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /行级策略（可选）/ })).toBeInTheDocument();
    expect(screen.getByTestId("config-copy-source-note")).toHaveTextContent("参考模板");

    // E10 — 授权连接初始待选。
    expect(screen.getByTestId("config-copy-connections")).toBeInTheDocument();
    expect(screen.getByTestId("config-copy-connections-blank")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "demo-mysql" })).not.toBeChecked();

    // E9 — 未选连接时不可提交：不发请求，草稿保留。
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(copyPosts(fetchMock)).toHaveLength(0);
    expect(screen.getByLabelText(/角色标识/)).toHaveValue("");

    // 填写 Role ID 并勾选授权连接后保存：载荷为固定 grant ＋精确连接。
    fireEvent.change(screen.getByLabelText(/角色标识/), { target: { value: "config_ops_a" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "demo-mysql" }));
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await waitFor(() => expect(copyPosts(fetchMock)).toHaveLength(1));
    const dryBody = copyPosts(fetchMock)[0];
    expect(dryBody.dryRun).toBe(true);
    expect(dryBody.newRoleId).toBe("config_ops_a");
    expect((dryBody.role as { allow: { ops: Array<Record<string, unknown>> } }).allow.ops).toEqual([
      { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo-mysql"] },
      { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: ["demo-mysql"] }
    ]);

    // E10 — 确认抽屉可核对两项工具与完整连接 ID。
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    const summary = within(drawer).getByTestId("role-review-ops-summary");
    expect(summary).toHaveTextContent("demo-mysql");
    expect(summary).toHaveTextContent("lucy_ops_connection_tables");
    expect(summary).toHaveTextContent("lucy_ops_source_import");

    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(copyPosts(fetchMock)).toHaveLength(2));
    const applyBody = copyPosts(fetchMock)[1];
    expect(applyBody.dryRun).toBe(false);
    expect(applyBody.previewToken).toBe("racs-preview-token");
    expect(String(applyBody.operationId)).toMatch(/^[0-9a-f-]{36}$/i);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("已复制")));
  });

  it("正式 Role 来源：同一复制模式，来源可区分（E5）", async () => {
    installFetch(makeConfigRoleDetail("yaml"));
    renderAt("/admin/roles/lucy_config?mode=copy");
    await screen.findByTestId("config-copy-fixed-grants");
    expect(screen.getByTestId("config-copy-source-note")).toHaveTextContent("正式 Role");
    // 既有复制主入口与保存动作沿用
    expect(screen.getByRole("button", { name: "保存权限配置" })).toBeEnabled();
  });

  it("E7 — 服务端校验失败保留草稿（Role ID 与已选连接不清空）", async () => {
    const fetchMock = installFetch(makeConfigRoleDetail("template"), (url, init) => {
      if (url === "/api/admin/roles/lucy_config/copy" && init?.method === "POST") {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "CONFIG_ROLE_OPS_CONNECTION_INVALID", message: "授权连接 nope 不是本实例已配置的连接 ID，请到连接概览核对后重新填写" } }),
          { status: 400 }
        );
      }
      return undefined;
    });
    renderAt("/admin/roles/lucy_config?mode=copy");
    await screen.findByTestId("config-copy-connections");

    fireEvent.change(screen.getByLabelText(/角色标识/), { target: { value: "config_ops_b" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "demo-mysql" }));
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("授权连接")));
    expect(copyPosts(fetchMock)).toHaveLength(1);
    expect(screen.getByLabelText(/角色标识/)).toHaveValue("config_ops_b");
    expect(screen.getByRole("checkbox", { name: "demo-mysql" })).toBeChecked();
    expect(screen.queryByTestId("role-permission-review-drawer")).not.toBeInTheDocument();
  });

  it("E7 — 连接候选读取失败时给出重试，且不可提交", async () => {
    const fetchMock = installFetch(makeConfigRoleDetail("template"), (url) => {
      if (url === "/api/connections") {
        return new Response(JSON.stringify({ ok: false, error: { code: "X", message: "连接读取失败" } }), { status: 500 });
      }
      return undefined;
    });
    renderAt("/admin/roles/lucy_config?mode=copy");
    await screen.findByTestId("config-copy-connections-error");
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/角色标识/), { target: { value: "config_ops_c" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("连接候选读取失败")));
    expect(copyPosts(fetchMock)).toHaveLength(0);
  });

  it("E7 — 实例没有可用连接时提示到连接概览核对", async () => {
    installFetch(makeConfigRoleDetail("template"), (url) => {
      if (url === "/api/connections") {
        return new Response(JSON.stringify({ ok: true, data: { connections: [] } }));
      }
      return undefined;
    });
    renderAt("/admin/roles/lucy_config?mode=copy");
    const empty = await screen.findByTestId("config-copy-no-connections");
    expect(empty.querySelector("a")).toHaveAttribute("href", "/connections");
  });

  it("E2/E7 — 运维可查看来源与授权范围，不能发起复制（按钮禁用，无请求）", async () => {
    const fetchMock = installFetch(makeConfigRoleDetail("yaml"), (url) => {
      if (url === "/api/auth/status") {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            mode: "required",
            authEnabled: true,
            methods: ["local"],
            me: { id: "op_1", displayName: "运维", role: "operator", enabled: true, createdAt: null }
          }
        }));
      }
      return undefined;
    });
    renderAt("/admin/roles/lucy_config?mode=copy", { withAuthProvider: true });

    // 可查看：固定授权与来源仍可读；待会话就绪后出现限制提示。
    await screen.findByTestId("config-copy-owner-required");
    expect(screen.getByTestId("config-copy-fixed-grants")).toHaveTextContent("lucy_ops_connection_tables");
    expect(screen.getByRole("button", { name: "保存权限配置" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/角色标识/), { target: { value: "config_ops_d" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    expect(copyPosts(fetchMock)).toHaveLength(0);
  });

  it("URL 深链进数据面 Tab：与既有复制页一致的只读浓缩范围，无编辑控件", async () => {
    installFetch(makeConfigRoleDetail("yaml"));
    renderAt("/admin/roles/lucy_config?mode=copy&tab=tables");

    // tab=tables 深链保留：可访问的表页为只读浓缩范围（非编辑控件）。
    expect(await screen.findByTestId("config-copy-tables-scope")).toHaveTextContent("不授予任何数据表");
    expect(screen.getByRole("tab", { name: /可访问的表/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("config-copy-fixed-grants")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    expect(await screen.findByTestId("config-copy-tools-scope")).toHaveTextContent("不授予数据面");
    expect(within(await screen.findByTestId("role-tools-field")).queryByRole("checkbox")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /行级策略（可选）/ }));
    expect(await screen.findByTestId("config-copy-rowpolicy-scope")).toHaveTextContent("不含行级策略");

    // 返回基本信息：选择器仍在原位（单页内既有 Tab 往返不丢草稿）。
    fireEvent.click(screen.getByRole("tab", { name: "基本信息" }));
    expect(await screen.findByTestId("config-copy-connections")).toBeInTheDocument();
  });

  it("同 ID 正式源携带域外注册工具：进入专用恢复显示，不回落通用复制且不可提交", async () => {
    const malformed = makeConfigRoleDetail("yaml");
    malformed.role.allow.ops = [
      { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"] },
      { tools: ["lucy_ops_concept_scan"], asset_kinds: ["governance"] }
    ];
    const fetchMock = installFetch(malformed);
    renderAt("/admin/roles/lucy_config?mode=copy");

    expect(await screen.findByTestId("config-copy-grants-invalid")).toHaveTextContent("请先修复正式 Role 或改用参考模板");
    expect(screen.getByTestId("config-copy-source-note")).toHaveTextContent("正式 Role");
    // 不落回通用复制：数据面 Tab 仍是本合同的只读范围页。
    fireEvent.click(screen.getByRole("tab", { name: /可访问的表/ }));
    expect(await screen.findByTestId("config-copy-tables-scope")).toBeInTheDocument();

    // 不可提交：固定授权校验失败在保存前置拦下，不发请求。
    fireEvent.click(screen.getByRole("tab", { name: "基本信息" }));
    fireEvent.change(screen.getByLabelText(/角色标识/), { target: { value: "config_ops_x" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "demo-mysql" }));
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("复制源")));
    expect(copyPosts(fetchMock)).toHaveLength(0);
  });

  it("同 ID 正式源多出资产种类或 read_only instance_scope：同样进入专用恢复显示", async () => {
    const extraKind = makeConfigRoleDetail("yaml");
    extraKind.role.allow.ops = [
      { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance", "semantic"] },
      { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"] }
    ];
    installFetch(extraKind);
    renderAt("/admin/roles/lucy_config?mode=copy");
    expect(await screen.findByTestId("config-copy-grants-invalid")).toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();

    const readOnly = makeConfigRoleDetail("yaml");
    readOnly.role.allow.ops = [
      { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], instance_scope: "read_only" as const },
      { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], instance_scope: "read_only" as const }
    ];
    installFetch(readOnly);
    renderAt("/admin/roles/lucy_config?mode=copy");
    expect(await screen.findByTestId("config-copy-grants-invalid")).toBeInTheDocument();
  });

  it("会话核对中（auth pending）：授权连接与保存都不可操作，不提前放行", async () => {
    installFetch(makeConfigRoleDetail("yaml"), (url) => {
      // 永不解析的会话查询——保持 pending。
      if (url === "/api/auth/status") return new Promise<Response>(() => undefined);
      return undefined;
    });
    renderAt("/admin/roles/lucy_config?mode=copy", { withAuthProvider: true });

    await screen.findByTestId("config-copy-auth-pending");
    // 可查看，但没有任何可见或可操作的控制面写入口。
    expect(screen.getByTestId("config-copy-fixed-grants")).toBeInTheDocument();
    expect(screen.queryByTestId("config-copy-owner-required")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "demo-mysql" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "保存权限配置" })).toBeDisabled();
  });

  it("required 模式所有者：会话就绪后授权连接可选、保存可用", async () => {
    const fetchMock = installFetch(makeConfigRoleDetail("yaml"), (url, init) => {
      if (url === "/api/auth/status") {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            mode: "required",
            authEnabled: true,
            methods: ["local"],
            me: { id: "owner_1", displayName: "所有者", role: "owner", enabled: true, createdAt: null }
          }
        }));
      }
      if (url === "/api/admin/roles/lucy_config/copy" && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true, data: { diff: "+", proposedYaml: "roles: {}" } }));
      }
      return undefined;
    });
    renderAt("/admin/roles/lucy_config?mode=copy", { withAuthProvider: true });

    await screen.findByTestId("config-copy-fixed-grants");
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "demo-mysql" })).not.toBeDisabled());
    expect(screen.getByRole("button", { name: "保存权限配置" })).toBeEnabled();
    expect(screen.queryByTestId("config-copy-owner-required")).not.toBeInTheDocument();
    expect(screen.queryByTestId("config-copy-auth-pending")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/角色标识/), { target: { value: "config_ops_owner" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "demo-mysql" }));
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    await waitFor(() => expect(copyPosts(fetchMock)).toHaveLength(1));
    const body = copyPosts(fetchMock)[0];
    expect(body.newRoleId).toBe("config_ops_owner");
    expect((body.role as { allow: { ops: Array<Record<string, unknown>> } }).allow.ops).toEqual([
      { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo-mysql"] },
      { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: ["demo-mysql"] }
    ]);
  });
});

describe("REQ-0161 §5.3 — RoleDetail 普通编辑展示控制面授权摘要（E8）", () => {
  it("正式 Role 概览展示 allow.ops 授权摘要（只读）", async () => {
    installFetch(makeConfigRoleDetail("yaml"));
    renderAt("/admin/roles/lucy_config");
    const summary = await screen.findByTestId("role-ops-summary");
    expect(summary).toHaveTextContent("控制面授权");
    expect(summary).toHaveTextContent("lucy_ops_connection_tables");
    expect(summary).toHaveTextContent("lucy_ops_source_import");
    expect(summary).toHaveTextContent("授权连接：");
  });

  it("普通编辑说明：PATCH 的表单化 allow 载荷不含 ops 键（服务端负责保留）", async () => {
    const patchBodies: Array<{ patch?: { allow?: Record<string, unknown> } }> = [];
    installFetch(makeConfigRoleDetail("yaml"), (url, init) => {
      if (url === "/api/admin/roles/lucy_config" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        patchBodies.push(body);
        if (body.dryRun) {
          return new Response(JSON.stringify({ ok: true, data: { diff: "+", proposedYaml: "roles: {}" } }));
        }
        return new Response(JSON.stringify({ ok: true, data: { written: true, status: "committed", runtimeAck: true } }));
      }
      return undefined;
    });
    renderAt("/admin/roles/lucy_config");
    fireEvent.change(await screen.findByLabelText("说明"), { target: { value: "新的配置运维说明" } });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(patchBodies.length).toBeGreaterThanOrEqual(2));
    for (const body of patchBodies) {
      expect(Object.keys(body.patch?.allow ?? {})).not.toContain("ops");
    }
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });
});

describe("REQ-0175 正式角色的初始读者", () => {
  it("保留授权范围与其他 grant，公开选择经预演和确认两次提交", async () => {
    const detail = makeConfigRoleDetail("yaml");
    const writer = { tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"], wiki_path_prefixes: ["finance"] };
    const access = { tools: ["gov_wiki_access_apply"], asset_kinds: ["wiki"], wiki_keys: ["finance/a.md"], allowed_target_roles: ["viewer"] };
    detail.role.allow.ops = [writer, access];
    const bodies: Array<{ dryRun: boolean; patch: { allow: { ops: unknown } } }> = [];
    installFetch(detail, (url, init) => {
      if (url !== "/api/admin/roles/lucy_config" || init?.method !== "PATCH") return undefined;
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      const data = body.dryRun ? { diff: "+", proposedYaml: "roles: {}" } : { written: true, status: "committed", runtimeAck: true };
      return new Response(JSON.stringify({ ok: true, data }));
    });
    renderAt("/admin/roles/lucy_config");
    const summary = await screen.findByTestId("role-ops-summary");
    expect(summary).toHaveTextContent("finance/");
    expect(summary).toHaveTextContent("viewer");
    expect(summary).toHaveTextContent("预建受限文档");
    fireEvent.change(screen.getByLabelText("初始读者"), { target: { value: "all" } });
    expect(summary).toHaveTextContent("全部角色公开");
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies.map(body => body.dryRun)).toEqual([true, false]);
    for (const body of bodies) {
      expect(body.patch.allow.ops).toEqual([{ ...writer, wiki_initial_readers: { roles: ["*"] } }, access]);
    }
  });
});
