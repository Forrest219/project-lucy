// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Audit } from "../pages/admin/Audit";
import { buildAuditCallsHref, CallMonitor } from "../pages/ops/CallMonitor";
import { formatConfigAuditTs } from "../lib/configAuditLabels";

vi.mock("sonner", () => ({
  toast: {
    message: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn()
  }
}));

const MONITOR_SINCE = "2026-12-30T10:00:00.123Z";
const MONITOR_UNTIL = "2026-12-31T10:00:00.456Z";
const FRESH_SINCE = "2026-12-31T11:00:00.789Z";
const FRESH_UNTIL = "2027-01-01T11:00:00.012Z";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.localStorage.clear();
});

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: true, data }), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function errorResponse(status: number, code: string, message: string) {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function renderWithRouter(element: React.ReactNode, initialUrl: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <LocationProbe />
        {element}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function monitorPayload(overrides: {
  since?: string;
  until?: string;
  topTools?: Array<Record<string, unknown>>;
} = {}) {
  return {
    generatedAt: overrides.until ?? MONITOR_UNTIL,
    window: {
      range: "24h",
      timeZone: "Asia/Shanghai",
      bucket: "hour",
      bucketCount: 24,
      since: overrides.since ?? MONITOR_SINCE,
      until: overrides.until ?? MONITOR_UNTIL,
      slowMs: 1000
    },
    series: [],
    traffic: {
      businessCalls: 12,
      okCalls: 8,
      errorCalls: 2,
      deniedCalls: 2,
      successRate: 0.67,
      errorRate: 0.17,
      deniedRate: 0.17
    },
    latency: { p50Ms: 40, p95Ms: 2200, slowCalls: 3 },
    slo: {
      thresholds: { p95LatencyMs: 1000, maxErrorRate: 0.02, maxDeniedRate: 0.1 },
      status: "warn",
      violations: ["latency_p95"]
    },
    topTools: overrides.topTools ?? [
      {
        tool: "data_query_run",
        calls: 8,
        errors: 2,
        denied: 1,
        canonicalName: "data_query_run",
        capabilityId: "cap.data.query.run",
        recordedTools: ["data_query_run", "lucy_query"],
        snapshotRef: "snap-cap-1"
      },
      {
        tool: "custom_probe",
        calls: 4,
        errors: 0,
        denied: 1,
        canonicalName: null,
        capabilityId: null,
        snapshotRef: "snap-record-1"
      }
    ],
    recentFailures: [
      {
        id: 9,
        ts: "2026-12-31T09:00:00.123Z",
        tool: "lucy_query",
        outcome: "error",
        durationMs: 1200,
        userId: "agent-a",
        requestId: "req-1"
      }
    ]
  };
}

const MAPPING_VERSION = "2027-01-01.v1";

function toolEcho(url: URL) {
  const mode = url.searchParams.get("toolMode");
  if (!mode) return {};
  const tool = url.searchParams.get("tool") ?? "";
  const channel = url.searchParams.get("channel") ?? "";
  const mapped = tool === "data_query_run";
  return {
    toolQueryMeta: {
      explicitMode: true,
      mode,
      input: tool,
      mapped,
      capabilityId: mapped ? "cap.data.query.run" : null,
      canonicalName: mapped ? "data_query_run" : null,
      fallbackToRecordWithinMcp: false,
      mappingVersion: MAPPING_VERSION,
      channelScope: mode === "record" || channel === "all" ? "all" : channel === "mcp" ? "mcp" : "mcp",
      supportedToolModes: ["capability", "request", "record"]
    },
    supportedToolModes: ["capability", "request", "record"],
    mappingVersion: MAPPING_VERSION
  };
}

function callEntry(id: number) {
  return {
    id,
    eventType: "call",
    ts: "2026-12-31T09:00:00.123Z",
    userId: "agent-a",
    tool: "data_query_run",
    outcome: "ok",
    durationMs: 12,
    requestId: `req-${id}`,
    primaryStatus: "succeeded"
  };
}

function traceReadBlock(readToken: string, filters: Record<string, unknown>) {
  return {
    schema_version: 1,
    readToken,
    filters,
    watermark: {
      maxCallId: 321,
      maxInquiryNo: 10,
      maxAuthFailureId: 7,
      maxLedgerSeq: 50,
      sopCursor: 50,
      asOfNow: MONITOR_UNTIL,
      liveReadSeq: 1,
      membershipGeneration: 0,
      bootId: "boot-1",
      issuedAt: MONITOR_UNTIL,
      expiresAt: "2026-12-31T10:02:00.456Z"
    },
    hiddenCounts: { interactive: 0, integration: 0, probe: 0, unclassified: 0 },
    completeness: {
      currentWriteHealth: { observedAt: MONITOR_UNTIL, windowMinutes: 15, failures: 0 },
      historical: {
        observedAt: MONITOR_UNTIL,
        since: MONITOR_SINCE,
        until: MONITOR_UNTIL,
        missing: 0,
        duplicate: 0,
        noTerminal: 0,
        metadataOnly: 0,
        pendingWindows: []
      },
      evictions: { observedAt: MONITOR_UNTIL, ranges: [] }
    }
  };
}

describe("REQ-0397 — CallMonitor ranking snapshot links", () => {
  it("attaches each ranking item's snapshotRef to its drilldown link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(monitorPayload())));
    renderWithRouter(<CallMonitor />, "/ops/calls?range=24h");
    await screen.findByTestId("call-monitor-tool-data_query_run");

    const parse = (testId: string) =>
      new URL(screen.getByTestId(testId).getAttribute("href") ?? "", "http://localhost");

    const mapped = parse("call-monitor-tool-data_query_run");
    expect(mapped.pathname).toBe("/admin/audit");
    expect(mapped.searchParams.get("view")).toBe("calls");
    expect(mapped.searchParams.get("since")).toBe(MONITOR_SINCE);
    expect(mapped.searchParams.get("until")).toBe(MONITOR_UNTIL);
    expect(mapped.searchParams.get("channel")).toBe("mcp");
    expect(mapped.searchParams.get("tool")).toBe("data_query_run");
    expect(mapped.searchParams.get("toolMode")).toBe("capability");
    expect(mapped.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");

    const unmapped = parse("call-monitor-tool-custom_probe");
    expect(unmapped.searchParams.get("tool")).toBe("custom_probe");
    expect(unmapped.searchParams.get("toolMode")).toBe("record");
    expect(unmapped.searchParams.get("monitorSnapshot")).toBe("snap-record-1");

    // Existing ordinary links stay ordinary (no snapshot entry).
    const failure = parse("call-monitor-failure-9");
    expect(failure.searchParams.has("monitorSnapshot")).toBe(false);
    expect(failure.searchParams.get("outcome")).toBe("error");
    const errors = parse("call-monitor-link-errors");
    expect(errors.searchParams.has("monitorSnapshot")).toBe(false);
    const denied = parse("call-monitor-link-denied");
    expect(denied.searchParams.has("monitorSnapshot")).toBe(false);

    expect(buildAuditCallsHref({ range: "24h", tool: "x", toolMode: "record", monitorSnapshot: "ref-1" })).toBe(
      "/admin/audit?view=calls&range=24h&tool=x&toolMode=record&monitorSnapshot=ref-1"
    );
    expect(buildAuditCallsHref({ range: "24h", outcome: "error" })).toBe(
      "/admin/audit?view=calls&range=24h&outcome=error"
    );
  });

  it("refuses to degrade a ranking item with a missing or blank snapshotRef into a plain link", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          monitorPayload({
            topTools: [
              { tool: "missing_ref", calls: 3, errors: 0, denied: 0, capabilityId: null },
              { tool: "blank_ref", calls: 2, errors: 0, denied: 0, capabilityId: null, snapshotRef: "   " },
              { tool: "ok_tool", calls: 1, errors: 0, denied: 0, capabilityId: null, snapshotRef: "snap-ok" }
            ]
          })
        )
      )
    );
    renderWithRouter(<CallMonitor />, "/ops/calls?range=24h");
    await screen.findByTestId("call-monitor-tool-ok_tool");

    for (const tool of ["missing_ref", "blank_ref"]) {
      const slot = screen.getByTestId(`call-monitor-tool-${tool}`);
      expect(slot.tagName).not.toBe("A");
      expect(slot).not.toHaveAttribute("href");
      expect(slot).toHaveAttribute("aria-disabled", "true");
      expect(slot).toHaveAttribute("data-snapshot-ref-missing", "true");
    }
    expect(screen.getByTestId("call-monitor-tool-ok_tool").tagName).toBe("A");
    expect(
      new URL(screen.getByTestId("call-monitor-tool-ok_tool").getAttribute("href") ?? "", "http://localhost")
        .searchParams.get("monitorSnapshot")
    ).toBe("snap-ok");
    expect(screen.getAllByText(/快照引用缺失/).length).toBeGreaterThanOrEqual(1);
  });
});

function stubAuditApi(options: {
  listUrls: URL[];
  facetUrls: URL[];
  monitorUrls?: URL[];
  exportUrls?: URL[];
  listResponder?: (url: URL) => Response;
  monitorResponder?: (url: URL) => Response | Promise<Response>;
  exportResponder?: (url: URL) => Response | Promise<Response>;
}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/admin/agents") {
      return jsonResponse({ agents: [], version: 1, summary: {} });
    }
    if (url.pathname === "/api/ops/call-monitor") {
      options.monitorUrls?.push(url);
      return options.monitorResponder
        ? options.monitorResponder(url)
        : jsonResponse(monitorPayload({ since: FRESH_SINCE, until: FRESH_UNTIL }));
    }
    if (url.pathname === "/api/admin/audit/facets") {
      options.facetUrls.push(url);
      return jsonResponse({
        schema_version: 1,
        view: url.searchParams.get("view") ?? "calls",
        facet: url.searchParams.get("facet") ?? "accessClass",
        readToken: url.searchParams.get("readToken") ?? "tok",
        status: "ready",
        values: [],
        reason: null,
        observedAt: MONITOR_UNTIL
      });
    }
    if (url.pathname === "/api/admin/audit/export" || url.pathname === "/api/admin/audit/turns/export") {
      options.exportUrls?.push(url);
      if (options.exportResponder) return options.exportResponder(url);
      return new Response("a,b\n1,2\n", {
        status: 200,
        headers: { "content-type": "text/csv; charset=utf-8" }
      });
    }
    if (url.pathname === "/api/admin/audit/turns") {
      options.listUrls.push(url);
      return jsonResponse({
        total: 0,
        entries: [],
        summary: { reportedCount: 0, inferredCount: 0, reportedShare: 0 },
        projection: { complete: true }
      });
    }
    if (url.pathname === "/api/admin/audit") {
      options.listUrls.push(url);
      if (options.listResponder) return options.listResponder(url);
      if (url.searchParams.has("includeSummary")) {
        return jsonResponse({ total: 1, entries: [] });
      }
      return jsonResponse({
        total: 1,
        entries: [callEntry(1)],
        authFailureCount: 0,
        projection: { complete: true },
        effectiveWindow: { since: MONITOR_SINCE, until: MONITOR_UNTIL, defaulted: false },
        ...toolEcho(url),
        traceRead: traceReadBlock("tok_snapshot", {
          since: url.searchParams.get("since"),
          until: url.searchParams.get("until"),
          channel: url.searchParams.get("channel"),
          tool: url.searchParams.get("tool"),
          toolMode: url.searchParams.get("toolMode"),
          accessClass: "all"
        })
      });
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function snapshotUrl(overrides: Record<string, string> = {}) {
  const params = new URLSearchParams({
    view: "calls",
    range: "24h",
    since: MONITOR_SINCE,
    until: MONITOR_UNTIL,
    channel: "mcp",
    tool: "data_query_run",
    toolMode: "capability",
    monitorSnapshot: "snap-cap-1",
    ...overrides
  });
  return `/admin/audit?${params.toString()}`;
}

describe("REQ-0397 — Audit consumes ranking snapshots", () => {
  it("sends monitorSnapshot on list, pagination and export without requesting fixed facets, and disables conflicting filters", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) {
          return jsonResponse({ total: 60, entries: [] });
        }
        return jsonResponse({
          total: 60,
          entries: Array.from({ length: 50 }, (_, index) => callEntry(index + 1)),
          authFailureCount: 2,
          projection: { complete: true },
          effectiveWindow: { since: MONITOR_SINCE, until: MONITOR_UNTIL, defaulted: false },
          ...toolEcho(url),
          // Server echoes filters WITHOUT monitorSnapshot: frontend must still
          // inject the verified ref on page 2 and export.
          traceRead: traceReadBlock("tok_snap_page", {
            since: url.searchParams.get("since"),
            until: url.searchParams.get("until"),
            channel: url.searchParams.get("channel"),
            tool: url.searchParams.get("tool"),
            toolMode: url.searchParams.get("toolMode"),
            accessClass: "all"
          })
        });
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-call-action-1");

    const listRequest = listUrls.find((url) => !url.searchParams.has("includeSummary"));
    expect(listRequest).toBeTruthy();
    expect(listRequest!.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");
    expect(listRequest!.searchParams.get("since")).toBe(MONITOR_SINCE);
    expect(listRequest!.searchParams.get("until")).toBe(MONITOR_UNTIL);
    expect(listRequest!.searchParams.get("channel")).toBe("mcp");
    expect(listRequest!.searchParams.get("tool")).toBe("data_query_run");
    expect(listRequest!.searchParams.get("toolMode")).toBe("capability");

    // A ranking snapshot fixes its filters: facets are meaningless there, so
    // they are neither requested (backend rejects monitorSnapshot on facets)
    // nor rendered.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(facetUrls).toEqual([]);
    expect(screen.queryByTestId("audit-trace-facets")).not.toBeInTheDocument();

    const notice = screen.getByTestId("audit-monitor-snapshot-notice");
    expect(notice).toHaveAttribute("data-snapshot-state", "active");
    expect(notice.className).toMatch(/flex-wrap/);
    expect(notice.className).toMatch(/min-w-0|max-w-full/);
    // The raw signed reference and technical jargon never appear in the panel.
    expect(notice).not.toHaveTextContent("snap-cap-1");
    expect(notice).not.toHaveTextContent("快照引用");
    expect(notice).not.toHaveTextContent("水印");
    expect(notice).not.toHaveTextContent("调用 ID");
    expect(notice).not.toHaveTextContent("2026-12-30T");
    expect(screen.queryByTestId("audit-monitor-snapshot-ref")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-monitor-snapshot-watermark")).not.toBeInTheDocument();

    const time = screen.getByTestId("audit-monitor-snapshot-time");
    expect(time).toHaveTextContent(formatConfigAuditTs(MONITOR_SINCE));
    expect(time).toHaveTextContent(formatConfigAuditTs(MONITOR_UNTIL));
    const scope = screen.getByTestId("audit-monitor-snapshot-scope");
    expect(scope).toHaveTextContent("data_query_run");
    expect(scope).toHaveTextContent("按能力");
    expect(scope).toHaveTextContent(/MCP/);
    const state = screen.getByTestId("audit-monitor-snapshot-state");
    expect(state).toHaveTextContent(/已固定/);

    // Conflicting window / tool controls are disabled while bound to a snapshot.
    expect(screen.getByTestId("audit-time-preset-24h")).toBeDisabled();
    expect(screen.getByTestId("audit-time-preset-7d")).toBeDisabled();
    expect(screen.getByTestId("audit-since")).toBeDisabled();
    expect(screen.getByTestId("audit-until")).toBeDisabled();
    fireEvent.click(screen.getByTestId("audit-advanced-filters-toggle"));
    expect(screen.getByTestId("audit-tool-mode")).toBeDisabled();
    expect(screen.getByLabelText("按工具名筛选")).toBeDisabled();

    await waitFor(() => {
      const href = new URL(
        screen.getByTestId("audit-export-current").getAttribute("href") ?? "",
        "http://localhost"
      );
      expect(href.pathname).toBe("/api/admin/audit/export");
      expect(href.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");
      expect(href.searchParams.get("readToken")).toBe("tok_snap_page");
      expect(href.searchParams.get("since")).toBe(MONITOR_SINCE);
      expect(href.searchParams.get("until")).toBe(MONITOR_UNTIL);
    });

    fireEvent.click(screen.getByRole("button", { name: /下一页/ }));
    await waitFor(() => {
      expect(
        listUrls.some(
          (url) =>
            !url.searchParams.has("includeSummary")
            && url.searchParams.get("offset") === "50"
            && url.searchParams.get("monitorSnapshot") === "snap-cap-1"
        )
      ).toBe(true);
    });
    const page2 = listUrls.find((url) => url.searchParams.get("offset") === "50")!;
    expect(page2.searchParams.get("readToken")).toBe("tok_snap_page");
    expect(page2.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");
    expect(facetUrls).toEqual([]);
  });

  it("blocks a snapshot entry whose reference is missing instead of degrading to a normal query", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    const monitorUrls: URL[] = [];
    stubAuditApi({ listUrls, facetUrls, monitorUrls });

    renderWithRouter(<Audit />, snapshotUrl({ monitorSnapshot: "" }));

    const error = await screen.findByTestId("audit-monitor-snapshot-error");
    expect(error).toHaveAttribute("role", "alert");
    expect(error).toHaveTextContent(/缺少本次统计范围信息/);
    expect(error).toHaveTextContent(/未降级/);
    expect(screen.getByTestId("audit-monitor-snapshot-requery")).toBeInTheDocument();
    expect(screen.getByTestId("audit-export-current-blocked")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-export-current")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
    expect(listUrls.filter((url) => !url.pathname.endsWith("/turns"))).toEqual([]);

    // Explicit re-query fetches a fresh ranking snapshot and restores the view.
    fireEvent.click(screen.getByTestId("audit-monitor-snapshot-requery"));
    await screen.findByTestId("audit-call-action-1");
    expect(monitorUrls.length).toBe(1);
    expect(monitorUrls[0]!.searchParams.get("range")).toBe("24h");
    const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
    expect(location.get("monitorSnapshot")).toBe("snap-cap-1");
    expect(location.get("since")).toBe(FRESH_SINCE);
    expect(location.get("until")).toBe(FRESH_UNTIL);
    const recovered = listUrls.find((url) => !url.searchParams.has("includeSummary"));
    expect(recovered?.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");
    expect(recovered?.searchParams.get("since")).toBe(FRESH_SINCE);
    expect(recovered?.searchParams.get("until")).toBe(FRESH_UNTIL);
  });

  it("stops precise display and export when the snapshot expires, and only re-query leaves the old snapshot", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    const monitorUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      monitorUrls,
      monitorResponder: () =>
        jsonResponse(
          monitorPayload({
            since: FRESH_SINCE,
            until: FRESH_UNTIL,
            topTools: [
              {
                tool: "data_query_run",
                calls: 4,
                errors: 0,
                denied: 0,
                canonicalName: "data_query_run",
                capabilityId: "cap.data.query.run",
                snapshotRef: "snap-fresh-2"
              }
            ]
          })
        ),
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) {
          return jsonResponse({ total: 0, entries: [] });
        }
        if (url.searchParams.get("monitorSnapshot") === "snap-cap-1") {
          return errorResponse(409, "MONITOR_SNAPSHOT_EXPIRED", "snapshot expired");
        }
        return jsonResponse({
          total: 1,
          entries: [callEntry(7)],
          authFailureCount: 0,
          projection: { complete: true },
          effectiveWindow: { since: FRESH_SINCE, until: FRESH_UNTIL, defaulted: false },
          ...toolEcho(url),
          traceRead: traceReadBlock("tok_fresh", {
            since: url.searchParams.get("since"),
            until: url.searchParams.get("until"),
            channel: url.searchParams.get("channel"),
            tool: url.searchParams.get("tool"),
            toolMode: url.searchParams.get("toolMode"),
            accessClass: "all"
          })
        });
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());

    const error = await screen.findByTestId("audit-monitor-snapshot-error");
    expect(error).toHaveTextContent(/已失效/);
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-call-action-7")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-export-current-blocked")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-export-current")).not.toBeInTheDocument();
    // No silent window fallback / ordinary query.
    expect(listUrls.every((url) => url.searchParams.get("monitorSnapshot") === "snap-cap-1")).toBe(true);

    fireEvent.click(screen.getByTestId("audit-monitor-snapshot-requery"));
    await screen.findByTestId("audit-call-action-7");

    expect(monitorUrls.length).toBe(1);
    const updatedLocation = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
    expect(updatedLocation.get("monitorSnapshot")).toBe("snap-fresh-2");
    expect(updatedLocation.get("since")).toBe(FRESH_SINCE);
    expect(updatedLocation.get("until")).toBe(FRESH_UNTIL);
    expect(screen.getByTestId("audit-monitor-snapshot-notice")).toHaveAttribute("data-snapshot-state", "updated");
    expect(screen.getByTestId("audit-monitor-snapshot-updated")).toHaveTextContent(/已更新/);
    expect(screen.getByTestId("audit-monitor-snapshot-state")).toHaveTextContent(/已更新/);
    expect(screen.queryByTestId("audit-monitor-snapshot-error")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-monitor-snapshot-notice")).not.toHaveTextContent("snap-fresh-2");

    const freshRequest = listUrls.find((url) => !url.searchParams.has("includeSummary"));
    expect(freshRequest?.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");
    const requeryRequest = listUrls.find(
      (url) => !url.searchParams.has("includeSummary") && url.searchParams.get("monitorSnapshot") === "snap-fresh-2"
    );
    expect(requeryRequest).toBeTruthy();
    expect(requeryRequest?.searchParams.get("since")).toBe(FRESH_SINCE);
    expect(requeryRequest?.searchParams.get("until")).toBe(FRESH_UNTIL);
    expect(listUrls.some((url) => url.searchParams.get("monitorSnapshot") === null)).toBe(false);
  });

  it("reports a failed re-query without silently switching to a normal query", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    const monitorUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      monitorUrls,
      monitorResponder: () =>
        jsonResponse(
          monitorPayload({
            topTools: [
              {
                tool: "other_tool",
                calls: 1,
                errors: 0,
                denied: 0,
                capabilityId: null,
                snapshotRef: "snap-other"
              }
            ]
          })
        ),
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) return jsonResponse({ total: 0, entries: [] });
        return errorResponse(409, "MONITOR_SNAPSHOT_EXPIRED", "snapshot expired");
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-monitor-snapshot-error");
    fireEvent.click(screen.getByTestId("audit-monitor-snapshot-requery"));

    const requeryError = await screen.findByTestId("audit-monitor-snapshot-requery-error");
    expect(requeryError).toHaveTextContent(/未找到/);
    const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
    expect(location.get("monitorSnapshot")).toBe("snap-cap-1");
    expect(listUrls.some((url) => url.searchParams.get("monitorSnapshot") === null)).toBe(false);
    expect(screen.getByTestId("audit-monitor-snapshot-error")).toBeInTheDocument();
  });

  it("explicitly unbinds the snapshot when clearing filters, keeping ordinary links unchanged", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({ listUrls, facetUrls });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-call-action-1");
    expect(screen.getByTestId("audit-monitor-snapshot-notice")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("audit-clear-filters"));
    await waitFor(() => {
      const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(location.has("monitorSnapshot")).toBe(false);
    });
    await waitFor(() => {
      expect(listUrls.some((url) => !url.searchParams.has("monitorSnapshot"))).toBe(true);
    });
    expect(screen.getByTestId("audit-monitor-snapshot-unbound-notice")).toHaveTextContent(/已解除固定统计范围绑定/);
    expect(screen.queryByTestId("audit-monitor-snapshot-notice")).not.toBeInTheDocument();
    // Enabled again in ordinary mode.
    expect(screen.getByTestId("audit-time-preset-24h")).not.toBeDisabled();
    expect(screen.getByLabelText("按 Agent 名称或 ID 筛选")).not.toBeDisabled();
    expect(screen.getByLabelText("结果状态")).not.toBeDisabled();
    expect(screen.getByTestId("audit-key-search")).not.toBeDisabled();
    expect(screen.getByTestId("audit-access-class-all")).not.toBeDisabled();

    // A plain link without monitorSnapshot stays a normal query (no snapshot UI).
    const plainListUrls: URL[] = [];
    const plainFacetUrls: URL[] = [];
    stubAuditApi({ listUrls: plainListUrls, facetUrls: plainFacetUrls });
    cleanup();
    renderWithRouter(
      <Audit />,
      `/admin/audit?view=calls&range=24h&since=${MONITOR_SINCE}&until=${MONITOR_UNTIL}&channel=mcp&tool=data_query_run&toolMode=capability`
    );
    await screen.findByTestId("audit-call-action-1");
    expect(screen.queryByTestId("audit-monitor-snapshot-notice")).not.toBeInTheDocument();
    expect(plainListUrls[0]!.searchParams.has("monitorSnapshot")).toBe(false);
    expect(screen.getByTestId("audit-time-preset-24h")).not.toBeDisabled();
    expect(screen.getByLabelText("按 Agent 名称或 ID 筛选")).not.toBeDisabled();
    expect(screen.getByTestId("audit-access-class-all")).not.toBeDisabled();
    // Ordinary links keep requesting facets (without any snapshot reference).
    await waitFor(() => {
      const plainFacet = plainFacetUrls.find((url) => url.searchParams.get("view") === "calls");
      expect(plainFacet).toBeTruthy();
      expect(plainFacet!.searchParams.has("monitorSnapshot")).toBe(false);
    });
  });

  it("ignores a late re-query failure after the user leaves the snapshot entry", async () => {
    let rejectMonitor!: (response: Response) => void;
    const monitorPromise = new Promise<Response>((resolve) => {
      rejectMonitor = resolve;
    });
    let monitorCalls = 0;
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      monitorResponder: () => {
        monitorCalls += 1;
        return monitorPromise;
      },
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) return jsonResponse({ total: 0, entries: [] });
        return errorResponse(409, "MONITOR_SNAPSHOT_EXPIRED", "expired");
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-monitor-snapshot-error");
    fireEvent.click(screen.getByTestId("audit-monitor-snapshot-requery"));
    await waitFor(() => expect(monitorCalls).toBe(1));
    fireEvent.click(screen.getByTestId("audit-tab-turns"));
    await waitFor(() => {
      const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(location.has("monitorSnapshot")).toBe(false);
    });

    rejectMonitor(errorResponse(500, "INTERNAL_ERROR", "late failure"));
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(screen.queryByTestId("audit-monitor-snapshot-requery-error")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-monitor-snapshot-error")).not.toBeInTheDocument();
    const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
    expect(location.has("monitorSnapshot")).toBe(false);
    expect(location.get("view")).toBeNull();
  });

  it("disables every conflicting filter while bound and never hydrates stale local filters", async () => {
    window.localStorage.setItem(
      "lucy:webui:audit:filters:v3",
      JSON.stringify({
        view: "turns",
        range: "7d",
        user: "stale-user",
        outcome: "error",
        tool: "stale_tool",
        toolMode: "record",
        callSource: "playground",
        sessionId: "stale-session"
      })
    );
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({ listUrls, facetUrls });

    renderWithRouter(<Audit />, snapshotUrl({ tokenHashPrefix: "abc123" }));
    await screen.findByTestId("audit-call-action-1");

    const listRequest = listUrls.find((url) => !url.searchParams.has("includeSummary"))!;
    expect(listRequest.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");
    expect(listRequest.searchParams.get("tool")).toBe("data_query_run");
    expect(listRequest.searchParams.get("toolMode")).toBe("capability");
    expect(listRequest.searchParams.get("user")).toBeNull();
    expect(listRequest.searchParams.get("outcome")).toBeNull();
    expect(listRequest.searchParams.get("callSource")).toBeNull();
    expect(listRequest.searchParams.get("sessionId")).toBeNull();
    expect(listUrls.every((url) => url.searchParams.get("monitorSnapshot") === "snap-cap-1")).toBe(true);

    const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
    expect(location.get("view")).toBe("calls");
    expect(location.get("monitorSnapshot")).toBe("snap-cap-1");
    expect(location.get("user")).toBeNull();
    expect(location.get("outcome")).toBeNull();
    expect(location.get("range")).toBe("24h");

    expect(screen.getByLabelText("按 Agent 名称或 ID 筛选")).toBeDisabled();
    expect(screen.getByLabelText("结果状态")).toBeDisabled();
    expect(screen.getByLabelText("访问等级")).toBeDisabled();
    expect(screen.getByTestId("audit-key-search")).toBeDisabled();
    expect(screen.getByRole("button", { name: "清除 Token 筛选" })).toBeDisabled();
    for (const value of ["all", "interactive", "integration", "probe", "unclassified"]) {
      expect(screen.getByTestId(`audit-access-class-${value}`)).toBeDisabled();
    }
    // Facet drilldown is also a filter surface: it must not stay clickable.
    expect(screen.queryByTestId("audit-trace-facets")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("audit-advanced-filters-toggle"));
    expect(screen.getByTestId("audit-call-source-filter")).toBeDisabled();
    expect(screen.getByTestId("audit-event-id-filter")).toBeDisabled();
    expect(screen.getByLabelText("按工具名筛选")).toBeDisabled();
    expect(screen.getByTestId("audit-tool-mode")).toBeDisabled();
    expect(screen.getByLabelText("按 Session ID 筛选")).toBeDisabled();
    expect(screen.getByLabelText("访问 IP")).toBeDisabled();
    expect(screen.getByLabelText("最近设备名")).toBeDisabled();
    expect(screen.getByLabelText("显示协议调用")).toBeDisabled();
    expect(screen.getByLabelText("仅慢于多数请求")).toBeDisabled();
    expect(screen.getByTestId("audit-since")).toBeDisabled();
    expect(screen.getByTestId("audit-until")).toBeDisabled();
    expect(screen.getByTestId("audit-time-preset-24h")).toBeDisabled();
  });

  it("ignores a late re-query response after the user clears the snapshot binding", async () => {
    let resolveMonitor!: (response: Response) => void;
    const monitorPromise = new Promise<Response>((resolve) => {
      resolveMonitor = resolve;
    });
    let monitorCalls = 0;
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      monitorResponder: () => {
        monitorCalls += 1;
        return monitorPromise;
      },
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) return jsonResponse({ total: 0, entries: [] });
        if (url.searchParams.get("monitorSnapshot") === "snap-cap-1") {
          return errorResponse(409, "MONITOR_SNAPSHOT_EXPIRED", "expired");
        }
        return jsonResponse({
          total: 1,
          entries: [callEntry(42)],
          authFailureCount: 0,
          projection: { complete: true },
          effectiveWindow: { since: MONITOR_SINCE, until: MONITOR_UNTIL, defaulted: false },
          ...toolEcho(url),
          traceRead: traceReadBlock("tok_plain", {
            since: url.searchParams.get("since"),
            until: url.searchParams.get("until"),
            channel: url.searchParams.get("channel"),
            tool: url.searchParams.get("tool"),
            toolMode: url.searchParams.get("toolMode"),
            accessClass: "all"
          })
        });
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-monitor-snapshot-error");
    fireEvent.click(screen.getByTestId("audit-monitor-snapshot-requery"));
    await waitFor(() => expect(monitorCalls).toBe(1));

    fireEvent.click(screen.getByTestId("audit-clear-filters"));
    await waitFor(() => {
      const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(location.has("monitorSnapshot")).toBe(false);
    });
    await screen.findByTestId("audit-call-action-42");

    resolveMonitor(
      jsonResponse(
        monitorPayload({
          since: FRESH_SINCE,
          until: FRESH_UNTIL,
          topTools: [
            {
              tool: "data_query_run",
              calls: 2,
              errors: 0,
              denied: 0,
              canonicalName: "data_query_run",
              capabilityId: "cap.data.query.run",
              snapshotRef: "snap-late-fresh"
            }
          ]
        })
      )
    );
    await new Promise((resolve) => setTimeout(resolve, 30));

    const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
    expect(location.has("monitorSnapshot")).toBe(false);
    expect(location.get("since")).toBeNull();
    expect(location.get("until")).toBeNull();
    expect(screen.queryByTestId("audit-monitor-snapshot-notice")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-monitor-snapshot-requery-error")).not.toBeInTheDocument();
    expect(listUrls.some((url) => url.searchParams.get("monitorSnapshot") === "snap-late-fresh")).toBe(false);
    expect(screen.getByTestId("audit-call-action-42")).toBeInTheDocument();
  });

  it("ignores a late re-query response or error after switching tabs", async () => {
    let resolveMonitor!: (response: Response) => void;
    const monitorPromise = new Promise<Response>((resolve) => {
      resolveMonitor = resolve;
    });
    let monitorCalls = 0;
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      monitorResponder: () => {
        monitorCalls += 1;
        return monitorPromise;
      },
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) return jsonResponse({ total: 0, entries: [] });
        return errorResponse(409, "MONITOR_SNAPSHOT_EXPIRED", "expired");
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-monitor-snapshot-error");
    fireEvent.click(screen.getByTestId("audit-monitor-snapshot-requery"));
    await waitFor(() => expect(monitorCalls).toBe(1));

    fireEvent.click(screen.getByTestId("audit-tab-turns"));
    await waitFor(() => {
      const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(location.has("monitorSnapshot")).toBe(false);
    });

    resolveMonitor(
      jsonResponse(
        monitorPayload({
          since: FRESH_SINCE,
          until: FRESH_UNTIL,
          topTools: [
            {
              tool: "data_query_run",
              calls: 2,
              errors: 0,
              denied: 0,
              canonicalName: "data_query_run",
              capabilityId: "cap.data.query.run",
              snapshotRef: "snap-late-tab"
            }
          ]
        })
      )
    );
    await new Promise((resolve) => setTimeout(resolve, 30));

    const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
    expect(location.has("monitorSnapshot")).toBe(false);
    expect(location.get("view")).toBeNull();
    expect(screen.queryByTestId("audit-monitor-snapshot-notice")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-monitor-snapshot-error")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-monitor-snapshot-requery-error")).not.toBeInTheDocument();
    expect(listUrls.some((url) => url.searchParams.get("monitorSnapshot") === "snap-late-tab")).toBe(false);
  });

  it("keeps the original snapshot state when re-query fails", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    let monitorCalls = 0;
    stubAuditApi({
      listUrls,
      facetUrls,
      monitorResponder: () => {
        monitorCalls += 1;
        return errorResponse(500, "INTERNAL_ERROR", "upstream failed");
      },
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) return jsonResponse({ total: 0, entries: [] });
        return errorResponse(409, "MONITOR_SNAPSHOT_EXPIRED", "expired");
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-monitor-snapshot-error");
    fireEvent.click(screen.getByTestId("audit-monitor-snapshot-requery"));
    const requeryError = await screen.findByTestId("audit-monitor-snapshot-requery-error");
    expect(requeryError).toHaveTextContent(/重新查询失败/);
    expect(monitorCalls).toBe(1);

    const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
    expect(location.get("monitorSnapshot")).toBe("snap-cap-1");
    expect(location.get("since")).toBe(MONITOR_SINCE);
    expect(location.get("until")).toBe(MONITOR_UNTIL);
    expect(screen.getByTestId("audit-monitor-snapshot-error")).toBeInTheDocument();
    expect(screen.getByTestId("audit-monitor-snapshot-notice")).toHaveAttribute("data-snapshot-state", "blocked");
    expect(screen.getByTestId("audit-export-current-blocked")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-export-current")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
    expect(listUrls.every((url) => url.searchParams.get("monitorSnapshot") === "snap-cap-1")).toBe(true);
  });

  it.each([
    { label: "403 subject mismatch", status: 403, code: "AUDIT_READ_TOKEN_SUBJECT_MISMATCH", kind: "permission" as const },
    { label: "409 membership invalidation", status: 409, code: "AUDIT_READ_VIEW_INVALIDATED", kind: "permission" as const },
    { label: "generic 403", status: 403, code: "FORBIDDEN", kind: "permission" as const },
    { label: "409 snapshot expiry", status: 409, code: "MONITOR_SNAPSHOT_EXPIRED", kind: "expired" as const },
    { label: "generic 409", status: 409, code: "CONFLICT", kind: "expired" as const }
  ])("stops precise display and export on $label with a distinct $kind notice", async ({ status, code, kind }) => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) return jsonResponse({ total: 0, entries: [] });
        return errorResponse(status, code, "snapshot failure");
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    const error = await screen.findByTestId("audit-monitor-snapshot-error");
    if (kind === "permission") {
      expect(error).toHaveTextContent(/权限|可见范围/);
      expect(error).not.toHaveTextContent(/已过期|数据已变化/);
    } else {
      expect(error).toHaveTextContent(/已失效|已过期/);
      expect(error).not.toHaveTextContent(/权限|可见范围/);
    }
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-call-action-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-export-current-blocked")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-export-current")).not.toBeInTheDocument();
    expect(listUrls.every((url) => url.searchParams.get("monitorSnapshot") === "snap-cap-1")).toBe(true);
  });

  it("hides cached rows when a continued page is rejected after permission changes", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) return jsonResponse({ total: 60, entries: [] });
        if (url.searchParams.get("offset") === "50") {
          return errorResponse(409, "AUDIT_READ_VIEW_INVALIDATED", "membership changed");
        }
        return jsonResponse({
          total: 60,
          entries: Array.from({ length: 50 }, (_, index) => callEntry(index + 1)),
          authFailureCount: 0,
          projection: { complete: true },
          effectiveWindow: { since: MONITOR_SINCE, until: MONITOR_UNTIL, defaulted: false },
          ...toolEcho(url),
          traceRead: traceReadBlock("tok_page1", {
            since: url.searchParams.get("since"),
            until: url.searchParams.get("until"),
            channel: url.searchParams.get("channel"),
            tool: url.searchParams.get("tool"),
            toolMode: url.searchParams.get("toolMode"),
            accessClass: "all"
          })
        });
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-call-action-1");
    fireEvent.click(screen.getByRole("button", { name: /下一页/ }));

    const error = await screen.findByTestId("audit-monitor-snapshot-error");
    expect(error).toHaveTextContent(/权限|可见范围/);
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-call-action-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-export-current-blocked")).toBeInTheDocument();
  });

  it.each([
    { label: "403 permission rejection", status: 403, code: "AUDIT_READ_TOKEN_SUBJECT_MISMATCH", kind: "permission" as const },
    { label: "409 snapshot expiry", status: 409, code: "MONITOR_SNAPSHOT_EXPIRED", kind: "expired" as const }
  ])("hides cached rows and disables export after export is rejected with $label", async ({ status, code, kind }) => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    const exportUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      exportUrls,
      exportResponder: () => errorResponse(status, code, "export rejected")
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-call-action-1");
    await waitFor(() => {
      const href = new URL(
        screen.getByTestId("audit-export-current").getAttribute("href") ?? "",
        "http://localhost"
      );
      expect(href.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");
    });

    fireEvent.click(screen.getByTestId("audit-export-current"));
    await waitFor(() => expect(exportUrls.length).toBe(1));
    expect(exportUrls[0]!.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");

    const error = await screen.findByTestId("audit-monitor-snapshot-error");
    if (kind === "permission") {
      expect(error).toHaveTextContent(/权限|可见范围/);
      expect(error).not.toHaveTextContent(/已过期|数据已变化/);
    } else {
      expect(error).toHaveTextContent(/已失效|已过期/);
      expect(error).not.toHaveTextContent(/权限|可见范围/);
    }
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-call-action-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-export-current-blocked")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-export-current")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-monitor-snapshot-notice")).toHaveAttribute("data-snapshot-state", "blocked");
  });

  it("ignores a late snapshot export rejection after the snapshot binding is cleared", async () => {
    let resolveExport!: (response: Response) => void;
    const exportPromise = new Promise<Response>((resolve) => {
      resolveExport = resolve;
    });
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    const exportUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      exportUrls,
      exportResponder: () => exportPromise
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-call-action-1");
    await waitFor(() => {
      const href = new URL(
        screen.getByTestId("audit-export-current").getAttribute("href") ?? "",
        "http://localhost"
      );
      expect(href.searchParams.get("monitorSnapshot")).toBe("snap-cap-1");
    });

    fireEvent.click(screen.getByTestId("audit-export-current"));
    await waitFor(() => expect(exportUrls.length).toBe(1));

    fireEvent.click(screen.getByTestId("audit-clear-filters"));
    await waitFor(() => {
      const location = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(location.has("monitorSnapshot")).toBe(false);
    });
    await screen.findByTestId("audit-call-action-1");

    resolveExport(errorResponse(409, "MONITOR_SNAPSHOT_EXPIRED", "export expired"));
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(screen.queryByTestId("audit-monitor-snapshot-error")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-monitor-snapshot-requery-error")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-monitor-snapshot-unbound-notice")).toHaveTextContent(/已解除固定统计范围绑定/);
    expect(screen.getByTestId("audit-call-action-1")).toBeInTheDocument();
    expect(screen.getByTestId("audit-export-current")).toBeInTheDocument();
  });

  it("uses the snapshot Trace summary without requesting the legacy summary query or showing a false alarm", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    const legacySummaryUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) {
          legacySummaryUrls.push(url);
          // Backend rejects includeSummary=1 with monitorSnapshot but without
          // traceSchema=1 (409). The snapshot view must never issue it.
          if (url.searchParams.has("monitorSnapshot") && url.searchParams.get("traceSchema") !== "1") {
            return errorResponse(409, "MONITOR_SNAPSHOT_EXPIRED", "snapshot expired");
          }
          return jsonResponse({ total: 3, entries: [], summary: { primaryStatus: { succeeded: 99 } } });
        }
        return jsonResponse({
          total: 3,
          entries: [callEntry(1), callEntry(2), callEntry(3)],
          authFailureCount: 0,
          projection: { complete: true },
          effectiveWindow: { since: MONITOR_SINCE, until: MONITOR_UNTIL, defaulted: false },
          ...toolEcho(url),
          summary: {
            protocolCalls: 0,
            businessCalls: 3,
            deniedCalls: 0,
            dataBearingCalls: 3,
            primaryStatus: {
              succeeded: 2,
              failed: 1,
              denied: 0,
              budget_stopped: 0,
              cancelled: 0,
              timeout: 0,
              indeterminate: 0,
              unknown: 0
            },
            primaryStatusClosed: true,
            legacyOutcome: {}
          },
          traceRead: traceReadBlock("tok_snap_summary", {
            since: url.searchParams.get("since"),
            until: url.searchParams.get("until"),
            channel: url.searchParams.get("channel"),
            tool: url.searchParams.get("tool"),
            toolMode: url.searchParams.get("toolMode"),
            accessClass: "all"
          })
        });
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-call-action-1");
    await new Promise((resolve) => setTimeout(resolve, 30));

    // No legacy summary request at all, so the 409 path is never triggered.
    expect(legacySummaryUrls).toEqual([]);
    expect(listUrls.some((url) => url.searchParams.has("includeSummary"))).toBe(false);
    // No false alarm notices from the legacy summary query.
    expect(screen.queryByTestId("audit-summary-error-notice")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-summary-degraded-notice")).not.toBeInTheDocument();
    // The snapshot Trace response's own summary is shown, never a cached legacy one.
    const primary = screen.getByTestId("audit-primary-status-summary");
    expect(primary).toHaveTextContent("成功 2");
    expect(primary).toHaveTextContent("失败 1");
    expect(primary).not.toHaveTextContent("99");
    expect(screen.getByTestId("audit-primary-status-count-succeeded")).toHaveTextContent("2");
    expect(screen.getByTestId("audit-primary-status-count-failed")).toHaveTextContent("1");
    expect(screen.queryByTestId("audit-primary-status-unavailable")).not.toBeInTheDocument();
  });

  it("honestly reports a snapshot Trace response with no summary and never calls the legacy summary query", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) {
          return errorResponse(409, "MONITOR_SNAPSHOT_EXPIRED", "snapshot expired");
        }
        return jsonResponse({
          total: 1,
          entries: [callEntry(1)],
          authFailureCount: 0,
          projection: { complete: true },
          effectiveWindow: { since: MONITOR_SINCE, until: MONITOR_UNTIL, defaulted: false },
          ...toolEcho(url),
          traceRead: traceReadBlock("tok_snap_no_summary", {
            since: url.searchParams.get("since"),
            until: url.searchParams.get("until"),
            channel: url.searchParams.get("channel"),
            tool: url.searchParams.get("tool"),
            toolMode: url.searchParams.get("toolMode"),
            accessClass: "all"
          })
        });
      }
    });

    renderWithRouter(<Audit />, snapshotUrl());
    await screen.findByTestId("audit-call-action-1");
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(listUrls.some((url) => url.searchParams.has("includeSummary"))).toBe(false);
    expect(screen.queryByTestId("audit-summary-error-notice")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-primary-status-summary")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-primary-status-unavailable")).toHaveTextContent(
      /当前快照未提供主状态汇总统计/
    );
  });

  it("keeps the legacy summary query and degraded/error handling unchanged for ordinary views", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) {
          expect(url.searchParams.has("monitorSnapshot")).toBe(false);
          return jsonResponse({
            total: 1,
            entries: [],
            summary: {
              primaryStatus: {
                succeeded: 5,
                failed: 0,
                denied: 0,
                budget_stopped: 0,
                cancelled: 0,
                timeout: 0,
                indeterminate: 0,
                unknown: 0
              }
            }
          });
        }
        return jsonResponse({
          total: 1,
          entries: [callEntry(1)],
          authFailureCount: 0,
          projection: { complete: true },
          effectiveWindow: { since: MONITOR_SINCE, until: MONITOR_UNTIL, defaulted: false },
          summary: {
            primaryStatus: {
              succeeded: 1,
              failed: 0,
              denied: 0,
              budget_stopped: 0,
              cancelled: 0,
              timeout: 0,
              indeterminate: 0,
              unknown: 0
            }
          }
        });
      }
    });

    renderWithRouter(<Audit />, "/admin/audit?view=calls&range=24h");
    await screen.findByTestId("audit-call-action-1");
    await waitFor(() => {
      expect(listUrls.some((url) => url.searchParams.has("includeSummary"))).toBe(true);
    });
    // Normal mode still consumes the dedicated summary query result.
    await waitFor(() => {
      expect(screen.getByTestId("audit-primary-status-count-succeeded")).toHaveTextContent("5");
    });
    expect(screen.queryByTestId("audit-summary-error-notice")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-primary-status-unavailable")).not.toBeInTheDocument();
  });

  it("still shows the summary error notice for an ordinary view when the summary query fails", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditApi({
      listUrls,
      facetUrls,
      listResponder: (url) => {
        if (url.searchParams.has("includeSummary")) {
          return errorResponse(503, "AUDIT_QUERY_BUSY", "统计许可已用满");
        }
        return jsonResponse({
          total: 1,
          entries: [callEntry(1)],
          authFailureCount: 0,
          projection: { complete: true },
          effectiveWindow: { since: MONITOR_SINCE, until: MONITOR_UNTIL, defaulted: false }
        });
      }
    });

    renderWithRouter(<Audit />, "/admin/audit?view=calls&range=24h");
    await screen.findByTestId("audit-call-action-1");
    const notice = await screen.findByTestId("audit-summary-error-notice");
    expect(notice).toHaveTextContent(/汇总统计任务繁忙/);
  });
});
