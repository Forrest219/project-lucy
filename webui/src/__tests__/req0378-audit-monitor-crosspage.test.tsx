// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Audit } from "../pages/admin/Audit";
import { AuditReconciliation } from "../pages/admin/AuditReconciliation";
import { McpPlayground } from "../pages/admin/McpPlayground";
import { CallMonitor } from "../pages/ops/CallMonitor";
import { SecurityCandidates } from "../pages/eval/SecurityCandidates";
import type {
  CapabilityProjection,
  McpToolInfo,
  McpToolsResponse,
  ToolDisplayProjection,
  ToolQueryMeta,
  ToolSearchMode
} from "../lib/types";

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

const CAPABILITIES: CapabilityProjection[] = [
  {
    capabilityId: "cap.data.query.run",
    canonicalName: "data_query_run",
    title: "受控语义查询",
    domain: "data",
    toolClass: "DataPlane",
    legacyAliases: ["lucy_query"],
    allKnownNames: ["data_query_run", "lucy_query"]
  },
  {
    capabilityId: "cap.data.schema.get",
    canonicalName: "data_schema_get",
    title: "数据语义定义与新鲜度读取",
    domain: "data",
    toolClass: "DataPlane",
    legacyAliases: ["lucy_read_source", "lucy_freshness"],
    allKnownNames: ["data_schema_get", "lucy_read_source", "lucy_freshness"]
  }
];

const TOOLS: McpToolInfo[] = [
  {
    name: "lucy_query",
    description: "受控语义查询（旧名）",
    globalDenied: false,
    canonicalName: "data_query_run",
    capabilityId: "cap.data.query.run",
    domain: "data",
    legacyAliases: ["lucy_query"]
  },
  {
    name: "data_query_run",
    description: "受控语义查询",
    globalDenied: false,
    canonicalName: "data_query_run",
    capabilityId: "cap.data.query.run",
    domain: "data",
    legacyAliases: ["lucy_query"]
  },
  {
    name: "lucy_read_source",
    description: "读取语义定义",
    globalDenied: false,
    canonicalName: "data_schema_get",
    capabilityId: "cap.data.schema.get",
    domain: "data",
    legacyAliases: ["lucy_read_source", "lucy_freshness"]
  },
  { name: "custom_probe", description: "未识别的自定义工具", globalDenied: false }
];

const MCP_TOOLS_RESPONSE: McpToolsResponse = {
  tools: TOOLS,
  capabilities: CAPABILITIES,
  mappingVersion: "2027-01-01.v1",
  supportedToolModes: MODES
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: true, data }), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function toolMeta(input: string, mode: ToolSearchMode, explicit = true): ToolQueryMeta {
  if (input === "lucy_read_source" || input === "data_schema_get" || input === "lucy_freshness") {
    return {
      explicitMode: explicit,
      mode,
      input,
      mapped: true,
      capabilityId: "cap.data.schema.get",
      canonicalName: "data_schema_get",
      fallbackToRecordWithinMcp: false,
      mappingVersion: "2027-01-01.v1",
      channelScope: mode === "record" ? "all" : "mcp",
      supportedToolModes: MODES
    };
  }
  if (input === "lucy_query" || input === "data_query_run") {
    return {
      explicitMode: explicit,
      mode,
      input,
      mapped: true,
      capabilityId: "cap.data.query.run",
      canonicalName: "data_query_run",
      fallbackToRecordWithinMcp: false,
      mappingVersion: "2027-01-01.v1",
      channelScope: mode === "record" ? "all" : "mcp",
      supportedToolModes: MODES
    };
  }
  return {
    explicitMode: explicit,
    mode,
    input,
    mapped: false,
    capabilityId: null,
    canonicalName: null,
    fallbackToRecordWithinMcp: mode === "capability",
    mappingVersion: "2027-01-01.v1",
    channelScope: mode === "record" ? "all" : "mcp",
    supportedToolModes: MODES
  };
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

// ─── Audit ───────────────────────────────────────────────────────────────────

const VERIFIED_DISPLAY: ToolDisplayProjection = {
  isMcpTool: true,
  displayName: "data_query_run",
  canonicalName: "data_query_run",
  capabilityId: "cap.data.query.run",
  recordedTool: "lucy_query",
  requestedName: "lucy_query",
  requestedNameKnown: true,
  executionName: "data_query_run",
  mappingVersion: "2027-01-01.v1",
  evidenceState: "verified"
};

const LEGACY_DISPLAY: ToolDisplayProjection = {
  isMcpTool: true,
  displayName: "data_query_run",
  canonicalName: "data_query_run",
  capabilityId: "cap.data.query.run",
  recordedTool: "lucy_query",
  requestedName: null,
  requestedNameKnown: false,
  executionName: null,
  mappingVersion: "2027-01-01.v1",
  evidenceState: "legacy_mapped"
};

function callEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    ts: "2026-12-31T10:00:00.000Z",
    userId: "agent-a",
    tool: "lucy_query",
    outcome: "ok",
    durationMs: 120,
    requestId: "req-1",
    primaryStatus: "succeeded",
    ...overrides
  };
}

function stubAuditFetch(options: {
  entries?: Array<Record<string, unknown>>;
  metaForUrl?: (url: URL) => ToolQueryMeta | null;
} = {}) {
  const entries = options.entries ?? [];
  const listCalls: URL[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/admin/agents") {
      return jsonResponse({ agents: [], version: 1, summary: {} });
    }
    if (url.pathname === "/api/admin/audit/facets") {
      return jsonResponse({ status: "ready", values: [] });
    }
    if (url.pathname === "/api/admin/audit/turns") {
      return jsonResponse({
        total: 0,
        entries: [],
        summary: { reportedCount: 0, inferredCount: 0, reportedShare: 0 },
        referenceLatency: { windowHours: 24, p95Ms: 0, totalCallsInWindow: 0, slowCallsInFilter: 0 }
      });
    }
    if (url.pathname === "/api/admin/audit") {
      if (url.searchParams.has("includeSummary")) {
        return jsonResponse({ total: 0, entries: [] });
      }
      listCalls.push(url);
      const tool = url.searchParams.get("tool");
      const mode = url.searchParams.get("toolMode");
      const meta = tool && mode && toolMeta(tool, mode as ToolSearchMode)
        ? options.metaForUrl
          ? options.metaForUrl(url)
          : toolMeta(tool, mode as ToolSearchMode)
        : null;
      return jsonResponse({
        total: entries.length,
        entries,
        projection: { complete: true },
        ...(meta
          ? { toolQueryMeta: meta, supportedToolModes: MODES, mappingVersion: "2027-01-01.v1" }
          : {})
      });
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, listCalls };
}

describe("REQ-0378 Batch E — Audit tool filter modes", () => {
  it("fresh tool input defaults to toolMode=capability and echoes the mapped alias", async () => {
    const { listCalls } = stubAuditFetch({
      entries: [callEntry({ id: 1 })],
      metaForUrl: (url) => toolMeta(
        url.searchParams.get("tool") ?? "",
        (url.searchParams.get("toolMode") ?? "capability") as ToolSearchMode
      )
    });
    renderWithRouter(<Audit />, "/admin/audit?view=calls&range=24h");

    await screen.findByRole("heading", { name: "访问日志" });
    fireEvent.click(screen.getByTestId("audit-advanced-filters-toggle"));
    const input = await screen.findByLabelText("按工具名筛选");
    fireEvent.change(input, { target: { value: "lucy_read_source" } });

    await waitFor(() => {
      const search = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(search.get("tool")).toBe("lucy_read_source");
      expect(search.get("toolMode")).toBe("capability");
    });

    await waitFor(() => {
      expect(listCalls.some((url) =>
        url.searchParams.get("tool") === "lucy_read_source"
        && url.searchParams.get("toolMode") === "capability"
      )).toBe(true);
    }, { timeout: 4000 });

    const notice = await screen.findByTestId("audit-tool-filter-notice");
    expect(notice).toHaveTextContent("按 data_schema_get 查询，含兼容名");
    expect(screen.getByTestId("audit-tool-mode")).toHaveValue("capability");

    fireEvent.click(screen.getByTestId("audit-tool-switch-record"));
    await waitFor(() => {
      const search = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(search.get("toolMode")).toBe("record");
    });
  });

  it("legacy bookmark ?tool= only keeps exact record semantics and offers 按能力重查", async () => {
    const { listCalls } = stubAuditFetch({
      entries: [callEntry({ id: 2 })],
      metaForUrl: (url) => toolMeta(
        url.searchParams.get("tool") ?? "",
        (url.searchParams.get("toolMode") ?? "record") as ToolSearchMode
      )
    });
    renderWithRouter(<Audit />, "/admin/audit?view=calls&range=24h&tool=lucy_query");

    await waitFor(() => {
      expect(listCalls.length).toBeGreaterThan(0);
    }, { timeout: 4000 });
    const first = listCalls[0]!;
    expect(first.searchParams.get("tool")).toBe("lucy_query");
    expect(first.searchParams.has("toolMode")).toBe(false);

    const notice = await screen.findByTestId("audit-tool-filter-notice");
    expect(notice).toHaveTextContent("按记录值（兼容旧链接）");
    fireEvent.click(screen.getByRole("button", { name: "按能力重查" }));

    await waitFor(() => {
      const search = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(search.get("toolMode")).toBe("capability");
      expect(search.get("tool")).toBe("lucy_query");
    });
    await waitFor(() => {
      expect(listCalls.some((url) => url.searchParams.get("toolMode") === "capability")).toBe(true);
    }, { timeout: 4000 });
  });

  it("clearing the tool input removes both tool and toolMode while keeping other filters", async () => {
    stubAuditFetch({
      entries: [],
      metaForUrl: (url) => toolMeta(
        url.searchParams.get("tool") ?? "",
        (url.searchParams.get("toolMode") ?? "capability") as ToolSearchMode
      )
    });
    renderWithRouter(<Audit />, "/admin/audit?view=calls&range=24h&outcome=error");

    await screen.findByRole("heading", { name: "访问日志" });
    fireEvent.click(screen.getByTestId("audit-advanced-filters-toggle"));
    const input = await screen.findByLabelText("按工具名筛选");
    fireEvent.change(input, { target: { value: "lucy_query" } });

    await waitFor(() => {
      const search = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(search.get("tool")).toBe("lucy_query");
      expect(search.get("toolMode")).toBe("capability");
    });

    fireEvent.change(input, { target: { value: "" } });
    await waitFor(() => {
      const search = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(search.has("tool")).toBe(false);
      expect(search.has("toolMode")).toBe(false);
      expect(search.get("outcome")).toBe("error");
    });
  });

  it("old server HTTP 200 without toolQueryMeta echo is rejected as capability mismatch (SC-08)", async () => {
    const { listCalls } = stubAuditFetch({
      entries: [
        callEntry({ id: 3, toolDisplay: VERIFIED_DISPLAY })
      ],
      metaForUrl: () => null
    });
    renderWithRouter(<Audit />, "/admin/audit?view=calls&range=24h&tool=lucy_query&toolMode=capability");

    const alert = await screen.findByTestId("audit-tool-capability-mismatch", undefined, { timeout: 4000 });
    expect(alert).toHaveTextContent("能力不匹配");
    expect(screen.queryByTestId("audit-calls-table")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-call-tool-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("audit-export-current")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-export-current-blocked")).toBeDisabled();

    fireEvent.click(screen.getByTestId("audit-tool-legacy-requery"));

    await waitFor(() => {
      const search = new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
      expect(search.has("toolMode")).toBe(false);
      expect(search.get("tool")).toBe("lucy_query");
    });
    await waitFor(() => {
      const legacyCall = listCalls
        .filter((url) => url.searchParams.get("tool") === "lucy_query" && !url.searchParams.has("toolMode"))
        .slice(-1)[0];
      expect(legacyCall).toBeTruthy();
    }, { timeout: 4000 });
    expect(await screen.findByTestId("audit-calls-table")).toBeInTheDocument();
    expect(screen.queryByTestId("audit-tool-capability-mismatch")).not.toBeInTheDocument();
    expect(screen.getByTestId("audit-call-tool-3")).toHaveTextContent("data_query_run");
  });

  it("renders verified request evidence and legacy missing-request evidence honestly", async () => {
    stubAuditFetch({
      entries: [
        callEntry({ id: 11, toolDisplay: VERIFIED_DISPLAY }),
        callEntry({ id: 12, toolDisplay: LEGACY_DISPLAY })
      ]
    });
    renderWithRouter(<Audit />, "/admin/audit?view=calls&range=24h");

    const verified = await screen.findByTestId("audit-call-tool-11", undefined, { timeout: 4000 });
    expect(verified).toHaveTextContent("data_query_run");
    expect(verified).toHaveTextContent("实际请求");
    expect(verified).toHaveTextContent("lucy_query");

    const legacy = screen.getByTestId("audit-call-tool-12");
    expect(legacy).toHaveTextContent("data_query_run");
    expect(legacy).toHaveTextContent("原始请求名未记录");
    expect(legacy).toHaveTextContent("记录值");
    expect(legacy).toHaveTextContent("lucy_query");

    // Expanded detail keeps separate copyable values for verified rows.
    fireEvent.click(verified);
    expect(await screen.findByTestId("audit-detail-tool-11")).toBeInTheDocument();
    expect(screen.getByTestId("audit-tool-name-11")).toHaveTextContent("data_query_run");
    expect(screen.getByTestId("audit-tool-recorded-11")).toHaveTextContent("lucy_query");
    expect(screen.getByTestId("audit-tool-requested-11")).toHaveTextContent("lucy_query");
    expect(screen.getByTestId("audit-tool-execution-11")).toHaveTextContent("data_query_run");

    fireEvent.click(legacy);
    expect(await screen.findByTestId("audit-detail-tool-12")).toBeInTheDocument();
    expect(screen.getByTestId("audit-tool-requested-missing-12")).toHaveTextContent("原始请求名未记录");
  });
});

// ─── CallMonitor ─────────────────────────────────────────────────────────────

function monitorPayload() {
  return {
    generatedAt: "2026-12-31T10:00:00.000Z",
    window: {
      range: "24h",
      timeZone: "Asia/Shanghai",
      bucket: "hour",
      bucketCount: 24,
      since: "2026-12-30T10:00:00.000Z",
      until: "2026-12-31T10:00:00.000Z",
      slowMs: 1000
    },
    series: [],
    traffic: {
      businessCalls: 10,
      okCalls: 6,
      errorCalls: 2,
      deniedCalls: 2,
      successRate: 0.6,
      errorRate: 0.2,
      deniedRate: 0.2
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
        calls: 2,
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
        ts: "2026-12-31T09:00:00.000Z",
        tool: "lucy_query",
        outcome: "error",
        durationMs: 1200,
        userId: "agent-a",
        requestId: "req-1",
        traceId: "trace-1",
        displayName: "data_query_run",
        canonicalName: "data_query_run",
        capabilityId: "cap.data.query.run",
        requestedName: "lucy_query",
        requestedNameKnown: true,
        recordedTool: "lucy_query",
        evidenceState: "verified"
      },
      {
        id: 10,
        ts: "2026-12-31T08:00:00.000Z",
        tool: "lucy_query",
        outcome: "denied",
        durationMs: 900,
        userId: "agent-b",
        requestId: "req-2",
        displayName: "data_query_run",
        canonicalName: "data_query_run",
        capabilityId: "cap.data.query.run",
        requestedName: null,
        requestedNameKnown: false,
        recordedTool: "lucy_query",
        evidenceState: "legacy_mapped"
      }
    ]
  };
}

describe("REQ-0378 Batch E — CallMonitor", () => {
  it("shows canonical names, slow-mark notice, mode-aware drilldown and failure evidence", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(monitorPayload()));
    vi.stubGlobal("fetch", fetchMock);

    renderWithRouter(<CallMonitor />, "/ops/calls?range=24h");

    await waitFor(() => {
      expect(screen.getByTestId("call-monitor-tool-data_query_run")).toBeInTheDocument();
    });

    const slowMark = screen.getByTestId("call-monitor-usage-slow-mark");
    expect(slowMark).toHaveTextContent("data_query_run");
    expect(slowMark).toHaveTextContent("lucy_query");

    const mappedLink = screen.getByTestId("call-monitor-tool-data_query_run");
    const mappedUrl = new URL(mappedLink.getAttribute("href") ?? "", "http://localhost");
    expect(mappedUrl.searchParams.get("view")).toBe("calls");
    expect(mappedUrl.searchParams.get("range")).toBe("24h");
    expect(mappedUrl.searchParams.get("since")).toBe("2026-12-30T10:00:00.000Z");
    expect(mappedUrl.searchParams.get("until")).toBe("2026-12-31T10:00:00.000Z");
    expect(mappedUrl.searchParams.get("channel")).toBe("mcp");
    expect(mappedUrl.searchParams.get("tool")).toBe("data_query_run");
    expect(mappedUrl.searchParams.get("toolMode")).toBe("capability");
    expect(screen.getByTestId("call-monitor-tool-recorded-data_query_run")).toHaveTextContent("lucy_query");

    const unmappedLink = screen.getByTestId("call-monitor-tool-custom_probe");
    const unmappedUrl = new URL(unmappedLink.getAttribute("href") ?? "", "http://localhost");
    expect(unmappedUrl.searchParams.get("since")).toBe("2026-12-30T10:00:00.000Z");
    expect(unmappedUrl.searchParams.get("until")).toBe("2026-12-31T10:00:00.000Z");
    expect(unmappedUrl.searchParams.get("channel")).toBe("mcp");
    expect(unmappedUrl.searchParams.get("tool")).toBe("custom_probe");
    expect(unmappedUrl.searchParams.get("toolMode")).toBe("record");

    const verifiedFailure = screen.getByTestId("call-monitor-failure-tool-9");
    expect(verifiedFailure).toHaveTextContent("data_query_run");
    expect(verifiedFailure).toHaveTextContent("实际请求");
    expect(verifiedFailure).toHaveTextContent("lucy_query");

    const legacyFailure = screen.getByTestId("call-monitor-failure-tool-10");
    expect(legacyFailure).toHaveTextContent("data_query_run");
    expect(legacyFailure).toHaveTextContent("原始请求名未记录");
    expect(legacyFailure).toHaveTextContent("记录值");
    expect(legacyFailure).toHaveTextContent("lucy_query");

    const failureUrl = new URL(
      screen.getByTestId("call-monitor-failure-9").getAttribute("href") ?? "",
      "http://localhost"
    );
    expect(failureUrl.searchParams.get("since")).toBe("2026-12-30T10:00:00.000Z");
    expect(failureUrl.searchParams.get("until")).toBe("2026-12-31T10:00:00.000Z");
    expect(failureUrl.searchParams.get("channel")).toBe("mcp");
    expect(failureUrl.searchParams.get("outcome")).toBe("error");
    expect(failureUrl.searchParams.get("tool")).toBe("lucy_query");
    expect(failureUrl.searchParams.get("toolMode")).toBe("record");
  });
});

// ─── AuditReconciliation ─────────────────────────────────────────────────────

function reconciliationPayload() {
  return {
    reconciliationContext: {
      instanceId: "inst-1",
      watermarkSeq: 42,
      snapshotId: "snap-1",
      generatedAt: "2026-12-31T00:00:00.000Z",
      metricUnit: "tool_call",
      classificationVersion: "v1",
      derivationVersion: "v1",
      attributionRuleVersion: "v1",
      budgetRuleVersion: "v1"
    },
    projectionCoverage: {},
    asOfProof: { ok: true },
    diagnosticIncomplete: null,
    tokenReconciliation: {
      configuredSnapshot: {
        capturedAt: "2026-12-31T00:00:00.000Z",
        configVersion: "v1",
        available: true,
        unavailableReason: null,
        total: 2,
        enabled: 2,
        disabled: 0,
        expired: 0,
        identityAmbiguity: false
      },
      activeWindow: {
        from: "2026-12-30T00:00:00.000Z",
        to: "2026-12-31T00:00:00.000Z",
        timezone: "UTC",
        metricUnit: "tool_call",
        eventScope: "tool_call_only",
        protocolEventsExcluded: 0,
        identityCount: 1,
        toolCallCount: 2
      },
      unknownIdentity: { count: 0, reasons: [] },
      differences: [],
      anomaly: { flagged: false, reason: "", activeGreaterThanConfigured: false },
      completeness: { numerator: 1, denominator: 2, ratio: 0.5, ratioNullReason: null }
    },
    tables: {
      complete: [],
      incomplete: [],
      unknownBucket: { callIds: [], callCount: 0, reason: "none", detail: "" }
    },
    calls: {
      items: [
        {
          unitId: "1",
          ts: "2026-12-31T01:00:00.000Z",
          tool: "lucy_query",
          toolDisplay: VERIFIED_DISPLAY,
          turnId: "turn-1",
          tokenIdentity: "tok-a",
          tokenIdentityKind: "hash_prefix",
          protocol: false
        },
        {
          unitId: "2",
          ts: "2026-12-31T02:00:00.000Z",
          tool: "lucy_query",
          toolDisplay: LEGACY_DISPLAY,
          turnId: "turn-2",
          tokenIdentity: "tok-a",
          tokenIdentityKind: "hash_prefix",
          protocol: false
        }
      ],
      nextCursor: null,
      complete: true,
      totalMatched: 2,
      returned: 2
    }
  };
}

describe("REQ-0378 Batch E — AuditReconciliation", () => {
  it("passes tool/toolMode through usage + export and renders canonical evidence", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/admin/audit/reconciliation/usage")) {
        return jsonResponse(reconciliationPayload());
      }
      return jsonResponse({ inquiry: {} });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRouter(
      <AuditReconciliation />,
      "/admin/audit-reconciliation?range=7d&tool=lucy_query&toolMode=capability"
    );

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) =>
        url.startsWith("/api/admin/audit/reconciliation/usage")
        && url.includes("tool=lucy_query")
        && url.includes("toolMode=capability")
      )).toBe(true);
    });

    expect(screen.getByTestId("reconciliation-export").getAttribute("href")).toContain("toolMode=capability");

    const verified = await screen.findByTestId("reconciliation-usage-tool-1");
    expect(verified).toHaveTextContent("data_query_run");
    expect(verified).toHaveTextContent("实际请求");
    expect(verified).toHaveTextContent("lucy_query");

    const legacy = screen.getByTestId("reconciliation-usage-tool-2");
    expect(legacy).toHaveTextContent("data_query_run");
    expect(legacy).toHaveTextContent("原始请求名未记录");
    expect(legacy).toHaveTextContent("记录值");
  });

  it("E23: explains 0 rows and matches the actual control labels", async () => {
    const payload = reconciliationPayload();
    payload.calls = { ...payload.calls, items: [], nextCursor: null, complete: true, totalMatched: 0, returned: 0 };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/admin/audit/reconciliation/usage")) {
        return jsonResponse(payload);
      }
      return jsonResponse({ inquiry: {} });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRouter(
      <AuditReconciliation />,
      "/admin/audit-reconciliation?range=7d&tool=lucy_query&toolMode=capability"
    );

    const rows = await screen.findByTestId("reconciliation-usage-rows");
    expect(rows).toHaveTextContent("本窗口没有可展示的使用明细");
    expect(rows).toHaveTextContent("请调整时间范围或工具筛选条件后重试");
    // 提示中的控件用词必须与页面实际控件一致。
    expect(screen.getByRole("group", { name: "时间范围" })).toBeInTheDocument();
    expect(screen.getByTestId("reconciliation-tool-filter")).toHaveTextContent("工具筛选");
  });
});

// ─── McpPlayground ───────────────────────────────────────────────────────────

function stubPlaygroundFetch() {
  const previews: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/admin/mcp-tools") {
      return jsonResponse(MCP_TOOLS_RESPONSE);
    }
    if (url.includes("/effective-permissions")) {
      return jsonResponse({
        roleIds: ["analyst"],
        snapshotHash: "hash",
        tools: ["lucy_query"],
        connections: ["mysql-aliyun"],
        sources: [{
          connectionId: "mysql-aliyun",
          schema: "chatbi",
          sourceName: "ai_intl_ad_daily",
          table: "chatbi.ai_intl_ad_daily"
        }],
        legacyAllow: false
      });
    }
    if (url.includes("/api/admin/agents")) {
      return jsonResponse({
        agents: [
          { id: "demo", name: "Demo", enabled: true, role: "analyst", tokens: [], stats: {} }
        ]
      });
    }
    if (url.includes("/api/admin/mcp-runtime/status")) {
      return jsonResponse({
        endpoint: { upstreamHost: "127.0.0.1", upstreamPort: 7878 },
        config: {
          projectRoot: "/tmp/project-lucy",
          ktxYamlDigest: "a".repeat(64),
          connectionIds: ["mysql-aliyun"],
          updatedAt: "2026-12-31T00:00:00.000Z"
        },
        catalog: {
          connectionIds: ["mysql-aliyun"],
          lastByConnection: {
            "mysql-aliyun": { id: "rel_1", status: "success", finishedAt: "2026-12-31T00:00:00.000Z" }
          }
        },
        policy: {
          policyVersion: "b".repeat(64),
          degradedGlobal: false,
          degradedAgents: [],
          accessConfigDigest: "c".repeat(64),
          sourceMapVersion: "d".repeat(64),
          healthy: true
        },
        execution: {
          status: "ok",
          lastCheckedAt: "2026-12-31T00:00:00.000Z",
          missingConnections: [],
          loadedConnectionIds: ["mysql-aliyun"]
        }
      });
    }
    if (url.includes("/api/admin/mcp-playground/acl-preview")) {
      previews.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return jsonResponse({
        allowed: true,
        decisionReason: "allowed",
        decisionReasonLabel: "允许执行",
        roleIds: ["analyst"],
        remediation: { primary: { label: "编辑 Role 表范围", href: "/admin/roles/analyst?tab=permissions" }, secondary: [] },
        effectivePermissions: { tools: ["lucy_query"], connections: ["mysql-aliyun"], tableSample: [], tableSampleTruncated: false }
      });
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, previews };
}

describe("REQ-0378 Batch E — McpPlayground", () => {
  it("projects legacy ?tool=lucy_query onto the canonical capability without breaking the link", async () => {
    const { previews } = stubPlaygroundFetch();
    renderWithRouter(
      <McpPlayground />,
      "/admin/mcp-playground?agentId=demo&mode=dry-run&tool=lucy_query&args=%7B%7D"
    );

    const previewTool = await screen.findByTestId("mcp-playground-preview-tool");
    await waitFor(() => expect(previewTool).toHaveTextContent("data_query_run"));
    expect(previewTool).toHaveTextContent("lucy_query");

    fireEvent.change(await screen.findByTestId("mcp-playground-connection"), { target: { value: "mysql-aliyun" } });
    fireEvent.change(await screen.findByTestId("mcp-playground-source"), { target: { value: "ai_intl_ad_daily" } });
    fireEvent.click(screen.getByTestId("mcp-playground-run-table"));

    await waitFor(() => expect(previews).toHaveLength(1));
    expect(previews[0]).toMatchObject({
      agentId: "demo",
      // Legacy link spelling is preserved for the existing permission check;
      // the displayed label above is projected to the canonical capability.
      tool: "lucy_query",
      arguments: { connectionId: "mysql-aliyun", sourceName: "ai_intl_ad_daily" }
    });
  });

  it("rejects an unsupported preview tool explicitly instead of rewriting it", async () => {
    const { previews } = stubPlaygroundFetch();
    renderWithRouter(
      <McpPlayground />,
      "/admin/mcp-playground?agentId=demo&mode=dry-run&tool=custom_probe&args=%7B%7D"
    );

    const rejected = await screen.findByTestId("mcp-playground-tool-rejected");
    expect(rejected).toHaveTextContent("custom_probe");
    fireEvent.change(await screen.findByTestId("mcp-playground-connection"), { target: { value: "mysql-aliyun" } });
    fireEvent.change(await screen.findByTestId("mcp-playground-source"), { target: { value: "ai_intl_ad_daily" } });
    const run = screen.getByTestId("mcp-playground-run-table");
    expect(run).toBeDisabled();
    fireEvent.click(run);
    expect(previews).toHaveLength(0);
  });
});

// ─── SecurityCandidates ──────────────────────────────────────────────────────

describe("REQ-0378 Batch E — SecurityCandidates", () => {
  it("displays canonical primary names and keeps unknown tools verbatim with 未映射", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/admin/mcp-tools") {
        return jsonResponse(MCP_TOOLS_RESPONSE);
      }
      if (url === "/api/eval/security-candidates") {
        return jsonResponse({
          candidates: [
            {
              id: "sec_1",
              normalizedEvent: "tool=lucy_query | reason=table_forbidden",
              decisionReason: "table_forbidden",
              tool: "lucy_query",
              userId: "agent-a",
              roleIds: ["finance_readonly"],
              tableRefs: ["mysql.dataforai.kx_fact_financial_amount"],
              riskTier: "P0",
              status: "accepted",
              redactionStatus: "kept",
              sourceTraceId: "trace-001"
            },
            {
              id: "sec_2",
              normalizedEvent: "tool=custom_probe | reason=table_forbidden",
              decisionReason: "table_forbidden",
              tool: "custom_probe",
              userId: "agent-b",
              roleIds: ["finance_readonly"],
              tableRefs: [],
              riskTier: "P1",
              status: "candidate",
              redactionStatus: "kept",
              sourceTraceId: null
            }
          ]
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRouter(<SecurityCandidates />, "/eval/security-candidates");

    const mapped = await screen.findByTestId("security-candidate-tool-sec_1");
    await waitFor(() => expect(mapped).toHaveTextContent("data_query_run"));
    expect(mapped).toHaveTextContent("记录值");
    expect(mapped).toHaveTextContent("lucy_query");

    const unknown = screen.getByTestId("security-candidate-tool-sec_2");
    expect(unknown).toHaveTextContent("custom_probe");
    expect(unknown).toHaveTextContent("未映射");

    fireEvent.click(screen.getByText(/tool=lucy_query/));
    const detailTool = await screen.findByTestId("security-candidate-detail-tool");
    expect(detailTool).toHaveTextContent("data_query_run");
  });
});
