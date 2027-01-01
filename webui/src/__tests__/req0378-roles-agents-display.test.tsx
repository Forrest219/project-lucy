// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoleToolGrants } from "../components/RoleToolGrants";
import { RoleDetail } from "../pages/admin/RoleDetail";
import { AgentDetail, agentSnapshotRoleDraft } from "../pages/admin/AgentDetail";
import {
  buildToolNameIndex,
  formatToolDisplay,
  formatToolDisplayProjection,
  formatToolNameLabel,
  groupToolsByCapability,
  matchesCapabilityFilter,
} from "../lib/mcpToolNames";
import type {
  Agent,
  CapabilityProjection,
  McpToolInfo,
  RoleDetail as RoleDetailType,
  ToolDisplayProjection,
} from "../lib/types";

vi.mock("sonner", () => ({
  toast: {
    message: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

// ─── Server-shaped fixtures (strictly from /api/admin/mcp-tools) ─────────────

const CAPABILITIES: CapabilityProjection[] = [
  {
    capabilityId: "cap.data.query.run",
    canonicalName: "data_query_run",
    title: "受控语义查询",
    domain: "data",
    toolClass: "DataPlane",
    legacyAliases: ["lucy_query"],
    allKnownNames: ["data_query_run", "lucy_query"],
  },
  {
    capabilityId: "cap.data.schema.get",
    canonicalName: "data_schema_get",
    title: "数据语义定义与新鲜度读取",
    domain: "data",
    toolClass: "DataPlane",
    legacyAliases: ["lucy_read_source", "lucy_freshness", "entity_details"],
    allKnownNames: ["data_schema_get", "lucy_read_source", "lucy_freshness", "entity_details"],
  },
  {
    capabilityId: "cap.metric.search",
    canonicalName: "metric_search",
    title: "认证指标检索",
    domain: "data",
    toolClass: "Meta",
    legacyAliases: ["lucy_metric_search"],
    allKnownNames: ["metric_search", "lucy_metric_search"],
  },
  {
    capabilityId: "cap.metric.get",
    canonicalName: "metric_get",
    title: "认证指标详情读取",
    domain: "data",
    toolClass: "Meta",
    legacyAliases: ["lucy_metric_read"],
    allKnownNames: ["metric_get", "lucy_metric_read"],
  },
  {
    capabilityId: "cap.context.wiki.search",
    canonicalName: "wiki_search",
    title: "Wiki 检索",
    domain: "context",
    toolClass: "Meta",
    legacyAliases: ["wiki_search"],
    allKnownNames: ["wiki_search"],
  },
];

const TOOLS: McpToolInfo[] = [
  { name: "sl_query", globalDenied: true },
  {
    name: "lucy_query",
    description: "受控语义查询（旧名）",
    globalDenied: false,
    canonicalName: "data_query_run",
    capabilityId: "cap.data.query.run",
    domain: "data",
    legacyAliases: ["lucy_query"],
  },
  {
    name: "data_query_run",
    description: "受控语义查询",
    globalDenied: false,
    canonicalName: "data_query_run",
    capabilityId: "cap.data.query.run",
    domain: "data",
    legacyAliases: ["lucy_query"],
  },
  {
    name: "lucy_read_source",
    description: "读取语义定义",
    globalDenied: false,
    canonicalName: "data_schema_get",
    capabilityId: "cap.data.schema.get",
    domain: "data",
    legacyAliases: ["lucy_read_source", "lucy_freshness", "entity_details"],
  },
  {
    name: "lucy_freshness",
    description: "查询新鲜度元数据",
    globalDenied: false,
    canonicalName: "data_schema_get",
    capabilityId: "cap.data.schema.get",
    domain: "data",
    legacyAliases: ["lucy_read_source", "lucy_freshness", "entity_details"],
  },
  {
    name: "entity_details",
    description: "查询实体详情",
    globalDenied: false,
    canonicalName: "data_schema_get",
    capabilityId: "cap.data.schema.get",
    domain: "data",
    legacyAliases: ["lucy_read_source", "lucy_freshness", "entity_details"],
  },
  {
    name: "metric_search",
    description: "认证指标检索",
    globalDenied: false,
    canonicalName: "metric_search",
    capabilityId: "cap.metric.search",
    domain: "data",
    legacyAliases: ["lucy_metric_search"],
  },
  {
    name: "metric_get",
    description: "认证指标详情读取",
    globalDenied: false,
    canonicalName: "metric_get",
    capabilityId: "cap.metric.get",
    domain: "data",
    legacyAliases: ["lucy_metric_read"],
  },
  {
    name: "wiki_search",
    description: "Wiki 检索",
    globalDenied: false,
    canonicalName: "wiki_search",
    capabilityId: "cap.context.wiki.search",
    domain: "context",
    legacyAliases: ["wiki_search"],
  },
  { name: "custom_probe", description: "未识别的自定义工具", globalDenied: false },
];

const INDEX = buildToolNameIndex(TOOLS, CAPABILITIES, {
  mappingVersion: "2027-01-01.v1",
  supportedToolModes: ["capability", "request", "record"],
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ─── 1. Pure projection helpers ──────────────────────────────────────────────

describe("REQ-0378 mcpToolNames projection (server-fed only)", () => {
  it("maps canonical names and legacy aliases to one capability", () => {
    expect(formatToolDisplay("lucy_query", INDEX)).toMatchObject({
      primaryName: "data_query_run",
      canonicalName: "data_query_run",
      capabilityId: "cap.data.query.run",
      recordedName: "lucy_query",
      isLegacyAlias: true,
      isUnmapped: false,
    });
    expect(formatToolDisplay("data_query_run", INDEX)).toMatchObject({
      primaryName: "data_query_run",
      isLegacyAlias: false,
      isUnmapped: false,
    });
    expect(formatToolDisplay("custom_probe", INDEX)).toMatchObject({
      primaryName: "custom_probe",
      canonicalName: null,
      capabilityId: null,
      isLegacyAlias: false,
      isUnmapped: true,
    });
  });

  it("groups by capabilityId while preserving every raw config key", () => {
    const groups = groupToolsByCapability(
      ["lucy_query", "data_query_run", "lucy_read_source"],
      INDEX
    );
    expect(groups).toHaveLength(2);
    const query = groups.find((group) => group.capabilityId === "cap.data.query.run")!;
    expect(query.primaryName).toBe("data_query_run");
    expect(query.recordedKeys).toEqual(["lucy_query", "data_query_run"]);
    expect(query.configItemCount).toBe(2);
    expect(query.isUnmapped).toBe(false);
    const schema = groups.find((group) => group.capabilityId === "cap.data.schema.get")!;
    expect(schema.primaryName).toBe("data_schema_get");
    expect(schema.recordedKeys).toEqual(["lucy_read_source"]);
    expect(schema.configItemCount).toBe(1);
  });

  it("keeps unmapped entries separate for counts and badges", () => {
    const groups = groupToolsByCapability(
      ["lucy_query", "custom_probe", "another_unknown"],
      INDEX
    );
    expect(groups.filter((group) => group.capabilityId !== null)).toHaveLength(1);
    const unmapped = groups.filter((group) => group.isUnmapped);
    expect(unmapped.map((group) => group.primaryName)).toEqual(["custom_probe", "another_unknown"]);
  });

  it("matches capability filter by canonical name or legacy alias", () => {
    expect(matchesCapabilityFilter(["lucy_query"], "data_query_run", INDEX)).toBe(true);
    expect(matchesCapabilityFilter(["data_query_run"], "lucy_query", INDEX)).toBe(true);
    expect(matchesCapabilityFilter(["lucy_read_source"], "data_schema_get", INDEX)).toBe(true);
    expect(matchesCapabilityFilter(["lucy_freshness"], "lucy_read_source", INDEX)).toBe(true);
    expect(matchesCapabilityFilter(["wiki_search"], "data_query_run", INDEX)).toBe(false);
    expect(matchesCapabilityFilter(["custom_probe"], "custom_probe", INDEX)).toBe(true);
    expect(matchesCapabilityFilter(["custom_probe"], "data_query_run", INDEX)).toBe(false);
  });

  it("falls back to raw values when candidates/capabilities are empty", () => {
    const empty = buildToolNameIndex([], []);
    expect(empty.hasCapabilityMetadata).toBe(false);
    expect(formatToolDisplay("lucy_query", empty)).toMatchObject({
      primaryName: "lucy_query",
      canonicalName: null,
      isLegacyAlias: false,
      isUnmapped: true,
    });
    expect(
      groupToolsByCapability(["lucy_query", "lucy_query", "unknown"], empty).map(
        (group) => group.recordedKeys
      )
    ).toEqual([["lucy_query"], ["unknown"]]);
    expect(matchesCapabilityFilter(["lucy_query"], "lucy_query", empty)).toBe(true);
    expect(matchesCapabilityFilter(["lucy_query"], "data_query_run", empty)).toBe(false);
    expect(formatToolNameLabel("lucy_query", empty)).toBe("lucy_query");
  });

  it("formats server toolDisplay evidence states without inventing request names", () => {
    const base: ToolDisplayProjection = {
      isMcpTool: true,
      displayName: "data_query_run",
      canonicalName: "data_query_run",
      capabilityId: "cap.data.query.run",
      recordedTool: "lucy_query",
      requestedName: "lucy_query",
      requestedNameKnown: true,
      executionName: "data_query_run",
      mappingVersion: "2027-01-01.v1",
      evidenceState: "verified",
    };
    expect(formatToolDisplayProjection(base)).toBe(
      "data_query_run · 记录值 lucy_query · 实际请求名 lucy_query"
    );
    expect(
      formatToolDisplayProjection({
        ...base,
        requestedName: null,
        requestedNameKnown: false,
        executionName: null,
        evidenceState: "legacy_mapped",
      })
    ).toBe("data_query_run · 记录值 lucy_query · 原始请求名未记录");
    expect(
      formatToolDisplayProjection({
        ...base,
        displayName: "custom_tool",
        canonicalName: null,
        capabilityId: null,
        recordedTool: "custom_tool",
        requestedName: null,
        requestedNameKnown: false,
        executionName: null,
        evidenceState: "unmapped",
      })
    ).toBe("custom_tool（未映射）");
    expect(
      formatToolDisplayProjection({
        ...base,
        isMcpTool: false,
        displayName: "tools/list",
        canonicalName: null,
        capabilityId: null,
        recordedTool: "tools/list",
        requestedName: null,
        requestedNameKnown: false,
        executionName: null,
        evidenceState: "protocol",
      })
    ).toBe("tools/list（协议方法）");
  });
});

// ─── 2. RoleToolGrants ───────────────────────────────────────────────────────

function ControlledGrants({
  initial = [] as string[],
  tools = TOOLS,
  capabilities = CAPABILITIES,
}: {
  initial?: string[];
  tools?: McpToolInfo[];
  capabilities?: CapabilityProjection[];
}) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <>
      <output data-testid="selected-value">{JSON.stringify(value)}</output>
      <RoleToolGrants
        candidates={tools}
        capabilities={capabilities}
        mappingVersion="2027-01-01.v1"
        value={value}
        onChange={setValue}
      />
    </>
  );
}

function selectedValue(): string[] {
  return JSON.parse(screen.getByTestId("selected-value").textContent ?? "[]") as string[];
}

describe("REQ-0378 RoleToolGrants — unified capability display, raw keys in onChange", () => {
  it("unifies aliases per capability, places canonical entries by server toolClass, and shows partial selection", () => {
    render(
      <ControlledGrants
        initial={["lucy_query", "data_query_run", "lucy_read_source"]}
      />
    );

    // data_query_run is placed in DataPlane, not orphaned under 其他.
    const dataPlane = screen.getByTestId("tool-domain-dataPlane");
    const queryGroup = within(dataPlane).getByTestId(
      "tool-capability-group-cap.data.query.run"
    );
    expect(within(queryGroup).getAllByText("data_query_run").length).toBeGreaterThan(0);
    expect(within(queryGroup).getByRole("checkbox", { name: "data_query_run" })).toBeChecked();
    expect(queryGroup).toHaveAttribute("data-config-keys", "lucy_query,data_query_run");
    expect(queryGroup).toHaveAttribute("data-selection-state", "all");
    expect(queryGroup).toHaveTextContent("共 2 个配置项");
    expect(queryGroup).toHaveTextContent("lucy_query（兼容名）");

    // Metric tools (canonical-only) land in Meta, not 其他.
    const meta = screen.getByTestId("tool-domain-meta");
    expect(within(meta).getByTestId("tool-capability-group-cap.metric.search")).toBeInTheDocument();
    expect(within(meta).getByTestId("tool-capability-group-cap.metric.get")).toBeInTheDocument();
    const other = screen.getByTestId("tool-domain-other");
    expect(within(other).queryByTestId("tool-capability-group-cap.data.query.run")).not.toBeInTheDocument();
    expect(within(other).queryByTestId("tool-capability-group-cap.metric.search")).not.toBeInTheDocument();
    expect(within(other).getByTestId("tool-capability-group-unmapped-custom_probe")).toHaveTextContent("未映射");

    // Capability primary count vs raw config item count.
    expect(screen.getByText(/已选 3 个配置项 · 2 个能力/)).toBeInTheDocument();

    // data_schema_get: lucy_read_source checked, lucy_freshness unchecked → partial.
    const schemaGroup = screen.getByTestId("tool-capability-group-cap.data.schema.get");
    expect(schemaGroup).toHaveAttribute("data-selection-state", "partial");
    expect(
      within(schemaGroup).getByTestId("tool-capability-partial-cap.data.schema.get")
    ).toHaveTextContent("部分已选 1/3");
    expect(within(schemaGroup).getByRole("checkbox", { name: /lucy_read_source/ })).toBeChecked();
    expect(within(schemaGroup).getByRole("checkbox", { name: /lucy_freshness/ })).not.toBeChecked();
  });

  it("passes the exact original config keys to onChange for every toggle", () => {
    render(
      <ControlledGrants
        initial={["lucy_query", "data_query_run", "lucy_read_source"]}
      />
    );

    const schemaGroup = screen.getByTestId("tool-capability-group-cap.data.schema.get");
    fireEvent.click(within(schemaGroup).getByRole("checkbox", { name: /lucy_freshness/ }));
    expect(selectedValue()).toEqual([
      "lucy_query",
      "data_query_run",
      "lucy_read_source",
      "lucy_freshness",
    ]);

    // Toggling the canonical key removes only that raw key; the legacy alias stays.
    const queryGroup = screen.getByTestId("tool-capability-group-cap.data.query.run");
    fireEvent.click(within(queryGroup).getByRole("checkbox", { name: "data_query_run" }));
    expect(selectedValue()).toEqual([
      "lucy_query",
      "lucy_read_source",
      "lucy_freshness",
    ]);

    // Unknown key stays untouched until it is explicitly toggled.
    expect(selectedValue()).not.toContain("custom_probe");
    const other = screen.getByTestId("tool-domain-other");
    fireEvent.click(within(other).getByRole("checkbox", { name: /custom_probe/ }));
    expect(selectedValue()).toContain("custom_probe");
    expect(selectedValue()).toEqual([
      "lucy_query",
      "lucy_read_source",
      "lucy_freshness",
      "custom_probe",
    ]);
  });

  it("does not emit onChange on open/render and never rewrites raw keys in selected chips", () => {
    const onChange = vi.fn();
    render(
      <RoleToolGrants
        candidates={TOOLS}
        capabilities={CAPABILITIES}
        value={["lucy_query", "data_query_run", "lucy_read_source"]}
        onChange={onChange}
      />
    );
    expect(onChange).not.toHaveBeenCalled();

    const chips = screen.getByRole("list", { name: "当前选择的 MCP 工具" });
    const items = within(chips).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(chips).toHaveTextContent("data_query_run");
    expect(chips).toHaveTextContent("共 2 项");
    expect(chips).toHaveTextContent("原键 lucy_query");
    expect(chips).toHaveTextContent("data_schema_get");
    expect(chips).toHaveTextContent("原键 lucy_read_source");

    const queryGroup = screen.getByTestId("tool-capability-group-cap.data.query.run");
    fireEvent.click(within(queryGroup).getByRole("checkbox", { name: /lucy_query/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(["data_query_run", "lucy_read_source"]);
  });

  it("falls back to raw checkbox labels when the server projection is unavailable", () => {
    render(
      <ControlledGrants
        initial={["lucy_query"]}
        tools={[{ name: "lucy_query", globalDenied: false }]}
        capabilities={[]}
      />
    );
    expect(screen.getByRole("checkbox", { name: "lucy_query" })).toBeChecked();
    expect(screen.getByText("已选 1 个")).toBeInTheDocument();
    expect(screen.queryByText(/个能力/)).not.toBeInTheDocument();
  });
});

// ─── 3. RoleDetail SC-06: display grouping never enters save payloads ────────

function makeLegacyRole(originalTools: string[]): RoleDetailType {
  return {
    id: "legacy_role",
    version: "v-detail",
    description: "Legacy role",
    source: "yaml",
    tools: originalTools,
    connections: ["demo-mysql"],
    sourceNames: ["orders"],
    sourceCount: 1,
    invalid: false,
    warnings: [],
    usageCount: 0,
    users: [],
    role: {
      description: "Legacy role",
      allow: {
        connections: ["demo-mysql"],
        tools: originalTools,
        tableSelectors: [{ connection: "demo-mysql", schema: "main", names: ["orders"] }],
      },
    },
    effectivePermissions: {
      roleIds: ["legacy_role"],
      snapshotHash: "abc",
      sourceMapVersion: "v1",
      tools: originalTools,
      connections: ["demo-mysql"],
      sources: [
        {
          connectionId: "demo-mysql",
          schema: "main",
          sourceName: "orders",
          table: "main.orders",
        },
      ],
      legacyAllow: false,
      capabilities: [],
    },
  };
}

function renderRoleDetail(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/roles/:roleId" element={<RoleDetail />} />
          <Route path="/admin/roles" element={<div>roles</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("REQ-0378 RoleDetail SC-06 — display projection leaves save payload byte-identical", () => {
  it("opening/switching tabs keeps draft clean and saving description keeps exact allow.tools", async () => {
    const originalTools = [
      "lucy_query",
      "data_query_run",
      "lucy_read_source",
      "lucy_freshness",
      "custom_probe",
    ];
    const role = makeLegacyRole(originalTools);
    const patchBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/admin/roles/legacy_role" && method === "GET") {
          return new Response(JSON.stringify({ ok: true, data: role }));
        }
        if (url === "/api/admin/roles/legacy_role" && method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          patchBodies.push(body);
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                diff: "+ description: Updated description",
                proposedYaml: "roles:\n  legacy_role: {}",
                version: "v-preview",
              },
            })
          );
        }
        if (url === "/api/admin/mcp-tools") {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                tools: TOOLS,
                capabilities: CAPABILITIES,
                mappingVersion: "2027-01-01.v1",
                supportedToolModes: ["capability", "request", "record"],
              },
            })
          );
        }
        if (url === "/api/connections") {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                connections: [
                  { id: "demo-mysql", schemas: ["main"], enabledTables: ["main.orders"] },
                ],
              },
            })
          );
        }
        if (url === "/api/connections/demo-mysql/tables") {
          return new Response(
            JSON.stringify({ ok: true, data: { tables: ["main.orders"] } })
          );
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
          { status: 404 }
        );
      })
    );

    renderRoleDetail("/admin/roles/legacy_role");
    await screen.findByDisplayValue("legacy_role");

    // Open the tools tab: projection from the server is active.
    fireEvent.click(screen.getByRole("tab", { name: /允许的 MCP 工具/ }));
    await screen.findByTestId("tool-capability-group-cap.data.query.run");
    expect(screen.getByTestId("tool-capability-group-unmapped-custom_probe")).toHaveTextContent(
      "未映射"
    );
    // Opening + switching tabs must not mutate the draft or its hash.
    expect(screen.queryByTestId("role-dirty-bar")).not.toBeInTheDocument();

    // Selected chips are deduped by capability but keep original config keys.
    const chips = screen.getByRole("list", { name: "当前选择的 MCP 工具" });
    expect(within(chips).getAllByRole("listitem")).toHaveLength(3);
    expect(chips).toHaveTextContent("data_query_run");
    expect(chips).toHaveTextContent("原键 lucy_query");
    expect(chips).toHaveTextContent("data_schema_get");
    expect(chips).toHaveTextContent("原键 lucy_read_source、lucy_freshness");
    expect(chips).toHaveTextContent("custom_probe");
    expect(chips).toHaveTextContent("未映射");

    fireEvent.click(screen.getByRole("tab", { name: "概览" }));
    expect(screen.queryByTestId("role-dirty-bar")).not.toBeInTheDocument();

    // Description edit triggers save; payload must keep exact original tools.
    fireEvent.change(screen.getByLabelText("说明"), {
      target: { value: "Updated description" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存权限配置" }));
    const drawer = await screen.findByTestId("role-permission-review-drawer");
    await waitFor(() => expect(patchBodies.length).toBeGreaterThan(0));

    const patch = patchBodies[0]!.patch as { description?: string; allow?: { tools?: string[] } };
    expect(patch.description).toBe("Updated description");
    expect(patch.allow?.tools).toEqual(originalTools);
    // Byte-for-byte identical serialization (order and raw spelling preserved).
    expect(JSON.stringify(patch.allow?.tools)).toBe(JSON.stringify(originalTools));
    // Raw YAML diff stays verbatim.
    expect(within(drawer).getByTestId("role-diff").textContent).toBe(
      "+ description: Updated description"
    );
  });
});

// ─── 4. Agent role IDs are never rewritten by tool-name projection ──────────

function renderAgentDetail(initialPath = "/admin/agents/zhangsan") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/admin/agents/:userId" element={<AgentDetail />} />
          <Route path="/admin/agents" element={<div>agents</div>} />
          <Route path="/admin/roles" element={<div>roles</div>} />
          <Route path="/admin/mcp-playground" element={<div>playground</div>} />
          <Route path="/admin/config-audit" element={<div>config audit</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...view, client };
}

describe("REQ-0378 AgentDetail — role IDs stay verbatim, MCP tool names are projected", () => {
  it("agentSnapshotRoleDraft.tools keeps a role literally named lucy_query", () => {
    const agent = {
      id: "zhangsan",
      name: "张三",
      enabled: true,
      role: "lucy_query",
      tokens: [],
    } as Agent;
    expect(agentSnapshotRoleDraft(agent, "zhangsan").tools).toEqual(["lucy_query"]);
  });

  it("projects effective MCP tools but renders the role ID lucy_query verbatim in compare", async () => {
    let generation = "one";
    let currentNote = "original";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/admin/agents/zhangsan") {
          if (method === "GET") {
            return new Response(
              JSON.stringify({
                ok: true,
                data: {
                  version: "v1",
                  baseObjectVersion: `agent:zhangsan:${generation}`,
                  agent: {
                    id: "zhangsan",
                    name: "张三",
                    note: currentNote,
                    enabled: true,
                    role: "lucy_query",
                    tokens: [],
                    allow: { tables: [], tools: [] },
                    effectivePermissions: {
                      roleIds: ["lucy_query"],
                      snapshotHash: "snap-1234",
                      sourceMapVersion: "v1",
                      tools: ["lucy_query", "data_query_run"],
                      connections: [],
                      sources: [],
                      legacyAllow: false,
                    },
                    permissionWarnings: [],
                    stats: {
                      callsLast7d: 0,
                      deniedLast7d: 0,
                      activeTokensLast7d: 0,
                      configuredTokens: 0,
                      topTables: [],
                    },
                  },
                },
              })
            );
          }
          if (method === "PATCH") {
            const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
            if (body.baseObjectVersion !== `agent:zhangsan:${generation}`) {
              return new Response(
                JSON.stringify({
                  ok: false,
                  error: {
                    code: "VERSION_CONFLICT",
                    message: "changed",
                    detail: { conflictKind: "object_version" },
                  },
                }),
                { status: 409 }
              );
            }
            if (body.dryRun) {
              return new Response(
                JSON.stringify({
                  ok: true,
                  data: {
                    diff: "+ note",
                    proposedYaml: "",
                    baseObjectVersion: body.baseObjectVersion,
                    previewToken: "reviewed",
                  },
                })
              );
            }
            return new Response(
              JSON.stringify({
                ok: true,
                data: {
                  status: "committed",
                  written: true,
                  runtimeAck: true,
                  policyRuntimeAck: true,
                },
              })
            );
          }
        }
        if (url.startsWith("/api/admin/roles")) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                roles: [
                  {
                    id: "lucy_query",
                    description: "同名角色 ID",
                    source: "yaml",
                    tools: ["lucy_query"],
                    connections: [],
                    sourceNames: [],
                    sourceCount: 0,
                    invalid: false,
                    warnings: [],
                  },
                ],
              },
            })
          );
        }
        if (url === "/api/admin/mcp-tools") {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                tools: TOOLS,
                capabilities: CAPABILITIES,
                mappingVersion: "2027-01-01.v1",
              },
            })
          );
        }
        return new Response(
          JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }),
          { status: 404 }
        );
      })
    );

    const { client } = renderAgentDetail("/admin/agents/zhangsan");
    await screen.findByRole("tab", { name: "权限预览" });

    // Permission preview projects MCP tool names (effectivePermissions.tools).
    fireEvent.click(screen.getByRole("tab", { name: "权限预览" }));
    const toolsList = await screen.findByTestId("effective-tools-list");
    await waitFor(() => expect(toolsList).toHaveTextContent("data_query_run"));
    expect(toolsList).toHaveTextContent("原键 lucy_query");
    expect(toolsList).toHaveTextContent("2 项");
    expect(await screen.findByTestId("effective-tool-count-detail")).toHaveTextContent(
      "2 个配置项"
    );

    // Role ID fields remain verbatim even though "lucy_query" is also a tool alias.
    fireEvent.click(screen.getByRole("tab", { name: "基本信息" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "备注" }), {
      target: { value: "mine" },
    });
    generation = "two";
    currentNote = "other";
    await client.refetchQueries({ queryKey: ["admin", "agent", "zhangsan"] });
    fireEvent.click(screen.getByRole("button", { name: /^保存$/ }));
    await screen.findByTestId("access-write-three-way-compare");

    const mine = screen.getByTestId("access-write-compare-我的修改");
    expect(mine).toHaveTextContent("lucy_query");
    expect(mine.textContent ?? "").not.toContain("data_query_run");
  });
});
