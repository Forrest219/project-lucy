// @vitest-environment jsdom
/**
 * REQ-0378 S5 — 真机复现的 Spec 空态 / 0 条提示：
 *   E29 /admin/access-map 关系图对象抽屉：未选对象提示选择
 *   E65 /admin/agents 角色选择预览：未选角色提示尚未选择
 *   E86 /admin/mcp-playground 调试台：当前身份工具清单为空时说明当前身份和可恢复路径
 */
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessMap } from "../pages/admin/AccessMap";
import { AgentList } from "../pages/admin/AgentList";
import { McpPlayground } from "../pages/admin/McpPlayground";
import type { AccessMapResponse } from "../components/admin/AccessMapTypes";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(status === 200 ? { ok: true, data } : data), { status });
}

function renderWithQuery(element: React.ReactNode, initialEntry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>{element}</MemoryRouter>
    </QueryClientProvider>
  );
}

// ─── E29 /admin/access-map ───────────────────────────────────────────────────

function accessMapFixture(): AccessMapResponse {
  const agent = {
    id: "agent:agent_a",
    kind: "agent" as const,
    label: "AGENT A",
    depth: 0,
    meta: {
      enabled: true,
      roleIds: ["role_reader"],
      tokenCount: 2,
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }
  };
  const role = {
    id: "role:role_reader",
    kind: "role" as const,
    label: "role_reader",
    depth: 1,
    meta: { grantPaths: 2, grantUsers: 1, accessPaths: 2, accessUsers: 1 }
  };
  const edge = {
    id: "e|agent:agent_a|role:role_reader",
    source: "agent:agent_a",
    target: "role:role_reader",
    grantUsers: 1,
    accessUsers: 1,
    accessCalls: 0,
    state: "dormant" as const,
    confirmedUnauthorized: false,
    reviewEvaluations: [],
    snapshotCoverage: { reviewPaths: 0, matched: 0, missingOrInvalid: 0, ratio: 0 },
    grantPaths: 2,
    accessPaths: 0
  };
  const nodes = [agent, role];
  const edges = [edge];
  return {
    meta: {
      window: {
        startIso: "2026-10-18T00:00:00.000Z",
        endIso: "2026-10-25T00:00:00.000Z",
        asOf: "2026-10-25T00:00:00.000Z"
      },
      grant: {
        state: "ok",
        problem: null,
        accessConfigVersion: "cfg-1",
        policyVersion: "pol-1",
        sourceMapVersion: "smap-1",
        capabilityDigest: "cap-1",
        failures: []
      },
      access: { state: "ok", trust: "confirmed", deniedCalls: 0, rawCalls: 0 },
      echo: { enteringAllowCallCount: 0, enteringAllowCallCountBasis: "pre_structure" },
      counts: {
        agents: 1,
        roles: 1,
        connections: 0,
        schemas: 0,
        tables: 0,
        tokens: 0,
        edges: 1,
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      },
      signals: { dormantEdges: 1, needsReviewEdges: 0, confirmedUnauthorizedEdges: 0 },
      snapshotCoverage: { reviewPaths: 0, matched: 0, missingOrInvalid: 0, ratio: 1 },
      orphanGrants: 0,
      folded: { nodes: 0, edges: 0 },
      countingNotes: []
    },
    nodes,
    edges,
    render: { nodes, edges, folded: { nodes: 0, edges: 0 } },
    detail: {
      hasMore: false,
      totalRowCount: 0,
      limit: 200,
      offset: 0,
      rows: []
    }
  } as AccessMapResponse;
}

function stubAccessMap(): void {
  const data = accessMapFixture();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/admin/access-map")) return jsonResponse(data);
      return jsonResponse({ error: { code: "NOT_FOUND", message: url } }, 404);
    })
  );
}

describe("REQ-0378 S5 E29 — 关系图未选对象提示", () => {
  it("E29 — 未选对象时提示选择对象", async () => {
    stubAccessMap();
    renderWithQuery(<AccessMap />, "/admin/access-map");

    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());
    const hint = screen.getByTestId("access-map-select-object-hint");
    expect(hint).toBeVisible();
    expect(hint.textContent ?? "").toMatch(/(选择|点击|点选|选中|选取).{0,20}(节点|对象|角色)/);
  });

  it("E29 — 已选对象（focus）时不显示未选提示", async () => {
    stubAccessMap();
    renderWithQuery(<AccessMap />, "/admin/access-map?focus=agent%3Aagent_a");

    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());
    expect(screen.queryByTestId("access-map-select-object-hint")).not.toBeInTheDocument();
  });
});

// ─── E65 /admin/agents 角色选择预览 ─────────────────────────────────────────

const ROLE = {
  id: "demo_readonly",
  description: "Demo read-only role",
  source: "yaml" as const,
  tools: ["data_query_run"],
  connections: ["demo-mysql"],
  sourceCount: 3,
  invalid: false,
  warnings: []
};

function stubAgentsPage(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsed = new URL(url, "http://localhost");
      if (parsed.pathname === "/api/admin/roles") {
        return jsonResponse({ roles: [ROLE] });
      }
      if (parsed.pathname === "/api/admin/mcp-tools") {
        return jsonResponse({ tools: [], capabilities: [], mappingVersion: "v1", supportedToolModes: [] });
      }
      if (parsed.pathname === "/api/admin/policy-runtime") {
        return jsonResponse({
          policyVersion: "p",
          degradedGlobal: false,
          degradedAgents: [],
          issues: [],
          healthy: true,
          accessConfigDigest: "a",
          sourceMapVersion: "b"
        });
      }
      if (parsed.pathname === "/api/project") {
        return jsonResponse({
          root: "/tmp/project-lucy",
          ktxAvailable: true,
          connections: [],
          mcpEndpoint: { url: "https://lucy.example.com/mcp", status: "configured", source: "env", configured: true, diagnostics: [] }
        });
      }
      if (parsed.pathname === "/api/admin/agents/statistics") {
        return jsonResponse({
          version: "v1",
          range: parsed.searchParams.get("range") ?? "30d",
          agents: [],
          summary: {
            agentCount: 0,
            enabledAgentCount: 0,
            configuredTokenCount: 0,
            activeTokenCountLast7d: 0,
            callsLast7d: 0,
            deniedLast7d: 0,
            metricsState: "ok",
            usageCallsLast7d: 0,
            usageActiveAgentCountLast7d: 0,
            windowStart: "2026-01-01T00:00:00.000Z",
            windowEnd: "2026-01-08T00:00:00.000Z"
          },
          meta: {
            statisticsAsOf: "2026-01-08T00:00:00.000Z",
            generatedAt: "2026-01-08T00:00:00.000Z",
            snapshotVersion: "snap",
            configVersion: "v1"
          }
        });
      }
      if (parsed.pathname === "/api/admin/agents") {
        const meta = { snapshotVersion: "snap", runtimeConsistency: "matched" as const };
        if (parsed.searchParams.get("view") === "roster") {
          return jsonResponse({ agents: [], version: "v1", meta: { ...meta, projection: "summary", projectionVersion: 1, generatedAt: "2026-01-08T00:00:00Z", permissionsState: "ok" } });
        }
        if (init?.method === "POST") {
          return jsonResponse({ diff: "", proposedYaml: "", effectivePermissions: undefined });
        }
        return jsonResponse({
          agents: [],
          page: { page: 1, pageSize: 50, total: 0 },
          version: "v1",
          meta: { ...meta, permissionsState: "ok" },
          summary: {
            agentCount: 0,
            enabledAgentCount: 0,
            configuredTokenCount: 0,
            activeTokenCountLast7d: 0,
            callsLast7d: 0,
            deniedLast7d: 0,
            metricsState: "ok",
            usageCallsLast7d: 0,
            usageActiveAgentCountLast7d: 0,
            windowStart: "2026-01-01T00:00:00.000Z",
            windowEnd: "2026-01-08T00:00:00.000Z"
          }
        });
      }
      return jsonResponse({ error: { code: "NOT_FOUND", message: url } }, 404);
    })
  );
}

describe("REQ-0378 S5 E65 — 角色选择预览未选提示", () => {
  it("E65 — 新建 Agent 未选角色时在角色选择预览区提示尚未选择", async () => {
    stubAgentsPage();
    renderWithQuery(
      <Routes>
        <Route path="/admin/agents" element={<AgentList />} />
        <Route path="/admin/roles" element={<div>roles</div>} />
        <Route path="/admin/roles/new" element={<div>roles new</div>} />
      </Routes>,
      "/admin/agents?new=1"
    );

    const modal = await screen.findByTestId("new-agent-modal");
    const hint = await screen.findByTestId("agent-role-selection-hint");
    expect(hint).toBeVisible();
    expect(modal).toHaveTextContent(/尚未选择/);
  });
});

// ─── E86 /admin/mcp-playground 空工具清单 ───────────────────────────────────

function stubPlaygroundEmptyTools(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const parsed = new URL(url, "http://localhost");
      if (parsed.pathname === "/api/admin/agents/demo_config/effective-permissions") {
        return jsonResponse({
          roleIds: ["lucy_config"],
          snapshotHash: "hash",
          tools: [],
          connections: [],
          sources: [],
          legacyAllow: false
        });
      }
      if (parsed.pathname === "/api/admin/agents") {
        return jsonResponse({
          agents: [
            { id: "demo_config", name: "演示配置运维", enabled: true, role: "lucy_config", roles: ["lucy_config"] }
          ]
        });
      }
      if (parsed.pathname === "/api/admin/mcp-tools") {
        return jsonResponse({
          tools: [
            {
              name: "data_query_run",
              description: "受控语义查询",
              globalDenied: false,
              canonicalName: "data_query_run",
              capabilityId: "cap.data.query.run",
              domain: "data",
              legacyAliases: ["lucy_query"]
            },
            {
              name: "lucy_query",
              description: "受控语义查询（旧名）",
              globalDenied: false,
              canonicalName: "data_query_run",
              capabilityId: "cap.data.query.run",
              domain: "data",
              legacyAliases: ["lucy_query"]
            }
          ],
          capabilities: [
            {
              capabilityId: "cap.data.query.run",
              canonicalName: "data_query_run",
              title: "受控语义查询",
              domain: "data",
              toolClass: "DataPlane",
              legacyAliases: ["lucy_query"],
              allKnownNames: ["data_query_run", "lucy_query"]
            }
          ],
          mappingVersion: "2027-01-01.v1",
          supportedToolModes: ["capability", "request", "record"]
        });
      }
      if (parsed.pathname === "/api/admin/mcp-runtime/status") {
        return jsonResponse({
          endpoint: { upstreamHost: "127.0.0.1", upstreamPort: 7878 },
          config: {
            projectRoot: "/tmp/project-lucy",
            ktxYamlDigest: "a".repeat(64),
            connectionIds: [],
            updatedAt: "2027-01-01T00:00:00.000Z"
          },
          catalog: { connectionIds: [], lastByConnection: {} },
          policy: {
            policyVersion: "b".repeat(64),
            degradedGlobal: false,
            degradedAgents: [],
            accessConfigDigest: "c".repeat(64),
            sourceMapVersion: "d".repeat(64),
            healthy: true
          },
          execution: {
            status: "ok",
            lastCheckedAt: "2027-01-01T00:00:00.000Z",
            missingConnections: [],
            unknownConnections: [],
            loadedConnectionIds: []
          }
        });
      }
      return jsonResponse({ error: { code: "NOT_FOUND", message: url } }, 404);
    })
  );
}

describe("REQ-0378 S5 E86 — 调试台空工具清单说明", () => {
  it("E86 — 当前身份工具清单为空时说明当前身份和可恢复路径", async () => {
    stubPlaygroundEmptyTools();
    renderWithQuery(
      <McpPlayground />,
      "/admin/mcp-playground?agentId=demo_config&tool=lucy_query&mode=dry-run"
    );

    const page = await screen.findByTestId("mcp-playground-page");
    const notice = await screen.findByTestId("mcp-playground-empty-tools");
    expect(notice).toBeVisible();
    expect(notice).toHaveTextContent(/demo_config/);
    expect(notice).toHaveTextContent(/lucy_config/);
    expect(notice).toHaveTextContent(/当前配置中没有列出工具，本次会话未核验。/);
    expect(notice).not.toHaveTextContent(/无法预览/);
    expect(page.textContent ?? "").toMatch(/未授权|没有|尚无|暂无|未配置|未授予|无可|为空|未获|无已/);
    expect(screen.getByTestId("mcp-playground-role-link")).toBeVisible();
    const recover = screen.getByTestId("mcp-playground-empty-tools-link");
    expect(recover).toHaveAttribute("href", "/admin/roles/lucy_config?tab=tools");
  });
});
