// @vitest-environment jsdom
import { loadAggregatedCss } from "./css";
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { GovernanceOverview } from "../pages/admin/GovernanceOverview";

function renderPage(initial = "/admin/usage") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initial]}>
        <GovernanceOverview />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
}

function stubFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const hours = Number(new URL(url, "http://localhost").searchParams.get("hours") ?? "168");
    if (url.includes("/api/admin/governance/overview")) {
      return new Response(JSON.stringify({
        ok: true,
        data: {
          windowHours: hours,
          localAdminNotice: "local-admin mode",
          usageOverview: {
            agentCount: 2,
            activeAgentCount: 1,
            agentActiveRate: 50,
            configuredTokenCount: 2,
            activeTokenCount: 1,
            tokenActiveRate: 50,
            configuredTableCount: 4,
            activeTableCount: hours === 24 ? 1 : 2,
            hasOpenEndedTableScope: false,
            calls: hours === 24 ? 1 : 3,
            p95LatencyMs: hours === 24 ? 40 : 120,
            avgLatencyMs: hours === 24 ? 40 : 70
          },
          popularTables: [{
            table: "mysql.dataforai.kx_fact_financial_amount",
            calls: hours === 24 ? 1 : 2,
            lastSeen: "2026-08-03T01:00:00.000Z"
          }],
          tableStatsSource: "access_log_sources",
          cards: {
            calls: hours === 24 ? 1 : 3,
            deniedRate: 33.3
          },
          realQuestions: { metricId: "real-questions", state: "ok", value: 4 },
          unreportedQuerySessions: { metricId: "unreported-query-sessions", state: "ok", value: 1 },
          connectOnlySessions: { metricId: "connect-only-sessions", state: "ok", value: 2 },
          browseWithoutAskSessions: { metricId: "browse-without-ask-sessions", state: "ok", value: 3 },
          unassignedQueryCalls: { metricId: "unassigned-query-calls", state: "ok", value: 0 },
          unlinkedQueryCalls: { metricId: "unlinked-query-calls", state: "ok", value: 0 },
          queriesPerQuestion: { metricId: "queries-per-question", state: "ok", value: 2 },
          questionActiveAgents: { metricId: "question-active-agents", state: "ok", value: 2 },
          skippedBadTimestamp: 0,
          dailyQuestions: [
            { date: "2026-10-29", partialDay: true, realQuestions: 1, unreportedQuerySessions: 0, connectOnlySessions: 1, browseWithoutAskSessions: 0 },
            { date: "2026-10-30", partialDay: false, realQuestions: 3, unreportedQuerySessions: 1, connectOnlySessions: 1, browseWithoutAskSessions: 3 }
          ]
        }
      }));
    }
    if (url.includes("/api/admin/governance/agents")) {
      return new Response(JSON.stringify({
        ok: true,
        data: {
          agents: [{
            id: "agent-a",
            name: "Agent A",
            enabled: true,
            roleId: "finance_readonly",
            calls: hours === 24 ? 1 : 3,
            avgLatencyMs: hours === 24 ? 40 : 70,
            lastSeen: "2026-08-03T01:00:00.000Z",
            activeTokenCount: 1,
            configuredTokenCount: 2,
            auditHref: "/admin/audit?user=agent-a",
            agentHref: "/admin/agents/agent-a"
          }]
        }
      }));
    }
    if (url.includes("/api/admin/governance/tokens")) {
      return new Response(JSON.stringify({
        ok: true,
        data: {
          tokens: [
            {
              agentId: "agent-a",
              label: "quiet-token",
              tokenHashPrefix: "quietprefix12",
              lastUsed: "2026-08-04T01:00:00.000Z",
              calls: hours === 24 ? 0 : 1,
              activeInWindow: hours !== 24,
              configured: true,
              auditHref: "/admin/audit?user=agent-a"
            },
            {
              agentId: "agent-a",
              label: "active-token",
              tokenHashPrefix: "abc123def456",
              lastUsed: "2026-08-03T01:00:00.000Z",
              calls: hours === 24 ? 1 : 5,
              activeInWindow: true,
              configured: true,
              auditHref: "/admin/audit?user=agent-a"
            }
          ]
        }
      }));
    }
    if (url.includes("/api/admin/ui-usage/overview")) {
      return new Response(JSON.stringify({
        ok: true,
        data: {
          windowHours: hours,
          pageViews: hours === 24 ? 2 : 5,
          visitorCount: 1,
          activeMenuCount: 1,
          unmappedViews: 1,
          groups: [
            { id: "semantic-modeling", label: "业务上下文", visits: hours === 24 ? 2 : 4 },
            { id: "evaluation", label: "质量评测", visits: 0 }
          ],
          menus: [
            { id: "semantic-catalog", label: "语义资产", visits: hours === 24 ? 2 : 4 },
            { id: "eval-monitor", label: "趋势监控", visits: 0 }
          ],
          pages: [
            { id: "table-editor", label: "表语义编辑", visits: hours === 24 ? 2 : 4 },
            { id: "eval-monitor", label: "趋势监控", visits: 0 }
          ],
          pageViewSeries: {
            bucket: hours === 24 ? "hour" : "day",
            since: hours === 24 ? "2026-10-11T12:30:00.000Z" : "2026-10-05T12:30:00.000Z",
            until: "2026-10-12T12:30:00.000Z",
            points: Array.from({ length: hours === 24 ? 24 : 7 }, (_, index) => ({
              start: "2026-10-05T12:30:00.000Z",
              end: "2026-10-06T12:30:00.000Z",
              pageViews: index === 0 ? (hours === 24 ? 2 : 5) : 0
            }))
          }
        }
      }));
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
});

describe("GovernanceOverview", () => {
  it("renders usage-first overview with windowed KPI titles and call rankings", async () => {
    stubFetch();
    renderPage();

    expect(await screen.findByRole("heading", { name: "使用概况" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "治理概览" })).not.toBeInTheDocument();
    expect(await screen.findByText("Agent A")).toBeInTheDocument();

    expect(screen.getByTestId("governance-usage-overview")).toHaveClass("pl-page-stack");
    expect(screen.getByText(/活跃率与调用排行/)).toBeInTheDocument();
    expect(screen.getByTestId("governance-usage-metrics")).toHaveClass("pl-usage-metric-groups");
    expect(screen.queryByRole("navigation", { name: "面包屑" })).not.toBeInTheDocument();

    expect(screen.getByTestId("governance-usage-metrics-secondary")).toHaveClass("pl-metric-grid", "pl-metric-grid--three");
    expect(screen.getByTestId("governance-usage-metrics-secondary").querySelectorAll(":scope > .pl-metric-card")).toHaveLength(3);
    expect(screen.queryByTestId("governance-usage-metrics-primary")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("运行体征")).not.toBeInTheDocument();
    expect(screen.queryByText("多数请求耗时")).not.toBeInTheDocument();
    expect(screen.queryByText(/ACL 拒绝次数/)).not.toBeInTheDocument();
    expect(screen.queryByText("近 7 天调用量")).not.toBeInTheDocument();
    expect(screen.queryByText("近 24 小时调用量")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-calls")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-acl-denied")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-p95-latency")).not.toBeInTheDocument();
    expect(screen.getByTestId("metric-real-questions")).toHaveTextContent("4");
    expect(screen.getByTestId("metric-unreported-query-sessions")).toHaveTextContent("1");
    expect(screen.getByTestId("metric-connect-only-sessions")).toHaveTextContent("2");
    expect(screen.getByTestId("metric-browse-without-ask-sessions")).toHaveTextContent("3");
    expect(screen.getByTestId("daily-question-table")).toBeInTheDocument();
    expect(screen.getByTestId("daily-question-2026-10-29")).toHaveTextContent("未覆盖全天");
    expect(screen.queryByText("近 7 天调用量")).not.toBeInTheDocument();
    expect(screen.getByTestId("usage-call-monitor-link")).toHaveAttribute("href", "/ops/calls?range=24h");
    expect(screen.queryByTestId("usage-sparkline-page-views")).not.toBeInTheDocument();
    expect(screen.getByText(/调用是否报错、被拒绝或变慢，到调用监控查看/)).toBeInTheDocument();
    expect(screen.queryByText(/调用监控的窗口是近 1 小时或近 24 小时/)).not.toBeInTheDocument();
    expect(screen.getByTestId("governance-usage-rank-grid")).toHaveClass("pl-usage-rank-grid");
    expect(screen.queryByTestId("governance-interface-rank-grid")).not.toBeInTheDocument();
    const usageCss = loadAggregatedCss();
    expect(usageCss).toMatch(/\.pl-usage-rank-grid \{[^}]*items-start/);
    expect(usageCss).toMatch(/\.pl-usage-rank-bar \{[^}]*bg-fg-muted\/40/);
    expect(usageCss).toMatch(/\.pl-usage-rank-track \{[^}]*bg-bg-muted/);
    expect(usageCss).not.toMatch(/\.pl-usage-rank-bar \{[^}]*bg-brand/);
    expect(usageCss).not.toMatch(/\.pl-usage-rank-track \{[^}]*bg-brand/);
    expect(screen.getByTestId("governance-agent-usage")).toHaveClass("pl-panel");
    expect(screen.getByTestId("governance-token-usage")).toHaveClass("pl-panel");
    expect(screen.getByTestId("governance-popular-tables")).toHaveClass("pl-panel");

    expect(screen.getByTestId("metric-agent-asset")).toHaveTextContent("Agent");
    expect(screen.getByTestId("metric-token-asset")).toHaveTextContent("Token");
    expect(screen.getByTestId("metric-table-asset")).toHaveTextContent("授权表");
    expect(within(screen.getByTestId("metric-agent-asset")).getByText("1")).toBeInTheDocument();
    expect(within(screen.getByTestId("metric-agent-asset")).getByText(/50%/)).toBeInTheDocument();

    const metricOrder = Array.from(
      screen.getByTestId("governance-usage-metrics").querySelectorAll(":scope .pl-metric-card")
    ).map((card) => card.getAttribute("data-testid"));
    expect(metricOrder).toEqual([
      "metric-agent-asset",
      "metric-token-asset",
      "metric-table-asset"
    ]);

    expect(within(screen.getByTestId("metric-token-asset")).getByText("Token")).toBeInTheDocument();
    // 主术语是「Token 凭据」；「Token 凭证」是发版前 WebUI 三层检查 Spec §5 的禁止词。
    expect(screen.getByTestId("metric-token-asset")).toHaveTextContent("Token 凭据与活跃");
    expect(screen.getByTestId("metric-token-asset")).not.toHaveTextContent("Token 凭证");
    expect(
      screen.getByRole("button", { name: "Token 凭据与活跃 说明" })
    ).toBeInTheDocument();
    expect(screen.getByTestId("metric-help-agent-asset")).toBeInTheDocument();
    expect(screen.getByTestId("metric-agent-asset")).toHaveClass("pl-metric-card--with-help");
    // Compound card has subValue in <small>
    expect(screen.getByTestId("metric-agent-asset").querySelectorAll(":scope > small")).toHaveLength(1);

    expect(screen.queryByTestId("metric-agent-active-rate")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-token-active-rate")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-avg-latency")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("governance-usage-metrics")).queryByText("平均响应时长")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("metric-agent-asset")).queryByText(/有调用/)).not.toBeInTheDocument();
    expect(within(screen.getByTestId("governance-usage-metrics")).queryByText("配置表")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("governance-usage-metrics")).queryByText("响应上限")).not.toBeInTheDocument();

    expect(screen.getByRole("heading", { name: /Agent 调用排行 · 近 7 天/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Token 调用排行 · 近 7 天/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /表调用排行 · 近 7 天/ })).toBeInTheDocument();
    expect(screen.getByTestId("governance-token-usage")).toHaveTextContent("仅含当前配置 Token；百分比按本排行合计");
    expect(screen.getByText("active-token")).toBeInTheDocument();
    expect(screen.getByText("quiet-token")).toBeInTheDocument();
    expect(screen.getByText("mysql.dataforai.kx_fact_financial_amount")).toBeInTheDocument();

    const tokenRank = screen.getByTestId("governance-token-rank");
    const tokenLabels = within(tokenRank).getAllByRole("link").map((node) => node.textContent);
    expect(tokenLabels[0]).toBe("active-token");
    expect(tokenLabels[1]).toBe("quiet-token");

    for (const testId of [
      "governance-agent-rank",
      "governance-token-rank",
      "governance-table-rank"
    ] as const) {
      expect(screen.getByTestId(testId)).toHaveClass("pl-usage-rank-list");
      expect(screen.getByTestId(`${testId}-body`)).toHaveClass("pl-usage-rank-body");
    }
    expect(screen.queryByTestId("governance-agent-table")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "查看日志" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "管理角色" })).not.toBeInTheDocument();

    const controls = screen.getByTestId("governance-stats-time-controls");
    expect(controls).toHaveClass("flex", "items-center", "gap-3");
    const statsTime = screen.getByTestId("governance-stats-time");
    expect(statsTime).toHaveTextContent(/^统计时间：/);
    expect(statsTime).toHaveAttribute("aria-hidden", "true");
    expect(within(controls).getByTestId("governance-stats-time").compareDocumentPosition(
      within(controls).getByRole("tablist", { name: "时间窗口" })
    )).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    const windowGroup = screen.getByRole("tablist", { name: "时间窗口" });
    expect(windowGroup).toHaveClass("pl-segmented-control");
    expect(windowGroup).toHaveClass("pl-segmented-control--cols-2");
    expect(screen.getByTestId("governance-window-7d")).toHaveClass("pl-segmented-control-item--active");
    expect(screen.getByTestId("governance-window-7d").className).not.toMatch(/pl-btn--primary/);

    const viewTabs = screen.getByTestId("governance-usage-view");
    expect(viewTabs).toHaveClass("pl-admin-tabbar");
    expect(viewTabs).not.toHaveClass("pl-segmented-control");
    expect(screen.getByTestId("governance-view-access")).toHaveClass("pl-admin-tab--active");
    expect(screen.getByTestId("governance-view-interface")).not.toHaveClass("pl-admin-tab--active");
    expect(screen.getByTestId("governance-view-access").className).not.toMatch(/pl-btn--primary/);
    expect(viewTabs.className).not.toMatch(/pl-admin-tab-panel/);

    expect(screen.queryByText("Role 边界")).not.toBeInTheDocument();
    expect(screen.queryByText("拒绝原因")).not.toBeInTheDocument();
    expect(screen.queryByText("Agent 风险排行")).not.toBeInTheDocument();
    expect(screen.queryByText("Token 巡检")).not.toBeInTheDocument();
    expect(screen.queryByText(/近窗口/)).not.toBeInTheDocument();
    expect(screen.queryByText(/不重复展示顶部 KPI/)).not.toBeInTheDocument();
    expect(screen.queryByText(/仅统计已结构化/)).not.toBeInTheDocument();
    expect(screen.queryByText(/select \*/i)).not.toBeInTheDocument();

    expect(screen.queryByTestId("governance-window-badge")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "访问日志" })).not.toBeInTheDocument();

    const bodyText = document.body.textContent ?? "";
    expect(bodyText).not.toMatch(/access_log/);
    expect(bodyText).not.toMatch(/AVG\(/);
    expect(bodyText).not.toMatch(/去重 prefix/);
  });

  it("switches window and refreshes usage queries, keeping window text in titles", async () => {
    const fetchMock = stubFetch();
    renderPage();

    await screen.findByText("Agent A");
    await waitFor(() => {
      expect(within(screen.getByTestId("metric-agent-asset")).getByText("1")).toBeInTheDocument();
      expect(within(screen.getByTestId("metric-table-asset")).getByText("2")).toBeInTheDocument();
    });
    expect(screen.getByTestId("usage-call-monitor-link")).toHaveAttribute("href", "/ops/calls?range=24h");

    fireEvent.click(screen.getByTestId("governance-window-24h"));

    await waitFor(() => {
      expect(within(screen.getByTestId("metric-table-asset")).getByText("1")).toBeInTheDocument();
    });
    expect(screen.getByTestId("usage-call-monitor-link")).toHaveAttribute("href", "/ops/calls?range=24h");
    expect(screen.getByRole("heading", { name: /Agent 调用排行 · 近 24 小时/ })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input);
      return url.includes("hours=24");
    })).toBe(true);
  });

  it("shows interface rankings including zero-visit menus and pages", async () => {
    const fetchMock = stubFetch();
    renderPage();

    fireEvent.click(await screen.findByTestId("governance-view-interface"));
    expect(await screen.findByRole("heading", { name: "菜单访问排行 · 近 7 天" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "页面访问排行 · 近 7 天" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "分组访问 · 近 7 天" })).toBeInTheDocument();
    expect(screen.getByTestId("metric-interface-page-views")).toHaveTextContent("5");
    expect(screen.getByTestId("usage-sparkline-page-views")).toHaveAttribute("aria-label", "近 7 天页面访问，近 7 天，按天");
    expect(screen.getByTestId("governance-view-interface")).toHaveClass("pl-admin-tab--active");
    expect(screen.getByTestId("governance-interface-rank-grid")).toHaveClass("pl-usage-rank-grid");
    expect(screen.getByTestId("governance-window-7d")).toHaveAttribute("aria-selected", "true");
    expect(within(screen.getByTestId("metric-interface-visitors")).queryByRole("img")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("metric-interface-active-menus")).queryByRole("img")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("governance-interface-rank-grid")).queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByText("趋势图")).not.toBeInTheDocument();
    expect(screen.getByTestId("governance-interface-unmapped")).toHaveTextContent("另有 1 次页面打开未能对应到已知页面");
    expect(within(screen.getByTestId("governance-interface-menu-rank")).getByText("趋势监控")).toBeInTheDocument();
    expect(within(screen.getByTestId("governance-interface-page-rank")).getByText("趋势监控")).toBeInTheDocument();
    expect(screen.getByText(/页面访问、访问账户与菜单使用/)).toBeInTheDocument();
    expect(screen.queryByTestId("governance-usage-rank-grid")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-real-questions")).not.toBeInTheDocument();
    expect(screen.queryByTestId("daily-question-table")).not.toBeInTheDocument();

    const callsBeforeWindow = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByTestId("governance-window-24h"));
    await waitFor(() => {
      expect(screen.getByTestId("metric-interface-page-views")).toHaveTextContent("2");
    });
    const laterUrls = fetchMock.mock.calls.slice(callsBeforeWindow).map(([input]) => String(input));
    expect(laterUrls.some((url) => url.includes("/api/admin/governance/"))).toBe(false);
    expect(laterUrls.some((url) => url.includes("/api/admin/ui-usage/overview"))).toBe(true);
    expect(screen.getByRole("heading", { name: "菜单访问排行 · 近 24 小时" })).toBeInTheDocument();
    expect(screen.getByTestId("usage-sparkline-page-views")).toHaveAttribute("aria-label", "近 24 小时页面访问，近 24 小时，按小时");
  });

  it("draws a flat line when the page-view window is empty", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      data: {
        windowHours: 168,
        pageViews: 0,
        visitorCount: 0,
        activeMenuCount: 0,
        unmappedViews: 0,
        groups: [],
        menus: [],
        pages: [],
        pageViewSeries: {
          bucket: "day",
          since: "2026-10-05T12:30:00.000Z",
          until: "2026-10-12T12:30:00.000Z",
          points: Array.from({ length: 7 }, () => ({
            start: "2026-10-05T12:30:00.000Z",
            end: "2026-10-06T12:30:00.000Z",
            pageViews: 0
          }))
        }
      }
    }))));
    renderPage("/admin/usage?view=interface");
    expect(await screen.findByTestId("metric-interface-page-views")).toHaveTextContent("0");
    expect(screen.getByTestId("usage-sparkline-page-views").querySelector("path")).toBeTruthy();
    expect(screen.queryByText("所选范围内无数据")).not.toBeInTheDocument();
  });

  it("hides the page-view line while interface usage is loading or failed", async () => {
    let resolveFetch: (value: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    })));
    renderPage("/admin/usage?view=interface");
    expect(await screen.findByTestId("governance-interface-loading")).toHaveTextContent("正在统计界面使用。");
    expect(screen.queryByTestId("usage-sparkline-page-views")).not.toBeInTheDocument();

    resolveFetch(new Response(JSON.stringify({
      ok: false,
      error: { code: "UI_USAGE_UNAVAILABLE", message: "库不可用" }
    })));
    expect(await screen.findByTestId("governance-interface-error")).toHaveTextContent("界面使用暂时无法统计。");
    expect(screen.queryByTestId("usage-sparkline-page-views")).not.toBeInTheDocument();
  });

  it("does not request data-access APIs when opened on the interface view", async () => {
    const fetchMock = stubFetch();
    renderPage("/admin/usage?view=interface");
    expect(await screen.findByRole("heading", { name: "菜单访问排行 · 近 7 天" })).toBeInTheDocument();
    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls.some((url) => url.includes("/api/admin/governance/"))).toBe(false);
    expect(urls.some((url) => url.includes("/api/admin/ui-usage/overview"))).toBe(true);
  });

  it("REQ-0159 SC-02 — remount within staleTime reuses the cache with zero refetch", async () => {
    const fetchMock = stubFetch();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderWith = () =>
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/admin/usage"]}>
            <GovernanceOverview />
          </MemoryRouter>
        </QueryClientProvider>
      );

    const first = renderWith();
    await waitFor(() => expect(screen.getByTestId("governance-agent-rank")).toBeInTheDocument());
    const callsAfterFirstMount = fetchMock.mock.calls.length;
    expect(callsAfterFirstMount).toBeGreaterThan(0);

    first.unmount();
    renderWith();
    // 暖回（staleTime 窗内）：缓存直接出数据，不重打 governance 三接口
    expect(screen.getByTestId("governance-agent-rank")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("governance-stats-time")).not.toHaveTextContent("统计时间：未知")
    );
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirstMount);
  });

  it("REQ-0159 SC-03 — agents request carries the explicit rank projection", async () => {    const fetchMock = stubFetch();
    renderPage();
    expect(await screen.findByTestId("governance-agent-rank")).toBeInTheDocument();
    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    const agentsUrl = urls.find((url) => url.includes("/api/admin/governance/agents"));
    expect(agentsUrl).toBeDefined();
    expect(agentsUrl).toContain("limit=10");
    expect(agentsUrl).toContain("projection=rank");
  });

  it("REQ-0159 E3/SC-09 — shows honest loading before statsReady and never renders empty-rank as final state", async () => {
    const fetchMock = stubFetch();
    // 让 agents 请求挂起，其余立即返回：statsReady 不成立
    const pending = new Promise<Response>(() => {});
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes("/api/admin/governance/agents")) return pending;
      const hours = Number(new URL(url, "http://localhost").searchParams.get("hours") ?? "168");
      if (url.includes("/api/admin/governance/overview")) {
        return Promise.resolve(new Response(JSON.stringify({
          ok: true,
          data: { windowHours: hours, usageOverview: { agentCount: 2, activeAgentCount: 1, agentActiveRate: 50, configuredTokenCount: 2, activeTokenCount: 1, tokenActiveRate: 50, configuredTableCount: 4, activeTableCount: 2, hasOpenEndedTableScope: false, calls: 3, p95LatencyMs: 120, avgLatencyMs: 70 }, popularTables: [], cards: {}, realQuestions: { metricId: "real-questions", state: "ok", value: 4 }, unreportedQuerySessions: { metricId: "unreported-query-sessions", state: "ok", value: 1 }, connectOnlySessions: { metricId: "connect-only-sessions", state: "ok", value: 2 }, browseWithoutAskSessions: { metricId: "browse-without-ask-sessions", state: "ok", value: 3 }, dailyQuestions: null }
        })));
      }
      if (url.includes("/api/admin/governance/tokens")) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, data: { tokens: [] } })));
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: false }), { status: 404 }));
    });
    renderPage();
    expect(await screen.findByTestId("governance-stats-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("governance-stats-time")).toHaveTextContent("统计时间：未知");
    expect(screen.queryByText("近 7 天暂无调用")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-agent-asset")).not.toBeInTheDocument();
  });

  it("REQ-0159 E4 — shows a readable failure when a stats request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes("/api/admin/governance/agents")) {
        return new Response(JSON.stringify({ ok: false, error: { code: "X", message: "boom" } }), { status: 500 });
      }
      if (url.includes("/api/admin/governance/tokens")) {
        return new Response(JSON.stringify({ ok: true, data: { tokens: [] } }));
      }
      if (url.includes("/api/admin/governance/overview")) {
        return new Response(JSON.stringify({
          ok: true,
          data: { windowHours: 168, usageOverview: { agentCount: 2, activeAgentCount: 1, agentActiveRate: 50, configuredTokenCount: 2, activeTokenCount: 1, tokenActiveRate: 50, configuredTableCount: 4, activeTableCount: 2, hasOpenEndedTableScope: false, calls: 3, p95LatencyMs: 120, avgLatencyMs: 70 }, popularTables: [], cards: {}, dailyQuestions: null }
        }));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    }));
    renderPage();
    expect(await screen.findByTestId("governance-stats-error")).toBeInTheDocument();
    expect(screen.queryByTestId("governance-stats-loading")).not.toBeInTheDocument();
  });

  it("keeps asset cards visible when health metrics are unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes("/api/admin/governance/overview")) {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            windowHours: 168,
            usageOverview: {
              agentCount: 2,
              activeAgentCount: 1,
              agentActiveRate: 50,
              configuredTokenCount: 3,
              activeTokenCount: 2,
              tokenActiveRate: 66,
              configuredTableCount: 4,
              activeTableCount: 1,
              hasOpenEndedTableScope: false,
              tableRate: 25,
              calls: null,
              denied: null,
              p95LatencyMs: null,
              avgLatencyMs: null,
              metricsState: "unavailable"
            },
            popularTables: []
          }
        }));
      }
      return new Response(JSON.stringify({ ok: true, data: { agents: [], tokens: [] } }));
    }));
    renderPage();
    await waitFor(() => {
      expect(screen.getByTestId("metric-agent-asset")).toHaveTextContent("1");
    });
    expect(screen.getByTestId("metric-token-asset")).toHaveTextContent("2");
    expect(screen.getByTestId("metric-table-asset")).toHaveTextContent("1");
  });

  it("marks only the agent card unavailable when its count is null", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes("/api/admin/governance/overview")) {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            windowHours: 168,
            usageOverview: {
              agentCount: 2,
              activeAgentCount: null,
              agentActiveRate: null,
              agentActiveRatePartial: false,
              configuredTokenCount: 3,
              activeTokenCount: 2,
              tokenActiveRate: 66,
              configuredTableCount: 4,
              activeTableCount: 1,
              hasOpenEndedTableScope: false,
              tableRate: 25,
              calls: 9,
              p95LatencyMs: 10,
              avgLatencyMs: 8,
              metricsState: "unavailable"
            },
            popularTables: []
          }
        }));
      }
      return new Response(JSON.stringify({ ok: true, data: { agents: [], tokens: [] } }));
    }));
    renderPage();
    await waitFor(() => {
      expect(screen.getByTestId("metric-token-asset")).toHaveTextContent("2");
    });
    expect(screen.getByTestId("metric-agent-asset")).toHaveAttribute("data-metric-state", "unavailable");
    expect(screen.getByTestId("metric-agent-asset")).toHaveTextContent("数据源不可用");
    expect(screen.getByTestId("metric-table-asset")).toHaveTextContent("1");
  });

  it.each([
    {
      name: "token",
      usageOverrides: {
        activeTokenCount: null,
        tokenActiveRate: null,
        tokenActiveRatePartial: true,
        tokenPrefixAmbiguous: true
      },
      unavailableTestId: "metric-token-asset",
      availableTestIds: ["metric-agent-asset", "metric-table-asset"]
    },
    {
      name: "table",
      usageOverrides: {
        activeTableCount: null,
        tableRate: null,
        tableRatePartial: true,
        hasOpenEndedTableScope: true
      },
      unavailableTestId: "metric-table-asset",
      availableTestIds: ["metric-agent-asset", "metric-token-asset"]
    }
  ])("prioritizes unavailable over partial for the $name card", async ({
    usageOverrides,
    unavailableTestId,
    availableTestIds
  }) => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes("/api/admin/governance/overview")) {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            windowHours: 168,
            usageOverview: {
              agentCount: 2,
              activeAgentCount: 1,
              agentActiveRate: 50,
              agentActiveRatePartial: false,
              configuredTokenCount: 3,
              activeTokenCount: 2,
              tokenActiveRate: 66,
              tokenActiveRatePartial: false,
              tokenPrefixAmbiguous: false,
              configuredTableCount: 4,
              activeTableCount: 1,
              tableRate: 25,
              tableRatePartial: false,
              hasOpenEndedTableScope: false,
              calls: 9,
              p95LatencyMs: 10,
              avgLatencyMs: 8,
              metricsState: "unavailable",
              ...usageOverrides
            },
            popularTables: []
          }
        }));
      }
      return new Response(JSON.stringify({ ok: true, data: { agents: [], tokens: [] } }));
    }));
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId(unavailableTestId)).toHaveAttribute("data-metric-state", "unavailable");
      for (const testId of availableTestIds) {
        expect(screen.getByTestId(testId)).not.toHaveAttribute("data-metric-state");
      }
    });
    expect(screen.getByTestId(unavailableTestId)).toHaveTextContent("数据源不可用");
    for (const testId of availableTestIds) {
      expect(screen.getByTestId(testId)).not.toHaveTextContent("数据不完整");
    }
  });

  it("SC-24 — 数据访问视图有四张问询卡与按日表，界面使用视图没有；调用量、ACL 拒绝、多数请求耗时仍然不在数据访问视图", async () => {
    stubFetch();
    renderPage("/admin/usage");

    // 数据访问视图：四张问询卡 + 按日问询表。
    // 先等 overview 真正加载完（卡片在未加载时渲染为「数据源不可用」）。
    expect(await screen.findByTestId("governance-question-metrics")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("metric-real-questions")).toHaveTextContent("4");
    });
    expect(screen.getByTestId("metric-unreported-query-sessions")).toHaveTextContent("1");
    expect(screen.getByTestId("metric-connect-only-sessions")).toHaveTextContent("2");
    expect(screen.getByTestId("metric-browse-without-ask-sessions")).toHaveTextContent("3");
    expect(screen.getByTestId("daily-question-table")).toBeInTheDocument();

    // 调用量、ACL 拒绝、多数请求耗时三张卡仍然不在数据访问视图。
    expect(screen.queryByTestId("metric-calls")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-acl-denied")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-p95-latency")).not.toBeInTheDocument();
    expect(screen.queryByText("多数请求耗时")).not.toBeInTheDocument();
    expect(screen.queryByText(/ACL 拒绝次数/)).not.toBeInTheDocument();

    // 界面使用视图：这组数据不展示。
    fireEvent.click(screen.getByTestId("governance-view-interface"));
    expect(await screen.findByTestId("governance-interface-usage")).toBeInTheDocument();
    expect(screen.queryByTestId("metric-real-questions")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-unreported-query-sessions")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-connect-only-sessions")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metric-browse-without-ask-sessions")).not.toBeInTheDocument();
    expect(screen.queryByTestId("daily-question-table")).not.toBeInTheDocument();
  });
});
