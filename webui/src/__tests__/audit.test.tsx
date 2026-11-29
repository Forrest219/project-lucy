// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Audit } from "../pages/admin/Audit";

function renderAudit(initialUrl = "/admin/audit?tab=calls") {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false }
    }
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <Audit />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Audit", () => {
  it("redacts sensitive expanded row details", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/audit/turns")) {
        return new Response(JSON.stringify({ ok: true, data: { total: 0, entries: [], summary: { reportedCount: 0, inferredCount: 0, reportedShare: 0 }, referenceLatency: { windowHours: 168, p95Ms: 0, totalCallsInWindow: 0, slowCallsInFilter: 0 } } }));
      }
      if (url.startsWith("/api/admin/audit")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              total: 1,
              summary: {
                businessCalls: 1,
                protocolCalls: 2,
                deniedCalls: 1,
                dataBearingCalls: 1
              },
              entries: [
                {
                  id: 1,
                  ts: "2026-06-20T00:00:00.000Z",
                  userId: "zhangsan",
                  tokenLabel: "hermes-laptop",
                  tokenHashPrefix: "sha256:feedbeef456",
                  client: "hermes",
                  clientIp: "203.0.113.10",
                  userAgent: "Hermes/1.2.3 (test-agent)",
                  tool: "sl_query",
                  tables: ["superstore_orders"],
                  argsSummary: { query: "sales", token: "super-secret", nested: { api_key: "api-key-secret-value", private_key: "private123" } },
                  outcome: "error",
                  errorDetail: "password=leaked\nstack trace line",
                  durationMs: 12,
                  requestId: "req-1",
                  roleIds: ["kx_readonly"],
                  permissionSnapshotHash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                  effectiveTablesCount: 7,
                  decisionReason: "tool_denied"
                }
              ]
            }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    });
    vi.stubGlobal(
      "fetch",
      fetchMock
    );

    renderAudit();

    expect(await screen.findByRole("heading", { name: "访问日志" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "面包屑" })).not.toBeInTheDocument();
    expect(await screen.findByTestId("audit-view-tabs")).toHaveClass("pl-segmented-control");
    expect(screen.getByTestId("audit-tab-calls")).toHaveClass("pl-segmented-control-item--active");
    expect(screen.queryByText("业务调用")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("audit-tab-calls"));
    expect(await screen.findByText("tool_denied")).toBeInTheDocument();
    await waitFor(() => expect(String(fetchMock.mock.calls.find((call) => String(call[0]).startsWith("/api/admin/audit?"))?.[0] ?? "")).toContain("includeProtocol=false"));

    expect(screen.getByRole("columnheader", { name: "动作" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "意图" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "访问上下文" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "生成 SQL" })).not.toBeInTheDocument();

    // Spec lucy-20261104：Agent / 访问上下文在展开区；点行展开后取证。
    fireEvent.click(await screen.findByText("tool_denied"));
    expect(await screen.findByTestId("audit-detail-panels-1")).toBeInTheDocument();
    expect(screen.getByTestId("audit-access-context-1")).toHaveTextContent("203.0.113.10");
    expect(screen.getByTestId("audit-access-context-1")).toHaveTextContent("Hermes/1.2.3 (test-agent)");
    expect(screen.getByTestId("audit-detail-caller-1")).toHaveTextContent("调用方");
    expect(screen.getByTestId("audit-detail-decision-1")).toHaveTextContent("裁决与权限");
    expect(screen.getByTestId("audit-detail-request-1")).toHaveTextContent("请求与结果");
    expect(screen.getByTestId("audit-detail-forensics-1")).toHaveTextContent("关联取证");
    expect(screen.getByTestId("audit-detail-caller-1")).toHaveTextContent("访问 IP");
    expect(screen.getByTestId("audit-detail-caller-1")).toHaveTextContent("203.0.113.10");
    expect(screen.getByTestId("audit-detail-caller-1")).toHaveTextContent("User-Agent");
    expect(screen.getByTestId("audit-detail-caller-1")).toHaveTextContent("Hermes/1.2.3 (test-agent)");
    expect(screen.getByTestId("audit-detail-caller-1")).toHaveTextContent("Token");
    expect(document.body).toHaveTextContent("hermes-laptop");
    expect(screen.getByTestId("audit-detail-decision-1")).toHaveTextContent("角色");
    expect(document.body).toHaveTextContent("kx_readonly");
    expect(screen.getByTestId("audit-detail-decision-1")).toHaveTextContent("权限快照");
    expect(document.body).toHaveTextContent("7 张有效表");
    expect(screen.getByTestId("audit-detail-request-1")).toHaveTextContent("Args");
    expect(document.body).toHaveTextContent("[REDACTED]");
    expect(document.body).not.toHaveTextContent("super-secret");
    expect(document.body).not.toHaveTextContent("api-key-secret-value");
    expect(document.body).not.toHaveTextContent("private123");
    expect(document.body).not.toHaveTextContent("password=leaked");
    expect(document.body).not.toHaveTextContent("stack trace line");
  });

  it("exposes 调用来源 filter and requests callSource=playground with protocol calls", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/agents")) {
        return new Response(JSON.stringify({ ok: true, data: { agents: [] } }));
      }
      if (url.includes("/api/admin/audit/turns")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              total: 0,
              entries: [],
              summary: { reportedCount: 0, inferredCount: 0, reportedShare: 0 },
              referenceLatency: { windowHours: 168, p95Ms: 0, totalCallsInWindow: 0, slowCallsInFilter: 0 }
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
              summary: { businessCalls: 0, protocolCalls: 1, deniedCalls: 0, dataBearingCalls: 0 },
              entries: [
                {
                  id: 9,
                  ts: "2026-06-20T00:00:00.000Z",
                  userId: "zhangsan",
                  lucyPlatform: "mcp-playground",
                  tool: "tools/list",
                  outcome: "ok",
                  durationMs: 4,
                  requestId: "pg-1",
                  decisionReason: "allowed"
                }
              ]
            }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAudit();
    fireEvent.click(await screen.findByRole("tab", { name: "调用流水" }));
    // Spec 135: callSource filter is now in the advanced panel — open it first
    fireEvent.click(await screen.findByTestId("audit-advanced-filters-toggle"));
    const sourceFilter = await screen.findByTestId("audit-call-source-filter");
    fireEvent.change(sourceFilter, { target: { value: "playground" } });

    await waitFor(() => {
      const call = fetchMock.mock.calls.map((c) => String(c[0])).find((u) => u.includes("callSource=playground"));
      expect(call).toBeTruthy();
      expect(call).toContain("includeProtocol=true");
    });
    fireEvent.click(await screen.findByText("tools/list"));
    expect(await screen.findByTestId("audit-call-source-playground-9")).toHaveTextContent("受控试调");
    expect(screen.queryByRole("columnheader", { name: "调用来源" })).not.toBeInTheDocument();
  });

  it("keeps an exact Token filter visible and applies it to calls and exports", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/agents")) {
        return new Response(JSON.stringify({
          ok: true,
          data: { agents: [{ id: "analyst_zhang", name: "张分析师", enabled: true, tokens: [] }] }
        }));
      }
      if (url.startsWith("/api/admin/audit")) {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            total: 0,
            entries: [],
            summary: { businessCalls: 0, protocolCalls: 0, deniedCalls: 0, dataBearingCalls: 0 }
          }
        }));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAudit("/admin/audit?view=calls&range=7d&user=analyst_zhang&tokenHashPrefix=sha256%3Aaaaa0000");

    const chip = await screen.findByTestId("audit-token-filter");
    expect(chip).toHaveTextContent("sha256:aaaa0000");
    await waitFor(() => {
      const call = fetchMock.mock.calls
        .map((entry) => String(entry[0]))
        .find((url) => url.startsWith("/api/admin/audit?"));
      expect(call).toContain("user=analyst_zhang");
      expect(call).toContain("tokenHashPrefix=sha256%3Aaaaa0000");
    });
    expect(screen.getByTestId("audit-export-current")).toHaveAttribute(
      "href",
      expect.stringContaining("tokenHashPrefix=sha256%3Aaaaa0000")
    );
    expect(screen.getByTestId("audit-export-current")).toHaveTextContent("导出");
    expect(screen.getByTestId("audit-export-current")).toHaveClass("pl-btn--secondary");
    expect(screen.getByTestId("audit-export-current").className).not.toMatch(/pl-btn--primary/);
    const packDiagnostic = screen.getByTestId("audit-export-pack");
    expect(packDiagnostic.getAttribute("href")).toContain("/api/admin/audit/export-pack-v2");
    expect(packDiagnostic.getAttribute("href")).toContain("mode=diagnostic");
    expect(packDiagnostic.getAttribute("href")).toContain("confirmDiagnostic=true");
    expect(packDiagnostic.getAttribute("href")).toContain("userId=analyst_zhang");
    expect(packDiagnostic.getAttribute("href")).not.toContain("tokenHashPrefix=");
    expect(packDiagnostic).toHaveTextContent("导出审计证据包");
    expect(packDiagnostic).toHaveClass("pl-inline-link");
    expect(packDiagnostic.className).not.toMatch(/pl-btn/);
    expect(screen.getByTestId("audit-export-pack-superset-notice")).toHaveTextContent(
      "下列筛选不进入证据包"
    );
    const packComplete = screen.getByTestId("audit-export-pack-complete");
    expect(packComplete.getAttribute("href")).toContain("/api/admin/audit/export-pack-v2");
    expect(packComplete.getAttribute("href")).toContain("mode=complete");
    expect(packComplete.getAttribute("href")).not.toContain("confirmDiagnostic=");
    expect(packComplete.getAttribute("href")).not.toContain("tokenHashPrefix=");
    expect(screen.queryByTestId("audit-export-related")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-export-inquiry-pack")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "近 24 小时" }));
    expect(await screen.findByTestId("audit-token-filter")).toHaveTextContent("sha256:aaaa0000");
    fireEvent.click(screen.getByRole("button", { name: "清除 Token 筛选" }));
    await waitFor(() => expect(screen.queryByTestId("audit-token-filter")).not.toBeInTheDocument());
  });

  it("keeps access grade on the first filter bar and hides connect rows until all grades are selected", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/agents")) {
        return new Response(JSON.stringify({ ok: true, data: { agents: [] } }));
      }
      if (url.includes("/api/admin/audit/turns")) {
        const showVisits = url.includes("inquiryKind=all");
        return new Response(JSON.stringify({
          ok: true,
          data: {
            total: showVisits ? 1 : 0,
            entries: showVisits
              ? [{
                  id: "inf_visit",
                  inquiryNo: 3,
                  inquiryKind: "session_visit",
                  source: "inferred",
                  userId: "zhangsan",
                  startedAt: "2026-08-04T08:00:00.000Z",
                  endedAt: "2026-08-04T08:00:01.000Z",
                  businessCallCount: 0,
                  linkedCallCount: 1,
                  questionSummary: "会话建立：cursor",
                  confidence: "low",
                  tools: ["initialize"],
                  sources: []
                }]
              : [],
            summary: { reportedCount: 0, inferredCount: showVisits ? 1 : 0, reportedShare: 0 },
            kindCounts: { real: 1, unreportedQuery: 1, sessionVisit: 2 },
            referenceLatency: { windowHours: 168, p95Ms: 0, totalCallsInWindow: 0, slowCallsInFilter: 0 }
          }
        }));
      }
      if (url.startsWith("/api/admin/audit")) {
        const showConnect = url.includes("accessGrade=all") || url.includes("accessGrade=connect");
        const entries = [
          {
            id: 21,
            ts: "2026-06-20T00:00:00.000Z",
            userId: "zhangsan",
            tool: "lucy_query",
            accessGrade: "query",
            inquiryNo: 9,
            lucyTurnId: "lucy_q",
            outcome: "ok",
            durationMs: 4,
            requestId: "q"
          },
          ...(showConnect
            ? [{
                id: 22,
                ts: "2026-06-20T00:00:01.000Z",
                userId: "zhangsan",
                tool: "initialize",
                accessGrade: "connect",
                outcome: "ok",
                durationMs: 1,
                requestId: "init"
              }]
            : [])
        ];
        return new Response(JSON.stringify({
          ok: true,
          data: { total: entries.length, entries, summary: { businessCalls: 1, protocolCalls: 1, deniedCalls: 0, dataBearingCalls: 1 } }
        }));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAudit("/admin/audit?view=calls&range=7d");
    const gradeSelect = await screen.findByLabelText("访问等级");
    expect(screen.getByTestId("audit-shared-filters")).toContainElement(gradeSelect);
    expect(screen.queryByTestId("audit-advanced-filters")).not.toBeInTheDocument();
    expect(gradeSelect).toHaveValue("");
    const table = await screen.findByTestId("audit-calls-table");
    expect(table).not.toHaveTextContent("连接");
    expect(table).toHaveTextContent("查数");
    expect(screen.getByTestId("audit-call-turn-id-21")).toHaveTextContent("9");
    expect(fetchMock.mock.calls.map((call) => String(call[0])).find((url) => url.startsWith("/api/admin/audit?"))).not.toContain("accessGrade=");

    fireEvent.click(screen.getByTestId("audit-advanced-filters-toggle"));
    const advanced = screen.getByTestId("audit-advanced-filters");
    expect(advanced).not.toContainElement(gradeSelect);
    expect(within(advanced).getByLabelText("调用来源")).toBeInTheDocument();
    expect(advanced).toContainElement(screen.getByLabelText("事件 ID"));

    fireEvent.change(gradeSelect, { target: { value: "all" } });
    await waitFor(() => {
      const call = fetchMock.mock.calls.map((entry) => String(entry[0])).find((url) => url.includes("accessGrade=all"));
      expect(call).toBeTruthy();
    });
    expect(await screen.findByTestId("audit-call-grade-22")).toHaveTextContent("连接");

    fireEvent.click(screen.getByTestId("audit-clear-filters"));
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((entry) => String(entry[0]));
      const latest = [...urls].reverse().find((url) => url.startsWith("/api/admin/audit?"));
      expect(latest ?? "").not.toContain("accessGrade=");
    });

    fireEvent.click(screen.getByTestId("audit-tab-turns"));
    const turnsTable = await screen.findByTestId("audit-turns-table");
    expect(turnsTable).not.toHaveTextContent("会话建立");
    const kindSelect = screen.getByLabelText("问询种类");
    expect(screen.getByTestId("audit-shared-filters")).toContainElement(kindSelect);
    fireEvent.click(screen.getByTestId("audit-advanced-filters-toggle"));
    const source = screen.getByLabelText("来源类型");
    expect(screen.getByTestId("audit-advanced-filters")).toContainElement(source);
    expect(within(source).getByRole("option", { name: "用户原始问询" })).toBeInTheDocument();
    expect(within(source).getByRole("option", { name: "系统推断问询" })).toBeInTheDocument();
    expect(screen.getByTestId("audit-advanced-filters")).not.toContainElement(kindSelect);
  });

  it("SC-29 — 深链 view=calls 解析后列表请求带上 inquiryKind／accessGrade／user", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/agents")) {
        return new Response(JSON.stringify({ ok: true, data: { agents: [] } }));
      }
      if (url.startsWith("/api/admin/audit?")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              total: 0,
              entries: [],
              summary: {
                businessCalls: 0,
                protocolCalls: 0,
                deniedCalls: 0,
                dataBearingCalls: 0
              }
            }
          })
        );
      }
      if (url.includes("/api/admin/audit/turns")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              total: 0,
              entries: [],
              summary: { reportedCount: 0, inferredCount: 0, reportedShare: 0 },
              kindCounts: { real: 0, unreportedQuery: 0, sessionVisit: 0 },
              referenceLatency: {
                windowHours: 24,
                p95Ms: 0,
                totalCallsInWindow: 0,
                slowCallsInFilter: 0
              }
            }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAudit(
      "/admin/audit?view=calls&hours=24&inquiryKind=real&accessGrade=all&user=hehe"
    );
    await waitFor(() => {
      const callUrl = fetchMock.mock.calls
        .map((entry) => String(entry[0]))
        .find((url) => url.startsWith("/api/admin/audit?"));
      expect(callUrl).toBeTruthy();
      expect(callUrl).toContain("inquiryKind=real");
      expect(callUrl).toContain("accessGrade=all");
      expect(callUrl).toContain("user=hehe");
    });
  });

  it("maps evidence pack v2 URLs to from/until/userId with diagnostic default", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/agents")) {
        return new Response(JSON.stringify({ ok: true, data: { agents: [] } }));
      }
      if (url.startsWith("/api/admin/audit")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              total: 0,
              entries: [],
              summary: { businessCalls: 0, protocolCalls: 0, deniedCalls: 0, dataBearingCalls: 0 }
            }
          })
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAudit("/admin/audit?view=calls&range=7d&user=hehe");
    await waitFor(() => {
      expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith("/api/admin/audit?"))).toBe(true);
    });
    const diagnosticHref = screen.getByTestId("audit-export-pack").getAttribute("href") ?? "";
    expect(diagnosticHref).toContain("export-pack-v2");
    expect(diagnosticHref).toContain("mode=diagnostic");
    expect(diagnosticHref).toContain("confirmDiagnostic=true");
    expect(diagnosticHref).toContain("userId=hehe");
    expect(diagnosticHref).not.toContain("user=hehe");
    expect(diagnosticHref).not.toContain("since=");
    expect(screen.queryByTestId("audit-export-pack-superset-notice")).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("SOX");
    expect(document.body).not.toHaveTextContent("正式保全");
  });

  it("renders auth_failure rows without crashing the calls view", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/audit/turns")) {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            total: 0,
            entries: [],
            summary: { reportedCount: 0, inferredCount: 0, reportedShare: 0 },
            referenceLatency: { windowHours: 720, p95Ms: 0, totalCallsInWindow: 0, slowCallsInFilter: 0 }
          }
        }));
      }
      if (url.includes("/api/admin/agents")) {
        return new Response(JSON.stringify({ ok: true, data: { agents: [] } }));
      }
      if (url.startsWith("/api/admin/audit")) {
        return new Response(JSON.stringify({
          ok: true,
          data: {
            total: 1,
            projection: { complete: true, cursor: 1, latestSeq: 1, lag: 0, delayMs: 0 },
            entries: [
              {
                id: 1,
                eventType: "auth_failure",
                ts: "2026-11-18T00:17:32.241Z",
                reason: "token_unrecognized",
                clientIp: "203.0.113.10",
                userAgent: "Python-urllib/3.9",
                tokenHashPrefix: "sha256:31427b4e2092"
              },
              {
                id: 7,
                eventType: "call",
                ts: "2026-11-18T00:16:47.987Z",
                userId: "demo_agent",
                tool: "lucy_query",
                outcome: "ok",
                durationMs: 12,
                requestId: "req-7",
                primaryStatus: "ok"
              }
            ],
            summary: {
              businessCalls: 1,
              protocolCalls: 0,
              deniedCalls: 0,
              dataBearingCalls: 1
            }
          }
        }));
      }
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAudit("/admin/audit?range=30d&view=calls");
    expect(await screen.findByRole("heading", { name: "访问日志" })).toBeInTheDocument();
    const authRow = await screen.findByTestId("audit-auth-failure-row-1");
    expect(within(authRow).getAllByText("token_unrecognized").length).toBeGreaterThan(0);
    expect(within(authRow).getByText("鉴权失败")).toBeInTheDocument();
    expect(screen.getByTestId("audit-call-action-7")).toHaveTextContent("查数");
    expect(screen.queryByText("页面资源加载失败")).not.toBeInTheDocument();
  });
});
