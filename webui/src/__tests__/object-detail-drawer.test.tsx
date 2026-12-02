// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ObjectDetailDrawer } from "../components/ObjectDetailDrawer";
import type { AuditLogEntry, SourceSummary } from "../lib/types";
import {adminAgentDrawerQueryOptions} from "../lib/displayQueryOptions";

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <ObjectDetailDrawer />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderAtWithLocation(path: string) {
  function Probe() {
    const location = useLocation();
    return <div data-testid="probe-location" data-search={location.search} data-pathname={location.pathname} />;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <ObjectDetailDrawer />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const tableFixture: SourceSummary = {
  conn: "mysql-aliyun",
  schema: "dataforai",
  table: "superstore_orders",
  qualifiedName: "dataforai.superstore_orders",
  filePath: "semantic-layer/mysql-aliyun/_schema/dataforai.yaml",
  columnCount: 8,
  columnNames: ["order_key", "row_id"],
  hasTableDesc: true,
  hasGrain: true,
  measureCount: 1,
  joinCount: 0,
  wikiRefCount: 1,
  completion: "done",
  mtime: "2026-07-30T00:00:00.000Z",
  enabled: true,
  authorizedAgentCount: 1,
  semanticUpdatedAt: "2026-07-30T00:00:00.000Z",
  semanticUpdatedAtSource: "manifest"
};

const roleFixture = {
  id: "demo_readonly",
  description: "Demo Superstore readonly agent",
  source: "yaml",
  tools: ["lucy_catalog", "lucy_query"],
  connections: ["demo-mysql"],
  sourceNames: ["dataforai.superstore_orders"],
  sourceCount: 1,
  invalid: true,
  warnings: ["role_resolution_failed:demo_readonly"],
  usageCount: 1,
  users: [{ id: "demo_agent", name: "Demo Agent", enabled: true, tokenCount: 1 }],
  configUpdatedAt: "2026-09-26T15:04:29.430Z",
  role: {
    description: "Demo Superstore readonly agent",
    allow: {
      connections: ["demo-mysql"],
      tools: ["lucy_catalog", "lucy_query"]
    }
  },
  effectivePermissions: {
    sources: [
      {
        connectionId: "demo-mysql",
        schema: "dataforai",
        sourceName: "superstore_orders",
        table: "dataforai.superstore_orders"
      }
    ]
  }
};

let drawerStats: Record<string, unknown> | undefined;

function stubDrawerFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/sources") {
      return new Response(JSON.stringify({ ok: true, data: { tables: [tableFixture] } }));
    }
    if (url === "/api/admin/agents/zhangsan?range=7d") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            version: "v1",
            agent: {
                id: "zhangsan",
                name: "张三",
                enabled: true,
                role: "analyst",
                tokens: [],
                createdAt: "2026-01-01T00:00:00.000Z",
                configUpdatedAt: "2026-06-15T00:00:00.000Z",
                stats: drawerStats ?? { callsLast7d: 1, deniedLast7d: 0, topTables: [] }
              }
          }
        })
      );
    }
    if (url === "/api/admin/roles/demo_readonly") {
      return new Response(JSON.stringify({ ok: true, data: roleFixture }));
    }
    if (url.startsWith("/api/eval/runs/")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            id: 42,
            domain: "superstore",
            status: "succeeded",
            startedAt: "2026-07-30T00:00:00.000Z",
            finishedAt: "2026-07-30T00:01:00.000Z",
            triggeredBy: "ops",
            trigger: "manual",
            ktxMcpUrl: "http://localhost:7878/mcp",
            caseSelection: { mode: "all" },
            totalCases: 10,
            passCount: 9,
            failCount: 1,
            results: [
              { caseId: "case_a", status: "PASS" },
              { caseId: "case_b", status: "FAIL", failedAssertions: ["missing column"] }
            ]
          }
        })
      );
    }
    if (url.startsWith("/api/admin/audit")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            total: 1,
            entries: [
              {
                id: 7,
                ts: "2026-07-30T00:00:00.000Z",
                userId: "zhangsan",
                tool: "sl_query",
                tables: ["superstore_orders"],
                outcome: "ok",
                durationMs: 12,
                requestId: "req-7"
              }
            ]
          }
        })
      );
    }
    return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  drawerStats = undefined;
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 读取抽屉里某个标签对应的值。DetailRow 的结构是 label span + value span。 */
function drawerValue(body: HTMLElement, label: string): string {
  const labelNode = [...body.querySelectorAll("span")].find(
    (span) => span.textContent?.replace(/\s+/g, " ").trim() === label
  );
  expect(labelNode, `drawer row "${label}" should exist`).toBeTruthy();
  return labelNode?.nextElementSibling?.textContent?.trim() ?? "";
}

describe("ObjectDetailDrawer", () => {
  it("does not retain a cached Agent after a verified AGENT_NOT_FOUND response",async()=>{
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    client.setQueryData(adminAgentDrawerQueryOptions("zhangsan").queryKey,{version:"v1",agent:{id:"zhangsan",name:"已删除的旧数据",enabled:true,tokens:[]}});
    vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({ok:false,error:{code:"AGENT_NOT_FOUND",message:"未找到该 Agent"}}),{status:404})));
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/admin/agents?object=agent&agentId=zhangsan"]}><ObjectDetailDrawer/></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByTestId("object-detail-agent-not-found")).toBeInTheDocument();expect(screen.queryByTestId("object-detail-agent-body")).not.toBeInTheDocument();
  });
  it("detects a summary injected into the detail cache instead of treating it as a complete Agent", async () => {
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    client.setQueryData(adminAgentDrawerQueryOptions("zhangsan").queryKey,{version:"v1",agent:{id:"zhangsan",name:"摘要",enabled:true,credentialSummary:{configured:1,available:1}}});
    vi.stubGlobal("fetch",vi.fn(()=>new Promise(()=>{})));
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/admin/agents?object=agent&agentId=zhangsan"]}><ObjectDetailDrawer/></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByTestId("object-detail-agent-error")).toHaveTextContent("Agent 详情数据不完整");
    expect(screen.queryByTestId("object-detail-agent-body")).not.toBeInTheDocument();
  });
  it("opens a table drawer with translation defense for code-like identifiers", async () => {
    stubDrawerFetch();
    renderAt("/?object=table&conn=mysql-aliyun&schema=dataforai&table=superstore_orders");

    expect(await screen.findByTestId("object-detail-title")).toHaveTextContent("superstore_orders");
    expect(await screen.findByTestId("object-detail-table-body")).toBeInTheDocument();
    // Connection / Schema / Table labels all wrapped with notranslate
    const connCells = screen.getAllByText("mysql-aliyun");
    for (const cell of connCells) {
      expect(cell).toHaveAttribute("translate", "no");
      expect(cell.className).toContain("notranslate");
    }
  });

  it("renders a Connection / Schema / Table / Field count summary for the matched table", async () => {
    stubDrawerFetch();
    renderAt("/?object=table&conn=mysql-aliyun&schema=dataforai&table=superstore_orders");

    const body = await screen.findByTestId("object-detail-table-body");
    expect(body).toHaveTextContent("dataforai");
    expect(body).toHaveTextContent("8");
    expect(body).toHaveTextContent("1 个");
  });

  it("shows a safe error state when the table is not found", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, data: { tables: [] } }))
    );
    vi.stubGlobal("fetch", fetchMock);

    renderAt("/?object=table&conn=mysql-aliyun&schema=missing&table=nope");

    const error = await screen.findByTestId("object-detail-table-not-found");
    expect(error).toHaveTextContent("未找到该表");
    expect(error).toHaveTextContent("nope");
  });

  it("renders an agent drawer with the role / token summary", async () => {
    const requests=stubDrawerFetch();
    renderAt("/?object=agent&agentId=zhangsan");

    const body = await screen.findByTestId("object-detail-agent-body");
    expect(body).toHaveTextContent("张三");
    expect(body).toHaveTextContent("analyst");
    expect(body).toHaveTextContent("启用");
    expect(requests.mock.calls.map(([url])=>String(url))).toEqual(["/api/admin/agents/zhangsan?range=7d"]);
  });

  it.each([403,503,404])("keeps an Agent detail failure recoverable (%s)", async status => {
    vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({ok:false,error:{code:status===404?"AGENT_NOT_FOUND":status===403?"FORBIDDEN":"BACKEND_FAILURE",message:"详情暂时无法读取"}}),{status})));
    renderAt("/admin/agents?object=agent&agentId=zhangsan");
    const error=await screen.findByTestId(status===404?"object-detail-agent-not-found":"object-detail-agent-error");
    expect(error).toBeInTheDocument(); expect(screen.getByTestId("object-detail-close")).toBeInTheDocument();
    if(status!==404) expect(screen.getByRole("button",{name:"重试"})).toBeInTheDocument();
  });

  it("cancels an opened Agent request on close and rejects malformed success data", async () => {
    let signal:AbortSignal|undefined;
    vi.stubGlobal("fetch",vi.fn((_url,init)=>{signal=init?.signal;return new Promise(()=>{});}));
    const view=renderAtWithLocation("/admin/agents?object=agent&agentId=zhangsan");
    await waitFor(()=>expect(signal).toBeTruthy());
    fireEvent.click(screen.getByTestId("object-detail-close"));
    await waitFor(()=>expect(signal?.aborted).toBe(true)); view.unmount();
    vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({ok:true,data:{version:"v1",agent:{id:"someone-else",tokens:[]}}}))));
    renderAt("/admin/agents?object=agent&agentId=zhangsan");
    expect(await screen.findByTestId("object-detail-agent-error")).toHaveTextContent("Agent 详情数据不完整");
  });

  it("renders a role drawer from the unwrapped Role detail API payload", async () => {
    stubDrawerFetch();
    renderAt("/?object=role&roleId=demo_readonly");

    const body = await screen.findByTestId("object-detail-role-body");
    expect(body).toHaveTextContent("demo_readonly");
    expect(body).toHaveTextContent("demo-mysql");
    expect(body).toHaveTextContent("2 个 (lucy_catalog, lucy_query)");
    expect(body).toHaveTextContent("1 个 source");
    expect(body).toHaveTextContent("1 个 Agent 引用 (Demo Agent)");
    expect(body).toHaveTextContent("角色 demo_readonly 没有对应到已发布的数据表");
    expect(body).not.toHaveTextContent("role_resolution_failed");
  });

  it("shows a recoverable role drawer error for a malformed success payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              id: "demo_readonly",
              description: "Malformed role payload"
            }
          })
        )
      )
    );

    renderAt("/?object=role&roleId=demo_readonly");

    const error = await screen.findByTestId("object-detail-role-invalid");
    expect(error).toHaveTextContent("角色详情数据不完整");
    expect(screen.getByTestId("object-detail-close")).toBeInTheDocument();
  });

  it("renders agent created date and config updated time when provided", async () => {
    stubDrawerFetch();
    renderAt("/?object=agent&agentId=zhangsan");

    const body = await screen.findByTestId("object-detail-agent-body");
    // Both dates are present; just assert the year as locale formatting varies
    expect(body).toHaveTextContent("2026");
  });

  it("renders audit log link in agent body pointing to the agent's audit page", async () => {
    stubDrawerFetch();
    renderAt("/?object=agent&agentId=zhangsan");

    const link = await screen.findByTestId("object-detail-agent-audit-link");
    expect(link).toHaveAttribute("href", "/admin/audit?user=zhangsan");
  });

  it("SC-10 指标可用时抽屉展示协议请求量与两个时间，业务调用量读 usageCallsLast7d", async () => {
    drawerStats = {
      callsLast7d: 99,
      usageCallsLast7d: 4,
      protocolCallsLast7d: 3,
      deniedLast7d: 2,
      metricsState: "ok",
      lastSeen: "2026-10-26T00:00:00.000Z",
      lastBusinessSeen: "2026-10-25T00:00:00.000Z",
      topTables: []
    };
    stubDrawerFetch();
    renderAt("/?object=agent&agentId=zhangsan");

    const body = await screen.findByTestId("object-detail-agent-body");
    // 业务调用量读 usageCallsLast7d，不读 callsLast7d。
    expect(drawerValue(body, "近 7 天业务调用量")).toBe("4");
    expect(drawerValue(body, "近 7 天协议请求量")).toBe("3");
    expect(drawerValue(body, "近 7 天拒绝")).toBe("2");
    expect(drawerValue(body, "最近业务使用")).toBe(
      new Date("2026-10-25T00:00:00.000Z").toLocaleString("zh-CN")
    );
    expect(drawerValue(body, "最近 MCP 访问")).toBe(
      new Date("2026-10-26T00:00:00.000Z").toLocaleString("zh-CN")
    );
  });

  it("SC-10 指标可用但时间为空时写「未使用」和「未访问」", async () => {
    drawerStats = {
      callsLast7d: 0,
      usageCallsLast7d: 0,
      protocolCallsLast7d: 0,
      deniedLast7d: 0,
      metricsState: "ok",
      topTables: []
    };
    stubDrawerFetch();
    renderAt("/?object=agent&agentId=zhangsan");

    const body = await screen.findByTestId("object-detail-agent-body");
    expect(drawerValue(body, "最近业务使用")).toBe("未使用");
    expect(drawerValue(body, "最近 MCP 访问")).toBe("未访问");
    // 协议量是 0 时写 0，不写「—」。
    expect(drawerValue(body, "近 7 天协议请求量")).toBe("0");
  });

  it("SC-10 指标可用且协议量为 null 或缺失时写「—」，不写成 0", async () => {
    drawerStats = {
      callsLast7d: 99,
      usageCallsLast7d: 4,
      protocolCallsLast7d: null,
      deniedLast7d: 0,
      metricsState: "ok",
      lastSeen: "2026-10-26T00:00:00.000Z",
      lastBusinessSeen: "2026-10-25T00:00:00.000Z",
      topTables: []
    };
    stubDrawerFetch();
    renderAt("/?object=agent&agentId=zhangsan");

    const nullBody = await screen.findByTestId("object-detail-agent-body");
    expect(drawerValue(nullBody, "近 7 天业务调用量")).toBe("4");
    expect(drawerValue(nullBody, "近 7 天协议请求量")).toBe("—");

    cleanup();
    drawerStats = {
      callsLast7d: 99,
      usageCallsLast7d: 4,
      deniedLast7d: 0,
      metricsState: "ok",
      lastSeen: "2026-10-26T00:00:00.000Z",
      lastBusinessSeen: "2026-10-25T00:00:00.000Z",
      topTables: []
    };
    stubDrawerFetch();
    renderAt("/?object=agent&agentId=zhangsan");

    const missingBody = await screen.findByTestId("object-detail-agent-body");
    expect(drawerValue(missingBody, "近 7 天协议请求量")).toBe("—");
  });

  it("SC-10 指标不可用时五个值都是「—」，正文不出现「未使用」或「未访问」", async () => {
    drawerStats = {
      callsLast7d: null,
      usageCallsLast7d: 0,
      protocolCallsLast7d: null,
      deniedLast7d: null,
      metricsState: "unavailable",
      lastSeen: null,
      lastBusinessSeen: null,
      topTables: []
    };
    stubDrawerFetch();
    renderAt("/?object=agent&agentId=zhangsan");

    const body = await screen.findByTestId("object-detail-agent-body");
    expect(drawerValue(body, "近 7 天业务调用量")).toBe("—");
    expect(drawerValue(body, "近 7 天拒绝")).toBe("—");
    expect(drawerValue(body, "近 7 天协议请求量")).toBe("—");
    expect(drawerValue(body, "最近业务使用")).toBe("—");
    expect(drawerValue(body, "最近 MCP 访问")).toBe("—");
    expect(body.textContent).not.toContain("未使用");
    expect(body.textContent).not.toContain("未访问");
  });

  it("renders a run drawer with the recent failed case list", async () => {
    stubDrawerFetch();
    renderAt("/?object=evalRun&runId=42");

    const body = await screen.findByTestId("object-detail-run-body");
    expect(body).toHaveTextContent("superstore");
    expect(body).toHaveTextContent("9/10");
    expect(body).toHaveTextContent("case_b");
  });

  it("renders an audit event drawer with the tool and tables summary", async () => {
    stubDrawerFetch();
    renderAt("/?object=auditEvent&eventId=7");

    const body = await screen.findByTestId("object-detail-audit-body");
    expect(body).toHaveTextContent("sl_query");
    expect(body).toHaveTextContent("superstore_orders");
  });

  it("close button strips the object query params and stays on the same pathname", async () => {
    stubDrawerFetch();
    renderAtWithLocation("/onboarding?object=table&conn=mysql-aliyun&schema=dataforai&table=superstore_orders");

    const close = await screen.findByTestId("object-detail-close");
    fireEvent.click(close);

    await waitFor(() => {
      const probe = screen.getByTestId("probe-location");
      expect(probe.getAttribute("data-pathname")).toBe("/onboarding");
      expect(probe.getAttribute("data-search")).toBe("");
    });
  });

  it("Esc key closes the drawer and clears the search params", async () => {
    stubDrawerFetch();
    renderAtWithLocation("/?object=table&conn=mysql-aliyun&schema=dataforai&table=superstore_orders");

    await screen.findByTestId("object-detail-drawer");
    fireEvent.keyDown(document.body, { key: "Escape", bubbles: true });

    await waitFor(() => {
      const probe = screen.getByTestId("probe-location");
      expect(probe.getAttribute("data-search")).toBe("");
    });
  });

  it("does not show close source debug text", async () => {
    stubDrawerFetch();
    renderAt("/?object=table&conn=mysql-aliyun&schema=dataforai&table=superstore_orders");
    await screen.findByTestId("object-detail-drawer");
    expect(screen.queryByText(/关闭方式/)).not.toBeInTheDocument();
  });

  it("has dialog role for accessibility (Radix provides)", async () => {
    stubDrawerFetch();
    renderAt("/?object=table&conn=mysql-aliyun&schema=dataforai&table=superstore_orders");
    await screen.findByTestId("object-detail-drawer");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("does not render the drawer when no object query is present", () => {
    renderAt("/onboarding");
    expect(screen.queryByTestId("object-detail-drawer")).not.toBeInTheDocument();
  });

  it("ignores malformed object kinds and shows a safe empty state", () => {
    renderAt("/?object=unknown&foo=bar");
    expect(screen.queryByTestId("object-detail-drawer")).not.toBeInTheDocument();
  });

  it("ignores partial table params and does not open the drawer", () => {
    renderAt("/?object=table&conn=mysql-aliyun&schema=dataforai");
    expect(screen.queryByTestId("object-detail-drawer")).not.toBeInTheDocument();
  });

  it("deep-link button points to the full page for the active target", async () => {
    stubDrawerFetch();
    renderAt("/?object=table&conn=mysql-aliyun&schema=dataforai&table=superstore_orders");

    const link = await screen.findByTestId("object-detail-deep-link");
    expect(link).toHaveAttribute(
      "href",
      "/catalog/mysql-aliyun/dataforai/superstore_orders"
    );
  });

  it("renders the audit event drawer from the initial location state without re-fetching", async () => {
    // M36 review follow-up: the Audit page passes the clicked row via
    // `location.state.initialAuditEntry`. The drawer must render that
    // payload directly so paginated / filtered audit pages do not flash
    // a "未找到" error while waiting for the next list page.
    stubDrawerFetch();
    const initialEntry: AuditLogEntry = {
      id: 99,
      ts: "2026-07-30T00:00:00.000Z",
      userId: "zhangsan",
      tool: "sl_query",
      tables: ["superstore_orders"],
      outcome: "ok",
      durationMs: 12,
      requestId: "req-99"
    };
    function statefulWrapper() {
      return render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter
            initialEntries={[
              { pathname: "/admin/audit", search: "?object=auditEvent&eventId=99", state: { initialAuditEntry: initialEntry } }
            ]}
          >
            <ObjectDetailDrawer />
          </MemoryRouter>
        </QueryClientProvider>
      );
    }
    statefulWrapper();

    const body = await screen.findByTestId("object-detail-audit-body");
    expect(body).toHaveTextContent("sl_query");
    expect(body).toHaveTextContent("superstore_orders");
  });
});

// REQ-0151 — 关键 GET 不再返回 skillAccess／wikiAccess；抽屉对缺省可选字段必须照常可用。
describe("REQ-0151 drawer tolerance for absent context-access fields", () => {
  it("renders a role drawer when skillAccess/wikiAccess are absent", async () => {
    stubDrawerFetch();
    renderAt("/?object=role&roleId=demo_readonly");
    const body = await screen.findByTestId("object-detail-role-body");
    expect(body).toHaveTextContent("demo_readonly");
    expect(body).not.toHaveTextContent("上下文可见范围");
    expect(screen.queryByTestId("object-detail-role-invalid")).not.toBeInTheDocument();
  });
});
