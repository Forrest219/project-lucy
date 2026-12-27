// @vitest-environment jsdom
/**
 * REQ-0314 SC-08 / E16 — /admin/access-map truncation disclosure UI.
 */
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessMap } from "../pages/admin/AccessMap";
import type {
  AccessMapHourlyDetail,
  AccessMapResponse
} from "../components/admin/AccessMapTypes";

function makeDetail(overrides: Partial<AccessMapHourlyDetail> = {}): AccessMapHourlyDetail {
  const rows = overrides.rows ?? [
    {
      hour: "2026-10-19T10:00:00+08:00",
      agentId: "agent_a",
      roleId: "role_reader",
      connectionId: "mysql_main",
      schema: "finance",
      table: "orders",
      inquiryKind: "real",
      accessGrade: "query",
      allowCalls: 2,
      denyCalls: 0
    }
  ];
  return {
    hasMore: false,
    totalRowCount: rows.length,
    limit: 200,
    offset: 0,
    ...overrides,
    rows
  };
}

function makeResponse(overrides: Partial<AccessMapResponse> = {}): AccessMapResponse {
  const nodes = [
    {
      id: "agent:agent_a",
      kind: "agent" as const,
      label: "AGENT A",
      depth: 0,
      meta: { enabled: true, roleIds: ["role_reader"], grantPaths: 2, grantUsers: 1 }
    },
    {
      id: "role:role_reader",
      kind: "role" as const,
      label: "role_reader",
      depth: 1,
      meta: { grantPaths: 2, grantUsers: 1 }
    }
  ];
  const base: AccessMapResponse = {
    meta: {
      window: {
        startIso: "2026-10-18T00:00:00.000Z",
        endIso: "2026-10-25T00:00:00.000Z",
        asOf: "2026-10-25T00:00:00.000Z"
      },
      grant: {
        state: "ok",
        problem: null,
        accessConfigVersion: "cfg-1",
        policyVersion: "pol-1",
        sourceMapVersion: "smap-1",
        capabilityDigest: "cap-1",
        failures: []
      },
      access: { state: "ok", trust: "confirmed", deniedCalls: 0, rawCalls: 2 },
      echo: {
        enteringAllowCallCount: 2,
        enteringAllowCallCountBasis: "pre_structure"
      },
      counts: {
        agents: 1,
        roles: 1,
        connections: 0,
        schemas: 0,
        tables: 0,
        tokens: 0,
        edges: 1,
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 2,
        accessUsers: 1
      },
      signals: {
        dormantEdges: 0,
        needsReviewEdges: 0,
        confirmedUnauthorizedEdges: 0
      },
      snapshotCoverage: { reviewPaths: 0, matched: 0, missingOrInvalid: 0, ratio: 0 },
      orphanGrants: 0,
      folded: { nodes: 0, edges: 0 },
      countingNotes: []
    },
    nodes,
    edges: [],
    render: { nodes, edges: [], folded: { nodes: 0, edges: 0 } },
    detail: makeDetail()
  };
  return {
    ...base,
    ...overrides,
    meta: { ...base.meta, ...(overrides.meta ?? {}) }
  };
}

function renderPage(initialEntry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/admin/access-map" element={<AccessMap />} />
          <Route path="*" element={<div />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function stubAccessMap(response: AccessMapResponse, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify(status === 200 ? { ok: true, data: response } : { ok: false, error: { message: "访问关系图计算任务较多，请稍后重试。" } }), {
        status
      })
    )
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("REQ-0314 E16 — AccessMap truncation disclosure", () => {
  it("shows the column-cap notice with actual/displayed/cap counts and hides it when not truncated", async () => {
    const response = makeResponse({
      truncated: true,
      meta: {
        ...makeResponse().meta,
        truncation: {
          truncated: true,
          columns: [
            { column: "agent", depth: 0, totalCount: 42, displayedCount: 24, cap: 24 }
          ]
        }
      }
    });
    stubAccessMap(response);
    renderPage("/admin/access-map?window=720h");
    const notice = await screen.findByTestId("access-map-truncation-notice");
    expect(notice.className).toContain("pl-notice--warning");
    expect(notice.textContent).toContain("42");
    expect(notice.textContent).toContain("24");
    expect(notice.textContent).toContain("Agent");
    expect(screen.queryByTestId("access-map-detail-truncation-notice")).toBeNull();

    cleanup();
    stubAccessMap(makeResponse({ truncated: false }));
    renderPage("/admin/access-map?window=720h");
    await screen.findByTestId("access-map-toolbar");
    await waitFor(() =>
      expect(screen.queryByTestId("access-map-truncation-notice")).toBeNull()
    );
  });

  it("shows the hourly detail cap notice for >2000 rows and hides it when truncated=false", async () => {
    stubAccessMap(
      makeResponse({
        truncated: true,
        detail: makeDetail({
          truncated: true,
          totalCount: 2001,
          totalRowCount: 2001,
          cap: 2000,
          limit: 2000,
          displayedCount: 1,
          hasMore: true
        })
      })
    );
    renderPage("/admin/access-map?view=table&window=720h");
    const notice = await screen.findByTestId("access-map-detail-truncation-notice");
    expect(notice.className).toContain("pl-notice--warning");
    expect(notice.textContent).toContain("2001");
    expect(notice.textContent).toContain("2000");
    expect(screen.queryByTestId("access-map-truncation-notice")).toBeNull();

    cleanup();
    stubAccessMap(
      makeResponse({
        truncated: false,
        detail: makeDetail({ truncated: false, totalCount: 1 })
      })
    );
    renderPage("/admin/access-map?view=table&window=720h");
    await screen.findByTestId("access-map-table");
    await waitFor(() =>
      expect(screen.queryByTestId("access-map-detail-truncation-notice")).toBeNull()
    );
  });

  it("keeps the error banner with Chinese message and a retry action", async () => {
    stubAccessMap(makeResponse(), 503);
    renderPage("/admin/access-map");
    const error = await screen.findByTestId("access-map-error");
    expect(error.textContent).toContain("访问关系图计算任务较多");
    expect(screen.getByTestId("access-map-error-retry")).toBeInTheDocument();
  });

  it("renders the resident decision line in the empty-node map state (E18)", async () => {
    stubAccessMap(
      makeResponse({
        nodes: [],
        edges: [],
        render: { nodes: [], edges: [], folded: { nodes: 0, edges: 0 } }
      })
    );
    renderPage("/admin/access-map?window=720h");
    await screen.findByTestId("access-map-empty");
    const resident = await screen.findByTestId("access-map-resident-line");
    expect(resident.textContent).toContain("2026-10-18T00:00:00.000Z");
    expect(resident.textContent).toContain("2026-10-25T00:00:00.000Z");
    expect(resident.textContent).toContain("cfg-1");
    expect(resident.textContent).toContain("pol-1");
    expect(screen.getByTestId("access-map-window-range")).toBeInTheDocument();
  });
});
