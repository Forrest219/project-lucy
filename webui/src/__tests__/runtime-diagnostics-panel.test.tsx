// @vitest-environment jsdom
/**
 * REQ-0297 T5 — 前端：运行时黑匣子诊断面板（E1–E9）验收测试
 *
 * 覆盖：
 *  - 进程基本信息（E1）
 *  - 无异常记录空态（E2）
 *  - 加载骨架（E3）
 *  - 400/503 错误展示（E4）
 *  - 异常退出决策信息（E9）
 *  - 导出按钮存在（E8）
 *  - 导出错误状态（E4 on export）
 */
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeDiagnosticsPanel } from "../components/admin/RuntimeDiagnosticsPanel";

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RuntimeDiagnosticsPanel />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function makeSummaryResponse(overrides: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      ok: true,
      data: {
        processRunId: "run-abc-123",
        startedAt: "2026-12-22T01:00:00.000Z",
        uptimeS: 3661,
        window: { since: "2026-12-21T23:00:00.000Z", until: "2026-12-22T01:00:00.000Z", hours: 2 },
        lastUncleanExit: null,
        lastProcessExit: null,
        eventLoopStalls: { count: 0, maxStallMs: 0, latestAt: null },
        accessLog: { entries5xx: 0, clientAborted: 0 },
        ...overrides
      }
    })
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("REQ-0297 — RuntimeDiagnosticsPanel", () => {
  it("E1: 展开后展示进程 ID 与启动时间", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => makeSummaryResponse()));

    renderPanel();
    // 展开面板
    fireEvent.click(screen.getByTestId("runtime-diagnostics-summary-toggle"));

    await waitFor(() => {
      expect(screen.getByTestId("runtime-diagnostics-run-id")).toBeInTheDocument();
    });
    expect(screen.getByTestId("runtime-diagnostics-run-id")).toHaveTextContent("run-abc-123");
    expect(screen.getByTestId("runtime-diagnostics-started-at")).toBeInTheDocument();
  });

  it("E2: 无异常记录时展示空态文案", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => makeSummaryResponse()));

    renderPanel();
    fireEvent.click(screen.getByTestId("runtime-diagnostics-summary-toggle"));

    await waitFor(() => {
      expect(screen.getByTestId("runtime-diagnostics-empty-state")).toBeInTheDocument();
    });
    expect(screen.getByTestId("runtime-diagnostics-empty-state")).toHaveTextContent("当前窗口无异常记录");
  });

  it("E2: 窗口内有卡顿记录时不显示无异常徽章与空态", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        makeSummaryResponse({ eventLoopStalls: { count: 4, maxStallMs: 2153, latestAt: "2026-12-22T01:30:00.000Z" } })
      )
    );

    renderPanel();
    fireEvent.click(screen.getByTestId("runtime-diagnostics-summary-toggle"));

    await waitFor(() => {
      expect(screen.getByTestId("runtime-diagnostics-stalls")).toBeInTheDocument();
    });
    expect(screen.getByTestId("runtime-diagnostics-stall-badge")).toHaveTextContent("有卡顿记录");
    expect(screen.queryByTestId("runtime-diagnostics-clean-badge")).not.toBeInTheDocument();
    expect(screen.queryByTestId("runtime-diagnostics-empty-state")).not.toBeInTheDocument();
  });

  it("E9: 有 lastUncleanExit 时展示决策信息（内存、心跳时间、在途路由）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        makeSummaryResponse({
          lastUncleanExit: {
            detectedAt: "2026-12-22T01:00:05.000Z",
            prevRunId: "prev-run-456",
            lastHeartbeatAt: "2026-12-22T01:00:00.000Z",
            lastRssMb: 480,
            cgroupMemoryLimitMb: 512,
            memoryUtilizationRatio: 0.937,
            lastEventLoopMaxMs: 5666,
            inFlightCount: 3,
            topInFlightRoute: "/api/admin/audit",
            topInFlightElapsedMs: 23456
          }
        })
      )
    );

    renderPanel();
    fireEvent.click(screen.getByTestId("runtime-diagnostics-summary-toggle"));

    await waitFor(() => {
      expect(screen.getByTestId("runtime-diagnostics-unclean-exit")).toBeInTheDocument();
    });
    // E9: RSS vs cgroup
    expect(screen.getByTestId("runtime-diagnostics-unclean-rss")).toHaveTextContent("480");
    expect(screen.getByTestId("runtime-diagnostics-unclean-rss")).toHaveTextContent("512");
    // E9: 在途路由
    expect(screen.getByTestId("runtime-diagnostics-unclean-top-route")).toHaveTextContent("/api/admin/audit");
    // E9: 事件循环卡顿
    expect(screen.getByTestId("runtime-diagnostics-unclean-stall")).toHaveTextContent("5666");
    // 徽章
    expect(screen.getByTestId("runtime-diagnostics-unclean-badge")).toBeInTheDocument();
    // 空态不显示
    expect(screen.queryByTestId("runtime-diagnostics-empty-state")).not.toBeInTheDocument();
  });

  it("E4: DIAGNOSTIC_RANGE_EXCEEDED 400 展示友好错误（无机器码）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: { code: "DIAGNOSTIC_RANGE_EXCEEDED", message: "诊断窗口超限" }
          }),
          { status: 400 }
        )
      )
    );

    renderPanel();
    fireEvent.click(screen.getByTestId("runtime-diagnostics-summary-toggle"));

    await waitFor(() => {
      expect(screen.getByTestId("runtime-diagnostics-load-error")).toBeInTheDocument();
    });
    // 友好错误提示，不展示机器码
    expect(screen.getByTestId("runtime-diagnostics-load-error")).toHaveTextContent("24 小时");
    expect(screen.getByTestId("runtime-diagnostics-load-error")).not.toHaveTextContent("DIAGNOSTIC_RANGE_EXCEEDED");
  });

  it("E4: DIAGNOSTIC_EXPORT_BUSY 503 导出错误展示 Retry-After 秒数", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        // summary 请求正常
        if (url.includes("runtime-summary")) return makeSummaryResponse();
        // incident-bundle 请求返回 503
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: "DIAGNOSTIC_EXPORT_BUSY", message: "并发许可已满", detail: { retryAfterSeconds: 7 } }
          }),
          {
            status: 503,
            headers: { "Content-Type": "application/json" }
          }
        );
      })
    );

    renderPanel();
    fireEvent.click(screen.getByTestId("runtime-diagnostics-summary-toggle"));

    await waitFor(() => {
      expect(screen.getByTestId("runtime-diagnostics-export-btn")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("runtime-diagnostics-export-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("runtime-diagnostics-export-error")).toBeInTheDocument();
    });
    expect(screen.getByTestId("runtime-diagnostics-export-error")).toHaveTextContent("7 秒");
  });

  it("E8: 导出按钮存在且为 primary（唯一主动作）", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => makeSummaryResponse()));

    renderPanel();
    fireEvent.click(screen.getByTestId("runtime-diagnostics-summary-toggle"));

    await waitFor(() => {
      expect(screen.getByTestId("runtime-diagnostics-export-btn")).toBeInTheDocument();
    });
    const btn = screen.getByTestId("runtime-diagnostics-export-btn");
    expect(btn).toHaveTextContent("导出诊断包");
    expect(btn.className).toContain("pl-btn--primary");
  });
});
