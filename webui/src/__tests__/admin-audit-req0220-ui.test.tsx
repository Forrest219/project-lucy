// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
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
    const details: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/admin/agents")) {
          return new Response(JSON.stringify({ ok: true, data: { agents: [], version: 1, summary: {} } }));
        }
        if (url.includes("/api/admin/audit/turns/lucy_deep_1")) {
          details.push(new URL(url, "http://localhost"));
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
    await waitFor(() => expect(details.length).toBeGreaterThan(0));
    expect(details[0]!.searchParams.getAll("traceSchema")).toEqual(["1"]);
    expect(details[0]!.searchParams.get("stepOffset")).toBe("0");
    expect(details[0]!.searchParams.get("nextOffset")).toBe("0");
    fireEvent.click(screen.getByTestId("audit-direct-link-clear-filters"));
    expect(screen.getByTestId("probe-location").getAttribute("data-search")).not.toContain("outcome=error");
  });
});

describe("DTO-4 read conflicts", () => {
  function conflictServer(view: string, failure = 409, facetTokens: Array<string | null> = []) {
    const lists: URL[] = [];
    const path = view === "turns" ? "/api/admin/audit/turns" : "/api/admin/audit";
    const ok = (data: object) => new Response(JSON.stringify({ ok: true, data }));
    const error = (status: number, code: string) =>
      new Response(JSON.stringify({ ok: false, error: { code, message: code } }), { status });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      const q = url.searchParams;
      if (url.pathname === "/api/admin/agents") return ok({ agents: [], version: 1, summary: {} });
      if (url.pathname === "/api/admin/audit/facets") {
        facetTokens.push(q.get("readToken"));
        if (lists.length <= 2) return error(409, "AUDIT_READ_VIEW_INVALIDATED");
        return ok({ status: "ready", values: [] });
      }
      if (url.pathname === path && !q.has("includeSummary")) {
        lists.push(url);
        const trace = q.has("traceSchema");
        if (failure === 503 && trace) return error(503, "AUDIT_TRACE_READ_TIMEOUT");
        return ok({ total: 0, entries: [], projection: { complete: true },
          traceRead: trace ? buildTraceReadBlock({ readToken: "round-" + lists.length }) : undefined });
      }
      return ok({});
    }));
    renderAuditWithProbe("/admin/audit?view=" + view + "&range=7d&tool=lucy_query&outcome=ok&accessClass=all");
    return lists;
  }

  it.each(["turns", "calls"])("holds %s after two conflicts until manual recovery", async view => {
    const lists = conflictServer(view);
    await screen.findByTestId("audit-trace-facets-stale");
    expect(lists).toHaveLength(2);
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    expect(lists).toHaveLength(2);
    fireEvent.click(screen.getByTestId("audit-trace-facets-manual-refresh"));
    await waitFor(() => expect(lists).toHaveLength(3));
    expect(lists[2].searchParams.has("readToken")).toBe(false);
    expect(lists[2].searchParams.get("tool")).toBe("lucy_query");
    expect(screen.queryByTestId("audit-trace-facets-stale")).toBeNull();
  });

  it.each(["turns", "calls"])("pauses %s as soon as the stale notice is visible", async view => {
    // Dispatch browser events in the first microtask after the notice commits.
    // A findBy* wait alone can miss the interval before passive effects run.
    let dispatched = false;
    const observer = new MutationObserver(() => {
      if (!screen.queryByTestId("audit-trace-facets-stale")) return;
      observer.disconnect();
      window.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      dispatched = true;
    });
    observer.observe(document.body, { subtree: true, childList: true });
    try {
      const facetTokens: Array<string | null> = [];
      const lists = conflictServer(view, 409, facetTokens);
      await screen.findByTestId("audit-trace-facets-stale");
      expect(dispatched).toBe(true);
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 50));
      });
      expect(new Set(facetTokens)).toEqual(new Set(["round-1", "round-2"]));
      expect(lists).toHaveLength(2);
      fireEvent.click(screen.getByTestId("audit-trace-facets-manual-refresh"));
      await waitFor(() => expect(facetTokens).toContain("round-3"));
      expect(lists).toHaveLength(3);
      expect(lists[2].searchParams.has("readToken")).toBe(false);
      expect(screen.queryByTestId("audit-trace-facets-stale")).toBeNull();
    } finally {
      observer.disconnect();
    }
  });

  it.each(["turns", "calls"])("starts a fresh %s read when the user changes the filter after conflicts", async view => {
    const lists = conflictServer(view);
    await screen.findByTestId("audit-trace-facets-stale");
    fireEvent.click(screen.getByTestId("audit-access-class-probe"));
    await waitFor(() => expect(lists.at(-1)!.searchParams.get("accessClass")).toBe("probe"));
    expect(screen.queryByTestId("audit-trace-facets-stale")).toBeNull();
    expect(lists).toHaveLength(3);
  });

  it.each([409, 503])("offers the original paged list after %i and preserves the enhanced filters for return", async failure => {
    const lists = conflictServer("turns", failure);
    fireEvent.click(await screen.findByTestId("audit-trace-use-legacy"));
    expect(await screen.findByTestId("audit-trace-fallback-notice")).toHaveTextContent("计数");
    const q = lists.at(-1)!.searchParams;
    expect(q.has("traceSchema") || q.has("readToken") || q.has("accessClass")).toBe(false);
    expect(q.get("outcome")).toBe("ok");
    expect(screen.getByTestId("probe-location").getAttribute("data-search")).toContain("accessClass=all");
    fireEvent.click(screen.getByTestId("audit-trace-restore"));
    await waitFor(() => expect(lists.at(-1)!.searchParams.get("traceSchema")).toBe("1"));
    expect(lists.at(-1)!.searchParams.get("accessClass")).toBe("all");
  });
});
