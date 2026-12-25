// @vitest-environment jsdom
/**
 * REQ-0296 T6 — 前端：调用审计护栏（E1-E9）验收测试
 *
 * 覆盖：
 *  - summary null 处理（summary query 单独加载，列表不阻塞）
 *  - summaryDegraded 通知（E7）
 *  - 400 AUDIT_TIME_RANGE_EXCEEDED 内联错误（E4）
 *  - 503 AUDIT_QUERY_BUSY 内联错误（E4，含 Retry-After 显示）
 *  - effectiveWindow 回显（E9）
 *  - 0 条正常展示（E5）
 */
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Audit } from "../pages/admin/Audit";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });
}

function renderAudit(initialUrl = "/admin/audit?view=calls&range=24h") {
  render(
    <QueryClientProvider client={makeQueryClient()}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <Audit />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function makeTurnsResponse() {
  return new Response(
    JSON.stringify({
      ok: true,
      data: {
        total: 0,
        entries: [],
        summary: { reportedCount: 0, inferredCount: 0, reportedShare: 0 },
        referenceLatency: { windowHours: 24, p95Ms: 0, totalCallsInWindow: 0, slowCallsInFilter: 0 }
      }
    })
  );
}

function makeCallsResponse(overrides: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      ok: true,
      data: {
        total: 0,
        entries: [],
        effectiveWindow: { since: "2026-12-22T00:00:00.000Z", until: "2026-12-22T01:00:00.000Z", defaulted: true },
        summaryDegraded: false,
        summary: null,
        ...overrides
      }
    })
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("REQ-0296 — 调用审计护栏", () => {
  it("E5: 0 条时正常展示 0 并保留分页区（不误报接口异常）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/admin/audit/turns")) return makeTurnsResponse();
        if (url.includes("/api/admin/audit")) return makeCallsResponse({ total: 0, entries: [] });
        return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
      })
    );

    renderAudit();
    await waitFor(() => {
      expect(screen.getByTestId("audit-calls-summary")).toBeInTheDocument();
    });
    expect(screen.getByTestId("audit-calls-summary")).toHaveTextContent("共 0 条");
    // 分页区存在
    expect(screen.getByTestId("audit-pagination-summary")).toBeInTheDocument();
    // 无错误提示
    expect(screen.queryByTestId("audit-query-error-notice")).not.toBeInTheDocument();
  });

  it("E7: summaryDegraded=true 时展示降级通知（total: null, totalDegraded: true 诚实降级）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/admin/audit/turns")) return makeTurnsResponse();
        // 汇总请求返回诚实降级（不回退主线程计数）
        if (url.includes("includeSummary=1")) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                total: null,
                totalDegraded: true,
                entries: [],
                summaryDegraded: true,
                summary: null
              }
            })
          );
        }
        if (url.includes("/api/admin/audit")) return makeCallsResponse();
        return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
      })
    );

    renderAudit();
    await waitFor(() => {
      expect(screen.getByTestId("audit-summary-degraded-notice")).toBeInTheDocument();
    });
    expect(screen.getByTestId("audit-summary-degraded-notice")).toHaveTextContent("汇总统计暂缓");
    // 列表仍可用，降级不应误报请求错误
    expect(screen.getByTestId("audit-calls-grid-frame")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-query-error-notice")).not.toBeInTheDocument();
  });

  it("E4: AUDIT_TIME_RANGE_EXCEEDED 400 内联错误（不静默重试）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/admin/audit/turns")) return makeTurnsResponse();
        if (url.includes("/api/admin/audit")) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: "AUDIT_TIME_RANGE_EXCEEDED",
                message: "单次审计查询时间窗不能超过 31 天",
                detail: { maxDays: 31, requestedDays: 45 }
              }
            }),
            { status: 400 }
          );
        }
        return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
      })
    );

    renderAudit();
    await waitFor(() => {
      expect(screen.getByTestId("audit-query-error-notice")).toBeInTheDocument();
    });
    expect(screen.getByTestId("audit-query-error-notice")).toHaveTextContent("31 天");
    expect(screen.getByTestId("audit-query-error-notice")).toHaveTextContent("45");
  });

  it("E4: AUDIT_QUERY_BUSY 503 内联错误（含 Retry-After 秒数）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/admin/audit/turns")) return makeTurnsResponse();
        if (url.includes("/api/admin/audit")) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: { code: "AUDIT_QUERY_BUSY", message: "统计许可已用满" }
            }),
            {
              status: 503,
              headers: { "Retry-After": "5", "Content-Type": "application/json" }
            }
          );
        }
        return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
      })
    );

    renderAudit();
    await waitFor(() => {
      expect(screen.getByTestId("audit-query-error-notice")).toBeInTheDocument();
    });
    expect(screen.getByTestId("audit-query-error-notice")).toHaveTextContent("5 秒");
  });

  it("E9: effectiveWindow.defaulted=true 时展示实际生效时间窗回显", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/admin/audit/turns")) return makeTurnsResponse();
        if (url.includes("/api/admin/audit")) {
          return makeCallsResponse({
            effectiveWindow: {
              since: "2026-12-21T01:00:00.000Z",
              until: "2026-12-22T01:00:00.000Z",
              defaulted: true
            }
          });
        }
        return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
      })
    );

    renderAudit();
    await waitFor(() => {
      expect(screen.getByTestId("audit-effective-window-notice")).toBeInTheDocument();
    });
    expect(screen.getByTestId("audit-effective-window-notice")).toHaveTextContent("服务端自动收窄至 24h");
  });

  it("E3: summary query 独立加载，不阻塞列表首屏（summary null 时列表正常渲染）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/admin/audit/turns")) return makeTurnsResponse();
        // 列表请求：summary 为 null
        if (url.includes("/api/admin/audit")) return makeCallsResponse({ total: 0, summary: null });
        return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
      })
    );

    renderAudit();
    await waitFor(() => {
      expect(screen.getByTestId("audit-calls-summary")).toBeInTheDocument();
    });
    // 主状态汇总区域不渲染（summary 为 null）
    expect(screen.queryByTestId("audit-primary-status-summary")).not.toBeInTheDocument();
    // 列表区域正常渲染
    expect(screen.getByTestId("audit-calls-grid-frame")).toBeInTheDocument();
  });
});
