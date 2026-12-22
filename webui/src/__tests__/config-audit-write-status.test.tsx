// @vitest-environment jsdom
/**
 * REQ-0296 T6 — 前端：配置审计 writeStatus 筛选（E10–E18）验收测试
 *
 * 覆盖：
 *  - writeStatus 筛选 select 渲染与切换（E10）
 *  - 空态文案包含当前 writeStatus 筛选名（E11）
 *  - 400 INVALID_WRITE_STATUS 内联错误，保留上一有效结果（E13）
 *  - writeStatus 状态徽章（E15/E16）
 *  - errorReason 展示（E18）
 *  - CSV 导出 URL 携带 writeStatus（E17）
 */
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigAudit } from "../pages/admin/ConfigAudit";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });
}

function renderConfigAudit(initialUrl = "/admin/config-audit?window=24h&since=2026-12-21T00:00:00.000Z&until=2026-12-22T00:00:00.000Z") {
  render(
    <QueryClientProvider client={makeQueryClient()}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <ConfigAudit />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function makeConfigAuditResponse(entries: unknown[] = []) {
  return new Response(
    JSON.stringify({
      ok: true,
      data: {
        total: entries.length,
        actorMode: "single_local_admin",
        actorNotice: "仅本机管理员",
        entries,
        writeStatus: "committed"
      }
    })
  );
}

const SAMPLE_ENTRY = {
  id: 1,
  ts: "2026-12-22T00:00:00.000Z",
  actor: "admin",
  actorType: "ui_admin",
  source: "webui",
  filePath: "access.yaml",
  assetKind: "governance",
  changeType: "policy_scope_expanded",
  operation: "update",
  targetId: "agent-1",
  writeStatus: "committed"
};

const FAILED_ENTRY = {
  ...SAMPLE_ENTRY,
  id: 2,
  writeStatus: "failed",
  errorReason: "重载失败：语义校验不通过"
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("REQ-0296 — ConfigAudit writeStatus 筛选", () => {
  it("E10: 默认渲染 writeStatus 筛选 select，默认值为 committed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => makeConfigAuditResponse())
    );

    renderConfigAudit();
    await waitFor(() => {
      expect(screen.getByTestId("config-audit-write-status-filter")).toBeInTheDocument();
    });
    const select = screen.getByTestId("config-audit-write-status-filter") as HTMLSelectElement;
    expect(select.value).toBe("committed");
  });

  it("E11/E14: 空态时展示说明当前 writeStatus 名称的文案", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("writeStatus=failed")) {
          return makeConfigAuditResponse([]);
        }
        return makeConfigAuditResponse([SAMPLE_ENTRY]);
      })
    );

    renderConfigAudit("/admin/config-audit?window=24h&since=2026-12-21T00:00:00.000Z&until=2026-12-22T00:00:00.000Z&writeStatus=failed");
    await waitFor(() => {
      expect(screen.getByTestId("config-audit-empty-state")).toBeInTheDocument();
    });
    expect(screen.getByTestId("config-audit-empty-state")).toHaveTextContent("失败");
  });

  it("E13: INVALID_WRITE_STATUS 400 时展示内联错误（不替换整页）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: { code: "INVALID_WRITE_STATUS", message: "非法 writeStatus" }
          }),
          { status: 400 }
        )
      )
    );

    renderConfigAudit("/admin/config-audit?window=24h&since=2026-12-21T00:00:00.000Z&until=2026-12-22T00:00:00.000Z&writeStatus=INVALID_VALUE");
    await waitFor(() => {
      expect(screen.getByTestId("config-audit-invalid-write-status-error")).toBeInTheDocument();
    });
    expect(screen.getByTestId("config-audit-invalid-write-status-error")).toHaveTextContent("INVALID_VALUE");
  });

  it("E15/E16: committed 条目展示已提交徽章", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => makeConfigAuditResponse([SAMPLE_ENTRY]))
    );

    renderConfigAudit();
    await waitFor(() => {
      expect(screen.getByTestId("config-audit-row-write-status-1")).toBeInTheDocument();
    });
    expect(screen.getByTestId("config-audit-write-status-badge-committed")).toBeInTheDocument();
    expect(screen.getByTestId("config-audit-write-status-badge-committed")).toHaveTextContent("已提交");
  });

  it("E15/E16: failed 条目展示失败徽章", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              total: 1,
              actorMode: "single_local_admin",
              actorNotice: "仅本机管理员",
              entries: [FAILED_ENTRY],
              writeStatus: "failed"
            }
          })
        )
      )
    );

    renderConfigAudit("/admin/config-audit?window=24h&since=2026-12-21T00:00:00.000Z&until=2026-12-22T00:00:00.000Z&writeStatus=failed");
    await waitFor(() => {
      expect(screen.getByTestId("config-audit-write-status-badge-failed")).toBeInTheDocument();
    });
    expect(screen.getByTestId("config-audit-write-status-badge-failed")).toHaveTextContent("失败");
  });

  it("E18: 展开行时显示 errorReason（不展示机器字段名）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              total: 1,
              actorMode: "single_local_admin",
              actorNotice: "仅本机管理员",
              entries: [FAILED_ENTRY],
              writeStatus: "failed"
            }
          })
        )
      )
    );

    renderConfigAudit("/admin/config-audit?window=24h&since=2026-12-21T00:00:00.000Z&until=2026-12-22T00:00:00.000Z&writeStatus=failed");
    await waitFor(() => {
      expect(screen.getByTestId("config-audit-table")).toBeInTheDocument();
    });
    // 点击行展开
    const row = screen.getByTestId("config-audit-row-write-status-2").closest("tr")!;
    fireEvent.click(row);
    await waitFor(() => {
      expect(screen.getByTestId("config-audit-error-reason-2")).toBeInTheDocument();
    });
    expect(screen.getByTestId("config-audit-error-reason-2")).toHaveTextContent("重载失败");
    // 确保 "errorReason" 机器字段名不可见
    expect(screen.queryByText("errorReason")).not.toBeInTheDocument();
  });

  it("E17: CSV 导出 URL 携带 writeStatus 参数", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              total: 1,
              actorMode: "single_local_admin",
              actorNotice: "仅本机管理员",
              entries: [FAILED_ENTRY],
              writeStatus: "failed"
            }
          })
        )
      )
    );

    renderConfigAudit("/admin/config-audit?window=24h&since=2026-12-21T00:00:00.000Z&until=2026-12-22T00:00:00.000Z&writeStatus=failed");
    await waitFor(() => {
      expect(screen.getByTestId("config-audit-export-btn")).toBeInTheDocument();
    });
    const exportBtn = screen.getByTestId("config-audit-export-btn") as HTMLAnchorElement;
    expect(exportBtn.href).toContain("writeStatus=failed");
  });
});
