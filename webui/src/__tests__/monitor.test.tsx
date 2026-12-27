// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Monitor } from "../pages/eval/Monitor";

function renderMonitor() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Monitor />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function stubMonitorFetch({ empty = false }: { empty?: boolean } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/eval/domains") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: { domains: [{ domain: "superstore", filePath: "evals/superstore", caseCount: 2 }] }
        })
      );
    }
    if (url === "/api/eval/monitor/config" && init?.method === "PUT") {
      return new Response(JSON.stringify({ ok: true, data: {} }));
    }
    if (url.startsWith("/api/eval/monitor/trend")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            thresholds: { yellow: 0.9, red: 0.8 },
            points: empty
              ? []
              : [
                  { date: "2026-06-19", passRate: 0.75, totalRuns: 3 },
                  { date: "2026-06-18", passRate: 0.95, totalRuns: 2 }
                ]
          }
        })
      );
    }
    if (url.startsWith("/api/eval/monitor/top-failures")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: { items: empty ? [] : [{ caseId: "case_sales", failCount: 2, lastFailAt: "2026-06-19T00:00:00.000Z" }] }
        })
      );
    }
    if (url.startsWith("/api/eval/monitor/drift-distribution")) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: { items: empty ? [] : [{ drift: "sql_changed", count: 4 }] }
        })
      );
    }
    if (url.startsWith("/api/eval/monitor/field")) {
      return new Response(JSON.stringify({
        ok: true,
        data: { bound: false, message: "尚未为该评测域绑定角色", rows: [] }
      }));
    }
    if (url === "/api/eval/monitor/config") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            config: {
              domains: {
                superstore: { passRateYellow: 0.9, passRateRed: 0.8, consecutiveFailThreshold: 3 }
              }
            }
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
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Monitor", () => {
  it("renders metrics dashboard and sourced monitor sections", async () => {
    stubMonitorFetch();
    renderMonitor();

    expect(await screen.findByRole("heading", { name: "趋势监控" })).toBeInTheDocument();
    expect(screen.queryByTestId("page-header-badges")).not.toBeInTheDocument();
    expect(await screen.findByDisplayValue("superstore")).toHaveValue("superstore");
    expect(screen.getByRole("tab", { name: "30d" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("最新通过率")).toBeInTheDocument();
    expect(await screen.findByText("75%")).toBeInTheDocument();
    expect(screen.getByText("红线状态")).toBeInTheDocument();
    expect(screen.getByTestId("metric-help-latest-pass-rate")).toBeInTheDocument();
    expect(screen.getByTestId("metric-help-top-failures")).toBeInTheDocument();
    const failCard = screen.getByTestId("metric-help-top-failures").closest(".pl-metric-card");
    expect(failCard?.className).not.toMatch(/pl-metric-card--success/);
    expect(failCard?.className).not.toMatch(/pl-metric-card--default/);
    expect(screen.getByText("sql_changed")).toBeInTheDocument();
    expect(screen.getByText("case_sales")).toBeInTheDocument();
  });

  it("labels the below-red drilldown as 查看相关运行 (M36/M39 polish)", async () => {
    stubMonitorFetch();
    renderMonitor();

    // The default fixture has a 75% point below the 80% red threshold, so
    // the below-red callout should be visible. M36 review follow-up: the
    // CTA copy was softened from "查看失败 Case" to "查看相关运行" because
    // RunList does not yet consume the `?date=` filter. Once it does we
    // can re-introduce the stronger copy. M39 polish: "运行" replaces
    // the English "Run" word in user-facing copy per spec §11.
    const callout = await screen.findByTestId("monitor-below-red-callout");
    expect(callout).toHaveTextContent("查看相关运行");
    const drilldown = screen.getByTestId("monitor-below-red-drilldown");
    expect(drilldown).toHaveAttribute("href", expect.stringMatching(/^\/eval\/runs\?/));
    expect(drilldown).not.toHaveTextContent("查看失败 Case");
  });

  it("shows stable empty states for trend, drift and top failures", async () => {
    stubMonitorFetch({ empty: true });
    renderMonitor();

    // M36: the trend empty state now exposes the three primary CTAs the
    // user can take to bootstrap the eval monitor.
    const empty = await screen.findByTestId("monitor-trend-empty");
    expect(empty).toHaveTextContent("暂无趋势数据");
    // 触发首次运行 / 导入评测用例 point at the run / case pages. The exact
    // `?domain=...` suffix depends on the first domain arriving from the
    // API, which is async; assert the prefix and that the empty-state
    // hook is present.
    const triggerLink = screen.getByTestId("monitor-empty-action-触发首次运行");
    expect(triggerLink.getAttribute("href") ?? "").toMatch(/^\/eval\/runs($|\?)/);
    const importLink = screen.getByTestId("monitor-empty-action-导入评测用例");
    expect(importLink.getAttribute("href") ?? "").toMatch(/^\/eval\/cases($|\/|\?)/);
    expect(screen.getByTestId("monitor-empty-action-配置阈值")).toBeInTheDocument();
    expect(screen.getByText("暂无 drift 数据")).toBeInTheDocument();
    expect(screen.getByText("暂无失败用例集中项")).toBeInTheDocument();
  });

  it("uses segmented day control to refetch dashboard data", async () => {
    const fetchMock = stubMonitorFetch();
    renderMonitor();

    expect(await screen.findByRole("heading", { name: "趋势监控" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "90d" }));

    await waitFor(() => {
      expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("days=90"))).toBe(true);
    });
  });

  it("saves edited thresholds via PUT and clamps out-of-range values", async () => {
    const fetchMock = stubMonitorFetch();
    renderMonitor();

    expect(await screen.findByRole("heading", { name: "趋势监控" })).toBeInTheDocument();
    fireEvent.change(await screen.findByDisplayValue("90"), { target: { value: "85" } });
    fireEvent.change(await screen.findByDisplayValue("3"), { target: { value: "999" } });
    fireEvent.click(screen.getByRole("button", { name: "保存阈值" }));

    await waitFor(() => {
      const putCall = fetchMock.mock.calls.find((call) => call[1]?.method === "PUT");
      expect(putCall).toBeTruthy();
      const body = JSON.parse(String(putCall?.[1]?.body));
      expect(body.config.domains.superstore.passRateYellow).toBe(0.85);
      expect(body.config.domains.superstore.consecutiveFailThreshold).toBe(20);
    });
  });

  it("wraps monitor tables in the shared data grid frame", async () => {
    stubMonitorFetch();
    renderMonitor();

    expect(await screen.findByRole("heading", { name: "趋势监控" })).toBeInTheDocument();

    const failuresFrame = await screen.findByTestId("monitor-top-failures-grid-frame");
    expect(failuresFrame).toHaveClass("pl-data-grid-frame");
    expect(screen.getByTestId("monitor-top-failures-grid-scroll")).toHaveClass("pl-data-grid-scroll");
    const failuresTable = screen.getByTestId("monitor-top-failures-table");
    expect(failuresTable).toHaveClass("pl-data-grid", "pl-data-table");
    expect(failuresTable).toHaveTextContent("case_sales");

    const thresholdsFrame = screen.getByTestId("monitor-thresholds-grid-frame");
    expect(thresholdsFrame).toHaveClass("pl-data-grid-frame");
    expect(screen.getByTestId("monitor-thresholds-grid-scroll")).toHaveClass("pl-data-grid-scroll");
    expect(screen.getByTestId("monitor-thresholds-table")).toHaveClass("pl-data-grid", "pl-data-table");

    // 阈值输入框可按 label 访问和编辑
    const yellowInput = screen.getByLabelText("superstore 黄线（%）");
    fireEvent.change(yellowInput, { target: { value: "85" } });
    expect(yellowInput).toHaveValue(85);
    const streakInput = screen.getByLabelText("superstore 连续失败告警次数");
    fireEvent.change(streakInput, { target: { value: "5" } });
    expect(streakInput).toHaveValue(5);
  });
});

it("ends loading without fetching trends or showing zero metrics when there is no domain", async () => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL) => Response.json({ ok: true, data: { domains: [] } }));
  vi.stubGlobal("fetch", fetchMock);
  renderMonitor();
  expect(await screen.findByTestId("monitor-no-domain")).toHaveTextContent("暂无评测域");
  expect(screen.queryByTestId("async-region-pending")).not.toBeInTheDocument();
  expect(screen.queryByText("最近运行")).not.toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/monitor/trend"))).toBe(false);
});
