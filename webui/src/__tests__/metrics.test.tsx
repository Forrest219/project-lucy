// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { MetricItem } from "../../shared/metric-schema";
import { Metrics } from "../pages/Metrics";
import * as authModule from "../lib/auth";
import * as importModalModule from "../components/metrics/MetricImportModal";

const sampleMetric: MetricItem = {
  id: "sales.gmv",
  domain: "sales",
  name: "gmv",
  display_name: "成交总额",
  description: "已支付订单的商品成交总金额（剔除取消订单）",
  business_formula: "SUM(order_amount) WHERE status = 'paid'",
  synonyms: ["GMV", "交易额"],
  unit: "元",
  governance: {
    status: "certified",
    owner: "数据团队"
  },
  binding: {
    status: "bound",
    source: "prod_pg.public.orders",
    measure_ref: "total_gmv"
  }
};

const draftMetric: MetricItem = {
  id: "finance.net_revenue",
  domain: "finance",
  name: "net_revenue",
  display_name: "净收入",
  description: "扣除退款与折扣后的确认收入",
  synonyms: ["净营收"],
  governance: {
    status: "draft",
    owner: "财务团队"
  },
  binding: {
    status: "unbound"
  }
};

function stubMetricsApi(options: {
  items?: MetricItem[];
  errors?: Array<{ file: string; message: string }>;
  health?: () => Promise<Response>;
} = {}) {
  const items = options.items ?? [sampleMetric, draftMetric];
  const errors = options.errors ?? [];
  const domainsMap = new Map<string, { domain: string; display_name: string; count: number }>();
  for (const item of items) {
    const existing = domainsMap.get(item.domain);
    if (existing) existing.count += 1;
    else domainsMap.set(item.domain, { domain: item.domain, display_name: item.domain, count: 1 });
  }
  const counts = {
    total: items.length,
    certified: items.filter((i) => i.governance.status === "certified").length,
    draft: items.filter((i) => i.governance.status === "draft").length,
    deprecated: items.filter((i) => i.governance.status === "deprecated").length,
    bound: items.filter((i) => i.binding.status === "bound").length,
    partial: items.filter((i) => i.binding.status === "partial").length,
    unbound: items.filter((i) => i.binding.status === "unbound").length
  };

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/metrics/health" && method === "GET") {
      return options.health ? options.health() : new Response(JSON.stringify({
        ok: true,
        data: {
          checkedAt: "2026-12-12T04:00:00.000Z",
          summary: { total: items.length, certified: counts.certified, bound: counts.bound, healthy: items.length, brokenLink: 0, synonymConflict: 0 },
          issues: []
        }
      }));
    }
    if (url === "/api/metrics" && method === "GET") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            items,
            domains: Array.from(domainsMap.values()),
            counts,
            errors
          }
        })
      );
    }
    if (url === "/api/metrics/binding-options" && method === "GET") {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            connections: [],
            degraded: false
          }
        })
      );
    }
    if (url === "/api/metrics" && method === "POST") {
      const body = JSON.parse(String(init?.body));
      const created: MetricItem = {
        ...draftMetric,
        id: `${body.domain}.${body.name}`,
        domain: body.domain,
        name: body.name,
        display_name: body.display_name,
        description: body.description,
        governance: {
          status: body.governance?.status ?? "draft",
          owner: body.governance?.owner ?? "产品团队"
        }
      };
      return new Response(JSON.stringify({ ok: true, data: { item: created } }), { status: 201 });
    }
    return new Response(JSON.stringify({ ok: false, error: `unhandled: ${method} ${url}` }), {
      status: 404
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderMetrics() {
  return render(
    <MemoryRouter initialEntries={["/metrics"]}>
      <Routes>
        <Route path="/metrics" element={<Metrics />} />
      </Routes>
    </MemoryRouter>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Metrics page (REQ-0241)", () => {
  it("renders no-data empty state when no metrics exist", async () => {
    stubMetricsApi({ items: [] });
    renderMetrics();
    expect(await screen.findByTestId("metrics-empty-no-data")).toBeInTheDocument();
    expect(screen.getByText("还没有登记业务指标")).toBeInTheDocument();
    expect(screen.getByTestId("metrics-create-btn")).toBeInTheDocument();
  });

  it("renders metrics table, supports search/status filtering, and shows no-match state", async () => {
    stubMetricsApi();
    renderMetrics();
    expect(await screen.findByTestId("metrics-table")).toBeInTheDocument();
    expect(screen.getByTestId("metric-row-sales.gmv")).toBeInTheDocument();
    expect(screen.getByTestId("metric-row-finance.net_revenue")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("metrics-filter-status"), {
      target: { value: "certified" }
    });
    expect(screen.getByTestId("metric-row-sales.gmv")).toBeInTheDocument();
    expect(screen.queryByTestId("metric-row-finance.net_revenue")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("metrics-search-input"), {
      target: { value: "不存在的指标关键词" }
    });
    expect(await screen.findByTestId("metrics-empty-no-match")).toBeInTheDocument();
  });

  it("displays partial-error banner (E7) while keeping healthy metrics visible", async () => {
    stubMetricsApi({
      items: [sampleMetric],
      errors: [{ file: "broken.yaml", message: "YAML 语法错误" }]
    });
    renderMetrics();
    expect(await screen.findByTestId("metrics-partial-errors")).toBeInTheDocument();
    expect(screen.getByText("broken.yaml")).toBeInTheDocument();
    expect(screen.getByTestId("metric-row-sales.gmv")).toBeInTheDocument();
  });

  it("keeps catalog actions available while the independent health check is pending", async () => {
    let finishHealth!: (response: Response) => void;
    stubMetricsApi({ health: () => new Promise((resolve) => { finishHealth = resolve; }) });
    renderMetrics();

    expect(await screen.findByTestId("metrics-table")).toBeInTheDocument();
    expect(screen.getByTestId("metrics-create-btn")).toBeEnabled();
    expect(screen.getByTestId("metrics-health-status")).toHaveTextContent("正在检查引用健康度");
    finishHealth(new Response(JSON.stringify({ ok: false, error: "引用检查服务暂不可用" }), { status: 503 }));
    expect(await screen.findByTestId("metrics-health-unknown")).toBeInTheDocument();
    expect(screen.getByTestId("metric-row-sales.gmv")).toBeInTheDocument();
  });

  it("reports unknown health on failure and retries it without reloading the catalog", async () => {
    let healthAttempts = 0;
    const fetchMock = stubMetricsApi({ health: async () => {
      healthAttempts += 1;
      if (healthAttempts === 1) return new Response(JSON.stringify({ ok: false, error: "检查失败" }), { status: 503 });
      return new Response(JSON.stringify({ ok: true, data: {
        checkedAt: "2026-12-12T04:00:00.000Z",
        summary: { total: 2, certified: 1, bound: 1, healthy: 1, brokenLink: 1, synonymConflict: 0 },
        issues: [{ metricId: "sales.gmv", code: "METRIC_SOURCE_MISSING", severity: "warning", message: "引用的源表已断链" }]
      } }));
    } });
    renderMetrics();
    expect(await screen.findByTestId("metrics-health-unknown")).toBeInTheDocument();
    expect(screen.getByTestId("metrics-health-status")).toHaveTextContent("尚无法确认引用是否异常");
    expect(screen.getByTestId("metric-row-sales.gmv")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试引用检查" }));
    expect(await screen.findByTestId("metric-broken-link-sales.gmv")).toBeInTheDocument();
    expect(screen.queryByTestId("metrics-health-unknown")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/metrics")).toHaveLength(1);
  });

  it("reports a failed post-import refresh to the importer while retaining the existing catalog", async () => {
    let refreshAfterImport: (() => Promise<void>) | undefined;
    vi.spyOn(importModalModule, "MetricImportModal").mockImplementation((props) => {
      refreshAfterImport = props.onImported;
      return <></>;
    });
    const fetchMock = stubMetricsApi();
    renderMetrics();
    expect(await screen.findByTestId("metrics-table")).toBeInTheDocument();
    const originalFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => String(input) === "/api/metrics"
      ? new Response(JSON.stringify({ ok: false, error: { code: "UNAVAILABLE", message: "目录读取失败" } }), { status: 503 })
      : originalFetch(input, init));

    let refreshFailure: unknown;
    await act(async () => {
      try { await refreshAfterImport!(); } catch (error) { refreshFailure = error; }
    });
    expect(refreshFailure).toEqual(new Error("刷新指标清单失败，请关闭弹窗后重试。"));
    expect(screen.getByTestId("metrics-refresh-error")).toHaveTextContent("当前保留上次加载的内容");
    expect(screen.getByTestId("metric-row-sales.gmv")).toBeInTheDocument();
  });

  it("hides write controls for operator role (Spec 02 O2 read-only)", async () => {
    vi.spyOn(authModule, "useAuthOptional").mockReturnValue({
      status: {
        mode: "required",
        me: { id: "op-1", username: "ops", role: "operator", displayName: "Ops" }
      },
      loading: false,
      refresh: vi.fn(),
      logout: vi.fn()
    } as unknown as ReturnType<typeof authModule.useAuthOptional>);
    stubMetricsApi({ items: [sampleMetric] });
    renderMetrics();
    expect(await screen.findByTestId("metrics-table")).toBeInTheDocument();
    expect(screen.queryByTestId("metrics-create-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("metrics-import-btn")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "查看" })).toBeInTheDocument();
  });

  it("opens create drawer and submits POST /api/metrics", async () => {
    const fetchMock = stubMetricsApi({ items: [sampleMetric] });
    renderMetrics();
    fireEvent.click(await screen.findByTestId("metrics-create-btn"));
    expect(await screen.findByTestId("metric-drawer")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("metric-input-domain"), { target: { value: "growth" } });
    fireEvent.change(screen.getByTestId("metric-input-name"), { target: { value: "dau" } });
    fireEvent.change(screen.getByTestId("metric-input-display-name"), {
      target: { value: "日活跃用户数" }
    });
    fireEvent.change(screen.getByTestId("metric-input-description"), {
      target: { value: "当日至少产生一次有效访问的去重用户数" }
    });
    fireEvent.change(screen.getByTestId("metric-input-owner"), {
      target: { value: "增长团队" }
    });

    fireEvent.click(screen.getByTestId("metric-save-btn"));
    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === "/api/metrics" && init?.method === "POST"
      );
      expect(postCall).toBeTruthy();
      const body = JSON.parse(String(postCall![1]?.body));
      expect(body.domain).toBe("growth");
      expect(body.name).toBe("dau");
      expect(body.display_name).toBe("日活跃用户数");
    });
  });
});
