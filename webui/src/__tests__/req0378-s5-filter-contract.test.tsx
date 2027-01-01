// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Audit } from "../pages/admin/Audit";
import { CallMonitor } from "../pages/ops/CallMonitor";
import {
  expectedToolChannelScope,
  inspectToolFilterSearchParams,
  validateToolExportHeaders
} from "../lib/auditToolFilterContract";
import type { ToolQueryMeta, ToolSearchMode } from "../lib/types";

vi.mock("sonner", () => ({
  toast: {
    message: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn()
  }
}));

const MODES: ToolSearchMode[] = ["capability", "request", "record"];
const MAPPING_VERSION = "2027-01-01.v1";
const MONITOR_SINCE = "2026-12-30T10:00:00.123Z";
const MONITOR_UNTIL = "2026-12-31T10:00:00.456Z";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : data), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

function csvResponse(headers: Record<string, string>, body = "a,b\n1,2\n") {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="audit-export.csv"',
      ...headers
    }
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

function toolMeta(
  mode: ToolSearchMode,
  input: string,
  channelScope: "mcp" | "all",
  overrides: Partial<ToolQueryMeta> = {}
): ToolQueryMeta {
  const mapped = input === "lucy_query" || input === "data_query_run" || input === "data_query_run_alt";
  return {
    explicitMode: true,
    mode,
    input,
    mapped,
    capabilityId: mapped ? "cap.data.query.run" : null,
    canonicalName: mapped ? "data_query_run" : null,
    fallbackToRecordWithinMcp: false,
    mappingVersion: MAPPING_VERSION,
    channelScope,
    supportedToolModes: MODES,
    ...overrides
  };
}

function traceReadBlock(readToken: string, filters: Record<string, unknown>) {
  return {
    schema_version: 1,
    readToken,
    filters,
    watermark: {
      maxCallId: 100,
      maxInquiryNo: 10,
      maxAuthFailureId: 0,
      maxLedgerSeq: 50,
      sopCursor: 50,
      asOfNow: "2026-12-31T10:00:00.456Z",
      liveReadSeq: 1,
      membershipGeneration: 0,
      bootId: "boot-1",
      issuedAt: "2026-12-31T10:00:00.456Z",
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

function callEntry(id: number) {
  return {
    id,
    eventType: "call",
    ts: "2026-12-31T09:00:00.123Z",
    userId: "agent-a",
    tool: "lucy_query",
    outcome: "ok",
    durationMs: 12,
    requestId: `req-${id}`,
    primaryStatus: "succeeded"
  };
}

function turnEntry(id: string) {
  return {
    id,
    inquiryNo: 101,
    source: "reported",
    userId: "agent-a",
    client: "claude-code",
    sessionId: "sess-1",
    startedAt: "2026-12-31T09:00:00.123Z",
    endedAt: "2026-12-31T09:00:01.123Z",
    turnSpanMs: 1000,
    totalCallDurationMs: 500,
    inquiryKind: "real",
    questionSummary: "question",
    linkedCallCount: 1,
    sources: [],
    outcomeSummary: { ok: 1, error: 0, denied: 0, budgetStop: 0 },
    trace: { schema_version: 1, accessClass: "interactive", questionState: "reported", resultShapes: [] }
  };
}

function monitorPayload() {
  return {
    generatedAt: MONITOR_UNTIL,
    window: {
      range: "24h",
      timeZone: "Asia/Shanghai",
      bucket: "hour",
      bucketCount: 24,
      since: MONITOR_SINCE,
      until: MONITOR_UNTIL,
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
    topTools: [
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
        requestId: "req-1",
        displayName: "data_query_run",
        requestedName: "lucy_query",
        requestedNameKnown: true,
        recordedTool: "lucy_query",
        evidenceState: "verified"
      }
    ]
  };
}

describe("REQ-0378 S5 — SC-05 CallMonitor drilldown carries exact ms bounds and source", () => {
  it("ranking, failure and error links inherit absolute since/until with milliseconds and channel=mcp", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(monitorPayload())));
    renderWithRouter(<CallMonitor />, "/ops/calls?range=24h");
    await screen.findByTestId("call-monitor-tool-data_query_run");

    const parse = (testId: string) =>
      new URL(screen.getByTestId(testId).getAttribute("href") ?? "", "http://localhost");

    const mapped = parse("call-monitor-tool-data_query_run");
    expect(mapped.pathname).toBe("/admin/audit");
    expect(mapped.searchParams.get("view")).toBe("calls");
    expect(mapped.searchParams.get("range")).toBe("24h");
    expect(mapped.searchParams.get("since")).toBe(MONITOR_SINCE);
    expect(mapped.searchParams.get("until")).toBe(MONITOR_UNTIL);
    expect(mapped.searchParams.get("channel")).toBe("mcp");
    expect(mapped.searchParams.get("tool")).toBe("data_query_run");
    expect(mapped.searchParams.get("toolMode")).toBe("capability");

    const unmapped = parse("call-monitor-tool-custom_probe");
    expect(unmapped.searchParams.get("since")).toBe(MONITOR_SINCE);
    expect(unmapped.searchParams.get("until")).toBe(MONITOR_UNTIL);
    expect(unmapped.searchParams.get("channel")).toBe("mcp");
    expect(unmapped.searchParams.get("tool")).toBe("custom_probe");
    expect(unmapped.searchParams.get("toolMode")).toBe("record");

    const failure = parse("call-monitor-failure-9");
    expect(failure.searchParams.get("since")).toBe(MONITOR_SINCE);
    expect(failure.searchParams.get("until")).toBe(MONITOR_UNTIL);
    expect(failure.searchParams.get("channel")).toBe("mcp");
    expect(failure.searchParams.get("outcome")).toBe("error");
    expect(failure.searchParams.get("tool")).toBe("lucy_query");
    expect(failure.searchParams.get("toolMode")).toBe("record");

    const errors = parse("call-monitor-link-errors");
    expect(errors.searchParams.get("since")).toBe(MONITOR_SINCE);
    expect(errors.searchParams.get("until")).toBe(MONITOR_UNTIL);
    expect(errors.searchParams.get("channel")).toBe("mcp");
  });
});

function stubAuditList(options: {
  listUrls: URL[];
  facetUrls: URL[];
  metaForUrl?: (url: URL) => ToolQueryMeta | null;
  traceReadForUrl?: (url: URL) => { readToken: string; filters: Record<string, unknown> } | undefined;
  entries?: Array<Record<string, unknown>>;
  exportResponder?: (url: URL) => Response;
}) {
  const entries = options.entries ?? [callEntry(1)];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/admin/agents") {
      return jsonResponse({ agents: [], version: 1, summary: {} });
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
      return options.exportResponder
        ? options.exportResponder(url)
        : csvResponse({});
    }
    if (url.pathname === "/api/admin/audit/turns") {
      options.listUrls.push(url);
      const tool = url.searchParams.get("tool") ?? "";
      const mode = url.searchParams.get("toolMode") ?? "";
      const channel = url.searchParams.get("channel") ?? "";
      const meta = mode
        ? options.metaForUrl
          ? options.metaForUrl(url)
          : toolMeta(mode as ToolSearchMode, tool.trim(), channel === "all" ? "all" : "mcp")
        : null;
      const trace = options.traceReadForUrl?.(url);
      return jsonResponse({
        total: entries.length,
        entries: entries.map((entry) => ({ ...turnEntry(String(entry.id ?? "t1")), ...entry })),
        summary: { reportedCount: 1, inferredCount: 0, reportedShare: 1 },
        referenceLatency: { windowHours: 24, p95Ms: 0, totalCallsInWindow: 0, slowCallsInFilter: 0 },
        projection: { complete: true },
        ...(trace ? { traceRead: traceReadBlock(trace.readToken, trace.filters) } : {}),
        ...(meta ? { toolQueryMeta: meta, supportedToolModes: MODES, mappingVersion: MAPPING_VERSION } : {})
      });
    }
    if (url.pathname === "/api/admin/audit") {
      if (url.searchParams.has("includeSummary")) {
        return jsonResponse({ total: entries.length, entries: [] });
      }
      options.listUrls.push(url);
      const tool = url.searchParams.get("tool") ?? "";
      const mode = url.searchParams.get("toolMode") ?? "";
      const channel = url.searchParams.get("channel") ?? "";
      const meta = mode
        ? options.metaForUrl
          ? options.metaForUrl(url)
          : toolMeta(mode as ToolSearchMode, tool.trim(), channel === "all" ? "all" : "mcp")
        : null;
      const trace = options.traceReadForUrl?.(url);
      return jsonResponse({
        total: entries.length,
        entries,
        projection: { complete: true },
        effectiveWindow: { since: MONITOR_SINCE, until: MONITOR_UNTIL, defaulted: false },
        ...(trace ? { traceRead: traceReadBlock(trace.readToken, trace.filters) } : {}),
        ...(meta ? { toolQueryMeta: meta, supportedToolModes: MODES, mappingVersion: MAPPING_VERSION } : {})
      });
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock };
}

function parseHref(testId: string) {
  return new URL(screen.getByTestId(testId).getAttribute("href") ?? "", "http://localhost");
}

describe("REQ-0378 S5 — Audit consumes exact absolute bounds with milliseconds", () => {
  it("sends exact since/until and channel to list + facets and preserves ms in export", async () => {
    const listUrls: URL[] = [];
    const facetUrls: URL[] = [];
    stubAuditList({
      listUrls,
      facetUrls,
      traceReadForUrl: (url) => ({
        readToken: "tok_ms",
        filters: {
          since: url.searchParams.get("since"),
          until: url.searchParams.get("until"),
          tool: url.searchParams.get("tool"),
          toolMode: url.searchParams.get("toolMode"),
          channel: url.searchParams.get("channel"),
          accessClass: "all"
        }
      })
    });

    renderWithRouter(
      <Audit />,
      `/admin/audit?view=calls&range=24h&tool=data_query_run&toolMode=capability&channel=mcp&since=${MONITOR_SINCE}&until=${MONITOR_UNTIL}`
    );

    await screen.findByTestId("audit-call-action-1");
    expect(listUrls.length).toBeGreaterThan(0);
    const first = listUrls[0]!;
    expect(first.searchParams.get("since")).toBe(MONITOR_SINCE);
    expect(first.searchParams.get("until")).toBe(MONITOR_UNTIL);
    expect(first.searchParams.get("channel")).toBe("mcp");
    expect(first.searchParams.get("tool")).toBe("data_query_run");
    expect(first.searchParams.get("toolMode")).toBe("capability");

    await waitFor(() => {
      const facet = facetUrls.find((url) => url.searchParams.get("view") === "calls");
      expect(facet).toBeTruthy();
      expect(facet!.searchParams.get("since")).toBe(MONITOR_SINCE);
      expect(facet!.searchParams.get("until")).toBe(MONITOR_UNTIL);
      expect(facet!.searchParams.get("channel")).toBe("mcp");
    });

    await waitFor(() => {
      const href = parseHref("audit-export-current");
      expect(href.pathname).toBe("/api/admin/audit/export");
      expect(href.searchParams.get("since")).toBe(MONITOR_SINCE);
      expect(href.searchParams.get("until")).toBe(MONITOR_UNTIL);
      expect(href.searchParams.get("readToken")).toBe("tok_ms");
      expect(href.searchParams.getAll("traceSchema")).toEqual(["1"]);
    });
  });
});

describe("REQ-0378 S5 — export stays on trace path before list readToken anchor is ready", () => {
  it("calls export carries traceSchema=1 even without a readToken anchor", async () => {
    const listUrls: URL[] = [];
    const exportUrls: URL[] = [];
    const anchorClicks = installDownloadMocks();
    stubAuditList({
      listUrls,
      facetUrls: [],
      entries: [callEntry(1)],
      exportResponder: (url) => {
        exportUrls.push(url);
        return csvResponse({});
      }
    });
    renderWithRouter(<Audit />, "/admin/audit?view=calls&range=24h&user=agent-a");
    await screen.findByTestId("audit-call-action-1");

    const href = parseHref("audit-export-current");
    expect(href.pathname).toBe("/api/admin/audit/export");
    expect(href.searchParams.getAll("traceSchema")).toEqual(["1"]);
    expect(href.searchParams.has("readToken")).toBe(false);

    fireEvent.click(screen.getByTestId("audit-export-current"));
    await waitFor(() => expect(anchorClicks).toEqual([{ download: "audit-export.csv" }]));
    expect(exportUrls[0]?.searchParams.getAll("traceSchema")).toEqual(["1"]);
  });

  it("turns export carries traceSchema=1 even without a readToken anchor", async () => {
    const listUrls: URL[] = [];
    const exportUrls: URL[] = [];
    const anchorClicks = installDownloadMocks();
    stubAuditList({
      listUrls,
      facetUrls: [],
      entries: [{ id: "lucy_turn_1" }],
      exportResponder: (url) => {
        exportUrls.push(url);
        return csvResponse({});
      }
    });
    renderWithRouter(<Audit />, "/admin/audit?range=24h&user=agent-a&source=reported");
    await screen.findByTestId("audit-turn-row-lucy_turn_1");

    const href = parseHref("audit-export-current");
    expect(href.pathname).toBe("/api/admin/audit/turns/export");
    expect(href.searchParams.getAll("traceSchema")).toEqual(["1"]);
    expect(href.searchParams.has("readToken")).toBe(false);

    fireEvent.click(screen.getByTestId("audit-export-current"));
    await waitFor(() => expect(anchorClicks).toEqual([{ download: "audit-export.csv" }]));
    expect(exportUrls[0]?.searchParams.getAll("traceSchema")).toEqual(["1"]);
  });
});

describe("REQ-0378 S5 — Audit list validates mode/input/channel/mapping echo", () => {
  it("rejects mismatched input echo", async () => {
    const listUrls: URL[] = [];
    stubAuditList({
      listUrls,
      facetUrls: [],
      metaForUrl: () => toolMeta("capability", "another_tool", "mcp")
    });
    renderWithRouter(
      <Audit />,
      "/admin/audit?view=calls&range=24h&tool=data_query_run&toolMode=capability&channel=mcp"
    );
    const alert = await screen.findByTestId("audit-tool-capability-mismatch");
    expect(alert).toHaveTextContent("能力不匹配");
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-export-current-blocked")).toBeDisabled();
  });

  it("rejects mismatched channel echo", async () => {
    stubAuditList({
      listUrls: [],
      facetUrls: [],
      metaForUrl: () => toolMeta("capability", "data_query_run", "all")
    });
    renderWithRouter(
      <Audit />,
      "/admin/audit?view=calls&range=24h&tool=data_query_run&toolMode=capability&channel=mcp"
    );
    const alert = await screen.findByTestId("audit-tool-capability-mismatch");
    expect(alert).toHaveTextContent("能力不匹配");
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
  });

  it("rejects mismatched mapping version", async () => {
    stubAuditList({
      listUrls: [],
      facetUrls: [],
      metaForUrl: () => toolMeta("capability", "data_query_run", "mcp", { mappingVersion: "old-version" })
    });
    renderWithRouter(
      <Audit />,
      "/admin/audit?view=calls&range=24h&tool=data_query_run&toolMode=capability&channel=mcp"
    );
    const alert = await screen.findByTestId("audit-tool-capability-mismatch");
    expect(alert).toHaveTextContent("能力不匹配");
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
  });

  it.each([
    "tool=data_query_run&toolMode=bogus",
    "toolMode=capability",
    "tool=data_query_run&toolMode=capability&channel=all",
    "tool=data_query_run&tool=data_schema_get&toolMode=capability",
    "tool=data_query_run&toolMode=capability&toolMode=record",
    "tool=data_query_run&toolMode=capability&channel=mcp&channel=all",
    "tool=data_query_run&toolMode=capability&channel=rest"
  ])("rejects invalid or conflicting request params without querying: %s", async (params) => {
    const listUrls: URL[] = [];
    stubAuditList({ listUrls, facetUrls: [] });
    renderWithRouter(<Audit />, `/admin/audit?view=calls&range=24h&${params}`);
    const alert = await screen.findByTestId("audit-tool-capability-mismatch");
    expect(alert).toHaveTextContent("工具筛选");
    expect(listUrls).toHaveLength(0);
    expect(screen.getByTestId("audit-export-current-blocked")).toBeDisabled();
  });
});

describe("REQ-0378 S5 — Audit concurrent rapid switching drops stale responses", () => {
  it("ignores an out-of-order older response after switching modes", async () => {
    let resolveOld: (value: Response) => void = () => {};
    const listUrls: URL[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/admin/agents") return jsonResponse({ agents: [], version: 1, summary: {} });
      if (url.pathname === "/api/admin/audit/facets") {
        return jsonResponse({
          schema_version: 1,
          view: "calls",
          facet: url.searchParams.get("facet") ?? "accessClass",
          readToken: url.searchParams.get("readToken") ?? "tok",
          status: "ready",
          values: [],
          reason: null,
          observedAt: MONITOR_UNTIL
        });
      }
      if (url.pathname === "/api/admin/audit") {
        if (url.searchParams.has("includeSummary")) return jsonResponse({ total: 1, entries: [] });
        listUrls.push(url);
        const mode = url.searchParams.get("toolMode") ?? "";
        const tool = (url.searchParams.get("tool") ?? "").trim();
        const channel = url.searchParams.get("channel") === "all" ? "all" : "mcp";
        if (mode === "capability") {
          return new Promise<Response>((resolve) => {
            resolveOld = () =>
              resolve(
                jsonResponse({
                  total: 1,
                  entries: [callEntry(1)],
                  projection: { complete: true },
                  toolQueryMeta: toolMeta("capability", tool, channel),
                  supportedToolModes: MODES,
                  mappingVersion: MAPPING_VERSION,
                  traceRead: traceReadBlock("tok_old", {
                    since: MONITOR_SINCE,
                    until: MONITOR_UNTIL,
                    tool,
                    toolMode: "capability",
                    channel,
                    accessClass: "all"
                  })
                })
              );
          });
        }
        return jsonResponse({
          total: 1,
          entries: [callEntry(2)],
          projection: { complete: true },
          toolQueryMeta: toolMeta("request", tool, channel),
          supportedToolModes: MODES,
          mappingVersion: MAPPING_VERSION,
          traceRead: traceReadBlock("tok_new", {
            since: MONITOR_SINCE,
            until: MONITOR_UNTIL,
            tool,
            toolMode: mode,
            channel,
            accessClass: "all"
          })
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRouter(
      <Audit />,
      "/admin/audit?view=calls&range=24h&tool=lucy_query&toolMode=capability&channel=mcp"
    );
    await waitFor(() => expect(listUrls.length).toBe(1));
    fireEvent.click(screen.getByTestId("audit-advanced-filters-toggle"));
    fireEvent.change(await screen.findByTestId("audit-tool-mode"), { target: { value: "request" } });

    await waitFor(() => {
      expect(listUrls.some((url) => url.searchParams.get("toolMode") === "request")).toBe(true);
    });
    await screen.findByTestId("audit-call-action-2");
    await waitFor(() => {
      expect(parseHref("audit-export-current").searchParams.get("readToken")).toBe("tok_new");
    });

    resolveOld(new Response());
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.getByTestId("audit-call-action-2")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-call-action-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-tool-capability-mismatch")).not.toBeInTheDocument();
    expect(parseHref("audit-export-current").searchParams.get("readToken")).toBe("tok_new");
  });

  it("does not raise a false mismatch while a new tool text is pending debounce", async () => {
    const listUrls: URL[] = [];
    stubAuditList({
      listUrls,
      facetUrls: [],
      traceReadForUrl: (url) => ({
        readToken: url.searchParams.get("toolMode") === "request" ? "tok_req" : "tok_cap",
        filters: {
          since: MONITOR_SINCE,
          until: MONITOR_UNTIL,
          tool: url.searchParams.get("tool") ?? "",
          toolMode: url.searchParams.get("toolMode") ?? "",
          channel: "mcp",
          accessClass: "all"
        }
      })
    });
    renderWithRouter(
      <Audit />,
      "/admin/audit?view=calls&range=24h&tool=lucy_query&toolMode=capability&channel=mcp"
    );
    await screen.findByTestId("audit-call-action-1");
    await waitFor(() => {
      expect(parseHref("audit-export-current").searchParams.get("readToken")).toBe("tok_cap");
    });

    fireEvent.click(screen.getByTestId("audit-advanced-filters-toggle"));
    const input = await screen.findByLabelText("按工具名筛选");
    fireEvent.change(input, { target: { value: "data_query_run" } });
    fireEvent.change(screen.getByTestId("audit-tool-mode"), { target: { value: "request" } });

    expect(screen.queryByTestId("audit-tool-capability-mismatch")).not.toBeInTheDocument();

    await waitFor(
      () => {
        expect(
          listUrls.some((url) =>
            url.searchParams.get("tool") === "data_query_run"
            && url.searchParams.get("toolMode") === "request"
          )
        ).toBe(true);
      },
      { timeout: 3000 }
    );
    await waitFor(() => {
      expect(parseHref("audit-export-current").searchParams.get("readToken")).toBe("tok_req");
    });
    expect(screen.queryByTestId("audit-tool-capability-mismatch")).not.toBeInTheDocument();
  });
});

const GOOD_TOOL_HEADERS = {
  "X-MCP-Tool-Mode": "capability",
  "X-MCP-Tool-Mapping-Version": MAPPING_VERSION,
  "X-MCP-Tool-Channel": "mcp",
  "X-MCP-Tool-Input": "lucy_query"
};

function installDownloadMocks() {
  const anchorClicks: Array<{ download: string }> = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    anchorClicks.push({ download: this.download });
  });
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:s5"),
      revokeObjectURL: vi.fn()
    })
  );
  return anchorClicks;
}

describe("REQ-0378 S5 — filtered CSV reuses list readToken/time and validates tool headers", () => {
  it("builds calls export from list readToken and frozen window and accepts matching headers", async () => {
    const listUrls: URL[] = [];
    const exportUrls: URL[] = [];
    const anchorClicks = installDownloadMocks();
    stubAuditList({
      listUrls,
      facetUrls: [],
      traceReadForUrl: (url) => ({
        readToken: "tok_snapshot",
        filters: {
          since: MONITOR_SINCE,
          until: MONITOR_UNTIL,
          tool: url.searchParams.get("tool") ?? "lucy_query",
          toolMode: url.searchParams.get("toolMode") ?? "capability",
          channel: "mcp",
          accessClass: "all"
        }
      }),
      exportResponder: (url) => {
        exportUrls.push(url);
        return csvResponse({
          ...GOOD_TOOL_HEADERS,
          "X-Audit-Export-Row-Count": "2",
          "X-Audit-Export-Next-Cursor": "cursor-1",
          "X-Export-Max-Id": "123"
        });
      }
    });

    renderWithRouter(
      <Audit />,
      "/admin/audit?view=calls&range=24h&tool=lucy_query&toolMode=capability&channel=mcp"
    );
    await screen.findByTestId("audit-call-action-1");
    await waitFor(() => {
      const href = parseHref("audit-export-current");
      expect(href.pathname).toBe("/api/admin/audit/export");
      expect(href.searchParams.get("readToken")).toBe("tok_snapshot");
      expect(href.searchParams.getAll("traceSchema")).toEqual(["1"]);
      expect(href.searchParams.get("since")).toBe(MONITOR_SINCE);
      expect(href.searchParams.get("until")).toBe(MONITOR_UNTIL);
      expect(href.searchParams.get("tool")).toBe("lucy_query");
      expect(href.searchParams.get("toolMode")).toBe("capability");
      expect(href.searchParams.get("channel")).toBe("mcp");
    });

    fireEvent.click(screen.getByTestId("audit-export-current"));
    await waitFor(() => expect(anchorClicks).toEqual([{ download: "audit-export.csv" }]));
    expect(toast.error).not.toHaveBeenCalled();
    expect(exportUrls[0]?.searchParams.get("readToken")).toBe("tok_snapshot");
    expect(exportUrls[0]?.searchParams.getAll("traceSchema")).toEqual(["1"]);
    expect(exportUrls[0]?.searchParams.get("since")).toBe(MONITOR_SINCE);
    expect(exportUrls[0]?.searchParams.get("until")).toBe(MONITOR_UNTIL);

    const next = await screen.findByTestId("audit-export-next-page");
    const nextUrl = new URL(next.getAttribute("href") ?? "", "http://localhost");
    expect(nextUrl.searchParams.get("readToken")).toBe("tok_snapshot");
    expect(nextUrl.searchParams.getAll("traceSchema")).toEqual(["1"]);
    expect(nextUrl.searchParams.get("since")).toBe(MONITOR_SINCE);
    expect(nextUrl.searchParams.get("cursor")).toBe("cursor-1");
  });

  it("rejects a download when tool headers are missing or mismatched before saving", async () => {
    const anchorClicks = installDownloadMocks();
    const exportUrls: URL[] = [];
    stubAuditList({
      listUrls: [],
      facetUrls: [],
      traceReadForUrl: (url) => ({
        readToken: "tok_snapshot",
        filters: {
          since: MONITOR_SINCE,
          until: MONITOR_UNTIL,
          tool: url.searchParams.get("tool") ?? "lucy_query",
          toolMode: "capability",
          channel: "mcp",
          accessClass: "all"
        }
      }),
      exportResponder: (url) => {
        exportUrls.push(url);
        return csvResponse({
          "X-MCP-Tool-Mode": "capability",
          "X-MCP-Tool-Mapping-Version": MAPPING_VERSION,
          "X-MCP-Tool-Channel": "mcp"
        });
      }
    });
    renderWithRouter(
      <Audit />,
      "/admin/audit?view=calls&range=24h&tool=lucy_query&toolMode=capability&channel=mcp"
    );
    await screen.findByTestId("audit-call-action-1");
    await waitFor(() => {
      expect(parseHref("audit-export-current").searchParams.get("readToken")).toBe("tok_snapshot");
    });

    fireEvent.click(screen.getByTestId("audit-export-current"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(String(vi.mocked(toast.error).mock.calls[0]?.[0])).toContain("拒绝下载");
    expect(anchorClicks).toEqual([]);
    expect(exportUrls).toHaveLength(1);
    const rejected = await screen.findByTestId("audit-export-rejected");
    expect(rejected).toHaveTextContent("拒绝下载");
    expect(screen.getByTestId("audit-export-current-blocked")).toBeDisabled();
  });

  it("validates the encoded input header value with encodeURIComponent", async () => {
    const anchorClicks = installDownloadMocks();
    const encodedTool = "data query/a";
    const encodedHeaderValue = encodeURIComponent(encodedTool);
    stubAuditList({
      listUrls: [],
      facetUrls: [],
      entries: [callEntry(5)],
      traceReadForUrl: (url) => ({
        readToken: "tok_encoded",
        filters: {
          since: MONITOR_SINCE,
          until: MONITOR_UNTIL,
          tool: url.searchParams.get("tool") ?? encodedTool,
          toolMode: "request",
          channel: "mcp",
          accessClass: "all"
        }
      }),
      exportResponder: () =>
        csvResponse({
          "X-MCP-Tool-Mode": "request",
          "X-MCP-Tool-Mapping-Version": MAPPING_VERSION,
          "X-MCP-Tool-Channel": "mcp",
          "X-MCP-Tool-Input": encodedHeaderValue
        })
    });
    renderWithRouter(
      <Audit />,
      `/admin/audit?view=calls&range=24h&tool=${encodeURIComponent(encodedTool)}&toolMode=request&channel=mcp`
    );
    await screen.findByTestId("audit-call-action-5");
    await waitFor(() => {
      expect(parseHref("audit-export-current").searchParams.get("readToken")).toBe("tok_encoded");
    });
    fireEvent.click(screen.getByTestId("audit-export-current"));
    await waitFor(() => expect(anchorClicks).toEqual([{ download: "audit-export.csv" }]));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("turns export reuses readToken + frozen window and rejects missing headers", async () => {
    const anchorClicks = installDownloadMocks();
    stubAuditList({
      listUrls: [],
      facetUrls: [],
      entries: [{ id: "lucy_turn_1" }],
      traceReadForUrl: (url) => ({
        readToken: "tok_turn",
        filters: {
          since: MONITOR_SINCE,
          until: MONITOR_UNTIL,
          tool: url.searchParams.get("tool") ?? "lucy_query",
          toolMode: "capability",
          channel: "mcp",
          accessClass: "interactive",
          source: "all"
        }
      }),
      exportResponder: () => csvResponse({ "X-MCP-Tool-Mode": "capability" })
    });
    renderWithRouter(
      <Audit />,
      "/admin/audit?range=24h&tool=lucy_query&toolMode=capability&channel=mcp"
    );
    await screen.findByTestId("audit-turn-row-lucy_turn_1");
    await waitFor(() => {
      const href = parseHref("audit-export-current");
      expect(href.pathname).toBe("/api/admin/audit/turns/export");
      expect(href.searchParams.get("readToken")).toBe("tok_turn");
      expect(href.searchParams.getAll("traceSchema")).toEqual(["1"]);
      expect(href.searchParams.get("since")).toBe(MONITOR_SINCE);
      expect(href.searchParams.get("until")).toBe(MONITOR_UNTIL);
      expect(href.searchParams.get("tool")).toBe("lucy_query");
      expect(href.searchParams.get("toolMode")).toBe("capability");
      expect(href.searchParams.get("channel")).toBe("mcp");
    });

    fireEvent.click(screen.getByTestId("audit-export-current"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(String(vi.mocked(toast.error).mock.calls[0]?.[0])).toContain("拒绝下载");
    expect(anchorClicks).toEqual([]);
  });
});

describe("REQ-0378 S5 — tool filter contract helpers", () => {
  it("derives expected channel scope from mode and explicit channel", () => {
    expect(expectedToolChannelScope("capability", "")).toBe("mcp");
    expect(expectedToolChannelScope("request", undefined)).toBe("mcp");
    expect(expectedToolChannelScope("record", "")).toBe("all");
    expect(expectedToolChannelScope("record", "mcp")).toBe("mcp");
    expect(expectedToolChannelScope("capability", "mcp")).toBe("mcp");
    expect(expectedToolChannelScope("capability", "all")).toBeNull();
    expect(expectedToolChannelScope("record", "rest")).toBeNull();
  });

  it("detects invalid, missing, duplicate and conflicting query params", () => {
    const inspect = (query: string) =>
      inspectToolFilterSearchParams(new URLSearchParams(query));
    expect(inspect("tool=lucy_query&toolMode=capability&channel=mcp")).toBeNull();
    expect(inspect("tool=lucy_query&channel=mcp")).toBeNull();
    expect(inspect("toolMode=capability")?.code).toBe("tool_mode_without_tool");
    expect(inspect("tool=lucy_query&toolMode=bogus")?.code).toBe("invalid_tool_mode");
    expect(inspect("tool=lucy_query&toolMode=capability&channel=all")?.code).toBe("channel_conflict");
    expect(inspect("tool=lucy_query&toolMode=capability&channel=rest")?.code).toBe("invalid_channel");
    expect(inspect("tool=a&tool=b&toolMode=capability")?.code).toBe("duplicate_tool");
    expect(inspect("tool=a&toolMode=capability&toolMode=record")?.code).toBe("duplicate_tool_mode");
    expect(inspect("tool=a&toolMode=capability&channel=mcp&channel=all")?.code).toBe("duplicate_channel");
  });

  it("validates mode, mapping version, channel and encoded input headers", () => {
    const expected = {
      mode: "capability" as const,
      input: "data query/a",
      channel: "mcp" as const,
      mappingVersion: MAPPING_VERSION
    };
    const good = {
      toolMode: "capability",
      toolMappingVersion: MAPPING_VERSION,
      toolChannel: "mcp",
      toolInput: encodeURIComponent("data query/a")
    };
    expect(validateToolExportHeaders(good, expected)).toBeNull();
    expect(validateToolExportHeaders({ ...good, toolMode: "record" }, expected)).toContain("拒绝下载");
    expect(validateToolExportHeaders({ ...good, toolMappingVersion: "old" }, expected)).toContain("拒绝下载");
    expect(validateToolExportHeaders({ ...good, toolChannel: "all" }, expected)).toContain("拒绝下载");
    expect(validateToolExportHeaders({ ...good, toolInput: "data query/a" }, expected)).toContain("拒绝下载");
    expect(validateToolExportHeaders({ ...good, toolInput: null }, expected)).toContain("拒绝下载");
    expect(validateToolExportHeaders(undefined, expected)).toContain("拒绝下载");
  });
});
