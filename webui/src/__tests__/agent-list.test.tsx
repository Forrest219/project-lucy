// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentList, activeTokenCount, configuredTokenCount, summarizeAgents } from "../pages/admin/AgentList";
import {
  LUCY_ADMIN_WARNING_PRIMARY,
  LUCY_ADMIN_WARNING_SECONDARY
} from "../lib/lucyAdminRole";
import type { Agent, AgentStats, McpEndpointInfo, Role } from "../lib/types";
import { isFormalRolesListUrl } from "./helpers/formalRolesListUrl";

async function renderAgentList(initialPath = "/admin/agents") {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });
  const result = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/admin/agents" element={<><AgentList /><AgentListLocationProbe /></>} />
          <Route path="/admin/agents/:userId" element={<AgentDetailProbe />} />
          <Route path="/admin/audit" element={<div data-testid="audit-page">audit</div>} />
          <Route path="/admin/roles" element={<div data-testid="roles-page">roles</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  await waitFor(
    () => {
      const pageReady =
        screen.queryByTestId("agent-list-table")
        || screen.queryByText(/还没有任何/)
        || screen.queryByTestId("agent-metric-grid");
      expect(pageReady).toBeTruthy();
    },
    { timeout: 5000 }
  );
  await waitFor(
    () => {
      const settled =
        screen.queryByTestId("agent-statistics-as-of")
        || screen.queryByTestId("agent-statistics-error");
      expect(settled).toBeTruthy();
    },
    { timeout: 5000 }
  );
  return { ...result, client };
}

function AgentListLocationProbe() {
  const location = useLocation();
  return <output data-testid="agent-list-location">{location.search}</output>;
}

function AgentDetailProbe() {
  const location = useLocation();
  return <div data-testid="agent-detail" data-search={location.search}>detail token handoff</div>;
}

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: "zhangsan",
    name: "张三",
    enabled: true,
    role: "analyst",
    tokens: [],
    stats: {
      callsLast7d: 0,
      usageCallsLast7d: 0,
      evalProbeCallsLast7d: 0,
      deniedLast7d: 0,
      activeTokensLast7d: 0,
      configuredTokens: 0,
      topTables: []
    },
    ...overrides
  };
}

const analystRole: Role = {
  id: "analyst",
  description: "Analyst role",
  source: "yaml",
  tools: ["lucy_query", "lucy_read_source"],
  connections: ["mysql-aliyun"],
  sourceNames: ["superstore_orders"],
  sourceCount: 3,
  invalid: false,
  warnings: []
};

afterEach(() => {
  agentsMeta = undefined;
  agentsSummary = undefined;
  policyRuntimeStub = undefined;
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

let agentsMeta: { runtimeConsistency?: "matched" | "unconfirmed"; snapshotVersion?: string } | undefined;
const ROSTER_SNAPSHOT_VERSION = "snap-test";
/** 服务端 aggregate。Agent 名册的窗口（summary.windowStart / windowEnd）只从这里来。 */
let agentsSummary: Record<string, unknown> | undefined;
/** policy-runtime stub for the roster KPI. null → healthy default; false → omit (simulate failure). */
let policyRuntimeStub: Record<string, unknown> | false | undefined;

const HEALTHY_POLICY_RUNTIME = {
  policyVersion: "test",
  degradedGlobal: false,
  degradedAgents: [] as string[],
  issues: [] as Array<{ agentId: string; reason: string }>,
  healthy: true,
  accessConfigDigest: "a",
  sourceMapVersion: "b"
};

function stubAgentsEndpoints(
  agents: Agent[],
  roles: Role[] = [analystRole],
  mcpEndpoint?: McpEndpointInfo,
  capabilityCount = 1
) {
  const endpoint = mcpEndpoint ?? {
    url: "https://lucy.example.com/mcp",
    status: "configured" as const,
    source: "env" as const,
    configured: true,
    diagnostics: []
  };
  const capabilities = Array.from({ length: capabilityCount }, (_, index) => ({
    tool: "lucy_query",
    connectionId: "mysql-aliyun",
    schema: "dataforai",
    sourceName: index === 0 ? "server_composed_source" : `source_${index}`,
    physicalTable: `dataforai.source_${index}`,
    sourceKey: `mysql-aliyun|dataforai|source_${index}`,
    rowGrant: "all" as const
  }));
  const rosterMeta = {
    snapshotVersion: agentsMeta?.snapshotVersion ?? ROSTER_SNAPSHOT_VERSION,
    runtimeConsistency: agentsMeta?.runtimeConsistency ?? ("matched" as const)
  };
  const defaultStatisticsSummary = (range: string) => {
    const usageCallsLast7d = agents.reduce((sum, agent) => sum + (agent.stats?.usageCallsLast7d ?? 0), 0);
    return {
      agentCount: agents.length,
      enabledAgentCount: agents.filter((a) => a.enabled).length,
      configuredTokenCount: agents.reduce((sum, agent) => sum + agent.tokens.length, 0),
      activeTokenCountLast7d: agents.reduce((sum, agent) => sum + (agent.stats?.activeTokensLast7d ?? 0), 0),
      callsLast7d: agents.reduce((sum, agent) => sum + (agent.stats?.callsLast7d ?? 0), 0),
      deniedLast7d: agents.reduce((sum, agent) => sum + (agent.stats?.deniedLast7d ?? 0), 0),
      metricsState: "ok" as const,
      usageCallsLast7d,
      usageActiveAgentCountLast7d: agents.filter((agent) => (agent.stats?.usageCallsLast7d ?? 0) > 0).length,
      windowStart: "2026-01-01T00:00:00.000Z",
      windowEnd: "2026-01-08T00:00:00.000Z",
      range
    };
  };
  const statisticsBody = (range: string) => ({
    version: "v1",
    range,
    agents: agents.map((agent) => ({ id: agent.id, stats: agent.stats! })),
  summary: (agentsSummary ?? defaultStatisticsSummary(range)) as Record<string, unknown>,
    meta: {
      statisticsAsOf: "2026-01-08T00:00:00.000Z",
      generatedAt: "2026-01-08T00:00:00.000Z",
      snapshotVersion: rosterMeta.snapshotVersion,
      configVersion: "v1"
    }
  });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const parsed = new URL(url, "http://localhost");
    if (url === "/api/project" || parsed.pathname === "/api/project") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            root: "/tmp/project-lucy",
            ktxAvailable: true,
            connections: [],
            mcpEndpoint: endpoint
          }
        })
      );
    }
    const agentsPath = parsed.pathname;
    if (agentsPath === "/api/admin/agents" && parsed.searchParams.get("view") === "roster" && (!init || !init.method || init.method === "GET")) {
      const rosterAgents = agents.map(({ stats: _stats, ...rest }) => rest);
      if(parsed.searchParams.get("projection")==="summary") return new Response(JSON.stringify({ok:true,data:{
        version:"v1",meta:{...rosterMeta,projection:"summary",projectionVersion:1,generatedAt:"2026-01-08T00:00:00Z",permissionsState:"ok"},
        agents:agents.map(a=>({id:a.id,name:a.name,note:a.note,enabled:a.enabled,roles:a.roles,role:a.role,
          roleResolutionError:a.roleResolutionError,declaredRole:a.declaredRole,declaredRoles:a.declaredRoles,
          createdAt:a.createdAt,configUpdatedAt:a.configUpdatedAt,
          legacyWildcard:Boolean(a.allow?.tables?.includes("*")||a.allow?.tools?.includes("*")),
          credentialSummary:{state:"ok",configured:a.tokens.length,available:Math.min(a.tokens.length,a.stats?.availableTokens??(a.enabled?a.tokens.length:0)),evaluatedAt:"2026-01-08T00:00:00Z"},
          permissionSummary:{state:"unavailable",sourceCount:null,connectionCount:null,toolCount:null,capabilityCount:null,snapshotHash:null,sourceMapVersion:null},permissionWarnings:a.permissionWarnings??[]
        }))
      }}));

      return new Response(
        JSON.stringify({
          ok: true,
          data: { agents: rosterAgents, version: "v1", meta: rosterMeta }
        })
      );
    }
    if (agentsPath === "/api/admin/agents/statistics" && (!init || !init.method || init.method === "GET")) {
      const range = parsed.searchParams.get("range") ?? "30d";
      return new Response(JSON.stringify({ ok: true, data: statisticsBody(range) }));
    }
    if (agentsPath === "/api/admin/agents" && (!init || !init.method || init.method === "GET")) {
      const search = parsed.searchParams.get("search")?.trim().toLowerCase() ?? "";
      const listed = search
        ? agents.filter(
            (agent) =>
              agent.id.toLowerCase().includes(search) || agent.name.toLowerCase().includes(search)
          )
        : agents;
      const range = parsed.searchParams.get("range") ?? "30d";
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            agents: listed,
            page: { page: 1, pageSize: 50, total: listed.length },
            version: "v1",
            meta: {
              ...rosterMeta,
              statisticsAsOf: "2026-01-08T00:00:00.000Z",
              generatedAt: "2026-01-08T00:00:00.000Z",
              permissionsState: "ok"
            },
            summary: agentsSummary ?? defaultStatisticsSummary(range)
          }
        })
      );
    }
    if (url.startsWith("/api/admin/roles")) {
      return new Response(JSON.stringify({ ok: true, data: { roles } }));
    }
    if (url === "/api/admin/policy-runtime") {
      if (policyRuntimeStub === false) {
        return new Response(JSON.stringify({ ok: false, error: { code: "INTERNAL", message: "boom" } }), { status: 500 });
      }
      return new Response(
        JSON.stringify({ ok: true, data: policyRuntimeStub ?? HEALTHY_POLICY_RUNTIME })
      );
    }
    if (url === "/api/admin/agents" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      if (body.dryRun) {
        const roleIds = Array.isArray(body.agent?.roles) ? body.agent.roles : body.agent?.role ? [body.agent.role] : [];
        return new Response(JSON.stringify({
          ok: true,
          data: {
            diff: "+ id: newagent1",
            proposedYaml: "yaml",
            effectivePermissions: {
              roleIds,
              snapshotHash: "snap",
              tools: ["lucy_query"],
              connections: [],
              sources: [],
              legacyAllow: false,
              capabilities
            }
          }
        }));
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            written: true,
            agent: makeAgent({
              id: body.agent.id,
              name: body.agent.name,
              roles: body.agent.roles,
              role: body.agent.roles?.length === 1 ? body.agent.roles[0] : body.agent.role
            })
          }
        })
      );
    }
    return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("AgentList", () => {
  it("P1-66 shows unavailable-metrics summary with a retryable notice without losing the roster",async()=>{
    // REQ-0145：统计与名册合并为单请求。summary.metricsState=unavailable → 重试提示，
    // 名册行保留、活跃筛选退化为「全部」，重试恢复后保留搜索词。
    const unavailableSummary = {
      agentCount:1,enabledAgentCount:1,configuredTokenCount:0,activeTokenCountLast7d:null,
      callsLast7d:null,deniedLast7d:null,metricsState:"unavailable" as const,
      usageCallsLast7d:null,usageActiveAgentCountLast7d:null,
      windowStart:"2026-01-01T00:00:00.000Z",windowEnd:"2026-01-08T00:00:00.000Z",range:"30d" as const};
    let unavailable=true;
    const fetch=stubAgentsEndpoints([makeAgent({id:"bounded",name:"仍可浏览"})]);
    const normal=fetch.getMockImplementation()!;
    fetch.mockImplementation(async(input,init)=>{
      const response=await normal(input,init);
      const url=new URL(String(input),"http://localhost");
      if(url.pathname==="/api/admin/agents"&&!url.searchParams.has("view")&&!init?.method){
        const body=await response.json();
        if(unavailable)body.data.summary=unavailableSummary;
        return new Response(JSON.stringify(body));
      }
      return response;
    });
    await renderAgentList();
    await screen.findByTestId("agent-statistics-error");
    expect(screen.getByTestId("agent-row-bounded")).toBeInTheDocument();
    expect(screen.getByRole("combobox",{name:"近 30 天活跃"})).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("搜索显示名或用户 ID"),{target:{value:"bounded"}});
    unavailable=false;
    fireEvent.click(screen.getByTestId("agent-statistics-retry"));
    await waitFor(()=>expect(screen.queryByTestId("agent-statistics-error")).not.toBeInTheDocument());
    expect(screen.getByTestId("agent-statistics-as-of")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("搜索显示名或用户 ID")).toHaveValue("bounded");
    expect(screen.getByTestId("agent-row-bounded")).toBeInTheDocument();
  });
  it("P1-66 uses single-request windows on 30d→7d→refresh without secondary statistics calls",async()=>{
    // REQ-0145：窗口随单请求 summary 下发，切档和刷新各只发一次普通列表请求。
    const agent=makeAgent({id:"old",tokens:[{hash:"hash",label:"t",created:"2026-01-01",expires_at:null}]});
    const fetch=stubAgentsEndpoints([agent]),normal=fetch.getMockImplementation()!;
    fetch.mockImplementation(async(input,init)=>{
      const url=new URL(String(input),"http://localhost");
      if(url.pathname==="/api/admin/agents"&&!url.searchParams.has("view")&&!init?.method){
        const range=url.searchParams.get("range")??"30d",days=range==="7d"?7:30,end=Date.parse("2026-11-20T00:00:00Z");
        return new Response(JSON.stringify({ok:true,data:{agents:[agent],page:{page:1,pageSize:50,total:1},version:"v1",
          meta:{statisticsAsOf:end,generatedAt:end,permissionsState:"ok"},
          summary:{agentCount:1,enabledAgentCount:1,configuredTokenCount:1,activeTokenCountLast7d:days,callsLast7d:days,deniedLast7d:0,metricsState:"ok",
            usageCallsLast7d:days,usageActiveAgentCountLast7d:1,windowStart:new Date(end-days*86400000).toISOString(),windowEnd:new Date(end).toISOString(),range}}}));
      }return normal(input,init);
    });
    await renderAgentList();
    expect(screen.getByTestId("metric-business-calls-value")).toHaveTextContent("30");
    fireEvent.click(screen.getByTestId("agent-stats-range-7d"));
    await waitFor(()=>expect(screen.getByTestId("metric-business-calls-value")).toHaveTextContent("7"));
    await waitFor(()=>expect(screen.getByTestId("agent-refresh")).toBeEnabled());
    fireEvent.click(screen.getByTestId("agent-refresh"));
    await waitFor(()=>expect(fetch.mock.calls.filter(([url])=>String(url).includes("page=1")).length).toBe(3));
    expect(fetch.mock.calls.some(([url])=>String(url).startsWith("/api/admin/agents/statistics"))).toBe(false);
    expect(fetch.mock.calls.some(([url])=>String(url).includes("projection=summary"))).toBe(false);
  });
  it("P1-66 late cached audit availability never overwrites the current credential summary",async()=>{
    const agent=makeAgent({id:"expired",tokens:[{hash:"hash",label:"t",created:"2026-01-01",expires_at:"2026-01-02T00:00:00Z"}],stats:{callsLast7d:1,usageCallsLast7d:1,availableTokens:1,configuredTokens:1,deniedLast7d:0,activeTokensLast7d:0,topTables:[]}});
    const fetch=stubAgentsEndpoints([agent]),normal=fetch.getMockImplementation()!;let release!:()=>void;const delayed=new Promise<void>(r=>release=r);
    fetch.mockImplementation(async(input,init)=>{
      if(String(input).startsWith("/api/admin/agents/statistics"))await delayed;
      const response=await normal(input,init);
      if(String(input).includes("projection=summary")){const body=await response.json();body.data.agents[0].credentialSummary.available=0;return new Response(JSON.stringify(body));}
      return response;
    });
    const rendering=renderAgentList();const row=await screen.findByTestId("agent-active-tokens-expired");expect(row).toHaveTextContent("无可用 Token");
    release();await rendering;expect(screen.getByTestId("agent-active-tokens-expired")).toHaveTextContent("无可用 Token");expect(row).toHaveTextContent("配置 1");
  });
  it("P1-66 shows a role declaration conflict instead of labeling it legacy ACL",async()=>{
    stubAgentsEndpoints([makeAgent({id:"conflict",role:undefined,roles:[],roleResolutionError:"role_resolution_failed:role_and_roles",declaredRole:"a",declaredRoles:["b"]})]);
    await renderAgentList();expect(screen.getByTestId("agent-role-line-conflict")).toHaveTextContent("角色声明冲突");expect(screen.getByTestId("agent-role-line-conflict")).not.toHaveTextContent("旧 ACL");
  });
  it("P1-58 SC-08: a successful list envelope with unavailable metrics offers retry", async () => {
    // REQ-0145：统计与名册合并为单请求；metricsState 随列表响应的 summary 下发。
    agentsSummary = {
      agentCount: 1,
      enabledAgentCount: 1,
      configuredTokenCount: 0,
      activeTokenCountLast7d: null,
      callsLast7d: null,
      deniedLast7d: null,
      metricsState: "unavailable",
      usageCallsLast7d: null,
      usageActiveAgentCountLast7d: null,
      windowStart: "2026-01-01T00:00:00.000Z",
      windowEnd: "2026-01-08T00:00:00.000Z",
      range: "30d"
    };
    stubAgentsEndpoints([makeAgent({ id: "unavailable" })]);
    await renderAgentList();
    expect(screen.getByTestId("agent-statistics-error")).toBeInTheDocument();
    expect(screen.getByTestId("agent-statistics-retry")).toBeEnabled();
  });

  it("P1-58 SC-08: statistics-unavailable summary keeps the searchable roster and detail path usable without fake zeros", async () => {
    agentsSummary = {
      agentCount: 1,
      enabledAgentCount: 1,
      configuredTokenCount: 0,
      activeTokenCountLast7d: null,
      callsLast7d: null,
      deniedLast7d: null,
      metricsState: "unavailable",
      usageCallsLast7d: null,
      usageActiveAgentCountLast7d: null,
      windowStart: "2026-01-01T00:00:00.000Z",
      windowEnd: "2026-01-08T00:00:00.000Z",
      range: "30d"
    };
    stubAgentsEndpoints([makeAgent({ id: "still_usable", name: "仍可使用" })]);
    await renderAgentList();
    expect(screen.getByTestId("agent-statistics-error")).toBeInTheDocument();
    expect(screen.getByTestId("metric-business-calls")).toHaveTextContent("—");
    fireEvent.change(screen.getByPlaceholderText("搜索显示名或用户 ID"), { target: { value: "still_usable" } });
    const row = within(screen.getByTestId("agent-list-table")).getByText("仍可使用");
    expect(row).toHaveAttribute("href", expect.stringContaining("object=agent"));
    fireEvent.click(within(row.closest("tr")!).getByRole("link", { name: "编辑" }));
    expect(await screen.findByTestId("agent-detail")).toBeInTheDocument();
  });

  /**
   * Spec 195 §7 / SI-13 — a background refresh failure keeps the current
   * list on screen and reports the last successful read.
   */
  it("Spec 195 §7: keeps the Agent list on screen when a background refresh fails", async () => {
    let failAgents = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const path = url.split("?")[0];
      if (path === "/api/project") {
        return new Response(JSON.stringify({
          ok: true,
          data: { root: "/tmp/project-lucy", ktxAvailable: true, connections: [], mcpEndpoint: undefined }
        }));
      }
      const parsed = new URL(url, "http://localhost");
      if (parsed.pathname === "/api/admin/agents" && !parsed.searchParams.has("view")) {
        // REQ-0145：单请求分页列表（首屏与后台刷新共用此端点）。
        if (failAgents) {
          return new Response(
            JSON.stringify({ ok: false, error: { code: "INTERNAL", message: "boom" } }),
            { status: 500 }
          );
        }
        const agent = makeAgent();
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              agents: [agent],
              page: { page: 1, pageSize: 50, total: 1 },
              version: "v1",
              meta: {
                snapshotVersion: ROSTER_SNAPSHOT_VERSION,
                runtimeConsistency: "matched",
                statisticsAsOf: "2026-01-08T00:00:00.000Z",
                generatedAt: "2026-01-08T00:00:00.000Z",
                permissionsState: "ok"
              },
              summary: {
                agentCount: 1,
                enabledAgentCount: 1,
                configuredTokenCount: 0,
                activeTokenCountLast7d: 0,
                callsLast7d: 0,
                deniedLast7d: 0,
                metricsState: "ok",
                usageCallsLast7d: 0,
                usageActiveAgentCountLast7d: 0,
                windowStart: "2026-01-01T00:00:00.000Z",
                windowEnd: "2026-01-08T00:00:00.000Z",
                range: "30d"
              }
            }
          })
        );
      }
      if (parsed.pathname === "/api/admin/agents/statistics") {
        if (failAgents) {
          return new Response(
            JSON.stringify({ ok: false, error: { code: "INTERNAL", message: "boom" } }),
            { status: 500 }
          );
        }
        const agent = makeAgent();
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              version: "v1",
              range: "30d",
              agents: [{ id: agent.id, stats: agent.stats! }],
              summary: {
                agentCount: 1,
                enabledAgentCount: 1,
                configuredTokenCount: 0,
                activeTokenCountLast7d: 0,
                callsLast7d: 0,
                deniedLast7d: 0,
                metricsState: "ok",
                usageCallsLast7d: 0,
                usageActiveAgentCountLast7d: 0
              },
              meta: {
                statisticsAsOf: "2026-01-08T00:00:00.000Z",
                generatedAt: "2026-01-08T00:00:00.000Z",
                snapshotVersion: ROSTER_SNAPSHOT_VERSION,
                configVersion: "v1"
              }
            }
          })
        );
      }
      if (url.startsWith("/api/admin/roles")) {
        return new Response(JSON.stringify({ ok: true, data: { roles: [analystRole] } }));
      }
      if (path === "/api/admin/policy-runtime") {
        return new Response(JSON.stringify({ ok: true, data: HEALTHY_POLICY_RUNTIME }));
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { client } = await renderAgentList();
    expect(await screen.findByText("张三")).toBeInTheDocument();

    failAgents = true;
    await act(async () => {
      await client.refetchQueries({
        predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === "admin" && query.queryKey[1] === "agents"
      });
    });

    const notice = await screen.findByTestId("display-refresh-notice");
    expect(notice).toHaveTextContent("刷新失败，当前显示上次成功读取的数据。");
    expect(screen.getByTestId("display-refresh-notice-time")).toHaveTextContent("上次成功读取：");
    // The list itself is untouched.
    expect(screen.getByText("张三")).toBeInTheDocument();

    failAgents = false;
    await act(async () => {
      await client.refetchQueries({
        predicate: (query) => Array.isArray(query.queryKey) && query.queryKey[0] === "admin" && query.queryKey[1] === "agents"
      });
    });
    await waitFor(() => expect(screen.queryByTestId("display-refresh-notice")).not.toBeInTheDocument());
    expect(screen.getByText("张三")).toBeInTheDocument();
  });

  it("Spec 174 R3: shows 权限生效状态待确认 only while runtime consistency is unconfirmed", async () => {
    agentsMeta = { runtimeConsistency: "unconfirmed" };
    stubAgentsEndpoints([makeAgent()]);
    await renderAgentList();
    expect(await screen.findByTestId("agent-runtime-unconfirmed")).toHaveTextContent("权限生效状态待确认");
    cleanup();
    agentsMeta = { runtimeConsistency: "matched" };
    stubAgentsEndpoints([makeAgent()]);
    await renderAgentList();
    expect(await screen.findByText("张三")).toBeInTheDocument();
    expect(screen.queryByTestId("agent-runtime-unconfirmed")).not.toBeInTheDocument();
  });

  it("renders 未使用 for agents that have never been used", async () => {
    stubAgentsEndpoints([makeAgent({ id: "no1", name: "冷账号", stats: { callsLast7d: 0, usageCallsLast7d: 0, evalProbeCallsLast7d: 0, deniedLast7d: 0, topTables: [] } })]);

    await renderAgentList();
    expect(await screen.findByRole("heading", { name: "Agent" })).toBeInTheDocument();
    // M40: 一级根页面不再渲染面包屑
    expect(screen.queryByRole("navigation", { name: "面包屑" })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("冷账号")).toBeInTheDocument();
    });
    // Agent 名册 Spec §5.2 —— 主表空的最近业务使用写「未使用」。
    // 「未访问」只留在对象详情抽屉的「最近 MCP 访问」，主表不再出现。
    expect(screen.getByText("未使用")).toBeInTheDocument();
    expect(screen.queryByText("未访问")).not.toBeInTheDocument();
  });

  it("renders relative last business use and keeps full timestamp in title attribute", async () => {
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    stubAgentsEndpoints([makeAgent({ id: "zhangsan", name: "张三", stats: { callsLast7d: 4, usageCallsLast7d: 4, evalProbeCallsLast7d: 0, deniedLast7d: 0, lastBusinessSeen: tenMinAgo, topTables: [] } })]);

    await renderAgentList();
    await waitFor(() => {
      expect(screen.getByText("张三")).toBeInTheDocument();
    });
    // Agent 名册 Spec §5.2 —— 可见的相对时间由 lastBusinessSeen 驱动。
    const seen = screen.getByText(/\d+ 分钟前/);
    expect(seen).toBeInTheDocument();
    expect(seen.getAttribute("title")).toBeTruthy();
    expect(seen.getAttribute("title")?.length ?? 0).toBeGreaterThan(0);
  });

  it("renders unavailable row metrics as dashes and does not classify the row as idle", async () => {
    stubAgentsEndpoints([
      makeAgent({
        id: "unknown1",
        name: "指标未知",
        stats: {
          callsLast7d: null,
          businessCallsLast7d: null,
          protocolCallsLast7d: null,
          usageCallsLast7d: null,
          evalProbeCallsLast7d: null,
          deniedLast7d: null,
          activeTokensLast7d: null,
          usedCredentialsLast7d: null,
          configuredTokens: 0,
          availableTokens: 0,
          credentialMetricsState: "unavailable",
          metricsState: "unavailable",
          topTables: []
        }
      })
    ]);

    await renderAgentList();
    await screen.findByTestId("agent-row-unknown1");
    expect(screen.getByTestId("agent-calls-7d-unknown1")).toHaveTextContent("—");
    expect(screen.getByTestId("agent-metrics-unavailable-unknown1")).toHaveTextContent("数据不可用");

    // Agent 名册 Spec §5.4 —— 指标不可用的行只留在「全部」，不进「闲置」。
    fireEvent.change(screen.getByRole("combobox", { name: "近 30 天活跃" }), {
      target: { value: "idle" }
    });
    expect(screen.queryByTestId("agent-row-unknown1")).not.toBeInTheDocument();
  });

  it("renders legacy wildcard warning for legacy ACL agents", async () => {
    stubAgentsEndpoints([
      makeAgent({
        id: "legacy1",
        name: "旧ACL",
        role: undefined,
        allow: { tables: ["*"], tools: ["*"] }
      })
    ]);

    await renderAgentList();
    await waitFor(() => {
      expect(screen.getByText("旧ACL")).toBeInTheDocument();
    });
    // M55: the resource-scope row is gone; "旧 ACL · legacy wildcard"
    // appears in the role line test-id instead.
    const roleLine = screen.getByTestId("agent-role-line-legacy1");
    expect(roleLine).toHaveTextContent(/旧 ACL/);
    expect(roleLine).toHaveTextContent(/legacy wildcard/);
  });

  it("renders agent list as pl-data-grid table without row-level MCP copy", async () => {
    stubAgentsEndpoints([makeAgent({ id: "zhangsan", name: "张三" })]);

    await renderAgentList();
    await waitFor(() => expect(screen.getByText("张三")).toBeInTheDocument());
    expect(screen.getByTestId("agent-list-table")).toHaveClass("pl-data-grid");
    const section = screen.getByTestId("agent-list-section");
    expect(section).toHaveClass("pl-data-grid-frame");
    expect(section).not.toHaveClass("rounded-md");
    expect(section).not.toHaveClass("border");
    expect(section).not.toHaveClass("p-4");
    const scroll = screen.getByTestId("agent-list-grid-scroll");
    expect(scroll).toHaveClass("pl-data-grid-scroll");
    expect(screen.queryByRole("button", { name: /MCP 配置/ })).not.toBeInTheDocument();
  });

  it("view logs navigates to /admin/audit?user=<agentId>", async () => {
    stubAgentsEndpoints([makeAgent({ id: "zhangsan", name: "张三" })]);

    await renderAgentList();
    await waitFor(() => expect(screen.getByText("张三")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "张三 更多操作" }));
    await waitFor(() => expect(screen.getByTestId("row-more-menu")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("menuitem", { name: "查看日志" }));

    await waitFor(() => {
      expect(screen.getByTestId("audit-page")).toBeInTheDocument();
    });
  });

  it("new agent modal filters out template roles and marks invalid roles as disabled", async () => {
    const fetchMock = stubAgentsEndpoints([], [
      {
        ...analystRole,
        id: "demo_template",
        source: "template",
        invalid: false
      },
      {
        ...analystRole,
        id: "broken_role",
        invalid: true,
        warnings: ["role_resolution_failed:broken_role"]
      }
    ]);

    await renderAgentList();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "新建 Agent" })).toBeInTheDocument()
    );
    // REQ-030-034 RPB-W4 — cold Agent list must not prefetch full Roles previews
    expect(
      fetchMock.mock.calls.every((call) => !String(call[0]).includes("/api/admin/roles"))
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((call) => isFormalRolesListUrl(String(call[0])))
      ).toBe(true);
    });

    const field = await screen.findByTestId("agent-role-field");
    expect(field).not.toHaveTextContent("demo_template");
    expect(field).not.toHaveTextContent("参考模板");
    expect(field).toHaveTextContent("broken_role");
    expect(field).toHaveTextContent("待修复");
    expect(screen.getByRole("checkbox", { name: /broken_role/ })).toBeDisabled();
    expect(field).not.toHaveTextContent("(template)");
    expect(field).not.toHaveTextContent("(invalid)");
  });

  it("retries a failed role read in the same new Agent modal and preserves the draft", async () => {
    const fetchMock = stubAgentsEndpoints([]);
    const normalResponse = fetchMock.getMockImplementation()!;
    let firstPageReads = 0;
    fetchMock.mockImplementation(async (input, init) => {
      if (!isFormalRolesListUrl(String(input))) return normalResponse(input, init);
      const page = Number(new URL(String(input), "http://lucy.test").searchParams.get("page"));
      if (page === 2) {
        if (firstPageReads === 1) {
          return Response.json({ ok: false, error: { code: "READ_FAILED", message: "角色目录暂不可用。" } }, { status: 500 });
        }
        return Response.json({ ok: true, data: {
          roles: [{ ...analystRole, id: "later_role" }], page: { page, pageSize: 50, total: 51 }, snapshotVersion: "stable"
        } });
      }
      firstPageReads += 1;
      return Response.json({ ok: true, data: {
        roles: Array.from({ length: 50 }, (_, index) => ({ ...analystRole, id: `role_${index}` })),
        page: { page, pageSize: 50, total: 51 }, snapshotVersion: "stable"
      } });
    });

    await renderAgentList();
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));
    const dialog = within(screen.getByTestId("new-agent-modal"));
    fireEvent.change(dialog.getByPlaceholderText("例：wangwu"), { target: { value: "draft_agent" } });
    fireEvent.change(dialog.getByPlaceholderText("例：王五"), { target: { value: "待建 Agent" } });
    fireEvent.change(dialog.getByPlaceholderText("可选"), { target: { value: "草稿备注" } });
    expect(await dialog.findByTestId("agent-roles-error")).toHaveTextContent("角色目录暂不可用。");
    expect(dialog.queryByRole("checkbox", { name: "role_0" })).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: /下一步：预览配置/ })).toBeDisabled();
    fireEvent.click(dialog.getByRole("button", { name: "重试" }));
    fireEvent.click(await dialog.findByRole("checkbox", { name: "later_role" }));

    expect(dialog.getByPlaceholderText("例：wangwu")).toHaveValue("draft_agent");
    expect(dialog.getByPlaceholderText("例：王五")).toHaveValue("待建 Agent");
    expect(dialog.getByPlaceholderText("可选")).toHaveValue("草稿备注");
    fireEvent.click(dialog.getByRole("button", { name: /下一步：预览配置/ }));
    fireEvent.click(await dialog.findByRole("button", { name: "确认创建" }));
    await waitFor(() => {
      const commits = fetchMock.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init?.body)));
      expect(commits.find(({ dryRun }) => dryRun === false)?.agent).toEqual({
        id: "draft_agent", name: "待建 Agent", note: "草稿备注", roles: ["later_role"]
      });
    });
    expect(firstPageReads).toBe(2);
  });

  it("new agent modal shows role summary card with source count, connections, tools and warnings", async () => {
    const richRole: Role = {
      id: "data_engineer",
      description: "Data engineering",
      source: "yaml",
      tools: ["lucy_query", "lucy_read_source", "lucy_catalog"],
      connections: ["mysql-aliyun", "postgres-aws"],
      sourceNames: ["orders"],
      sourceCount: 7,
      invalid: false,
      warnings: ["Selector matched 0 sources for connection=postgres-aws"]
    };
    stubAgentsEndpoints([], [richRole]);

    await renderAgentList();
    await waitFor(() => expect(screen.getByRole("button", { name: "新建 Agent" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));
    fireEvent.change(await screen.findByPlaceholderText("例：wangwu"), { target: { value: "newagent1" } });
    fireEvent.change(screen.getByPlaceholderText("例：王五"), { target: { value: "新人" } });
    fireEvent.click(await screen.findByRole("checkbox", { name: "data_engineer" }));

    await waitFor(() => {
      expect(screen.getByTestId("agent-role-capability")).toHaveTextContent("server_composed_source");
    });
    const card = screen.getByTestId("agent-role-capability");
    expect(card).toHaveTextContent("server_composed_source");
    expect(card).toHaveTextContent("data_engineer");
    expect(card).not.toHaveTextContent("lucy_read_source");
    expect(card).not.toHaveTextContent("7 个授权 source");
    expect(screen.queryByRole("button", { name: "预览变更" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /下一步：预览配置/ })).toBeInTheDocument();
  });

  it("new agent modal calls dryRun:true first and only writes on user confirm", async () => {
    stubAgentsEndpoints([]);
    const fetchMock = vi.spyOn(globalThis, "fetch");

    await renderAgentList();
    await waitFor(() => expect(screen.getByRole("button", { name: "新建 Agent" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));

    fireEvent.change(await screen.findByPlaceholderText("例：wangwu"), { target: { value: "newagent1" } });
    fireEvent.change(screen.getByPlaceholderText("例：王五"), { target: { value: "新人" } });
    fireEvent.click(await screen.findByRole("checkbox", { name: "analyst" }));
    fireEvent.click(screen.getByRole("button", { name: /下一步：预览配置/ }));

    await waitFor(() => {
      const dryRunCall = fetchMock.mock.calls.find((call) => {
        const init = call[1] as RequestInit | undefined;
        if (init?.method !== "POST") return false;
        const body = JSON.parse(String(init.body));
        return body.dryRun === true && body.agent?.id === "newagent1" && body.agent?.roles?.includes("analyst");
      });
      expect(dryRunCall).toBeTruthy();
    });
  });

  it("new agent modal keeps two roles checked and previews both", async () => {
    stubAgentsEndpoints([], [
      analystRole,
      { ...analystRole, id: "ops_readonly", description: "Ops" }
    ]);
    const fetchMock = vi.spyOn(globalThis, "fetch");

    await renderAgentList();
    await waitFor(() => expect(screen.getByRole("button", { name: "新建 Agent" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));
    fireEvent.change(await screen.findByPlaceholderText("例：wangwu"), { target: { value: "newagent1" } });
    fireEvent.change(screen.getByPlaceholderText("例：王五"), { target: { value: "新人" } });

    const field = await screen.findByTestId("agent-role-field");
    expect(within(field).queryByRole("combobox")).not.toBeInTheDocument();
    const analyst = within(field).getByRole("checkbox", { name: "analyst" });
    const ops = within(field).getByRole("checkbox", { name: "ops_readonly" });
    fireEvent.click(analyst);
    fireEvent.click(ops);

    expect(analyst).toBeChecked();
    expect(ops).toBeChecked();
    const callsBeforePreview = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /下一步：预览配置/ }));

    await waitFor(() => {
      const dryRunCall = fetchMock.mock.calls.slice(callsBeforePreview).find((call) => {
        const init = call[1] as RequestInit | undefined;
        if (init?.method !== "POST") return false;
        const body = JSON.parse(String(init.body));
        return body.dryRun === true && body.agent?.id === "newagent1";
      });
      expect(JSON.parse(String(dryRunCall?.[1]?.body)).agent.roles).toEqual(["analyst", "ops_readonly"]);
    });
  });

  it("new agent create confirmation navigates to the token handoff tab", async () => {
    stubAgentsEndpoints([]);

    await renderAgentList();
    await waitFor(() => expect(screen.getByRole("button", { name: "新建 Agent" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));
    fireEvent.change(await screen.findByPlaceholderText("例：wangwu"), { target: { value: "newagent1" } });
    fireEvent.change(screen.getByPlaceholderText("例：王五"), { target: { value: "新人" } });
    fireEvent.click(await screen.findByRole("checkbox", { name: "analyst" }));
    fireEvent.click(screen.getByRole("button", { name: /下一步：预览配置/ }));
    expect(await screen.findByText(/\+ id: newagent1/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "确认创建" }));

    await waitFor(() => {
      expect(screen.getByTestId("agent-detail")).toBeInTheDocument();
    });
    expect(screen.getByTestId("agent-detail")).toHaveAttribute("data-search", "?tab=tokens");
  });

  it("new agent modal role field shows 管理角色 link and empty-state when no roles", async () => {
    stubAgentsEndpoints([], []);
    await renderAgentList();
    await waitFor(() => expect(screen.getByRole("button", { name: "新建 Agent" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));

    expect(await screen.findByText(/还没有可用角色/)).toBeInTheDocument();
    const createLink = screen.getByRole("link", { name: /创建角色/ });
    expect(createLink.getAttribute("href")).toBe("/admin/roles/new");
  });

  it("separates lucy_admin from business roles and collapses a long capability list", async () => {
    stubAgentsEndpoints(
      [],
      [
        { ...analystRole, id: "demo_readonly" },
        {
          ...analystRole,
          id: "lucy_admin",
          source_scope: "catalog_bound",
          description: "全启用表（兼容旧称 Platform Explorer／平台探索）"
        }
      ],
      undefined,
      16
    );

    await renderAgentList();
    await waitFor(() => expect(screen.getByRole("button", { name: "新建 Agent" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));

    const business = await screen.findByTestId("agent-business-role-options");
    const ops = screen.getByTestId("agent-ops-role-group");
    expect(within(business).getByRole("checkbox", { name: "demo_readonly" })).toBeInTheDocument();
    expect(within(business).queryByRole("checkbox", { name: /lucy_admin/ })).not.toBeInTheDocument();
    expect(within(ops).getAllByText("全启用表").length).toBeGreaterThan(0);
    expect(within(ops).getByRole("checkbox", { name: /lucy_admin/ })).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("例：wangwu"), { target: { value: "hehe" } });
    fireEvent.change(screen.getByPlaceholderText("例：王五"), { target: { value: "何老师" } });
    fireEvent.click(within(ops).getByRole("checkbox", { name: /lucy_admin/ }));

    const warning = await screen.findByTestId("agent-lucy-admin-role-warning");
    expect(warning).toHaveTextContent(LUCY_ADMIN_WARNING_PRIMARY);
    expect(warning).toHaveTextContent("MCP");
    expect(warning).toHaveTextContent("WebUI 登录");
    expect(warning).toHaveTextContent("站点角色无关");
    expect(warning.textContent ?? "").not.toMatch(/启用表目录|签发|过期/);
    const card = await screen.findByTestId("agent-role-capability");
    expect(card).toHaveTextContent("数据能力");
    expect(card).toHaveTextContent("16");
    expect(card).toHaveTextContent("不必在这里逐条确认");
    expect(screen.queryByText("lucy_query:source_1")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下一步：预览配置" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "展开 16 条" }));
    expect(screen.getByText("lucy_query:source_1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "收起清单" }));
    expect(screen.queryByText("lucy_query:source_1")).not.toBeInTheDocument();
  });

  it("new agent modal role field shows 管理角色 link to role admin", async () => {
    stubAgentsEndpoints([], [analystRole]);
    await renderAgentList();
    await waitFor(() => expect(screen.getByRole("button", { name: "新建 Agent" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));

    const link = await screen.findByRole("link", { name: /管理角色/ });
    expect(link.getAttribute("href")).toBe("/admin/roles");
  });

  it("renders stability-and-adoption top metrics（SC-01）", async () => {
    stubAgentsEndpoints(
      [
        makeAgent({
          id: "demo_agent",
          name: "Demo Agent",
          tokens: [
            { hash: "sha256:aaa", label: "tok-a", created: "2026-06-01" }
          ],
          stats: {
            callsLast7d: 10,
            businessCallsLast7d: 7,
            protocolCallsLast7d: 3,
            usageCallsLast7d: 7,
            evalProbeCallsLast7d: 0,
            deniedLast7d: 0,
            activeTokensLast7d: 1,
            usedCredentialsLast7d: 1,
            configuredTokens: 1,
            availableTokens: 1,
            credentialMetricsState: "ok",
            topTables: []
          }
        })
      ],
      [
        {
          ...analystRole,
          id: "demo_readonly"
        }
      ],
      // stub mcp endpoint
      {
        url: "https://lucy.example.com/mcp",
        status: "configured",
        source: "env",
        configured: true,
        diagnostics: []
      }
    );

    await renderAgentList();
    await screen.findByRole("heading", { name: "Agent" });
    await screen.findByTestId("metric-agent-count");

    // Agent 名册 Spec SC-01（v1.4）—— 顶部恰好四张卡：Agent 总数、近 30 天活跃 Agent、
    // 近 30 天业务调用量、暂时不能查数。没有可用 Token 顶卡，没有页头降级 banner。
    expect(screen.getByTestId("metric-agent-count")).toHaveTextContent("Agent 总数");
    expect(screen.getByTestId("metric-active-agent-count")).toHaveTextContent("近 30 天活跃 Agent");
    expect(screen.getByTestId("metric-active-agent-count")).toHaveTextContent("1");
    expect(screen.getByTestId("metric-business-calls")).toHaveTextContent("近 30 天业务调用量");
    expect(screen.getByTestId("metric-business-calls")).toHaveTextContent("7");
    await waitFor(() => {
      expect(screen.getByTestId("metric-temporarily-unable-to-query")).toHaveTextContent("暂时不能查数");
      expect(screen.getByTestId("metric-temporarily-unable-to-query")).toHaveTextContent("0");
    });
    expect(screen.queryByTestId("metric-active-token-count")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-used-credentials")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-protocol-calls")).not.toBeInTheDocument();
    expect(screen.queryByTestId("policy-degrade-banner")).not.toBeInTheDocument();

    const metricOrder = [
      ...document.querySelectorAll("[data-testid='agent-metric-grid'] > [data-testid^='metric-']")
    ].map((el) => el.getAttribute("data-testid"));
    expect(metricOrder).toEqual([
      "metric-agent-count",
      "metric-active-agent-count",
      "metric-business-calls",
      "metric-temporarily-unable-to-query"
    ]);
    expect(screen.getByTestId("metric-help-agent-count")).toBeInTheDocument();
    expect(screen.getByTestId("metric-help-business-calls")).toBeInTheDocument();
    expect(screen.getByTestId("metric-help-temporarily-unable-to-query-agents")).toBeInTheDocument();
    expect(screen.getByTestId("metric-agent-count")).toHaveClass("pl-metric-card--with-help");

    // 拒绝指标不再出现在 KPI 区
    expect(document.body).not.toHaveTextContent(/^\s*7d denied\s*$/);
    expect(document.body).not.toHaveTextContent("近 7 天拒绝");
    expect(document.body).not.toHaveTextContent(/^\s*Token 数\s*$/);

    // PageHeader 不再展示 count badges（由 KPI 网格承载）；管理页不常驻统计时间/自动刷新
    expect(screen.queryByTestId("badge-configured-token-total")).not.toBeInTheDocument();
    expect(screen.queryByTestId("badge-agent-total")).not.toBeInTheDocument();
    expect(screen.queryByTestId("agent-stats-time")).not.toBeInTheDocument();
    expect(screen.queryByTestId("agent-audit-completeness")).not.toBeInTheDocument();
    expect(screen.queryByTestId("agent-auto-refresh")).not.toBeInTheDocument();
    expect(screen.queryByText("自动刷新")).not.toBeInTheDocument();
    expect(screen.getByTestId("agent-refresh")).toBeInTheDocument();
    // 默认 pl-metric-grid：窄屏两列、xl 四张一行。不再使用三列变体。
    expect(screen.getByTestId("agent-metric-grid")).toHaveClass("pl-metric-grid");
    expect(screen.getByTestId("agent-metric-grid")).not.toHaveClass("pl-metric-grid--three");
  });

  it("SC-16 暂时不能查数卡在健康时为 0，部分降级时可展开修复说明且无页头 banner", async () => {
    policyRuntimeStub = {
      policyVersion: "p1",
      degradedGlobal: false,
      degradedAgents: ["kr_agent", "us_agent"],
      issues: [
        { agentId: "kr_agent", reason: "role_resolution_failed:chatbi-kr-analyst" },
        { agentId: "us_agent", reason: "role_resolution_failed:chatbi-us-analyst" }
      ],
      healthy: false,
      accessConfigDigest: "a",
      sourceMapVersion: "b"
    };
    stubAgentsEndpoints([
      makeAgent({ id: "demo", name: "Demo", role: "demo_readonly" }),
      makeAgent({ id: "kr_agent", name: "韩国行权限", role: "chatbi-kr-analyst" }),
      makeAgent({ id: "us_agent", name: "美国行权限", role: "chatbi-us-analyst" })
    ]);
    await renderAgentList();
    const card = await screen.findByTestId("metric-temporarily-unable-to-query");
    await waitFor(() => expect(card).toHaveTextContent("2"));
    expect(card).toHaveTextContent("暂时不能查数");
    expect(card.querySelector(".pl-metric-card--warning")).toBeTruthy();
    expect(screen.queryByTestId("policy-degrade-banner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("policy-degrade-metric-panel")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("policy-degrade-metric-toggle"));
    const panel = await screen.findByTestId("policy-degrade-metric-panel");
    expect(panel).toHaveTextContent("韩国行权限");
    expect(panel).toHaveTextContent("美国行权限");
    expect(panel).toHaveTextContent("角色 chatbi-kr-analyst 没有对应到已发布的数据表");
    expect(panel).toHaveTextContent("保存成功后，这条提示会消失。");
    const openLinks = screen.getAllByRole("link", { name: "打开这个 Agent" });
    expect(openLinks.map((link) => link.getAttribute("href"))).toEqual([
      "/admin/agents/kr_agent",
      "/admin/agents/us_agent"
    ]);
    expect(
      screen.getAllByRole("link", { name: "去修改角色" }).map((link) => link.getAttribute("href"))
    ).toEqual(["/admin/roles/chatbi-kr-analyst", "/admin/roles/chatbi-us-analyst"]);
  });

  it("SC-17 全局降级按 Agent 总数计数；policy-runtime 失败不得写成 0", async () => {
    policyRuntimeStub = {
      policyVersion: "p1",
      degradedGlobal: true,
      degradedAgents: [],
      issues: [],
      healthy: false,
      accessConfigDigest: "a",
      sourceMapVersion: "b"
    };
    stubAgentsEndpoints([
      makeAgent({ id: "a1", name: "A1" }),
      makeAgent({ id: "a2", name: "A2" }),
      makeAgent({ id: "a3", name: "A3" }),
      makeAgent({ id: "a4", name: "A4" }),
      makeAgent({ id: "a5", name: "A5" })
    ]);
    await renderAgentList();
    const card = await screen.findByTestId("metric-temporarily-unable-to-query");
    await waitFor(() => expect(card).toHaveTextContent("5"));
    expect(card.querySelector(".pl-metric-card--danger")).toBeTruthy();
    fireEvent.click(screen.getByTestId("policy-degrade-metric-toggle"));
    const panel = await screen.findByTestId("policy-degrade-metric-panel");
    expect(panel).toHaveTextContent("权限配置目前读不出来");
    expect(panel).not.toHaveTextContent("A1：");

    cleanup();
    policyRuntimeStub = false;
    stubAgentsEndpoints([makeAgent({ id: "only", name: "Only" })]);
    await renderAgentList();
    const failed = await screen.findByTestId("metric-temporarily-unable-to-query");
    await waitFor(() => {
      expect(failed).toHaveTextContent("—");
      expect(failed).toHaveTextContent("数据源不可用");
    });
    expect(failed).not.toHaveTextContent(/暂时不能查数\s*0/);
    expect(screen.queryByTestId("policy-degrade-metric-toggle")).not.toBeInTheDocument();
  });

  it("agent table row links role id to role detail and exposes 查看权限 in RowMoreMenu", async () => {
    stubAgentsEndpoints([
      makeAgent({
        id: "demo_agent",
        name: "Demo Agent",
        role: "demo_readonly",
        stats: {
          callsLast7d: 10,
          usageCallsLast7d: 10,
          evalProbeCallsLast7d: 0,
          deniedLast7d: 0,
          activeTokensLast7d: 1,
          configuredTokens: 1,
          topTables: []
        }
      })
    ]);

    await renderAgentList();
    await screen.findByTestId("agent-row-demo_agent");

    const roleLink = screen.getByTestId("agent-role-link-demo_agent");
    expect(roleLink).toHaveTextContent("demo_readonly");
    expect(roleLink).toHaveAttribute("href", "/admin/roles/demo_readonly");
    expect(roleLink.getAttribute("aria-label") ?? "").toContain("demo_readonly");

    fireEvent.click(screen.getByRole("button", { name: "Demo Agent 更多操作" }));
    await waitFor(() => expect(screen.getByTestId("row-more-menu")).toBeInTheDocument());
    const permissionsLink = screen.getByTestId("agent-permissions-link-demo_agent");
    expect(permissionsLink.getAttribute("href")).toBe("/admin/agents/demo_agent?tab=permissions");
    expect(screen.queryByTestId("agent-scope-tool-demo_agent")).not.toBeInTheDocument();
  });

  it("lists every bound role and filters by any of them", async () => {
    stubAgentsEndpoints([
      makeAgent({ id: "multi_agent", name: "多角色", roles: ["alpha_role", "beta_role"] }),
      makeAgent({ id: "solo_agent", name: "单角色", role: "alpha_role" })
    ]);
    await renderAgentList();
    await screen.findByTestId("agent-row-multi_agent");
    expect(screen.getByTestId("agent-role-link-multi_agent-alpha_role")).toHaveAttribute("href", "/admin/roles/alpha_role");
    expect(screen.getByTestId("agent-role-link-multi_agent-beta_role")).toHaveAttribute("href", "/admin/roles/beta_role");

    fireEvent.change(screen.getByRole("combobox", { name: "角色" }), { target: { value: "beta_role" } });
    expect(screen.getByTestId("agent-row-multi_agent")).toBeInTheDocument();
    expect(screen.queryByTestId("agent-row-solo_agent")).not.toBeInTheDocument();
  });

  it("supports role and activity filters in filter bar", async () => {
    stubAgentsEndpoints([
      makeAgent({
        id: "active_agent",
        name: "活跃 Agent",
        role: "demo_readonly",
        stats: { callsLast7d: 5, usageCallsLast7d: 5, evalProbeCallsLast7d: 0, deniedLast7d: 0, activeTokensLast7d: 1, configuredTokens: 1, topTables: [] }
      }),
      makeAgent({
        id: "idle_agent",
        name: "空闲 Agent",
        role: "ops_readonly",
        stats: { callsLast7d: 0, usageCallsLast7d: 0, evalProbeCallsLast7d: 0, deniedLast7d: 0, activeTokensLast7d: 0, configuredTokens: 1, topTables: [] }
      })
    ]);

    await renderAgentList();
    await screen.findByTestId("agent-row-active_agent");
    expect(screen.getByTestId("agent-row-idle_agent")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "角色" }), { target: { value: "demo_readonly" } });
    expect(screen.getByTestId("agent-row-active_agent")).toBeInTheDocument();
    expect(screen.queryByTestId("agent-row-idle_agent")).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "角色" }), { target: { value: "all" } });
    // Agent 名册 Spec §5.4 —— 四档：全部、有业务调用、仅连接、闲置。
    fireEvent.change(screen.getByRole("combobox", { name: "近 30 天活跃" }), { target: { value: "idle" } });
    expect(screen.getByTestId("agent-row-idle_agent")).toBeInTheDocument();
    expect(screen.queryByTestId("agent-row-active_agent")).not.toBeInTheDocument();
  });

  it("filter bar has labeled dimensions and result count without token-band filter", async () => {
    stubAgentsEndpoints([
      makeAgent({ id: "demo_agent", name: "Demo Agent", role: "demo_readonly" })
    ]);
    await renderAgentList();
    await screen.findByTestId("agent-list-table");
    expect(screen.getByLabelText("搜索显示名或用户 ID")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "当前状态" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "角色" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "近 30 天活跃" })).toBeInTheDocument();
    expect(screen.queryByLabelText("按配置Token数筛选")).not.toBeInTheDocument();
    expect(screen.getByTestId("agent-list-result-count")).toHaveTextContent("名册共 1 条，本页匹配 1 条");
    expect(screen.getByRole("columnheader", { name: "显示名/用户 ID" })).toBeInTheDocument();
  });

  it("REQ-0145: mirrors search into URL and refetches server-filtered agents", async () => {
    stubAgentsEndpoints([
      makeAgent({ id: "a1", name: "Alpha" }),
      makeAgent({ id: "a2", name: "Beta" })
    ]);
    await renderAgentList();
    await screen.findByTestId("agent-list-table");

    fireEvent.change(screen.getByLabelText("搜索显示名或用户 ID"), { target: { value: "Alpha" } });
    await waitFor(() => {
      expect(screen.getByTestId("agent-list-location").textContent).toContain("search=Alpha");
    });
    // 文本筛选的请求按停顿防抖；URL 仍即时写入（Spec D4）。
    await waitFor(() => expect(screen.queryByTestId("agent-row-a2")).not.toBeInTheDocument());
    expect(screen.getByTestId("agent-row-a1")).toBeInTheDocument();
  });

  it("shows 清除筛选 button only when a filter is active and clears all filters", async () => {
    stubAgentsEndpoints([
      makeAgent({ id: "a1", name: "Alpha" }),
      makeAgent({ id: "a2", name: "Beta" })
    ]);
    await renderAgentList();
    await screen.findByTestId("agent-list-table");

    // No active filter — button must not be visible
    expect(screen.queryByTestId("clear-filters-btn")).not.toBeInTheDocument();

    // Activate a filter
    fireEvent.change(screen.getByLabelText("搜索显示名或用户 ID"), { target: { value: "Alpha" } });
    expect(screen.getByTestId("clear-filters-btn")).toBeInTheDocument();

    // Clicking it resets everything
    fireEvent.click(screen.getByTestId("clear-filters-btn"));
    expect(screen.queryByTestId("clear-filters-btn")).not.toBeInTheDocument();
    expect((screen.getByLabelText("搜索显示名或用户 ID") as HTMLInputElement).value).toBe("");
  });

  it("shows empty filtered message with clear-filters button when agents exist but none match", async () => {
    stubAgentsEndpoints([makeAgent({ id: "a1", name: "Alpha" })]);
    await renderAgentList();
    await screen.findByTestId("agent-list-table");

    fireEvent.change(screen.getByLabelText("搜索显示名或用户 ID"), { target: { value: "zzz_no_match" } });

    expect(await screen.findByText(/未找到符合条件的/)).toBeInTheDocument();
    expect(screen.getByTestId("clear-filters-btn-empty")).toBeInTheDocument();

    expect(screen.getAllByRole("button", { name: "清除筛选" })).toHaveLength(1);
    // clicking it restores the list
    fireEvent.click(screen.getByTestId("clear-filters-btn-empty"));
    await waitFor(() => expect(screen.getByTestId("agent-row-a1")).toBeInTheDocument());
  });

  it("keeps the selected statistics window when opening a name drawer", async () => {
    stubAgentsEndpoints([makeAgent({id:"zhangsan",name:"Test"})]);
    await renderAgentList("/admin/agents?range=7d");
    const link=await screen.findByTestId("agent-name-link-zhangsan");
    const url=new URL(link.getAttribute("href")!,"http://localhost");
    expect(url.searchParams.get("range")).toBe("7d");
    expect(url.searchParams.get("agentId")).toBe("zhangsan");
  });

  it("agent name cell is a link to object detail search", async () => {
    stubAgentsEndpoints([makeAgent({ id: "zhangsan", name: "张三" })]);
    await renderAgentList();
    await screen.findByTestId("agent-row-zhangsan");
    const nameLink = screen.getByTestId("agent-name-link-zhangsan");
    expect(nameLink).toBeInTheDocument();
    expect(nameLink.getAttribute("href")).toContain("agent");
    expect(nameLink).toHaveAttribute("aria-label", expect.stringContaining("张三"));
  });

  it("uses backend summary when present and falls back to client-side aggregate when absent", async () => {
    const withSummary = [
      makeAgent({
        id: "demo_agent",
        name: "Demo Agent",
        role: "demo_readonly",
        tokens: [{ hash: "sha256:aa", label: "tok", created: "2026-06-01" }],
        stats: {
          callsLast7d: 10,
          usageCallsLast7d: 10,
          evalProbeCallsLast7d: 0,
          deniedLast7d: 0,
          activeTokensLast7d: 1,
          configuredTokens: 1,
          availableTokens: 1,
          topTables: []
        }
      })
    ];
    agentsSummary = {
      agentCount: 1,
      enabledAgentCount: 1,
      configuredTokenCount: 1,
      availableTokenCount: 1,
      activeTokenCountLast7d: 1,
      usageActiveAgentCountLast7d: 1,
      callsLast7d: 10,
      usageCallsLast7d: 10,
      evalProbeCallsLast7d: 0,
      deniedLast7d: 0
    };
    stubAgentsEndpoints(withSummary, [{ ...analystRole, id: "demo_readonly" }]);
    await renderAgentList();
    await screen.findByTestId("metric-business-calls");
    expect(screen.getByTestId("metric-business-calls")).toHaveTextContent("10");
    expect(screen.getByTestId("metric-active-agent-count")).toHaveTextContent("1");
    // Token 汇总仍可由客户端 helper 算出；顶卡不再展示可用 Token。
    expect(summarizeAgents(withSummary).availableTokenCount).toBe(1);
    expect(screen.queryByTestId("metric-active-token-count")).not.toBeInTheDocument();

    // Fallback 路径：移除 summary 后再次渲染，业务调用卡仍读客户端聚合。
    agentsSummary = undefined;
    stubAgentsEndpoints(withSummary, []);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/admin/agents"]}>
          <Routes>
            <Route path="/admin/agents" element={<AgentList />} />
            <Route path="/admin/agents/:userId" element={<div data-testid="agent-detail">detail</div>} />
            <Route path="/admin/audit" element={<div data-testid="audit-page">audit</div>} />
            <Route path="/admin/roles" element={<div data-testid="roles-page">roles</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    await waitFor(() => {
      expect(screen.getAllByTestId("metric-business-calls").at(-1)).toHaveTextContent("10");
    });
  });

  it("renders prioritized table columns for ops value（SC-02）", async () => {
    stubAgentsEndpoints([
      makeAgent({
        id: "demo_agent",
        name: "Demo Agent",
        stats: {
          callsLast7d: 12,
          usageCallsLast7d: 12,
          evalProbeCallsLast7d: 0,
          deniedLast7d: 3,
          activeTokensLast7d: 1,
          configuredTokens: 1,
          topTables: []
        }
      })
    ]);

    await renderAgentList();
    await screen.findByTestId("agent-row-demo_agent");
    // Agent 名册 Spec SC-02 —— 表头恰好六列。
    expect(screen.getByRole("columnheader", { name: "显示名/用户 ID" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "序号" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "当前状态" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "配置最后变更时间" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "创建日期" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "近 7 天拒绝" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "近 7 天协议请求量" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "最近 MCP 访问" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "近 7 天使用过的凭据" })).not.toBeInTheDocument();

    const headers = [...document.querySelectorAll("[data-testid='agent-list-table'] thead th")].map(
      (th) => th.textContent?.replace(/\s+/g, " ").trim()
    );
    expect(headers).toEqual([
      "显示名/用户 ID",
      "角色",
      "Token",
      "近 30 天业务调用量",
      "最近业务使用",
      "操作"
    ]);
  });
});

describe("agentList helpers", () => {
  const NOW = new Date("2026-08-02T12:00:00.000Z");

  it("configuredTokenCount mirrors agent.tokens.length", () => {
    expect(configuredTokenCount(makeAgent({ tokens: [] }))).toBe(0);
    expect(configuredTokenCount(makeAgent({ tokens: [
      { hash: "sha256:aa", label: "a", created: "2026-06-01" },
      { hash: "sha256:bb", label: "b", created: "2026-06-01" }
    ] }))).toBe(2);
  });

  it("activeTokenCount prefers stats.activeTokensLast7d then falls back to last_used", () => {
    const recent = new Date(NOW.getTime() - 2 * 60 * 60 * 1000).toISOString();
    const stale = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const backendAgent = makeAgent({
      tokens: [
        { hash: "sha256:aa", label: "a", created: "2026-06-01", last_used: stale },
        { hash: "sha256:bb", label: "b", created: "2026-06-01", last_used: recent }
      ],
      stats: { callsLast7d: 0, usageCallsLast7d: 0, evalProbeCallsLast7d: 0, deniedLast7d: 0, activeTokensLast7d: 5, configuredTokens: 2, topTables: [] }
    });
    expect(activeTokenCount(backendAgent, NOW)).toBe(5);

    // 无 backend 字段，按 last_used 在窗口内的数量统计
    const fallbackAgent = makeAgent({
      tokens: [
        { hash: "sha256:aa", label: "a", created: "2026-06-01", last_used: recent },
        { hash: "sha256:bb", label: "b", created: "2026-06-01", last_used: stale }
      ],
      stats: { callsLast7d: 0, usageCallsLast7d: 0, evalProbeCallsLast7d: 0, deniedLast7d: 0, configuredTokens: 2, topTables: [] }
    });
    expect(activeTokenCount(fallbackAgent, NOW)).toBe(1);

    // 完全无最近访问
    const untouched = makeAgent({
      tokens: [{ hash: "sha256:aa", label: "a", created: "2026-06-01" }],
      stats: { callsLast7d: 0, usageCallsLast7d: 0, evalProbeCallsLast7d: 0, deniedLast7d: 0, configuredTokens: 1, topTables: [] }
    });
    expect(activeTokenCount(untouched, NOW)).toBe(0);
  });

  it("summarizeAgents aggregates per-agent counts and stats", () => {
    const agents = [
      makeAgent({
        id: "a1",
        enabled: true,
        tokens: [
          { hash: "sha256:aa", label: "a", created: "2026-06-01", last_used: "2026-08-01T00:00:00.000Z" }
        ],
        stats: { callsLast7d: 3, businessCallsLast7d: 3, protocolCallsLast7d: 0, usageCallsLast7d: 3, evalProbeCallsLast7d: 0, deniedLast7d: 1, activeTokensLast7d: 1, configuredTokens: 1, topTables: [] }
      }),
      makeAgent({
        id: "a2",
        enabled: false,
        tokens: [],
        stats: { callsLast7d: 5, businessCallsLast7d: 5, protocolCallsLast7d: 0, usageCallsLast7d: 5, evalProbeCallsLast7d: 0, deniedLast7d: 0, activeTokensLast7d: 0, configuredTokens: 0, topTables: [] }
      })
    ];
    const now = new Date("2026-08-02T00:00:00.000Z");
    const summary = summarizeAgents(agents, now);
    expect(summary).toEqual({
      agentCount: 2,
      enabledAgentCount: 1,
      activeAgentCountLast7d: 2,
      businessActiveAgentCountLast7d: 2,
      configuredTokenCount: 1,
      availableTokenCount: 1,
      activeTokenCountLast7d: 1,
      usedCredentialCountLast7d: 1,
      usedCredentialState: "ok",
      callsLast7d: 8,
      businessCallsLast7d: 8,
      protocolCallsLast7d: 0,
      usageCallsLast7d: 8,
      evalProbeCallsLast7d: 0,
      usageActiveAgentCountLast7d: 2,
      deniedLast7d: 1,
      metricsState: "ok"
    });
  });
});

describe("Spec 149 — 绑定运维问数角色的高权限警示（SC-23）", () => {
  it("选中运维问数角色时可见「运维问数角色可查看生成 SQL」，且不含禁用词", async () => {
    stubAgentsEndpoints(
      [],
      [
        { ...analystRole, id: "demo_readonly" },
        { ...analystRole, id: "lucy_ops_reader", description: "运维问数角色" }
      ]
    );

    await renderAgentList();
    await waitFor(() => expect(screen.getByRole("button", { name: "新建 Agent" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));

    fireEvent.change(await screen.findByPlaceholderText("例：wangwu"), { target: { value: "hehe" } });
    fireEvent.change(screen.getByPlaceholderText("例：王五"), { target: { value: "何老师" } });
    fireEvent.click(await screen.findByRole("checkbox", { name: /lucy_ops_reader/ }));

    const warning = await screen.findByTestId("agent-ops-evidence-role-warning");
    expect(warning).toHaveTextContent("运维问数角色可查看生成 SQL");
    for (const forbidden of ["所有者", "登录管理员", "超管"]) {
      expect(warning.textContent ?? "").not.toContain(forbidden);
    }
  });
});

// ─── Agent 名册 Spec（docs/specs/lucy-20261030-agent-roster-spec.md）───

const ROSTER_WINDOW_START = "2026-10-23T00:00:00.000Z";
const ROSTER_WINDOW_END = "2026-10-30T00:00:00.000Z";

type RosterRow = {
  id: string;
  enabled?: boolean;
  metricsState?: "ok" | "unavailable";
  /** 省略即字段缺失（与 null 同支，进 unknown）。 */
  usageCallsLast7d?: number | null;
  protocolCallsLast7d?: number;
  lastSeen?: string;
  lastBusinessSeen?: string;
  tokenCount?: number;
  availableTokens?: number;
};

/** Spec §7.1 共用活动夹具。响应里的 Agent 顺序就是下表顺序。 */
const ROSTER_ROWS: RosterRow[] = [
  { id: "a-business", usageCallsLast7d: 4, protocolCallsLast7d: 1, lastSeen: "2026-10-26T00:00:00.000Z", lastBusinessSeen: "2026-10-26T00:00:00.000Z" },
  { id: "a-protocol", usageCallsLast7d: 0, protocolCallsLast7d: 3, lastSeen: "2026-10-26T00:00:00.000Z", lastBusinessSeen: "2026-10-01T00:00:00.000Z" },
  { id: "a-time", usageCallsLast7d: 0, protocolCallsLast7d: 0, lastSeen: "2026-10-23T00:00:00.000Z" },
  { id: "a-idle", usageCallsLast7d: 0, protocolCallsLast7d: 0, lastSeen: "2026-10-01T00:00:00.000Z", lastBusinessSeen: "2026-10-01T00:00:00.000Z" },
  { id: "a-edge-end", usageCallsLast7d: 0, protocolCallsLast7d: 0, lastSeen: "2026-10-30T00:00:00.000Z", lastBusinessSeen: "2026-10-01T00:00:00.000Z" },
  { id: "a-inside-business-time", usageCallsLast7d: 0, protocolCallsLast7d: 0, lastSeen: "2026-10-26T00:00:00.000Z", lastBusinessSeen: "2026-10-23T00:00:00.000Z" },
  { id: "a-protocol-inside", usageCallsLast7d: 0, protocolCallsLast7d: 2, lastSeen: "2026-10-26T00:00:00.000Z", lastBusinessSeen: "2026-10-23T00:00:00.000Z" },
  { id: "a-unknown", metricsState: "unavailable", usageCallsLast7d: 0, protocolCallsLast7d: 9, lastSeen: "2026-10-26T00:00:00.000Z" },
  { id: "a-missing-usage", protocolCallsLast7d: 5, lastSeen: "2026-10-26T00:00:00.000Z" }
];

function rosterAgent(row: RosterRow): Agent {
  const tokenCount = row.tokenCount ?? 1;
  const stats: AgentStats = {
    callsLast7d: 0,
    evalProbeCallsLast7d: 0,
    deniedLast7d: 0,
    protocolCallsLast7d: row.protocolCallsLast7d,
    lastSeen: row.lastSeen,
    lastBusinessSeen: row.lastBusinessSeen,
    metricsState: row.metricsState ?? "ok",
    topTables: []
  };
  // usageCallsLast7d 缺失时不能补 0 —— 缺失与 null 都进 unknown。
  if (row.usageCallsLast7d !== undefined) stats.usageCallsLast7d = row.usageCallsLast7d;
  if (row.availableTokens !== undefined) stats.availableTokens = row.availableTokens;
  return {
    id: row.id,
    name: row.id,
    enabled: row.enabled ?? true,
    role: "analyst",
    tokens: Array.from({ length: tokenCount }, (_, index) => ({
      hash: `sha256:${String(index).padStart(4, "0")}aaaa`,
      label: `tok-${index}`,
      created: "2026-06-01"
    })),
    stats
  };
}

/** 服务端 aggregate。窗口（windowStart / windowEnd）只从这里进页面。 */
function rosterSummary(agents: Agent[], window: { windowStart?: string; windowEnd?: string }) {
  const usageCallsLast7d = agents.reduce((sum, agent) => sum + (agent.stats?.usageCallsLast7d ?? 0), 0);
  return {
    agentCount: agents.length,
    enabledAgentCount: agents.filter((agent) => agent.enabled).length,
    configuredTokenCount: agents.reduce((sum, agent) => sum + agent.tokens.length, 0),
    availableTokenCount: agents.reduce(
      (sum, agent) => sum + (agent.stats?.availableTokens ?? (agent.enabled ? agent.tokens.length : 0)),
      0
    ),
    activeTokenCountLast7d: 0,
    usedCredentialCountLast7d: 0,
    usedCredentialState: "ok",
    callsLast7d: usageCallsLast7d,
    usageCallsLast7d,
    evalProbeCallsLast7d: 0,
    // 活跃 Agent 分子只数 usageCallsLast7d > 0 的行；仅连接不参与。
    usageActiveAgentCountLast7d: agents.filter((agent) => (agent.stats?.usageCallsLast7d ?? 0) > 0).length,
    deniedLast7d: 0,
    metricsState: "ok",
    ...window
  };
}

async function renderRoster(
  options: {
    rows?: RosterRow[];
    window?: { windowStart?: string; windowEnd?: string };
    withSummary?: boolean;
  } = {}
) {
  const agents = (options.rows ?? ROSTER_ROWS).map(rosterAgent);
  if (options.withSummary !== false) {
    agentsSummary = rosterSummary(
      agents,
      options.window ?? { windowStart: ROSTER_WINDOW_START, windowEnd: ROSTER_WINDOW_END }
    );
  }
  stubAgentsEndpoints(agents);
  await renderAgentList();
  return agents;
}

function rosterRowIds(): string[] {
  return [...document.querySelectorAll("[data-testid='agent-list-table'] tbody tr")].map((row) =>
    (row.getAttribute("data-testid") ?? "").replace(/^agent-row-/, "")
  );
}

function rosterCells(id: string): HTMLElement[] {
  return within(screen.getByTestId(`agent-row-${id}`)).getAllByRole("cell");
}

function hasConnectOnly(id: string): boolean {
  return within(screen.getByTestId(`agent-row-${id}`)).queryAllByText(/仅连接/).length > 0;
}

function setActivityFilter(value: "all" | "business" | "connect_only" | "idle") {
  fireEvent.change(screen.getByRole("combobox", { name: "近 30 天活跃" }), { target: { value } });
}

describe("Agent 名册 Spec —— 名册呈现（SC-03～SC-09、SC-11、SC-14、SC-15）", () => {
  it("SC-03 已启用的行没有状态标记，未启用的行在显示名旁标「已禁用」", async () => {
    stubAgentsEndpoints([
      makeAgent({ id: "on", name: "张三" }),
      makeAgent({ id: "off", name: "李四", enabled: false })
    ]);
    await renderAgentList();
    await screen.findByTestId("agent-row-on");

    const enabledRow = screen.getByTestId("agent-row-on");
    expect(enabledRow).not.toHaveTextContent("启用");
    expect(enabledRow.querySelector(".pl-status-badge")).toBeNull();

    const disabledRow = screen.getByTestId("agent-row-off");
    const badge = within(disabledRow).getByText("已禁用");
    expect(badge).toHaveAttribute("data-tone", "neutral");
    expect(badge).toHaveClass("rounded-pill");
    expect(badge).toHaveClass("bg-bg-muted");
  });

  it("SC-04 Token 格按可用数与配置数写主行与次行", async () => {
    // REQ-0145：可用数从 token 的 expires_at 完整性推导（观测时刻取 meta.statisticsAsOf）。
    const tokens = (n: number, expiresAt: string | "missing" = "2027-01-01T00:00:00Z") =>
      Array.from({ length: n }, (_, index) => ({
        hash: `sha256:${index}`,
        label: `tok-${index}`,
        created: "2026-06-01",
        ...(expiresAt === "missing" ? {} : { expires_at: expiresAt })
      }));
    const baseStats = { callsLast7d: 0, usageCallsLast7d: 0, evalProbeCallsLast7d: 0, deniedLast7d: 0, topTables: [] };
    stubAgentsEndpoints([
      // 全部 token 已过期（早于统计时刻 2026-01-08）：可用 0 → 「无可用 Token」。
      makeAgent({ id: "tk-zero", name: "零可用", tokens: tokens(3, "2026-01-01T00:00:00Z"), stats: baseStats }),
      makeAgent({ id: "tk-ok", name: "可用两个", tokens: tokens(2), stats: baseStats }),
      // token 缺 expires_at：可用性未知 → 「可用 —」，不上 warning 色。
      makeAgent({ id: "tk-missing-on", name: "缺字段启用", tokens: tokens(2, "missing"), stats: baseStats }),
      makeAgent({ id: "tk-missing-off", name: "缺字段停用", enabled: false, tokens: tokens(2, "missing"), stats: baseStats }),
      makeAgent({ id: "tk-empty", name: "零配置", tokens: [], stats: baseStats })
    ]);
    await renderAgentList();
    await screen.findByTestId("agent-row-tk-zero");

    const zero = screen.getByTestId("agent-active-tokens-tk-zero");
    expect(zero).toHaveTextContent("无可用 Token");
    expect(zero).toHaveTextContent("配置 3");
    expect(zero.querySelector(".text-warning-strong")).not.toBeNull();

    const ok = screen.getByTestId("agent-active-tokens-tk-ok");
    expect(ok).toHaveTextContent("可用 2");
    expect(ok).toHaveTextContent("配置 2");
    expect(ok.querySelector(".text-warning-strong")).toBeNull();

    // expires_at 缺失、已启用：可用性未知，写「可用 —」。
    const missingOn = screen.getByTestId("agent-active-tokens-tk-missing-on");
    expect(missingOn).toHaveTextContent("可用 —");
    expect(missingOn).toHaveTextContent("配置 2");
    expect(missingOn.querySelector(".text-warning-strong")).toBeNull();

    // 已停用：可用 0，「已禁用」和「无可用 Token」同时出现。
    const missingOff = screen.getByTestId("agent-active-tokens-tk-missing-off");
    expect(missingOff).toHaveTextContent("无可用 Token");
    expect(missingOff).toHaveTextContent("配置 2");
    expect(missingOff.querySelector(".text-warning-strong")).not.toBeNull();
    expect(within(screen.getByTestId("agent-row-tk-missing-off")).getByText("已禁用")).toBeInTheDocument();

    // 配置为 0：主行「可用 0」，不上 warning 色。
    const empty = screen.getByTestId("agent-active-tokens-tk-empty");
    expect(empty).toHaveTextContent("可用 0");
    expect(empty).toHaveTextContent("配置 0");
    expect(empty.querySelector(".text-warning-strong")).toBeNull();
  });

  it("SC-05 仅连接可以被看见，但不进活跃 Agent 分子", async () => {
    await renderRoster();
    expect(hasConnectOnly("a-protocol")).toBe(true);
    expect(hasConnectOnly("a-business")).toBe(false);
    // 活跃 Agent 卡只数 usageCallsLast7d > 0 的行：仅连接行不增加它。
    expect(screen.getByTestId("metric-active-agent-count")).toHaveTextContent("1");
    expect(screen.getByTestId("metric-business-calls")).toHaveTextContent("4");
    // 页面侧回退聚合的分子同样只数业务调用。
    const countable = ROSTER_ROWS.map(rosterAgent).filter(
      (agent) =>
        agent.stats?.metricsState !== "unavailable" &&
        typeof agent.stats?.usageCallsLast7d === "number"
    );
    expect(summarizeAgents(countable).usageActiveAgentCountLast7d).toBe(1);
  });

  it("SC-06 闲置行不带「仅连接」标记", async () => {
    await renderRoster();
    for (const id of ["a-idle", "a-edge-end", "a-inside-business-time"]) {
      expect(hasConnectOnly(id)).toBe(false);
    }
  });

  it("SC-07 指标不可用的行显示「—」，只有 metricsState=unavailable 写「数据不可用」", async () => {
    await renderRoster();
    for (const id of ["a-unknown", "a-missing-usage"]) {
      const cells = rosterCells(id);
      expect(cells[3]).toHaveTextContent("—");
      expect(cells[4]).toHaveTextContent("—");
      expect(hasConnectOnly(id)).toBe(false);
    }
    expect(screen.getByTestId("agent-metrics-unavailable-a-unknown")).toHaveTextContent("数据不可用");
    expect(screen.queryByTestId("agent-metrics-unavailable-a-missing-usage")).not.toBeInTheDocument();

    // 两行只出现在「全部」，不出现在后三档。
    setActivityFilter("business");
    expect(rosterRowIds()).toEqual(["a-business"]);
    setActivityFilter("connect_only");
    expect(rosterRowIds()).toEqual(["a-protocol", "a-time", "a-protocol-inside"]);
    setActivityFilter("idle");
    expect(rosterRowIds()).toEqual(["a-idle", "a-edge-end", "a-inside-business-time"]);
  });

  it("SC-08 近 7 天活跃四档互斥、且不改变行序", async () => {
    await renderRoster();
    const select = screen.getByRole("combobox", { name: "近 30 天活跃" });
    expect([...select.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
      "全部",
      "有业务调用",
      "仅连接",
      "闲置"
    ]);
    expect(rosterRowIds()).toEqual(ROSTER_ROWS.map((row) => row.id));

    setActivityFilter("business");
    expect(rosterRowIds()).toEqual(["a-business"]);
    setActivityFilter("connect_only");
    expect(rosterRowIds()).toEqual(["a-protocol", "a-time", "a-protocol-inside"]);
    setActivityFilter("idle");
    expect(rosterRowIds()).toEqual(["a-idle", "a-edge-end", "a-inside-business-time"]);
    setActivityFilter("all");
    expect(rosterRowIds()).toEqual(ROSTER_ROWS.map((row) => row.id));
  });

  it("SC-09 去掉 windowStart 时协议量大于 0 仍是仅连接，协议量为 0 不再是", async () => {
    await renderRoster({ window: { windowEnd: ROSTER_WINDOW_END } });
    expect(hasConnectOnly("a-protocol")).toBe(true);
    expect(hasConnectOnly("a-protocol-inside")).toBe(true);
    // a-time：协议量 0，lastSeen 等于窗口起点，最近业务使用缺失 —— 时间条款不成立。
    expect(hasConnectOnly("a-time")).toBe(false);
    setActivityFilter("idle");
    expect(rosterRowIds()).toEqual(["a-time", "a-idle", "a-edge-end", "a-inside-business-time"]);
  });

  it("SC-09 去掉 windowEnd 时协议量为 0 不标仅连接", async () => {
    const rows = ROSTER_ROWS.map((row) =>
      row.id === "a-time" ? { ...row, lastBusinessSeen: "2026-10-01T00:00:00.000Z" } : row
    );
    await renderRoster({ rows, window: { windowStart: ROSTER_WINDOW_START } });
    // a-time：协议量 0，lastSeen 等于窗口起点，最近业务使用早于窗口 —— 不标仅连接。
    expect(hasConnectOnly("a-time")).toBe(false);
    setActivityFilter("idle");
    expect(rosterRowIds()).toContain("a-time");
  });

  it("SC-09 缺整个 summary 时协议量大于 0 可标仅连接，协议量为 0 不标", async () => {
    await renderRoster({ withSummary: false });
    expect(hasConnectOnly("a-protocol")).toBe(true);
    expect(hasConnectOnly("a-time")).toBe(false);
    setActivityFilter("idle");
    expect(rosterRowIds()).toContain("a-time");
  });

  it("SC-11 名册不再提示凭据 prefix 冲突", async () => {
    const agents = ROSTER_ROWS.map(rosterAgent);
    agentsSummary = {
      ...rosterSummary(agents, { windowStart: ROSTER_WINDOW_START, windowEnd: ROSTER_WINDOW_END }),
      usedCredentialState: "partial",
      usedCredentialReason: "token_prefix_collision"
    };
    stubAgentsEndpoints(agents);
    await renderAgentList();
    await screen.findByTestId("agent-list-table");
    expect(screen.queryByTestId("agent-credential-partial-notice")).not.toBeInTheDocument();
    expect(screen.queryByText(/无法可靠映射/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Token hash prefix/)).not.toBeInTheDocument();
  });

  it("SC-14 a-time 在窗口内是仅连接，最近 MCP 访问改成窗口终点后不再是", async () => {
    await renderRoster();
    expect(hasConnectOnly("a-time")).toBe(true);
    cleanup();
    await renderRoster({
      rows: ROSTER_ROWS.map((row) =>
        row.id === "a-time" ? { ...row, lastSeen: ROSTER_WINDOW_END } : row
      )
    });
    expect(hasConnectOnly("a-time")).toBe(false);
    setActivityFilter("idle");
    expect(rosterRowIds()).toEqual(["a-time", "a-idle", "a-edge-end", "a-inside-business-time"]);
  });

  it("SC-15 窗口内的业务时间不构成仅连接，协议量大于 0 仍是", async () => {
    await renderRoster();
    expect(hasConnectOnly("a-inside-business-time")).toBe(false);
    expect(hasConnectOnly("a-protocol-inside")).toBe(true);
    setActivityFilter("idle");
    expect(rosterRowIds()).toEqual(["a-idle", "a-edge-end", "a-inside-business-time"]);
    setActivityFilter("connect_only");
    expect(rosterRowIds()).toEqual(["a-protocol", "a-time", "a-protocol-inside"]);
  });
});
