// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Audit } from "../pages/admin/Audit";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}));

function renderAudit(initialEntry = "/admin/audit") {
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
    readToken: "tok_default",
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
      interactive: 0,
      integration: 0,
      probe: 0,
      unclassified: 0
    },
    completeness: {
      currentWriteHealth: {
        observedAt: "2026-12-17T00:00:00.000Z",
        windowMinutes: 15,
        failures: 0
      },
      historical: {
        observedAt: "2026-12-17T00:00:00.000Z",
        since: "2026-12-16T22:00:00.000Z",
        until: "2026-12-17T00:00:00.000Z",
        missing: 0,
        duplicate: 0,
        noTerminal: 0,
        metadataOnly: 0,
        pendingWindows: []
      },
      evictions: {
        observedAt: "2026-12-17T00:00:00.000Z",
        ranges: []
      }
    },
    ...overrides
  };
}

function turnEntry(id: string, index = 0) {
  return {
    id,
    inquiryNo: 100 + index,
    source: "reported",
    userId: "u-1",
    client: "claude-code",
    sessionId: "sess-1",
    startedAt: "2026-12-17T00:00:00.000Z",
    endedAt: "2026-12-17T00:00:01.000Z",
    turnSpanMs: 1000,
    totalCallDurationMs: 500,
    inquiryKind: "real",
    questionSummary: `question ${id}`,
    linkedCallCount: 1,
    sources: [],
    outcomeSummary: { ok: 1, error: 0, denied: 0, budgetStop: 0 },
    trace: {
      schema_version: 1,
      accessClass: "interactive",
      questionState: "reported",
      resultShapes: []
    }
  };
}

function callEntry(id: number) {
  return {
    id,
    eventType: "call",
    ts: "2026-12-17T00:00:00.000Z",
    userId: "u-1",
    tool: "lucy_query",
    outcome: "ok",
    durationMs: 10,
    requestId: `req-${id}`
  };
}

function buildTurnsData(overrides: Record<string, unknown> = {}) {
  return {
    total: 100,
    totalExact: true,
    partialScan: false,
    hasMore: true,
    scannedRows: 0,
    entries: [turnEntry("lucy_turn_1", 0)],
    kindCounts: { real: 1, unreportedQuery: 0, sessionVisit: 0 },
    summary: { reportedCount: 1, inferredCount: 0, reportedShare: 1 },
    referenceLatency: { windowHours: 168, p95Ms: 0, totalCallsInWindow: 0, slowCallsInFilter: 0 },
    projection: { complete: true },
    traceRead: buildTraceReadBlock({ readToken: "tok_turns" }),
    ...overrides
  };
}

function buildCallsData(overrides: Record<string, unknown> = {}) {
  return {
    total: 100,
    totalExact: true,
    partialScan: false,
    hasMore: true,
    scannedRows: 0,
    entries: [callEntry(1)],
    authFailureCount: 0,
    summary: null,
    summaryDegraded: false,
    effectiveWindow: { since: "2026-12-10T00:00:00.000Z", until: "2026-12-11T00:00:00.000Z", defaulted: false },
    traceRead: buildTraceReadBlock({
      readToken: "tok_calls",
      filters: {
        since: "2026-12-09T00:00:00.000Z",
        until: "2026-12-16T00:00:00.000Z",
        accessClass: "all"
      }
    }),
    ...overrides
  };
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, ...(status >= 400 ? { error: data } : { data }) }), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("REQ-0314 T5 — Audit.tsx pagination readToken, errors, degradation", () => {
  it("sends readToken and frozen since/until from page 0 when paging turns", async () => {
    const listUrls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === "/api/admin/agents") {
          return jsonResponse({ agents: [], version: 1, summary: {} });
        }
        if (url.pathname === "/api/admin/audit/facets") {
          const facet = url.searchParams.get("facet") ?? "accessClass";
          return jsonResponse({
            schema_version: 1,
            view: url.searchParams.get("view") ?? "turns",
            facet,
            readToken: url.searchParams.get("readToken") ?? "tok_turns",
            status: "ready",
            values: [{ value: "interactive", count: 1 }],
            reason: null,
            observedAt: "2026-12-17T00:00:00.000Z"
          });
        }
        if (url.pathname === "/api/admin/audit/turns") {
          listUrls.push(url);
          const offset = Number(url.searchParams.get("offset") ?? "0");
          return jsonResponse(buildTurnsData({
            entries: [turnEntry(offset === 0 ? "lucy_turn_1" : "lucy_turn_2", offset)]
          }));
        }
        return jsonResponse({});
      })
    );

    renderAudit("/admin/audit");
    await waitFor(() => {
      expect(screen.getByTestId("audit-turn-row-lucy_turn_1")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "下一页 ›" }));
    await waitFor(() => {
      expect(listUrls.some((url) => url.searchParams.get("offset") === "50")).toBe(true);
    });
    const page2 = listUrls.find((url) => url.searchParams.get("offset") === "50")!;
    expect(page2.searchParams.get("readToken")).toBe("tok_turns");
    expect(page2.searchParams.get("since")).toBe("2026-12-10T00:00:00.000Z");
    expect(page2.searchParams.get("until")).toBe("2026-12-17T00:00:00.000Z");
    expect(page2.searchParams.get("accessClass")).toBe("interactive");
    await waitFor(() => {
      expect(screen.getByTestId("audit-turn-row-lucy_turn_2")).toBeInTheDocument();
    });
  });

  it("sends readToken and frozen since/until from page 0 when paging calls", async () => {
    const listUrls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === "/api/admin/agents") {
          return jsonResponse({ agents: [], version: 1, summary: {} });
        }
        if (url.pathname === "/api/admin/audit/facets") {
          const facet = url.searchParams.get("facet") ?? "accessClass";
          return jsonResponse({
            schema_version: 1,
            view: url.searchParams.get("view") ?? "calls",
            facet,
            readToken: url.searchParams.get("readToken") ?? "tok_calls",
            status: "ready",
            values: [],
            reason: null,
            observedAt: "2026-12-17T00:00:00.000Z"
          });
        }
        if (url.pathname === "/api/admin/audit") {
          if (url.searchParams.get("includeSummary") === "1") {
            return jsonResponse({ total: 100, entries: [], summary: null, summaryDegraded: false });
          }
          listUrls.push(url);
          const offset = Number(url.searchParams.get("offset") ?? "0");
          return jsonResponse(buildCallsData({
            entries: [callEntry(offset === 0 ? 1 : 2)]
          }));
        }
        return jsonResponse({});
      })
    );

    renderAudit("/admin/audit?view=calls&range=24h");
    await waitFor(() => {
      expect(screen.getByTestId("audit-call-action-1")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "下一页 ›" }));
    await waitFor(() => {
      expect(listUrls.some((url) => url.searchParams.get("offset") === "50")).toBe(true);
    });
    const page2 = listUrls.find((url) => url.searchParams.get("offset") === "50")!;
    expect(page2.searchParams.get("readToken")).toBe("tok_calls");
    expect(page2.searchParams.get("since")).toBe("2026-12-09T00:00:00.000Z");
    expect(page2.searchParams.get("until")).toBe("2026-12-16T00:00:00.000Z");
    expect(page2.searchParams.get("accessClass")).toBe("all");
    await waitFor(() => {
      expect(screen.getByTestId("audit-call-action-2")).toBeInTheDocument();
    });
  });

  it("shows the error banner on turns and calls with 切回 7 天, and stops turns retry/polling on 400", async () => {
    vi.useFakeTimers();
    let turnsFetches = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === "/api/admin/agents") {
          return jsonResponse({ agents: [], version: 1, summary: {} });
        }
        if (url.pathname === "/api/admin/audit/turns") {
          turnsFetches += 1;
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: "AUDIT_TIME_RANGE_EXCEEDED",
                message: "单次审计查询时间窗不能超过 31 天",
                detail: { maxDays: 31, requestedDays: 45 },
                retryable: false
              }
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          );
        }
        return jsonResponse({});
      })
    );

    renderAudit("/admin/audit");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
    });
    expect(screen.getByTestId("audit-query-error-notice")).toHaveTextContent("31 天");
    expect(screen.getByTestId("audit-query-error-notice")).toHaveTextContent("45");
    expect(screen.getByTestId("audit-error-switch-7d")).toBeInTheDocument();
    expect(turnsFetches).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    // retry: false and the 30s poll stops on a non-retryable 400.
    expect(turnsFetches).toBe(1);

    cleanup();
    vi.useRealTimers();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === "/api/admin/agents") {
          return jsonResponse({ agents: [], version: 1, summary: {} });
        }
        if (url.pathname === "/api/admin/audit") {
          if (url.searchParams.get("includeSummary") === "1") {
            return jsonResponse({ total: 0, entries: [], summary: null, summaryDegraded: false });
          }
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: "AUDIT_TIME_RANGE_EXCEEDED",
                message: "单次审计查询时间窗不能超过 31 天",
                detail: { maxDays: 31, requestedDays: 45 },
                retryable: false
              }
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          );
        }
        return jsonResponse({});
      })
    );
    renderAudit("/admin/audit?view=calls&range=24h");
    await waitFor(() => {
      expect(screen.getByTestId("audit-query-error-notice")).toHaveTextContent("31 天");
    });
    expect(screen.getByTestId("audit-error-switch-7d")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("audit-error-switch-7d"));
    expect(screen.getByTestId("probe-location").getAttribute("data-search")).toContain("range=7d");
  });

  it("shows partial-scan notice and resets to page 1 on 409 VIEW_EXPIRED", async () => {
    const listUrls: URL[] = [];
    let page1Hits = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === "/api/admin/agents") {
          return jsonResponse({ agents: [], version: 1, summary: {} });
        }
        if (url.pathname === "/api/admin/audit/facets") {
          const facet = url.searchParams.get("facet") ?? "accessClass";
          return jsonResponse({
            schema_version: 1,
            view: "turns",
            facet,
            readToken: url.searchParams.get("readToken") ?? "tok_turns",
            status: "ready",
            values: [],
            reason: null,
            observedAt: "2026-12-17T00:00:00.000Z"
          });
        }
        if (url.pathname === "/api/admin/audit/turns") {
          listUrls.push(url);
          const offset = Number(url.searchParams.get("offset") ?? "0");
          if (offset > 0) {
            page1Hits += 1;
            return new Response(
              JSON.stringify({
                ok: false,
                error: { code: "AUDIT_READ_VIEW_EXPIRED", message: "访问日志已更新，请刷新后继续", retryable: true }
              }),
              { status: 409, headers: { "Content-Type": "application/json" } }
            );
          }
          return jsonResponse(buildTurnsData({
            total: 1,
            totalExact: false,
            partialScan: true,
            hasMore: true,
            scannedRows: 50_000,
            entries: [turnEntry("lucy_turn_1", 0)]
          }));
        }
        return jsonResponse({});
      })
    );

    renderAudit("/admin/audit");
    await waitFor(() => {
      expect(screen.getByTestId("audit-partial-scan-notice")).toBeInTheDocument();
    });
    expect(screen.getByTestId("audit-pagination-summary")).toHaveTextContent("有界结果");
    expect(screen.getByTestId("audit-pagination-summary")).toHaveTextContent("50000");
    const nextButton = screen.getByRole("button", { name: "下一页 ›" });
    expect(nextButton).toBeEnabled();

    fireEvent.click(nextButton);
    await waitFor(() => {
      expect(screen.getByTestId("audit-pagination-expired-notice")).toBeInTheDocument();
    });
    expect(page1Hits).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId("audit-pagination-reset")).toHaveTextContent("刷新第 1 页");

    const beforeReset = listUrls.length;
    fireEvent.click(screen.getByTestId("audit-pagination-reset"));
    await waitFor(() => {
      expect(listUrls.length).toBeGreaterThan(beforeReset);
    });
    const afterReset = listUrls[listUrls.length - 1]!;
    expect(afterReset.searchParams.get("offset")).toBe("0");
    expect(afterReset.searchParams.get("readToken")).toBeNull();
    await waitFor(() => {
      expect(screen.getByTestId("audit-partial-scan-notice")).toBeInTheDocument();
    });
  });

  it("fires exactly one turns request (30d hours + 30d since) when clicking 近 30 天", async () => {
    const turnsUrls: URL[] = [];
    let recordTurns = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === "/api/admin/agents") {
          return jsonResponse({ agents: [], version: 1, summary: {} });
        }
        if (url.pathname === "/api/admin/audit/facets") {
          const facet = url.searchParams.get("facet") ?? "accessClass";
          return jsonResponse({
            schema_version: 1,
            view: url.searchParams.get("view") ?? "turns",
            facet,
            readToken: url.searchParams.get("readToken") ?? "tok_turns",
            status: "ready",
            values: [],
            reason: null,
            observedAt: "2026-12-17T00:00:00.000Z"
          });
        }
        if (url.pathname === "/api/admin/audit/turns") {
          if (recordTurns) turnsUrls.push(url);
          return jsonResponse(buildTurnsData());
        }
        return jsonResponse({});
      })
    );

    renderAudit("/admin/audit");
    await waitFor(() => {
      expect(screen.getByTestId("audit-turn-row-lucy_turn_1")).toBeInTheDocument();
    });

    recordTurns = true;
    fireEvent.click(screen.getByRole("button", { name: "近 30 天" }));
    await waitFor(() => {
      expect(turnsUrls).toHaveLength(1);
    });
    // Give React effects a chance to fire any redundant second request.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(turnsUrls).toHaveLength(1);
    const request = turnsUrls[0]!;
    expect(request.searchParams.get("hours")).toBe("720");
    const sinceIso = request.searchParams.get("since");
    expect(sinceIso).toEqual(expect.any(String));
    const ageDays = (Date.now() - Date.parse(sinceIso!)) / 86_400_000;
    expect(ageDays).toBeGreaterThan(28.9);
    expect(ageDays).toBeLessThan(30.1);
  });

  it("stops 30s polling on 409 AUDIT_READ_VIEW_EXPIRED until page 1 is refreshed", async () => {
    vi.useFakeTimers();
    const listUrls: URL[] = [];
    let expiredHits = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname === "/api/admin/agents") {
          return jsonResponse({ agents: [], version: 1, summary: {} });
        }
        if (url.pathname === "/api/admin/audit/facets") {
          const facet = url.searchParams.get("facet") ?? "accessClass";
          return jsonResponse({
            schema_version: 1,
            view: "turns",
            facet,
            readToken: url.searchParams.get("readToken") ?? "tok_turns",
            status: "ready",
            values: [],
            reason: null,
            observedAt: "2026-12-17T00:00:00.000Z"
          });
        }
        if (url.pathname === "/api/admin/audit/turns") {
          listUrls.push(url);
          const offset = Number(url.searchParams.get("offset") ?? "0");
          if (offset > 0) {
            expiredHits += 1;
            return new Response(
              JSON.stringify({
                ok: false,
                error: { code: "AUDIT_READ_VIEW_EXPIRED", message: "访问日志已更新，请刷新后继续", retryable: true }
              }),
              { status: 409, headers: { "Content-Type": "application/json" } }
            );
          }
          return jsonResponse(buildTurnsData({
            total: 100,
            hasMore: true,
            entries: [turnEntry("lucy_turn_1", 0)]
          }));
        }
        return jsonResponse({});
      })
    );

    renderAudit("/admin/audit");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("audit-turn-row-lucy_turn_1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "下一页 ›" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("audit-pagination-expired-notice")).toBeInTheDocument();
    expect(expiredHits).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(expiredHits).toBe(1);

    fireEvent.click(screen.getByTestId("audit-pagination-reset"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const afterReset = listUrls[listUrls.length - 1]!;
    expect(afterReset.searchParams.get("offset")).toBe("0");
    expect(afterReset.searchParams.get("readToken")).toBeNull();
  });
});
