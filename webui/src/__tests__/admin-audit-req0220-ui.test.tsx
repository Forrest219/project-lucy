// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Audit } from "../pages/admin/Audit";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn()
}));

vi.mock("sonner", () => ({
  toast: toastMock
}));

function renderAuditWithProbe(initialEntry = "/admin/audit") {
  function Probe() {
    const location = useLocation();
    return <div data-testid="probe-location" data-search={location.search} />;
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route
            path="/admin/audit"
            element={
              <>
                <Audit />
                <Probe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function buildTraceReadBlock(overrides: Record<string, unknown> = {}) {
  return {
    schema_version: 1,
    readToken: "tok_test_1",
    filters: {
      since: "2026-12-10T00:00:00.000Z",
      until: "2026-12-17T00:00:00.000Z",
      accessClass: "interactive"
    },
    watermark: {
      maxCallId: 100,
      maxInquiryNo: 10,
      maxAuthFailureId: 0,
      maxLedgerSeq: 50,
      sopCursor: 50,
      asOfNow: "2026-12-17T00:00:00.000Z",
      liveReadSeq: 1,
      membershipGeneration: 0,
      bootId: "boot-1",
      issuedAt: "2026-12-17T00:00:00.000Z",
      expiresAt: "2026-12-17T00:02:00.000Z"
    },
    hiddenCounts: {
      interactive: 1,
      integration: 3,
      probe: 2,
      unclassified: 4
    },
    completeness: {
      currentWriteHealth: {
        observedAt: "2026-12-17T00:00:00.000Z",
        windowMinutes: 15,
        failures: 2
      },
      historical: {
        observedAt: "2026-12-17T00:00:00.000Z",
        since: "2026-12-16T22:00:00.000Z",
        until: "2026-12-17T00:00:00.000Z",
        missing: 1,
        duplicate: 0,
        noTerminal: 1,
        metadataOnly: 2,
        pendingWindows: []
      },
      evictions: {
        observedAt: "2026-12-17T00:00:00.000Z",
        ranges: [
          {
            from: "2026-12-15T00:00:00.000Z",
            to: "2026-12-15T02:00:00.000Z",
            count: 7,
            maintenanceId: 9,
            observedAt: "2026-12-16T00:00:00.000Z"
          }
        ]
      }
    },
    ...overrides
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("REQ-0220 Audit main list enhanced UI", () => {
  it("renders access-class filter, shape shortcuts, hidden counts, completeness notices, and facets", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes("/api/admin/agents")) {
          return new Response(JSON.stringify({ ok: true, data: { agents: [], version: 1, summary: {} } }));
        }
        if (url.includes("/api/admin/audit/facets")) {
          const parsed = new URL(url, "http://localhost");
          const facet = parsed.searchParams.get("facet") ?? "accessClass";
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                schema_version: 1,
                view: "turns",
                facet,
                readToken: "tok_test_1",
                status: "ready",
                values: facet === "accessClass"
                  ? [{ value: "interactive", count: 1 }, { value: "integration", count: 3 }]
                  : [{ value: "ok", count: 1 }],
                reason: null,
                observedAt: "2026-12-17T00:00:00.000Z"
              }
            })
          );
        }
        if (url.includes("/api/admin/audit/turns")) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                total: 1,
                entries: [
                  {
                    id: "lucy_turn_1",
                    inquiryNo: 101,
                    source: "reported",
                    userId: "u-1",
                    client: "claude-code",
                    sessionId: "sess-1",
                    startedAt: "2026-12-17T00:00:00.000Z",
                    endedAt: "2026-12-17T00:00:01.000Z",
                    turnSpanMs: 1000,
                    totalCallDurationMs: 500,
                    inquiryKind: "real",
                    questionSummary: "华东销售额",
                    linkedCallCount: 1,
                    sources: [],
                    outcomeSummary: { ok: 1, error: 0, denied: 0, budgetStop: 0 },
                    trace: {
                      schema_version: 1,
                      accessClass: "interactive",
                      questionState: "reported",
                      resultShapes: ["fail_then_ok"]
                    }
                  }
                ],
                kindCounts: { real: 1, unreportedQuery: 0, sessionVisit: 0 },
                projection: { complete: true },
                traceRead: buildTraceReadBlock()
              }
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: {} }));
      })
    );

    renderAuditWithProbe("/admin/audit");

    // D2: access-class segmented control defaults to interactive on turns view
    expect(screen.getByTestId("audit-access-class-filter")).toBeInTheDocument();
    expect(screen.getByTestId("audit-access-class-interactive")).toHaveAttribute("aria-pressed", "true");

    // D4: four shape shortcuts rendered on turns view
    expect(screen.getByTestId("audit-shape-fail_then_ok")).toBeInTheDocument();
    expect(screen.getByTestId("audit-shape-all_failed")).toBeInTheDocument();
    expect(screen.getByTestId("audit-shape-budget_stop")).toBeInTheDocument();
    expect(screen.getByTestId("audit-shape-truncated_delivery")).toBeInTheDocument();

    // D2 hidden notice + D9 completeness notices + D3 facets panel
    await waitFor(() => {
      expect(screen.getByTestId("audit-trace-hidden-access")).toHaveTextContent("另有集成 3 条、探针 2 条、未分类 4 条未显示");
    });
    expect(screen.getByTestId("audit-trace-health-notice")).toHaveTextContent("最近 15 分钟有 2 次写入失败");
    expect(screen.getByTestId("audit-trace-historical-notice")).toHaveTextContent("漏记 1");
    expect(screen.getByTestId("audit-trace-evictions-notice")).toHaveTextContent("淘汰 7 条");
    await waitFor(() => {
      expect(screen.getByTestId("audit-trace-facets")).toBeInTheDocument();
      expect(screen.getByTestId("audit-trace-facet-option-accessClass-integration")).toHaveTextContent("3");
    });

    // Clicking "切换到全部接入类别" sets accessClass=all in URL
    fireEvent.click(screen.getByTestId("audit-trace-show-all-access-classes"));
    expect(screen.getByTestId("probe-location").getAttribute("data-search")).toContain("accessClass=all");

    // Clicking shape shortcut sets shape=fail_then_ok in URL
    fireEvent.click(screen.getByTestId("audit-shape-fail_then_ok"));
    expect(screen.getByTestId("probe-location").getAttribute("data-search")).toContain("shape=fail_then_ok");

    // Facets requests carry traceSchema=1, readToken, and canonical since/until from traceRead.filters
    const facetCall = requestedUrls.find((u) => u.includes("/api/admin/audit/facets"));
    expect(facetCall).toContain("traceSchema=1");
    expect(facetCall).toContain("readToken=tok_test_1");
    expect(facetCall).toContain("since=2026-12-10T00%3A00%3A00.000Z");
  });

  it("shows direct-link notice and clear-filters action when deep-linked turn is excluded by active filters", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/admin/agents")) {
          return new Response(JSON.stringify({ ok: true, data: { agents: [], version: 1, summary: {} } }));
        }
        if (url.includes("/api/admin/audit/turns/lucy_deep_1")) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                id: "lucy_deep_1",
                source: "reported",
                userId: "u-1",
                accessLogs: [],
                sources: []
              }
            })
          );
        }
        if (url.includes("/api/admin/audit/association-revisions")) {
          return new Response(JSON.stringify({ ok: true, data: { data: [] } }));
        }
        if (url.includes("/api/admin/audit/turns")) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                total: 0,
                entries: [],
                kindCounts: { real: 0, unreportedQuery: 0, sessionVisit: 0 },
                projection: { complete: true }
              }
            })
          );
        }
        return new Response(JSON.stringify({ ok: true, data: {} }));
      })
    );

    renderAuditWithProbe("/admin/audit?turnId=lucy_deep_1&outcome=error");

    await waitFor(() => {
      expect(screen.getByTestId("audit-direct-link-notice")).toBeInTheDocument();
      expect(screen.getByTestId("audit-direct-link-excluded")).toHaveTextContent("已按链接直达，当前筛选未包含该记录");
    });
    expect(screen.getByTestId("audit-access-class-all")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("audit-direct-link-clear-filters"));
    expect(screen.getByTestId("probe-location").getAttribute("data-search")).not.toContain("outcome=error");
  });
});
