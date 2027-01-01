// @vitest-environment jsdom
/**
 * REQ-0400 — 访问关系图按审计证据呈现风险与闲置授权。
 *
 * Authority:
 *   docs/specs/lucy-20270101-access-map-evidence-spec.md
 *   docs/plans/lucy-20270101-access-map-evidence-plan.md
 *   docs/qa/uat/suites/req0400-access-map-evidence/cases.md
 *
 * 本文件只从**可观察渲染**（DOM／SVG 属性、可见文案、无障碍摘要）验收：
 *   SC-01 访问尺度与闲置余量
 *   SC-02 同一差异换快照（含主误判回归与证据冲突）
 *   SC-03 混合与折叠聚合
 *   SC-04 不可用、部分授权、过期响应与恢复
 *   SC-05 阅读、键盘入口与合法范围
 *
 * 既有 data-testid 兼容；不依赖任何未定义的内部导出函数。
 */
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessMap } from "../pages/admin/AccessMap";
import type {
  AccessMapEdge,
  AccessMapHourlyDetail,
  AccessMapNode,
  AccessMapResponse,
  AccessMapSnapshotEvaluation
} from "../components/admin/AccessMapTypes";

// ─── 夹具助手 ────────────────────────────────────────────────────────────────

function makeNode(
  id: string,
  kind: AccessMapNode["kind"],
  label: string,
  depth: number,
  meta: Record<string, unknown> = {},
  parentId?: string
): AccessMapNode {
  const grantPaths = typeof meta.grantPaths === "number" ? meta.grantPaths : 0;
  const accessPaths = typeof meta.accessPaths === "number" ? meta.accessPaths : grantPaths;
  return {
    id,
    kind,
    label,
    depth,
    ...(parentId ? { parentId } : {}),
    meta: {
      grantUsers: 0,
      accessUsers: accessPaths > 0 ? 1 : 0,
      ...meta,
      accessPaths,
      grantPaths
    }
  };
}

function makeEdge(
  source: string,
  target: string,
  overrides: Partial<AccessMapEdge> = {}
): AccessMapEdge {
  const grantPaths = overrides.grantPaths ?? 0;
  const accessPaths =
    overrides.accessPaths ??
    (overrides.state === "dormant" ? 0 : grantPaths > 0 ? grantPaths : 0);
  return {
    id: `e|${source}|${target}`,
    source,
    target,
    grantUsers: 0,
    accessUsers: accessPaths > 0 ? 1 : 0,
    accessCalls: accessPaths,
    state: overrides.state ?? (accessPaths === 0 && grantPaths > 0 ? "dormant" : "normal"),
    confirmedUnauthorized: false,
    reviewEvaluations: [],
    snapshotCoverage: { reviewPaths: 0, matched: 0, missingOrInvalid: 0, ratio: 0 },
    ...overrides,
    accessPaths: overrides.accessPaths ?? accessPaths,
    grantPaths: overrides.grantPaths ?? grantPaths
  };
}

function makeEval(
  overrides: Partial<AccessMapSnapshotEvaluation> & { pathKey: string }
): AccessMapSnapshotEvaluation {
  const result = overrides.result ?? "unknown";
  const reason =
    overrides.reason !== undefined
      ? overrides.reason
      : result === "unknown"
        ? "snapshot_missing"
        : null;
  return {
    agentId: "agent_a",
    roleId: "role_reader",
    connectionId: "mysql_main",
    schema: "finance",
    sourceName: "orders",
    calls: 1,
    result,
    reason,
    evidence: [{ callId: `call-${overrides.pathKey}`, result, reason }],
    ...overrides
  };
}

function makeDetail(rows: AccessMapHourlyDetail["rows"] = []): AccessMapHourlyDetail {
  const resolvedRows = rows.length > 0 ? rows : [
    {
      hour: "2026-10-24T10:00:00+08:00",
      agentId: "agent_a",
      roleId: "role_reader",
      connectionId: "mysql_main",
      schema: "finance",
      table: "orders",
      inquiryKind: "real" as const,
      accessGrade: "query" as const,
      allowCalls: 2,
      denyCalls: 0
    }
  ];
  return {
    rows: resolvedRows,
    hasMore: false,
    totalRowCount: resolvedRows.length,
    limit: 200,
    offset: 0
  };
}

function defaultNodes(): AccessMapNode[] {
  return [
    makeNode("agent:agent_a", "agent", "AGENT A", 0, {
      enabled: true,
      roleIds: ["role_reader"],
      tokenCount: 2,
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }),
    makeNode("role:role_reader", "role", "role_reader", 1, {
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }),
    makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }),
    makeNode("table:mysql_main::finance::orders", "table", "orders", 3, {
      physicalTable: "finance.orders",
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    })
  ];
}

function defaultEdges(): AccessMapEdge[] {
  return [
    makeEdge("agent:agent_a", "role:role_reader", { grantPaths: 2, accessPaths: 2 }),
    makeEdge("role:role_reader", "conn:mysql_main", { grantPaths: 2, accessPaths: 2 }),
    makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
      grantPaths: 2,
      accessPaths: 0,
      state: "dormant"
    })
  ];
}

function defaultMeta(): AccessMapResponse["meta"] {
  return {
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
    access: {
      state: "ok",
      trust: "confirmed",
      deniedCalls: 0,
      rawCalls: 2
    },
    echo: {
      enteringAllowCallCount: 2,
      enteringAllowCallCountBasis: "pre_structure"
    },
    counts: {
      agents: 1,
      roles: 1,
      connections: 1,
      schemas: 0,
      tables: 1,
      tokens: 2,
      edges: 3,
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    },
    signals: {
      dormantEdges: 1,
      needsReviewEdges: 0,
      confirmedUnauthorizedEdges: 0
    },
    snapshotCoverage: { reviewPaths: 0, matched: 0, missingOrInvalid: 0, ratio: 0 },
    orphanGrants: 0,
    folded: { nodes: 0, edges: 0 },
    countingNotes: []
  };
}

function makeResponse(overrides: Partial<AccessMapResponse> = {}): AccessMapResponse {
  const nodes = overrides.nodes ?? defaultNodes();
  const edges = overrides.edges ?? defaultEdges();
  const response: AccessMapResponse = {
    meta: defaultMeta(),
    nodes,
    edges,
    render: { nodes, edges, folded: { nodes: 0, edges: 0 } },
    detail: makeDetail()
  };
  if (overrides.meta) response.meta = { ...response.meta, ...overrides.meta };
  if (overrides.render) response.render = overrides.render;
  if (overrides.detail !== undefined) response.detail = overrides.detail;
  return response;
}

function jsonResponse(response: AccessMapResponse, status = 200): Response {
  return new Response(JSON.stringify({ ok: true, data: response }), { status });
}

function errorResponse(message: string, status = 500): Response {
  return new Response(
    JSON.stringify({ ok: false, error: { code: "ACCESS_MAP_UNAVAILABLE", message } }),
    { status }
  );
}

function stubAccessMap(response: AccessMapResponse): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async () => jsonResponse(response));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPage(initialEntry = "/admin/access-map") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/admin/access-map" element={<AccessMap />} />
          <Route
            path="/admin/config-audit"
            element={<div data-testid="config-audit-page">config audit</div>}
          />
          <Route path="/admin/agents" element={<div data-testid="agents-page">agents</div>} />
          <Route path="/admin/audit" element={<div data-testid="audit-page">audit</div>} />
          <Route path="*" element={<div data-testid="fallback-page">fallback</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function lastRequestUrl(fetchMock: ReturnType<typeof vi.fn>): string {
  const calls = fetchMock.mock.calls.map((call) => String(call[0]));
  return calls[calls.length - 1] ?? "";
}

function svgSummary(): string {
  return screen.getByTestId("access-map-svg").getAttribute("aria-label") ?? "";
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ─── SC-02 主误判回归与同一差异换快照 ────────────────────────────────────────

function confirmedEval(pathKey = "path:secret", callId = "call-confirmed-1") {
  return makeEval({
    pathKey,
    sourceName: pathKey.includes("orders") ? "orders" : "secret",
    result: "confirmed_unauthorized",
    calls: 1,
    evidence: [{ callId, result: "confirmed_unauthorized", reason: null }]
  });
}

/** 单条风险边夹具：agent→role 正常，role→conn 为待检边，conn→orders 正常。 */
function singleRiskResponse(edgeOverrides: Partial<AccessMapEdge>): AccessMapResponse {
  const nodes = [
    makeNode("agent:agent_a", "agent", "AGENT A", 0, {
      enabled: true,
      roleIds: ["role_reader"],
      tokenCount: 1,
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }),
    makeNode("role:role_reader", "role", "role_reader", 1, {
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }),
    makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }),
    makeNode("table:mysql_main::finance::orders", "table", "orders", 3, {
      physicalTable: "finance.orders",
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 1,
      accessUsers: 1
    })
  ];
  const edges = [
    makeEdge("agent:agent_a", "role:role_reader", { grantPaths: 2, accessPaths: 2 }),
    makeEdge("role:role_reader", "conn:mysql_main", edgeOverrides),
    makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
      grantPaths: 1,
      accessPaths: 1
    })
  ];
  const response = makeResponse({ nodes, edges });
  response.meta.counts.accessPaths = 2;
  return response;
}

const RISK_EDGE_ID = "e|role:role_reader|conn:mysql_main";

describe("SC-02 主误判回归：当前差异不等于调用时确证", () => {
  it("未确认 overflow 只有 warning 虚线中线，不得出现 danger 实线或「确凿越权」", async () => {
    const unknownEval = makeEval({
      pathKey: "path:secret",
      sourceName: "secret",
      result: "unknown",
      reason: "snapshot_missing"
    });
    const response = singleRiskResponse({
      grantPaths: 1,
      accessPaths: 2,
      accessUsers: 1,
      accessCalls: 3,
      state: "overflow",
      confirmedUnauthorized: false,
      reviewEvaluations: [unknownEval],
      snapshotCoverage: { reviewPaths: 1, matched: 0, missingOrInvalid: 1, ratio: 0 }
    });
    response.meta.signals = { dormantEdges: 0, needsReviewEdges: 0, confirmedUnauthorizedEdges: 0 };
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    // 不得出现 danger 实线轮廓。
    expect(screen.queryByTestId(`access-map-outline-${RISK_EDGE_ID}`)).not.toBeInTheDocument();

    // 必须出现 warning 虚线中线。
    const midline = screen.getByTestId(`access-map-midline-${RISK_EDGE_ID}`);
    expect(midline.getAttribute("stroke-dasharray")).toBeTruthy();
    expect(midline.getAttribute("class")).toContain("stroke-warning-strong");

    // 实心带不得被画成 danger。
    const ribbon = screen.getByTestId(`access-map-ribbon-${RISK_EDGE_ID}`);
    expect(ribbon.getAttribute("class")).not.toContain("danger");

    // 键盘入口、悬停、抽屉都不得称「确凿越权」。
    const badge = screen.getByTestId(`access-map-edge-badge-button-${RISK_EDGE_ID}`);
    expect(badge).toHaveTextContent("需复核");
    expect(badge.textContent ?? "").not.toContain("确凿越权");
    expect(badge.textContent ?? "").not.toContain("亦不覆盖");

    fireEvent.mouseOver(ribbon);
    const tip = await screen.findByTestId("access-map-hover-tip");
    expect(tip.textContent ?? "").not.toContain("确凿越权");
    expect(tip.textContent ?? "").not.toContain("亦不覆盖");
    fireEvent.mouseOut(ribbon);

    fireEvent.click(badge);
    await waitFor(() => expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument());
    const detail = screen.getByTestId("access-map-edge-detail");
    expect(detail).toHaveTextContent("需复核");
    expect(detail).toHaveTextContent("访问路径多于当前授权");
    expect(detail.textContent ?? "").not.toContain("确凿越权");
    expect(detail.textContent ?? "").not.toContain("亦不覆盖");

    // 摘要按互斥信号计数。
    const summary = svgSummary();
    expect(summary).toMatch(/需复核\s*1\s*条/);
    expect(summary).not.toMatch(/确凿越权\s*[1-9]\s*条/);
  });

  it("确证优先于复核：danger 实线轮廓、不叠加复核中线，明确「调用当时授权亦不覆盖」", async () => {
    const evalConfirmed = confirmedEval("path:secret", "call-confirmed-1");
    const response = singleRiskResponse({
      grantPaths: 0,
      accessPaths: 1,
      accessUsers: 1,
      accessCalls: 1,
      state: "needs_review",
      confirmedUnauthorized: true,
      reviewEvaluations: [evalConfirmed],
      snapshotCoverage: { reviewPaths: 1, matched: 1, missingOrInvalid: 0, ratio: 1 }
    });
    // 原始 signals 与前端互斥计数不同：该边同时被 needs_review 与 confirmed 计入。
    response.meta.signals = { dormantEdges: 0, needsReviewEdges: 1, confirmedUnauthorizedEdges: 1 };
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    const outline = screen.getByTestId(`access-map-outline-${RISK_EDGE_ID}`);
    expect(outline.getAttribute("class")).toContain("stroke-danger-strong");
    expect(outline.getAttribute("stroke-dasharray")).toBeNull();
    // 同一条边不叠加复核线。
    expect(screen.queryByTestId(`access-map-midline-${RISK_EDGE_ID}`)).not.toBeInTheDocument();

    const badge = screen.getByTestId(`access-map-edge-badge-button-${RISK_EDGE_ID}`);
    expect(badge).toHaveTextContent("调用当时授权亦不覆盖");

    const ribbon = screen.getByTestId(`access-map-ribbon-${RISK_EDGE_ID}`);
    fireEvent.mouseOver(ribbon);
    const tip = await screen.findByTestId("access-map-hover-tip");
    expect(tip).toHaveTextContent("调用当时授权亦不覆盖");
    fireEvent.mouseOut(ribbon);

    fireEvent.click(badge);
    await waitFor(() => expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument());
    const detail = screen.getByTestId("access-map-edge-detail");
    expect(detail).toHaveTextContent("调用当时授权亦不覆盖");
    // 逐调用依据：抽屉给出确证调用的 callId。
    expect(detail).toHaveTextContent("call-confirmed-1");

    const summary = svgSummary();
    expect(summary).toMatch(/确凿越权\s*1\s*条/);
    expect(summary).not.toMatch(/需复核\s*[1-9]\s*条/);
  });

  it("证据与标志冲突 → 标明「证据不一致」并计入需复核，不出现确证", async () => {
    const variants: Array<{ name: string; overrides: Partial<AccessMapEdge> }> = [
      {
        name: "标志为真但没有确证路径",
        overrides: {
          grantPaths: 1,
          accessPaths: 2,
          state: "overflow",
          confirmedUnauthorized: true,
          reviewEvaluations: [
            makeEval({
              pathKey: "path:secret",
              sourceName: "secret",
              result: "unknown",
              reason: "snapshot_missing"
            })
          ]
        }
      },
      {
        name: "路径有确证但标志为假",
        overrides: {
          grantPaths: 0,
          accessPaths: 1,
          state: "needs_review",
          confirmedUnauthorized: false,
          reviewEvaluations: [confirmedEval("path:secret", "call-late-flag")]
        }
      },
      {
        name: "路径结论确证但逐调用证据缺确证",
        overrides: {
          grantPaths: 0,
          accessPaths: 1,
          state: "needs_review",
          confirmedUnauthorized: true,
          reviewEvaluations: [
            makeEval({
              pathKey: "path:secret",
              sourceName: "secret",
              result: "confirmed_unauthorized",
              calls: 1,
              evidence: [
                { callId: "call-without-proof", result: "unknown", reason: "snapshot_missing" }
              ]
            })
          ]
        }
      }
    ];

    for (const variant of variants) {
      const response = singleRiskResponse(variant.overrides);
      response.meta.signals = {
        dormantEdges: 0,
        needsReviewEdges: variant.overrides.state === "needs_review" ? 1 : 0,
        confirmedUnauthorizedEdges: variant.overrides.confirmedUnauthorized ? 1 : 0
      };
      stubAccessMap(response);
      renderPage();
      await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

      expect(
        screen.queryByTestId(`access-map-outline-${RISK_EDGE_ID}`),
        variant.name
      ).not.toBeInTheDocument();
      const midline = screen.getByTestId(`access-map-midline-${RISK_EDGE_ID}`);
      expect(midline.getAttribute("stroke-dasharray"), variant.name).toBeTruthy();
      expect(midline.getAttribute("class"), variant.name).toContain("stroke-warning-strong");

      const badge = screen.getByTestId(`access-map-edge-badge-button-${RISK_EDGE_ID}`);
      expect(badge.textContent ?? "", variant.name).toContain("证据不一致");
      expect(badge.textContent ?? "", variant.name).not.toContain("确凿越权");

      const ribbon = screen.getByTestId(`access-map-ribbon-${RISK_EDGE_ID}`);
      fireEvent.mouseOver(ribbon);
      const tip = await screen.findByTestId("access-map-hover-tip");
      expect(tip.textContent ?? "", variant.name).toContain("证据不一致");
      expect(tip.textContent ?? "", variant.name).not.toContain("确凿越权");
      fireEvent.mouseOut(ribbon);

      fireEvent.click(badge);
      await waitFor(() =>
        expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument()
      );
      const detail = screen.getByTestId("access-map-edge-detail");
      expect(detail.textContent ?? "", variant.name).toContain("证据不一致");
      expect(detail.textContent ?? "", variant.name).not.toContain("确凿越权");

      const summary = svgSummary();
      expect(summary, variant.name).toMatch(/需复核\s*1\s*条/);
      expect(summary, variant.name).not.toMatch(/确凿越权\s*[1-9]\s*条/);

      cleanup();
      vi.unstubAllGlobals();
    }
  });
});

type SnapshotCase = "covered" | "missing" | "invalid" | "mismatch" | "confirmed";

/** 固定 G1/A2（role→conn 溢出）与 G0/A1（conn→secret 需复核）；只换 secret 调用时的快照。 */
function snapshotScenario(kind: SnapshotCase): AccessMapResponse {
  const ordersEval = makeEval({
    pathKey: "path:orders",
    sourceName: "orders",
    result: "covered_at_call_time"
  });
  let secretEval: AccessMapSnapshotEvaluation;
  if (kind === "covered") {
    secretEval = makeEval({
      pathKey: "path:secret",
      sourceName: "secret",
      result: "covered_at_call_time"
    });
  } else if (kind === "missing") {
    secretEval = makeEval({
      pathKey: "path:secret",
      sourceName: "secret",
      result: "unknown",
      reason: "snapshot_missing"
    });
  } else if (kind === "invalid") {
    secretEval = makeEval({
      pathKey: "path:secret",
      sourceName: "secret",
      result: "unknown",
      reason: "snapshot_invalid"
    });
  } else if (kind === "mismatch") {
    secretEval = makeEval({
      pathKey: "path:secret",
      sourceName: "secret",
      result: "unknown",
      reason: "snapshot_identity_mismatch"
    });
  } else {
    secretEval = makeEval({
      pathKey: "path:secret",
      sourceName: "secret",
      result: "confirmed_unauthorized",
      evidence: [{ callId: "call-secret-confirmed", result: "confirmed_unauthorized", reason: null }]
    });
  }
  const confirmed = kind === "confirmed";
  const nodes = [
    makeNode("agent:agent_a", "agent", "AGENT A", 0, {
      enabled: true,
      roleIds: ["role_reader"],
      tokenCount: 1,
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }),
    makeNode("role:role_reader", "role", "role_reader", 1, {
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }),
    makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 2,
      accessUsers: 1
    }),
    makeNode("table:mysql_main::finance::orders", "table", "orders", 3, {
      physicalTable: "finance.orders",
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 1,
      accessUsers: 1
    }),
    makeNode("table:mysql_main::finance::secret", "table", "secret", 3, {
      physicalTable: "finance.secret",
      grantPaths: 0,
      grantUsers: 0,
      accessPaths: 1,
      accessUsers: 1
    })
  ];
  const sharedOverflow: Partial<AccessMapEdge> = {
    grantPaths: 1,
    grantUsers: 1,
    accessPaths: 2,
    accessUsers: 1,
    accessCalls: 2,
    state: "overflow",
    confirmedUnauthorized: confirmed,
    reviewEvaluations: [ordersEval, secretEval]
  };
  const edges = [
    makeEdge("agent:agent_a", "role:role_reader", sharedOverflow),
    makeEdge("role:role_reader", "conn:mysql_main", sharedOverflow),
    makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 1,
      accessUsers: 1,
      accessCalls: 1,
      state: "normal"
    }),
    makeEdge("conn:mysql_main", "table:mysql_main::finance::secret", {
      grantPaths: 0,
      accessPaths: 1,
      accessUsers: 1,
      accessCalls: 1,
      state: "needs_review",
      confirmedUnauthorized: confirmed,
      reviewEvaluations: [secretEval]
    })
  ];
  const response = makeResponse({ nodes, edges });
  response.meta.signals = {
    dormantEdges: 0,
    needsReviewEdges: 1,
    confirmedUnauthorizedEdges: confirmed ? 3 : 0
  };
  response.meta.snapshotCoverage = {
    reviewPaths: 2,
    matched: kind === "missing" || kind === "invalid" || kind === "mismatch" ? 1 : 2,
    missingOrInvalid: kind === "missing" || kind === "invalid" || kind === "mismatch" ? 1 : 0,
    ratio: kind === "missing" || kind === "invalid" || kind === "mismatch" ? 0.5 : 1
  };
  return response;
}

const OVERFLOW_EDGE_ID = "e|role:role_reader|conn:mysql_main";
const NEEDS_REVIEW_EDGE_ID = "e|conn:mysql_main|table:mysql_main::finance::secret";

describe("SC-02 同一差异换快照：前四种只有复核中线与相应解释", () => {
  const cases: Array<{ kind: SnapshotCase; explanation: RegExp }> = [
    { kind: "covered", explanation: /已覆盖|当时有授权/ },
    { kind: "missing", explanation: /缺失/ },
    { kind: "invalid", explanation: /无效/ },
    { kind: "mismatch", explanation: /身份不匹配/ }
  ];

  for (const testCase of cases) {
    it(`secret 快照为 ${testCase.kind} → G1/A2 与 G0/A1 均只有 warning 虚线，不出现确证`, async () => {
      stubAccessMap(snapshotScenario(testCase.kind));
      renderPage();
      await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

      for (const edgeId of [OVERFLOW_EDGE_ID, NEEDS_REVIEW_EDGE_ID]) {
        expect(screen.queryByTestId(`access-map-outline-${edgeId}`)).not.toBeInTheDocument();
        const midline = screen.getByTestId(`access-map-midline-${edgeId}`);
        expect(midline.getAttribute("stroke-dasharray")).toBeTruthy();
        expect(midline.getAttribute("class")).toContain("stroke-warning-strong");

        const badge = screen.getByTestId(`access-map-edge-badge-button-${edgeId}`);
        expect(badge.textContent ?? "").not.toContain("确凿越权");
        expect(badge.textContent ?? "").not.toContain("亦不覆盖");
      }

      const ribbon = screen.getByTestId(`access-map-ribbon-${OVERFLOW_EDGE_ID}`);
      expect(ribbon.getAttribute("class")).not.toContain("danger");
      fireEvent.mouseOver(ribbon);
      const tip = await screen.findByTestId("access-map-hover-tip");
      expect(tip.textContent ?? "").not.toContain("确凿越权");
      expect(tip.textContent ?? "").not.toContain("亦不覆盖");
      fireEvent.mouseOut(ribbon);

      // 抽屉展示对应快照原因；G0/A1 也给出同一解释。
      for (const [edgeId, closeAfter] of [
        [OVERFLOW_EDGE_ID, true],
        [NEEDS_REVIEW_EDGE_ID, false]
      ] as const) {
        fireEvent.click(screen.getByTestId(`access-map-edge-badge-button-${edgeId}`));
        await waitFor(() =>
          expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument()
        );
        const detail = screen.getByTestId("access-map-edge-detail");
        expect(detail).toHaveTextContent("需复核");
        expect(detail.textContent ?? "").toMatch(testCase.explanation);
        expect(detail.textContent ?? "").not.toContain("确凿越权");
        expect(detail.textContent ?? "").not.toContain("亦不覆盖");
        expect(detail.textContent ?? "").not.toMatch(/snapshot_(missing|invalid|identity_mismatch)/);
        if (closeAfter) {
          fireEvent.keyDown(document, { key: "Escape" });
          await waitFor(() =>
            expect(screen.queryByTestId("access-map-edge-drawer")).not.toBeInTheDocument()
          );
        }
      }

      const summary = svgSummary();
      expect(summary).toMatch(/需复核\s*3\s*条/);
      expect(summary).not.toMatch(/确凿越权\s*[1-9]\s*条/);
    });
  }

  it("第五种（确证）→ 只有 danger 实线，无复核中线，并说明调用当时未覆盖", async () => {
    stubAccessMap(snapshotScenario("confirmed"));
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    for (const edgeId of [OVERFLOW_EDGE_ID, NEEDS_REVIEW_EDGE_ID]) {
      const outline = screen.getByTestId(`access-map-outline-${edgeId}`);
      expect(outline.getAttribute("class")).toContain("stroke-danger-strong");
      expect(outline.getAttribute("stroke-dasharray")).toBeNull();
      expect(screen.queryByTestId(`access-map-midline-${edgeId}`)).not.toBeInTheDocument();

      const badge = screen.getByTestId(`access-map-edge-badge-button-${edgeId}`);
      expect(badge).toHaveTextContent("调用当时授权亦不覆盖");
    }

    const ribbon = screen.getByTestId(`access-map-ribbon-${OVERFLOW_EDGE_ID}`);
    fireEvent.mouseOver(ribbon);
    const tip = await screen.findByTestId("access-map-hover-tip");
    expect(tip).toHaveTextContent("调用当时授权亦不覆盖");
    fireEvent.mouseOut(ribbon);

    fireEvent.click(screen.getByTestId(`access-map-edge-badge-button-${NEEDS_REVIEW_EDGE_ID}`));
    await waitFor(() => expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument());
    const detail = screen.getByTestId("access-map-edge-detail");
    expect(detail).toHaveTextContent("调用当时授权亦不覆盖");
    expect(detail).toHaveTextContent("call-secret-confirmed");

    const summary = svgSummary();
    expect(summary).toMatch(/确凿越权\s*3\s*条/);
    expect(summary).not.toMatch(/需复核\s*[1-9]\s*条/);
  });

  it("确证成员抽屉不出现原始状态「需复核」/「（需复核）」，保留当前差异与证据结论", async () => {
    stubAccessMap(snapshotScenario("confirmed"));
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    for (const [edgeId, label] of [
      [OVERFLOW_EDGE_ID, "G1/A2"],
      [NEEDS_REVIEW_EDGE_ID, "G0/A1"]
    ] as const) {
      const ribbon = screen.getByTestId(`access-map-ribbon-${edgeId}`);
      fireEvent.mouseOver(ribbon);
      const hoverTip = await screen.findByTestId("access-map-hover-tip");
      expect(hoverTip.textContent ?? "", `${label} hover-tip`).not.toContain("需复核");
      expect(hoverTip.textContent ?? "", `${label} hover-tip`).toContain("确凿越权");
      fireEvent.mouseOut(ribbon);

      fireEvent.click(screen.getByTestId(`access-map-edge-badge-button-${edgeId}`));
      await waitFor(() =>
        expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument()
      );
      const detail = screen.getByTestId("access-map-edge-detail");
      expect(detail.textContent ?? "", label).not.toContain("状态：需复核");
      expect(detail.textContent ?? "", label).not.toContain("（需复核）");
      expect(detail.textContent ?? "", label).toContain("证据结论：");
      expect(detail.textContent ?? "", label).toContain("调用当时授权亦不覆盖");
      expect(detail.textContent ?? "", label).toContain("当前差异：");
      const ribbonTitle =
        screen.getByTestId(`access-map-ribbon-${edgeId}`).querySelector("title")?.textContent ?? "";
      expect(ribbonTitle, `${label} title`).toContain("确凿越权");
      expect(ribbonTitle, `${label} title`).toContain("当前差异：");
      expect(ribbonTitle, `${label} title`).not.toContain("需复核");
      fireEvent.keyDown(document, { key: "Escape" });
      await waitFor(() =>
        expect(screen.queryByTestId("access-map-edge-drawer")).not.toBeInTheDocument()
      );
    }
  });

  it("混合调用：一条路径含确证与未知调用，逐调用依据保真，未知项仍未知", async () => {
    const response = snapshotScenario("confirmed");
    const mixedEval = makeEval({
      pathKey: "path:secret",
      sourceName: "secret",
      result: "confirmed_unauthorized",
      calls: 2,
      evidence: [
        { callId: "call-confirmed-a", result: "confirmed_unauthorized", reason: null },
        { callId: "call-missing-b", result: "unknown", reason: "snapshot_missing" }
      ]
    });
    response.edges = response.edges.map((edge) => {
      if (edge.id === OVERFLOW_EDGE_ID) {
        return { ...edge, reviewEvaluations: [edge.reviewEvaluations[0]!, mixedEval] };
      }
      if (edge.id === NEEDS_REVIEW_EDGE_ID) {
        return { ...edge, reviewEvaluations: [mixedEval] };
      }
      return edge;
    });
    response.render = { nodes: response.nodes, edges: response.edges, folded: { nodes: 0, edges: 0 } };
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    expect(screen.getByTestId(`access-map-outline-${NEEDS_REVIEW_EDGE_ID}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`access-map-midline-${NEEDS_REVIEW_EDGE_ID}`)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`access-map-edge-badge-button-${NEEDS_REVIEW_EDGE_ID}`));
    await waitFor(() => expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument());
    const detail = screen.getByTestId("access-map-edge-detail");
    expect(detail).toHaveTextContent("调用当时授权亦不覆盖");
    expect(detail).toHaveTextContent("call-confirmed-a");
    expect(detail).toHaveTextContent("call-missing-b");
    // 未知调用仍须标为未知/缺失/需复核，不得被整条写成全部确证。
    expect(detail.textContent ?? "").toMatch(/缺失|未知|需复核/);
  });
});

// ─── SC-01 访问尺度与闲置余量 ────────────────────────────────────────────────

describe("SC-01 访问尺度与闲置余量", () => {
  async function ribbonPathD(response: AccessMapResponse): Promise<string> {
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());
    const d = screen
      .getByTestId("access-map-ribbon-e|agent:agent_a|role:role_reader")
      .getAttribute("d");
    cleanup();
    vi.unstubAllGlobals();
    return d ?? "";
  }

  it("实心带宽度只按访问路径数：重复调用与未确认候选不放大", async () => {
    const baseline = makeResponse();
    baseline.edges = [
      makeEdge("agent:agent_a", "role:role_reader", {
        grantPaths: 1,
        accessPaths: 1,
        accessCalls: 1,
        state: "normal"
      }),
      makeEdge("role:role_reader", "conn:mysql_main", { grantPaths: 1, accessPaths: 1 }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
        grantPaths: 1,
        accessPaths: 1
      })
    ];
    baseline.render = { nodes: baseline.nodes, edges: baseline.edges, folded: { nodes: 0, edges: 0 } };
    const baseD = await ribbonPathD(baseline);

    // 同一路径重复调用 50 次 + 窗口内 99 次未确认候选：实心带几何不变。
    const noisy = makeResponse();
    noisy.edges = [
      makeEdge("agent:agent_a", "role:role_reader", {
        grantPaths: 1,
        accessPaths: 1,
        accessCalls: 50,
        state: "normal"
      }),
      makeEdge("role:role_reader", "conn:mysql_main", { grantPaths: 1, accessPaths: 1 }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
        grantPaths: 1,
        accessPaths: 1
      })
    ];
    noisy.meta.access = {
      ...noisy.meta.access,
      unconfirmedCalls: 99,
      rawCalls: 50
    };
    noisy.render = { nodes: noisy.nodes, edges: noisy.edges, folded: { nodes: 0, edges: 0 } };
    const noisyD = await ribbonPathD(noisy);
    expect(noisyD).toBe(baseD);

    // 访问路径数翻倍 → 厚度变化。
    const doubled = makeResponse();
    doubled.nodes = doubled.nodes.map((node) => ({
      ...node,
      meta: { ...node.meta, accessPaths: 2 }
    }));
    doubled.edges = [
      makeEdge("agent:agent_a", "role:role_reader", {
        grantPaths: 2,
        accessPaths: 2,
        accessCalls: 2,
        state: "normal"
      }),
      makeEdge("role:role_reader", "conn:mysql_main", { grantPaths: 2, accessPaths: 2 }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
        grantPaths: 2,
        accessPaths: 2
      })
    ];
    doubled.render = { nodes: doubled.nodes, edges: doubled.edges, folded: { nodes: 0, edges: 0 } };
    const doubledD = await ribbonPathD(doubled);
    expect(doubledD).not.toBe(baseD);
  });

  it("虚线轮廓图例含封顶与示意宽度说明", async () => {
    stubAccessMap(makeResponse());
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-legend")).toBeInTheDocument());
    const legend = screen.getByTestId("access-map-legend");
    expect(legend).toHaveTextContent("封顶");
    expect(legend).toHaveTextContent("示意宽度");
  });

  it("只有候选调用时披露未确认未计入，不对闲置授权断言「调用 0 次／从未使用」", async () => {
    const nodes = [
      makeNode("agent:agent_a", "agent", "AGENT A", 0, {
        enabled: true,
        roleIds: ["role_reader"],
        tokenCount: 1,
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("role:role_reader", "role", "role_reader", 1, {
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("table:mysql_main::finance::orders", "table", "orders", 3, {
        physicalTable: "finance.orders",
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("table:mysql_main::finance::returns", "table", "returns", 3, {
        physicalTable: "finance.returns",
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      })
    ];
    const edges = [
      makeEdge("agent:agent_a", "role:role_reader", { grantPaths: 2, accessPaths: 0, state: "dormant" }),
      makeEdge("role:role_reader", "conn:mysql_main", { grantPaths: 2, accessPaths: 0, state: "dormant" }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
        grantPaths: 1,
        accessPaths: 0,
        state: "dormant"
      }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::returns", {
        grantPaths: 1,
        accessPaths: 0,
        state: "dormant"
      })
    ];
    const response = makeResponse({ nodes, edges });
    response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
    response.meta.echo = { enteringAllowCallCount: 0, enteringAllowCallCountBasis: "pre_structure" };
    response.meta.access = {
      ...response.meta.access,
      unconfirmedCalls: 5,
      rawCalls: 0,
      deniedCalls: 0
    };
    response.meta.signals = { dormantEdges: 4, needsReviewEdges: 0, confirmedUnauthorizedEdges: 0 };
    response.meta.counts.accessPaths = 0;
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());

    // 页面显式披露未确认调用未计入。
    expect(screen.getByTestId("access-map-empty-access")).toHaveTextContent("未确认");
    expect(screen.getByTestId("access-map-empty-access")).toHaveTextContent("未计入");

    const ghost = screen.getByTestId("access-map-ghost-e|agent:agent_a|role:role_reader");
    fireEvent.mouseOver(ghost);
    const tip = await screen.findByTestId("access-map-hover-tip");
    expect(tip.textContent ?? "").not.toContain("调用 0 次");
    expect(tip.textContent ?? "").not.toContain("窗口内未调用");
    expect(tip.textContent ?? "").toMatch(/未确认|未计入/);
  });

  it("部分使用的余量只标余量，不写整条边调用为零或闲置授权", async () => {
    const nodes = defaultNodes();
    const edges = [
      makeEdge("agent:agent_a", "role:role_reader", {
        grantPaths: 3,
        accessPaths: 1,
        accessCalls: 1,
        state: "normal"
      }),
      makeEdge("role:role_reader", "conn:mysql_main", {
        grantPaths: 3,
        accessPaths: 1,
        accessCalls: 1,
        state: "normal"
      }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
        grantPaths: 3,
        accessPaths: 1,
        accessCalls: 1,
        state: "normal"
      })
    ];
    const response = makeResponse({ nodes, edges });
    response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());

    const ghost = screen.getByTestId("access-map-ghost-e|agent:agent_a|role:role_reader");
    fireEvent.mouseOver(ghost);
    const tip = await screen.findByTestId("access-map-hover-tip");
    expect(tip.textContent ?? "").not.toContain("调用 0 次");
    expect(tip.textContent ?? "").not.toContain("窗口内未调用");
    expect(tip.textContent ?? "").not.toContain("闲置授权");
    expect(tip.textContent ?? "").toContain("余量");
  });

  it("Schema 层闲置清单按直接父节点聚合，可打开并返回", async () => {
    const financeSchema = "schema:mysql_main::finance";
    const hrSchema = "schema:mysql_main::hr";
    const nodes = [
      makeNode("agent:agent_a", "agent", "AGENT A", 0, {
        enabled: true,
        roleIds: ["role_reader"],
        tokenCount: 1,
        grantPaths: 3,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("role:role_reader", "role", "role_reader", 1, {
        grantPaths: 3,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
        grantPaths: 3,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode(financeSchema, "schema", "finance", 3, {
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode(hrSchema, "schema", "hr", 3, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("table:mysql_main::finance::orders", "table", "orders", 4, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("table:mysql_main::finance::returns", "table", "returns", 4, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("table:mysql_main::hr::staff", "table", "staff", 4, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      })
    ];
    const edges = [
      makeEdge("agent:agent_a", "role:role_reader", { grantPaths: 3, accessPaths: 0, state: "dormant" }),
      makeEdge("role:role_reader", "conn:mysql_main", { grantPaths: 3, accessPaths: 0, state: "dormant" }),
      makeEdge("conn:mysql_main", financeSchema, { grantPaths: 2, accessPaths: 0, state: "dormant" }),
      makeEdge("conn:mysql_main", hrSchema, { grantPaths: 1, accessPaths: 0, state: "dormant" }),
      makeEdge(financeSchema, "table:mysql_main::finance::orders", {
        grantPaths: 1,
        accessPaths: 0,
        state: "dormant"
      }),
      makeEdge(financeSchema, "table:mysql_main::finance::returns", {
        grantPaths: 1,
        accessPaths: 0,
        state: "dormant"
      }),
      makeEdge(hrSchema, "table:mysql_main::hr::staff", {
        grantPaths: 1,
        accessPaths: 0,
        state: "dormant"
      })
    ];
    const response = makeResponse({ nodes, edges });
    response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
    response.meta.signals = { dormantEdges: 7, needsReviewEdges: 0, confirmedUnauthorizedEdges: 0 };
    stubAccessMap(response);
    renderPage("/admin/access-map?layer=schema");
    await waitFor(() =>
      expect(screen.getByTestId(`access-map-node-idle-agg:${financeSchema}`)).toBeInTheDocument()
    );

    fireEvent.click(screen.getByTestId(`access-map-node-idle-agg:${financeSchema}`));
    const list = await screen.findByTestId("access-map-idle-grant-list");
    expect(list).toHaveTextContent("2");
    const row = screen.getByTestId(
      "access-map-idle-grant-row-e|schema:mysql_main::finance|table:mysql_main::finance::orders"
    );
    expect(row.tagName).toBe("BUTTON");
    fireEvent.click(row);
    await waitFor(() => expect(screen.getByTestId("access-map-edge-drawer")).toBeInTheDocument());
    expect(screen.getByTestId("access-map-edge-detail")).toHaveTextContent("闲置授权");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("access-map-edge-drawer")).not.toBeInTheDocument()
    );

    // 另一 Schema 的聚合不混入。
    expect(screen.getByTestId(`access-map-node-idle-agg:${hrSchema}`)).toBeInTheDocument();
  });

  it("同表多入边：任一入边有已确认访问则该表不列闲置", async () => {
    const nodes = [
      makeNode("agent:agent_a", "agent", "AGENT A", 0, {
        enabled: true,
        roleIds: ["role_reader"],
        tokenCount: 1,
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 1,
        accessUsers: 1
      }),
      makeNode("role:role_reader", "role", "role_reader", 1, {
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 1,
        accessUsers: 1
      }),
      makeNode("conn:c1", "connection", "c1", 2, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 1,
        accessUsers: 1
      }),
      makeNode("conn:c2", "connection", "c2", 2, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      }),
      makeNode("table:mysql_main::finance::shared", "table", "shared", 3, {
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 1,
        accessUsers: 1
      })
    ];
    const edges = [
      makeEdge("agent:agent_a", "role:role_reader", { grantPaths: 2, accessPaths: 1 }),
      makeEdge("role:role_reader", "conn:c1", { grantPaths: 1, accessPaths: 1 }),
      makeEdge("role:role_reader", "conn:c2", { grantPaths: 1, accessPaths: 0, state: "dormant" }),
      makeEdge("conn:c1", "table:mysql_main::finance::shared", { grantPaths: 1, accessPaths: 1 }),
      makeEdge("conn:c2", "table:mysql_main::finance::shared", {
        grantPaths: 1,
        accessPaths: 0,
        state: "dormant"
      })
    ];
    const response = makeResponse({ nodes, edges });
    response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());

    expect(screen.queryByTestId("access-map-node-idle-agg:conn:c2")).not.toBeInTheDocument();
    expect(screen.queryByTestId("access-map-idle-grant-list")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-map-node-table:mysql_main::finance::shared")).toBeInTheDocument();
  });
});

// ─── SC-03 混合与聚合 ────────────────────────────────────────────────────────

/** 折叠聚合夹具：供 SC-03 与 SC-05 共用（顶层作用域）。 */
function foldedFixture(kind: "review" | "confirmed" | "missing-mapping"): AccessMapResponse {
  const secretId = "table:mysql_main::finance::secret";
  const publicId = "table:mysql_main::finance::public";
  const otherId = "other:table:3";
  let secretEval: AccessMapSnapshotEvaluation;
  let confirmed = false;
  if (kind === "confirmed") {
    secretEval = confirmedEval("path:secret", "call-secret-ok");
    confirmed = true;
  } else if (kind === "review") {
    secretEval = makeEval({
      pathKey: "path:secret",
      result: "unknown",
      reason: "snapshot_missing"
    });
  } else {
    secretEval = makeEval({
      pathKey: "path:secret",
      result: "unknown",
      reason: "snapshot_missing"
    });
  }
  const totalGrant = 2;
  const totalAccess = 2;
  const nodes = [
    makeNode("agent:agent_a", "agent", "AGENT A", 0, {
      enabled: true,
      roleIds: ["role_reader"],
      tokenCount: 1,
      grantPaths: totalGrant,
      grantUsers: 1,
      accessPaths: totalAccess,
      accessUsers: 1
    }),
    makeNode("role:role_reader", "role", "role_reader", 1, {
      grantPaths: totalGrant,
      grantUsers: 1,
      accessPaths: totalAccess,
      accessUsers: 1
    }),
    makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
      grantPaths: totalGrant,
      grantUsers: 1,
      accessPaths: totalAccess,
      accessUsers: 1
    }),
    makeNode(secretId, "table", "secret", 3, {
      grantPaths: 0,
      grantUsers: 0,
      accessPaths: 1,
      accessUsers: 1
    }),
    makeNode(publicId, "table", "public", 3, {
      grantPaths: kind === "confirmed" ? 2 : 2,
      grantUsers: 1,
      accessPaths: 1,
      accessUsers: 1
    })
  ];
  const edges = [
    makeEdge("agent:agent_a", "role:role_reader", {
      grantPaths: totalGrant,
      accessPaths: totalAccess
    }),
    makeEdge("role:role_reader", "conn:mysql_main", {
      grantPaths: totalGrant,
      accessPaths: totalAccess
    }),
    makeEdge("conn:mysql_main", secretId, {
      grantPaths: 0,
      accessPaths: 1,
      accessUsers: 1,
      accessCalls: 1,
      state: "needs_review",
      confirmedUnauthorized: confirmed,
      reviewEvaluations: [secretEval],
      snapshotCoverage: {
        reviewPaths: 1,
        matched: confirmed ? 1 : 0,
        missingOrInvalid: confirmed ? 0 : 1,
        ratio: confirmed ? 1 : 0
      }
    }),
    makeEdge("conn:mysql_main", publicId, {
      grantPaths: 2,
      accessPaths: 1
    })
  ];
  const otherMeta: Record<string, unknown> = {
    grantPaths: kind === "confirmed" ? 2 : 2,
    grantUsers: 1,
    accessPaths: 2,
    accessUsers: 1
  };
  if (kind !== "missing-mapping") {
    otherMeta.foldedMemberIds = [secretId, publicId];
  }
  const renderNodes = [
    nodes[0]!,
    nodes[1]!,
    nodes[2]!,
    makeNode(otherId, "table", "其他（2）", 3, otherMeta)
  ];
  const mergedAccess = kind === "confirmed" ? 2 : 2;
  const renderEdges = [
    edges[0]!,
    edges[1]!,
    makeEdge("conn:mysql_main", otherId, {
      grantPaths: kind === "confirmed" ? 2 : 2,
      accessPaths: mergedAccess,
      accessUsers: 1,
      accessCalls: 2,
      state: "normal",
      confirmedUnauthorized: kind === "confirmed",
      reviewEvaluations: [secretEval],
      snapshotCoverage: {
        reviewPaths: 1,
        matched: kind === "confirmed" ? 1 : 0,
        missingOrInvalid: kind === "confirmed" ? 0 : 1,
        ratio: kind === "confirmed" ? 1 : 0
      }
    })
  ];
  const response = makeResponse({ nodes, edges });
  response.render = { nodes: renderNodes, edges: renderEdges, folded: { nodes: 2, edges: 2 } };
  response.meta.folded = { nodes: 2, edges: 2 };
  response.meta.signals = {
    dormantEdges: 0,
    needsReviewEdges: 1,
    confirmedUnauthorizedEdges: kind === "confirmed" ? 1 : 0
  };
  response.meta.truncation = {
    truncated: true,
    columns: [{ column: "table", depth: 3, totalCount: 26, displayedCount: 24, cap: 24 }]
  };
  return response;
}

describe("SC-03 混合与聚合", () => {
  it("三条基准边互斥计边：未确认溢出＋确证复核＋普通 → 复核 1、确证 1，分母 3", async () => {
    const confirmed = confirmedEval("path:a", "call-a");
    const unknown = makeEval({
      pathKey: "path:b",
      result: "unknown",
      reason: "snapshot_missing"
    });
    const nodes = [
      makeNode("role:role_reader", "role", "role_reader", 1, {
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 3,
        accessUsers: 1
      }),
      makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 3,
        accessUsers: 1
      }),
      makeNode("table:mysql_main::finance::t2", "table", "t2", 3, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 2,
        accessUsers: 1
      }),
      makeNode("table:mysql_main::finance::t3", "table", "t3", 3, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 1,
        accessUsers: 1
      })
    ];
    const edges = [
      makeEdge("role:role_reader", "conn:mysql_main", {
        grantPaths: 0,
        accessPaths: 1,
        accessUsers: 1,
        accessCalls: 1,
        state: "needs_review",
        confirmedUnauthorized: true,
        reviewEvaluations: [confirmed],
        snapshotCoverage: { reviewPaths: 1, matched: 1, missingOrInvalid: 0, ratio: 1 }
      }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::t2", {
        grantPaths: 1,
        accessPaths: 2,
        accessUsers: 1,
        accessCalls: 2,
        state: "overflow",
        confirmedUnauthorized: false,
        reviewEvaluations: [unknown],
        snapshotCoverage: { reviewPaths: 1, matched: 0, missingOrInvalid: 1, ratio: 0 }
      }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::t3", {
        grantPaths: 1,
        accessPaths: 1,
        state: "normal"
      })
    ];
    const response = makeResponse({ nodes, edges });
    response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
    // 原始 signals 按状态与标志分别计数（该夹具中确证边同属 needs_review）。
    response.meta.signals = { dormantEdges: 0, needsReviewEdges: 1, confirmedUnauthorizedEdges: 1 };
    response.meta.snapshotCoverage = {
      reviewPaths: 2,
      matched: 1,
      missingOrInvalid: 1,
      ratio: 0.5
    };
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    const summary = svgSummary();
    expect(summary).toMatch(/需复核\s*1\s*条/);
    expect(summary).toMatch(/确凿越权\s*1\s*条/);
    expect(summary).toMatch(/原边[^0-9]{0,4}3/);
    expect(summary).toMatch(/可见带[^0-9]{0,4}3/);
    // 确证边不得同时计入需复核。
    expect(summary).not.toMatch(/需复核\s*2\s*条/);
    // 覆盖率按 pathKey 去重后的服务端分子分母：可关联 1／需复核 2。
    expect(summary).toMatch(/1\s*[／/]\s*2|50%/);
  });

  it("互斥计数不直接相加原始 signals：两条 needs_review 中一条已确证 → 需复核 1", async () => {
    const confirmed = confirmedEval("path:a", "call-a");
    const unknown = makeEval({
      pathKey: "path:b",
      result: "unknown",
      reason: "snapshot_missing"
    });
    const nodes = [
      makeNode("role:role_reader", "role", "role_reader", 1, {
        grantPaths: 0,
        grantUsers: 0,
        accessPaths: 2,
        accessUsers: 1
      }),
      makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
        grantPaths: 0,
        grantUsers: 0,
        accessPaths: 2,
        accessUsers: 1
      }),
      makeNode("table:mysql_main::finance::t1", "table", "t1", 3, {
        grantPaths: 0,
        grantUsers: 0,
        accessPaths: 1,
        accessUsers: 1
      }),
      makeNode("table:mysql_main::finance::t2", "table", "t2", 3, {
        grantPaths: 0,
        grantUsers: 0,
        accessPaths: 1,
        accessUsers: 1
      })
    ];
    const edges = [
      makeEdge("role:role_reader", "conn:mysql_main", {
        grantPaths: 0,
        accessPaths: 1,
        accessUsers: 1,
        accessCalls: 1,
        state: "needs_review",
        confirmedUnauthorized: true,
        reviewEvaluations: [confirmed],
        snapshotCoverage: { reviewPaths: 1, matched: 1, missingOrInvalid: 0, ratio: 1 }
      }),
      makeEdge("role:role_reader", "table:mysql_main::finance::t1", {
        grantPaths: 0,
        accessPaths: 1,
        accessUsers: 1,
        accessCalls: 1,
        state: "needs_review",
        confirmedUnauthorized: false,
        reviewEvaluations: [unknown],
        snapshotCoverage: { reviewPaths: 1, matched: 0, missingOrInvalid: 1, ratio: 0 }
      }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::t2", {
        grantPaths: 0,
        accessPaths: 1,
        accessUsers: 1,
        accessCalls: 1,
        state: "needs_review",
        confirmedUnauthorized: true,
        reviewEvaluations: [
          makeEval({
            pathKey: "path:a",
            result: "confirmed_unauthorized",
            evidence: [{ callId: "call-a", result: "confirmed_unauthorized", reason: null }]
          })
        ],
        snapshotCoverage: { reviewPaths: 1, matched: 1, missingOrInvalid: 0, ratio: 1 }
      })
    ];
    // 两条 needs_review（1 确证 + 1 未确证）、一条确证（conn→t2）。
    const response = makeResponse({ nodes, edges });
    response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
    response.meta.signals = { dormantEdges: 0, needsReviewEdges: 2, confirmedUnauthorizedEdges: 2 };
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    const summary = svgSummary();
    // 互斥：确证 2（role→conn 与 conn→t2），复核 1（role→t1）；而非原始 signals 相加。
    expect(summary).toMatch(/确凿越权\s*2\s*条/);
    expect(summary).toMatch(/需复核\s*1\s*条/);
    expect(summary).not.toMatch(/需复核\s*3\s*条/);
  });

  it("折叠聚合：合并后 state 恢复 normal 仍保留成员复核风险与键盘入口，抽屉分列成员", async () => {
    stubAccessMap(foldedFixture("review"));
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    const mergedId = "e|conn:mysql_main|other:table:3";
    const midline = screen.getByTestId(`access-map-midline-${mergedId}`);
    expect(midline.getAttribute("stroke-dasharray")).toBeTruthy();
    expect(midline.getAttribute("class")).toContain("stroke-warning-strong");
    expect(screen.queryByTestId(`access-map-outline-${mergedId}`)).not.toBeInTheDocument();

    const badge = screen.getByTestId(`access-map-edge-badge-button-${mergedId}`);
    expect(badge).toBeEnabled();
    fireEvent.click(badge);
    await waitFor(() => expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument());
    const detail = screen.getByTestId("access-map-edge-detail");
    expect(detail.textContent ?? "").toContain("需复核");
    expect(detail.textContent ?? "").not.toContain("确凿越权");
    const items = within(detail).getAllByRole("listitem");
    const secretItem = items.find((item) => /secret/.test(item.textContent ?? ""));
    const publicItem = items.find((item) => /public/.test(item.textContent ?? ""));
    expect(secretItem, "抽屉应分列被折叠成员 secret").toBeTruthy();
    expect(publicItem, "抽屉应分列被折叠成员 public").toBeTruthy();
    expect(secretItem!.textContent ?? "").toContain("需复核");
    expect(publicItem!.textContent ?? "").not.toContain("需复核");
    expect(publicItem!.textContent ?? "").not.toContain("确凿越权");

    const summary = svgSummary();
    expect(summary).toMatch(/原边[^0-9]{0,4}4/);
    expect(summary).toMatch(/可见带[^0-9]{0,4}3/);
    expect(summary).toMatch(/需复核\s*1\s*条/);
    expect(summary).not.toMatch(/确凿越权\s*[1-9]\s*条/);
  });

  it("折叠聚合含确证成员：危险实线且不叠加复核线，仅标明已确认成员", async () => {
    stubAccessMap(foldedFixture("confirmed"));
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    const mergedId = "e|conn:mysql_main|other:table:3";
    const outline = screen.getByTestId(`access-map-outline-${mergedId}`);
    expect(outline.getAttribute("class")).toContain("stroke-danger-strong");
    expect(outline.getAttribute("stroke-dasharray")).toBeNull();
    expect(screen.queryByTestId(`access-map-midline-${mergedId}`)).not.toBeInTheDocument();

    const badge = screen.getByTestId(`access-map-edge-badge-button-${mergedId}`);
    expect(badge).toHaveTextContent("调用当时授权亦不覆盖");
    fireEvent.click(badge);
    await waitFor(() => expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument());
    const detail = screen.getByTestId("access-map-edge-detail");
    expect(detail).toHaveTextContent("调用当时授权亦不覆盖");
    const items = within(detail).getAllByRole("listitem");
    const secretItem = items.find((item) => /secret/.test(item.textContent ?? ""));
    const publicItem = items.find((item) => /public/.test(item.textContent ?? ""));
    expect(secretItem).toBeTruthy();
    expect(publicItem).toBeTruthy();
    expect(secretItem!.textContent ?? "").toContain("调用当时授权亦不覆盖");
    expect(publicItem!.textContent ?? "").not.toContain("确凿越权");
    expect(publicItem!.textContent ?? "").not.toContain("调用当时授权亦不覆盖");

    const summary = svgSummary();
    expect(summary).toMatch(/原边[^0-9]{0,4}4/);
    expect(summary).toMatch(/可见带[^0-9]{0,4}3/);
    expect(summary).toMatch(/确凿越权\s*1\s*条/);
    expect(summary).not.toMatch(/需复核\s*[1-9]\s*条/);
  });

  it("缺失折叠映射：披露范围、不猜成员、保留原边列表可读", async () => {
    stubAccessMap(foldedFixture("missing-mapping"));
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    const mergedId = "e|conn:mysql_main|other:table:3";
    // 无法对应时不得猜测成员风险叠加到合并边。
    expect(screen.queryByTestId(`access-map-midline-${mergedId}`)).not.toBeInTheDocument();
    expect(screen.queryByTestId(`access-map-outline-${mergedId}`)).not.toBeInTheDocument();

    // 明确披露折叠映射缺失/范围。
    const body = document.body.textContent ?? "";
    expect(body).toMatch(
      /无法对应|无法映射|映射缺失|缺少[^。；\n]{0,8}映射|未提供[^。；\n]{0,8}映射|映射不可用|映射[^。；\n]{0,6}不可用/
    );

    // 保留原边列表：原边键盘入口仍可打开详情。
    const originalBadge = screen.getByTestId(
      "access-map-edge-badge-button-e|conn:mysql_main|table:mysql_main::finance::secret"
    );
    fireEvent.click(originalBadge);
    await waitFor(() => expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument());
    const detail = screen.getByTestId("access-map-edge-detail");
    expect(detail).toHaveTextContent("需复核");
    expect(detail.textContent ?? "").toContain("secret");

    const summary = svgSummary();
    expect(summary).toMatch(/需复核\s*1\s*条/);
  });

  it("覆盖率按 pathKey 去重：三条评估路径（覆盖、确证、未知）为 2/3；无评估显示不适用", async () => {
    const pathA = makeEval({
      pathKey: "path:covered",
      result: "covered_at_call_time"
    });
    const pathB = makeEval({
      pathKey: "path:confirmed",
      result: "confirmed_unauthorized",
      evidence: [{ callId: "call-b", result: "confirmed_unauthorized", reason: null }]
    });
    const pathC = makeEval({
      pathKey: "path:unknown",
      result: "unknown",
      reason: "snapshot_missing"
    });
    const nodes = [
      makeNode("role:role_reader", "role", "role_reader", 1, {
        grantPaths: 0,
        accessPaths: 2
      }),
      makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
        grantPaths: 0,
        accessPaths: 2
      }),
      makeNode("table:mysql_main::finance::t1", "table", "t1", 3, {
        grantPaths: 0,
        accessPaths: 1
      }),
      makeNode("table:mysql_main::finance::t2", "table", "t2", 3, {
        grantPaths: 0,
        accessPaths: 1
      })
    ];
    const edges = [
      makeEdge("role:role_reader", "conn:mysql_main", {
        grantPaths: 0,
        accessPaths: 2,
        state: "needs_review",
        confirmedUnauthorized: true,
        reviewEvaluations: [pathA, pathB, pathC],
        snapshotCoverage: { reviewPaths: 3, matched: 2, missingOrInvalid: 1, ratio: 2 / 3 }
      }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::t1", {
        grantPaths: 0,
        accessPaths: 1,
        state: "needs_review",
        reviewEvaluations: [pathA],
        snapshotCoverage: { reviewPaths: 1, matched: 1, missingOrInvalid: 0, ratio: 1 }
      }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::t2", {
        grantPaths: 0,
        accessPaths: 1,
        state: "needs_review",
        confirmedUnauthorized: true,
        reviewEvaluations: [pathB, pathC],
        snapshotCoverage: { reviewPaths: 2, matched: 1, missingOrInvalid: 1, ratio: 0.5 }
      })
    ];
    const response = makeResponse({ nodes, edges });
    response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
    response.meta.snapshotCoverage = {
      reviewPaths: 3,
      matched: 2,
      missingOrInvalid: 1,
      ratio: 2 / 3
    };
    response.meta.signals = { dormantEdges: 0, needsReviewEdges: 3, confirmedUnauthorizedEdges: 2 };
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    const resident = screen.getByTestId("access-map-snapshot-coverage");
    expect(resident).toHaveTextContent("可关联 2");
    expect(resident).toHaveTextContent("需复核 3");
    expect(resident).toHaveTextContent("缺失 1");
    const summary = svgSummary();
    expect(summary).toMatch(/2\s*[／/]\s*3|67%/);

    // 无评估（分母为 0）→ 不适用，而不是 0%。
    cleanup();
    vi.unstubAllGlobals();
    const empty = makeResponse({
      nodes: [nodes[0]!],
      edges: []
    });
    empty.render = { nodes: [nodes[0]!], edges: [], folded: { nodes: 0, edges: 0 } };
    empty.meta.snapshotCoverage = { reviewPaths: 0, matched: 0, missingOrInvalid: 0, ratio: 0 };
    stubAccessMap(empty);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());
    expect(screen.getByTestId("access-map-snapshot-coverage")).toHaveTextContent("不适用");
    expect(svgSummary()).toContain("不适用");
  });
});

// ─── SC-04 不可用、部分授权、过期响应与恢复 ──────────────────────────────────

function accessUnavailableResponse(): AccessMapResponse {
  const nodes = [
    makeNode("agent:agent_a", "agent", "AGENT A", 0, {
      enabled: true,
      roleIds: ["role_reader"],
      tokenCount: 1,
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 0,
      accessUsers: 0
    }),
    makeNode("role:role_reader", "role", "role_reader", 1, {
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 0,
      accessUsers: 0
    }),
    makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
      grantPaths: 2,
      grantUsers: 1,
      accessPaths: 0,
      accessUsers: 0
    }),
    makeNode("table:mysql_main::finance::orders", "table", "orders", 3, {
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 0,
      accessUsers: 0
    }),
    makeNode("table:mysql_main::finance::returns", "table", "returns", 3, {
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 0,
      accessUsers: 0
    })
  ];
  const edges = [
    makeEdge("agent:agent_a", "role:role_reader", { grantPaths: 2, accessPaths: 0, state: "dormant" }),
    makeEdge("role:role_reader", "conn:mysql_main", { grantPaths: 2, accessPaths: 0, state: "dormant" }),
    makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
      grantPaths: 1,
      accessPaths: 0,
      state: "dormant"
    }),
    makeEdge("conn:mysql_main", "table:mysql_main::finance::returns", {
      grantPaths: 1,
      accessPaths: 0,
      state: "dormant"
    })
  ];
  const response = makeResponse({ nodes, edges });
  response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
  response.meta.access = {
    state: "unavailable",
    trust: "confirmed",
    deniedCalls: 0,
    rawCalls: 0,
    reason: "审计数据不可用"
  };
  response.meta.snapshotCoverage = { reviewPaths: 0, matched: 0, missingOrInvalid: 0, ratio: 0 };
  response.meta.signals = { dormantEdges: 4, needsReviewEdges: 0, confirmedUnauthorizedEdges: 0 };
  return response;
}

function partialGrantResponse(): AccessMapResponse {
  const confirmed = confirmedEval("path:secret", "call-partial-confirmed");
  const nodes = [
    makeNode("role:role_reader", "role", "role_reader", 0, {
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 1,
      accessUsers: 1
    }),
    makeNode("conn:mysql_main", "connection", "mysql_main", 1, {
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 1,
      accessUsers: 1
    }),
    makeNode("table:mysql_main::finance::secret", "table", "secret", 2, {
      grantPaths: 0,
      grantUsers: 0,
      accessPaths: 1,
      accessUsers: 1
    }),
    makeNode("table:mysql_main::finance::idle", "table", "idle", 2, {
      grantPaths: 1,
      grantUsers: 1,
      accessPaths: 0,
      accessUsers: 0
    })
  ];
  const edges = [
    makeEdge("role:role_reader", "conn:mysql_main", {
      grantPaths: 0,
      accessPaths: 1,
      accessUsers: 1,
      accessCalls: 1,
      state: "needs_review",
      confirmedUnauthorized: true,
      reviewEvaluations: [confirmed],
      snapshotCoverage: { reviewPaths: 1, matched: 1, missingOrInvalid: 0, ratio: 1 }
    }),
    makeEdge("conn:mysql_main", "table:mysql_main::finance::secret", {
      grantPaths: 0,
      accessPaths: 1,
      accessUsers: 1,
      accessCalls: 1,
      state: "needs_review",
      confirmedUnauthorized: true,
      reviewEvaluations: [confirmed],
      snapshotCoverage: { reviewPaths: 1, matched: 1, missingOrInvalid: 0, ratio: 1 }
    }),
    makeEdge("conn:mysql_main", "table:mysql_main::finance::idle", {
      grantPaths: 1,
      accessPaths: 0,
      state: "dormant"
    })
  ];
  const response = makeResponse({ nodes, edges });
  response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
  response.meta.grant = {
    ...response.meta.grant,
    state: "partial",
    failures: [
      { subjectId: "agent_x", reason: "access_config_missing" },
      { subjectId: "agent_y", reason: "role_resolution_failed" }
    ]
  };
  response.meta.signals = { dormantEdges: 1, needsReviewEdges: 2, confirmedUnauthorizedEdges: 2 };
  return response;
}

describe("SC-04 不可用、部分授权、过期响应与恢复", () => {
  it("审计不可用：图例切换为授权仅示意，无假闲置/假零/残留危险信号", async () => {
    const unavailable = accessUnavailableResponse();
    unavailable.meta.echo = {
      enteringAllowCallCount: 0,
      enteringAllowCallCountBasis: "pre_structure",
      projectedAllowCallCount: 0
    };
    stubAccessMap(unavailable);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());

    expect(screen.getByTestId("access-map-access-unavailable")).toHaveTextContent("审计数据不可用");
    // 审计不可用时不得以 echo 的 0 读数兜底展示允许调用统计。
    expect(screen.queryByTestId("access-map-echo-allow-calls")).not.toBeInTheDocument();

    const legend = screen.getByTestId("access-map-legend");
    expect(legend).toHaveTextContent("授权仅示意");
    expect(legend.textContent ?? "").not.toContain("闲置授权");
    expect(legend.textContent ?? "").not.toContain("确凿越权");
    expect(legend.textContent ?? "").not.toContain("需复核");

    // 不显示假闲置与假零读数。
    const columnCards = screen.getByTestId("access-map-column-cards");
    for (const card of [...columnCards.children] as HTMLElement[]) {
      expect(card.textContent ?? "").not.toContain("闲置授权");
      expect(card.textContent ?? "").not.toMatch(/有问询\s*0/);
    }
    expect(document.body.textContent ?? "").not.toContain("确凿越权");

    // 覆盖率分母为 0 → 不适用。
    expect(screen.getByTestId("access-map-snapshot-coverage")).toHaveTextContent("不适用");

    // 悬停授权示意带：不称闲置，不写调用 0 次。
    const ghost = screen.getByTestId("access-map-ghost-e|agent:agent_a|role:role_reader");
    fireEvent.mouseOver(ghost);
    const tip = await screen.findByTestId("access-map-hover-tip");
    expect(tip.textContent ?? "").not.toContain("闲置");
    expect(tip.textContent ?? "").not.toMatch(/调用 \d+ 次/);
    expect(tip.textContent ?? "").not.toContain("窗口内未调用");
    expect(tip.textContent ?? "").not.toContain("确凿越权");

    // 恢复对照：审计可读时允许调用统计正常展示。
    cleanup();
    vi.unstubAllGlobals();
    const readable = snapshotScenario("confirmed");
    readable.meta.echo = {
      enteringAllowCallCount: 0,
      enteringAllowCallCountBasis: "pre_structure",
      projectedAllowCallCount: 0
    };
    stubAccessMap(readable);
    renderPage("/admin/access-map?agent=agent_a");
    const echo = await screen.findByTestId("access-map-echo-allow-calls");
    expect(echo).toHaveTextContent("进入允许调用 0");
    expect(echo).toHaveTextContent("当前投影允许调用 0");
  });

  it("审计不可用恢复后按新响应重算：图例与确证轮廓同步恢复", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("window=24h")) return jsonResponse(snapshotScenario("confirmed"));
      return jsonResponse(accessUnavailableResponse());
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("access-map-access-unavailable")).toBeInTheDocument()
    );
    expect(screen.getByTestId("access-map-legend")).toHaveTextContent("授权仅示意");
    expect(screen.getByTestId("access-map-legend").textContent ?? "").not.toContain("确凿越权");

    fireEvent.click(
      within(screen.getByTestId("access-map-window")).getByRole("tab", { name: "近 24 小时" })
    );
    await waitFor(() => expect(lastRequestUrl(fetchMock)).toContain("window=24h"));
    await waitFor(() =>
      expect(screen.getByTestId("access-map-legend")).toHaveTextContent("实线 = 确凿越权")
    );
    expect(screen.getByTestId("access-map-legend")).toHaveTextContent("闲置授权");
    await waitFor(() =>
      expect(screen.getByTestId(`access-map-outline-${OVERFLOW_EDGE_ID}`)).toBeInTheDocument()
    );
    expect(screen.queryByTestId("access-map-access-unavailable")).not.toBeInTheDocument();
  });

  it("授权 partial：保留失败数与配置审计入口，保留有效确证，暂停闲置判定并提示需核查", async () => {
    stubAccessMap(partialGrantResponse());
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("access-map-partial-notice")).toBeInTheDocument()
    );

    const notice = screen.getByTestId("access-map-partial-notice");
    expect(notice).toHaveTextContent("2 个 Agent 授权未能解析");
    const link = within(notice).getByRole("link", { name: "前往配置审计" });
    expect(link.getAttribute("href")).toBe("/admin/config-audit");
    // 缺失的当前授权只提示需核查。
    expect(document.body.textContent ?? "").toMatch(/需核查/);

    // 现有快照确证保留。
    const outline = screen.getByTestId(
      "access-map-outline-e|conn:mysql_main|table:mysql_main::finance::secret"
    );
    expect(outline.getAttribute("class")).toContain("stroke-danger-strong");
    expect(outline.getAttribute("stroke-dasharray")).toBeNull();

    // 全部余量和闲置清单暂停闲置判定。
    expect(
      document.querySelector('[data-testid^="access-map-node-idle-agg:"]')
    ).toBeNull();
    expect(document.querySelector('[data-testid^="access-map-ghost-e|"]')).toBeNull();
    expect(screen.queryByTestId("access-map-idle-grant-list")).not.toBeInTheDocument();
  });

  it("授权不可用三态：读取不可读／格式非法／路径不一致分别展示原因与配置审计入口", async () => {
    const cases: Array<[string, string]> = [
      ["access_unreadable", "授权配置不可读"],
      ["access_invalid", "授权配置格式非法"],
      ["access_config_path_mismatch", "授权配置路径不一致"]
    ];
    for (const [problem, fragment] of cases) {
      const response = makeResponse({ nodes: [], edges: [] });
      response.render = { nodes: [], edges: [], folded: { nodes: 0, edges: 0 } };
      response.meta.grant = {
        ...response.meta.grant,
        state: "unavailable",
        problem: problem as AccessMapResponse["meta"]["grant"]["problem"]
      };
      response.meta.access.state = "unavailable";
      response.meta.access.reason = "授权面不可用，未评估访问层";
      stubAccessMap(response);
      renderPage();
      await waitFor(() =>
        expect(screen.getByTestId("access-map-grant-unavailable")).toBeInTheDocument()
      );
      const notice = screen.getByTestId("access-map-grant-unavailable");
      expect(notice).toHaveTextContent(fragment);
      expect(within(notice).getByRole("link", { name: "前往配置审计" })).toBeInTheDocument();
      expect(screen.queryByTestId("access-map-canvas")).not.toBeInTheDocument();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("首次请求尚未返回：只显示加载提示，不出现零值、旧结论或假空态", async () => {
    const pending = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => pending.promise)
    );
    renderPage();
    const loading = screen.getByTestId("access-map-loading");
    expect(loading).toHaveTextContent("等待期间不显示零值、旧结论或假空态");
    expect(screen.queryByTestId("access-map-canvas")).not.toBeInTheDocument();
    expect(screen.queryByTestId("access-map-legend")).not.toBeInTheDocument();
    expect(screen.queryByTestId("access-map-empty")).not.toBeInTheDocument();

    pending.resolve(jsonResponse(snapshotScenario("confirmed")));
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());
    expect(screen.queryByTestId("access-map-loading")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-map-legend")).toHaveTextContent("实线 = 确凿越权");
  });

  it("更新中：confirmed 布局、焦点与图例保留，三个旧风险入口禁用且不再暴露旧读数", async () => {
    const responseA = snapshotScenario("confirmed");
    const responseB = snapshotScenario("confirmed");
    responseB.meta.window = {
      ...responseB.meta.window,
      startIso: "2026-10-24T00:00:00.000Z",
      endIso: "2026-10-25T00:00:00.000Z"
    };
    const pending24 = deferred<Response>();
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("window=24h")) return pending24.promise;
      return Promise.resolve(jsonResponse(responseA));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage("/admin/access-map?focus=conn:mysql_main");
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    // 初始 confirmed：三个确凿越权入口、危险实线与旧读数可见。
    expect(screen.getAllByRole("button", { name: /确凿越权/ })).toHaveLength(3);
    expect(screen.getByTestId(`access-map-outline-${OVERFLOW_EDGE_ID}`)).toBeInTheDocument();
    expect(screen.getByTestId(`access-map-outline-${NEEDS_REVIEW_EDGE_ID}`)).toBeInTheDocument();
    const ribbonBefore = screen
      .getByTestId(`access-map-ribbon-${OVERFLOW_EDGE_ID}`)
      .getAttribute("d");
    const titleBefore =
      screen
        .getByTestId(`access-map-ribbon-${OVERFLOW_EDGE_ID}`)
        .querySelector("title")?.textContent ?? "";
    expect(titleBefore).toContain("确凿越权");
    const legendBefore = screen.getByTestId("access-map-legend").textContent ?? "";
    expect(legendBefore).toContain("实线 = 确凿越权");
    expect(screen.getByTestId("access-map-back-to-full")).toBeInTheDocument();
    expect(document.body.textContent ?? "").toContain("mysql_main");

    fireEvent.click(
      within(screen.getByTestId("access-map-window")).getByRole("tab", { name: "近 24 小时" })
    );
    await waitFor(() => expect(lastRequestUrl(fetchMock)).toContain("window=24h"));
    await waitFor(() =>
      expect(screen.getByTestId("access-map-canvas")).toHaveAttribute("data-updating", "true")
    );

    // 显式标记更新中，摘要与 SVG 可访问名不再报告旧结论。
    expect(screen.getByTestId("access-map-updating")).toHaveTextContent("旧风险读数与旧详情已停用");
    expect(screen.getByTestId("access-map-canvas")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("access-map-svg")).toHaveAttribute("data-updating", "true");
    expect(screen.getByTestId("access-map-svg").getAttribute("aria-label") ?? "").toMatch(/更新/);
    expect(screen.getByTestId("access-map-evidence-summary")).toHaveAttribute(
      "data-updating",
      "true"
    );
    expect(screen.getByTestId("access-map-evidence-summary")).toHaveTextContent("已停用");

    // 上一帧布局保留：同一几何与节点，焦点与图例不动。
    expect(
      screen.getByTestId(`access-map-ribbon-${OVERFLOW_EDGE_ID}`).getAttribute("d")
    ).toBe(ribbonBefore);
    expect(screen.getByTestId("access-map-node-agent:agent_a")).toBeInTheDocument();
    expect(screen.getByTestId("access-map-node-conn:mysql_main")).toBeInTheDocument();
    expect(screen.getByTestId("access-map-back-to-full")).toBeInTheDocument();
    expect(
      screen.getByTestId("access-map-node-conn:mysql_main").querySelector("rect.stroke-brand")
    ).toBeTruthy();
    expect(screen.getByTestId("access-map-legend")).toHaveTextContent("实线 = 确凿越权");

    // 旧风险线、风险颜色与旧信号属性全部停用。
    expect(screen.queryByTestId(`access-map-outline-${OVERFLOW_EDGE_ID}`)).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(`access-map-outline-${NEEDS_REVIEW_EDGE_ID}`)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(`access-map-midline-${NEEDS_REVIEW_EDGE_ID}`)
    ).not.toBeInTheDocument();
    const ribbonDuring = screen.getByTestId(`access-map-ribbon-${OVERFLOW_EDGE_ID}`);
    expect(ribbonDuring.getAttribute("class")).not.toContain("danger");
    expect(ribbonDuring.getAttribute("class")).not.toContain("warning");
    expect(screen.getByTestId("access-map-svg").querySelectorAll('[data-signal="confirmed_unauthorized"]')).toHaveLength(0);
    expect(screen.getByTestId("access-map-svg").querySelectorAll("[data-current-diff]")).toHaveLength(0);

    // 三个旧风险入口仍可见但已禁用，且不再携带「确凿越权」等旧结论名称。
    const badges = within(screen.getByTestId("access-map-edge-badges")).getAllByRole("button");
    expect(badges).toHaveLength(3);
    for (const badge of badges) {
      expect(badge).toBeDisabled();
      expect(badge).toBeVisible();
      expect(badge.textContent ?? "").not.toMatch(/确凿越权|亦不覆盖|需复核|闲置授权/);
      expect(badge.textContent ?? "").toContain("更新中");
    }
    expect(screen.queryByRole("button", { name: /确凿越权/ })).not.toBeInTheDocument();

    // SVG title 与节点可读名称同样不再报告旧风险读数。
    for (const path of screen
      .getByTestId("access-map-svg")
      .querySelectorAll('path[data-testid^="access-map-ribbon-"]')) {
      const title = path.querySelector("title")?.textContent ?? "";
      expect(title).not.toMatch(/确凿越权|亦不覆盖|需复核|当前差异|调用 \d+ 次/);
      expect(title).toContain("更新中");
    }
    for (const node of screen
      .getByTestId("access-map-svg")
      .querySelectorAll('g[data-testid^="access-map-node-"]')) {
      const title = node.querySelector("title")?.textContent ?? "";
      expect(title).not.toMatch(/确凿越权|访问路径|调用|闲置授权/);
      expect(title).toContain("更新中");
    }
    const nodeList = screen.getByTestId("access-map-node-list");
    for (const button of within(nodeList).getAllByRole("button")) {
      expect(button).toBeDisabled();
      expect(button.textContent ?? "").not.toMatch(/访问路径|有问询|闲置授权|确凿越权/);
    }

    // 列头卡与常驻口径不残留旧问询/覆盖率风险读数。
    for (const card of [
      ...screen.getByTestId("access-map-column-cards").children
    ] as HTMLElement[]) {
      expect(card.textContent ?? "").not.toMatch(/有问询\s*\d+/);
      expect(card.textContent ?? "").not.toMatch(/闲置授权\s*\d+/);
      expect(card.textContent ?? "").toContain("更新中");
    }
    const coverage = screen.getByTestId("access-map-snapshot-coverage");
    expect(coverage).toHaveTextContent("更新中");
    expect(coverage.textContent ?? "").not.toMatch(/可关联\s*\d+|需复核\s*\d+|缺失\s*\d+/);
    expect(screen.queryByTestId("access-map-empty-access")).not.toBeInTheDocument();

    // 旧悬浮提示与旧详情入口停用。
    fireEvent.mouseOver(ribbonDuring);
    expect(screen.queryByTestId("access-map-hover-tip")).not.toBeInTheDocument();
    fireEvent.click(badges[0]!);
    expect(screen.queryByTestId("access-map-edge-drawer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("access-map-edge-detail")).not.toBeInTheDocument();
    fireEvent.click(ribbonDuring);
    expect(screen.queryByTestId("access-map-edge-drawer")).not.toBeInTheDocument();

    // 新响应返回后恢复新读数，焦点与图例保持。
    pending24.resolve(jsonResponse(responseB));
    await waitFor(() =>
      expect(screen.getByTestId("access-map-window-range")).toHaveTextContent(
        "2026-10-24T00:00:00.000Z"
      )
    );
    await waitFor(() =>
      expect(screen.getByTestId("access-map-canvas")).toHaveAttribute("data-updating", "false")
    );
    expect(screen.getByTestId(`access-map-outline-${OVERFLOW_EDGE_ID}`)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /确凿越权/ })).toHaveLength(3);
    expect(screen.queryByTestId("access-map-updating")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-map-back-to-full")).toBeInTheDocument();
    expect(screen.getByTestId("access-map-legend")).toHaveTextContent("实线 = 确凿越权");
    expect(
      screen
        .getByTestId(`access-map-ribbon-${OVERFLOW_EDGE_ID}`)
        .querySelector("title")?.textContent ?? ""
    ).toContain("确凿越权");
    expect(screen.getByTestId("access-map-snapshot-coverage")).toHaveTextContent("可关联");
  });

  it("慢旧请求不得覆盖快新结果；更新中暂停旧风险读数", async () => {
    const responseA = singleRiskResponse({
      grantPaths: 0,
      accessPaths: 1,
      state: "needs_review",
      confirmedUnauthorized: false,
      reviewEvaluations: [
        makeEval({ pathKey: "path:a", result: "unknown", reason: "snapshot_missing" })
      ]
    });
    const responseB = singleRiskResponse({
      grantPaths: 0,
      accessPaths: 1,
      state: "needs_review",
      reviewEvaluations: [
        makeEval({ pathKey: "path:b", result: "unknown", reason: "snapshot_missing" })
      ]
    });
    responseB.meta.window = {
      ...responseB.meta.window,
      startIso: "2026-10-24T00:00:00.000Z",
      endIso: "2026-10-25T00:00:00.000Z"
    };
    const responseC = singleRiskResponse({
      grantPaths: 1,
      accessPaths: 2,
      state: "overflow",
      confirmedUnauthorized: true,
      reviewEvaluations: [confirmedEval("path:c", "call-c")]
    });
    responseC.meta.window = {
      ...responseC.meta.window,
      startIso: "2026-10-01T00:00:00.000Z",
      endIso: "2026-10-31T00:00:00.000Z"
    };

    const pending24 = deferred<Response>();
    const pending720 = deferred<Response>();
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("window=24h")) return pending24.promise;
      if (url.includes("window=720h")) return pending720.promise;
      return Promise.resolve(jsonResponse(responseA));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    fireEvent.click(
      within(screen.getByTestId("access-map-window")).getByRole("tab", { name: "近 24 小时" })
    );
    await waitFor(() => expect(lastRequestUrl(fetchMock)).toContain("window=24h"));
    fireEvent.click(
      within(screen.getByTestId("access-map-window")).getByRole("tab", { name: "近 30 天" })
    );
    await waitFor(() => expect(lastRequestUrl(fetchMock)).toContain("window=720h"));

    // 更新中：保留上一帧非空布局基线，显式标记，并停用旧风险读数。
    await waitFor(() => expect(document.body.textContent ?? "").toMatch(/更新中/));
    const updatingSvg = screen.getByTestId("access-map-svg");
    expect(updatingSvg).toBeInTheDocument();
    expect(screen.getByTestId("access-map-chain-hint")).toHaveTextContent(/保留上一帧布局/);
    expect(screen.getByTestId("access-map-node-list").querySelectorAll("button").length).toBeGreaterThan(0);
    const baselineTitles = Array.from(updatingSvg.querySelectorAll("title")).map(
      (title) => title.textContent ?? ""
    );
    expect(baselineTitles.length).toBeGreaterThan(0);
    expect(baselineTitles.join("\n")).not.toMatch(/需复核|确凿越权/);
    expect(screen.getByTestId(`access-map-edge-badge-${RISK_EDGE_ID}`)).toBeInTheDocument();
    const staleBadge = screen.getByTestId(`access-map-edge-badge-button-${RISK_EDGE_ID}`);
    expect(staleBadge).toBeDisabled();
    expect(staleBadge).toHaveAccessibleName();
    expect(staleBadge).not.toHaveAccessibleName(/需复核|确凿越权/);

    // 新请求先回。
    pending720.resolve(jsonResponse(responseC));
    await waitFor(() =>
      expect(screen.getByTestId("access-map-window-range")).toHaveTextContent(
        "2026-10-31T00:00:00.000Z"
      )
    );
    await waitFor(() =>
      expect(screen.getByTestId(`access-map-outline-${RISK_EDGE_ID}`)).toBeInTheDocument()
    );

    // 旧请求后回：不得回填。
    pending24.resolve(jsonResponse(responseB));
    await new Promise((resolve) => setTimeout(resolve, 80));
    const windowRange = screen.getByTestId("access-map-window-range");
    expect(windowRange).toHaveTextContent("2026-10-31T00:00:00.000Z");
    expect(windowRange).not.toHaveTextContent("2026-10-25T00:00:00.000Z");
    expect(screen.getByTestId(`access-map-outline-${RISK_EDGE_ID}`)).toBeInTheDocument();
  });

  it("请求失败显示重试，重试后恢复且旧详情不可复现", async () => {
    const responseA = singleRiskResponse({
      grantPaths: 0,
      accessPaths: 1,
      state: "needs_review",
      reviewEvaluations: [
        makeEval({ pathKey: "path:a", result: "unknown", reason: "snapshot_missing" })
      ]
    });
    const responseB = makeResponse();
    responseB.meta.window = {
      ...responseB.meta.window,
      startIso: "2026-10-24T00:00:00.000Z",
      endIso: "2026-10-25T00:00:00.000Z"
    };
    let window24Calls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("window=24h")) {
        window24Calls += 1;
        if (window24Calls === 1) return errorResponse("访问关系图读取失败");
        return jsonResponse(responseB);
      }
      return jsonResponse(responseA);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage("/admin/access-map?focus=conn:mysql_main");
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    // 先打开旧详情并确认已渲染。
    fireEvent.click(screen.getByTestId(`access-map-edge-badge-button-${RISK_EDGE_ID}`));
    await waitFor(() => expect(screen.getByTestId("access-map-edge-detail")).toBeInTheDocument());

    // 抽屉为模态：切窗口前先关闭，避免背景被遮蔽导致窗口 tab 不可见；保留重试断言。
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("access-map-edge-drawer")).not.toBeInTheDocument()
    );

    fireEvent.click(
      within(screen.getByTestId("access-map-window")).getByRole("tab", { name: "近 24 小时" })
    );
    await waitFor(() => expect(screen.getByTestId("access-map-error")).toBeInTheDocument());
    expect(screen.getByTestId("access-map-error")).toHaveTextContent("访问关系图读取失败");
    // 失败时旧结果不得继续冒充当前：图、旧详情与旧风险入口都不在。
    expect(screen.queryByTestId("access-map-edge-drawer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("access-map-edge-detail")).not.toBeInTheDocument();
    expect(screen.queryByTestId("access-map-canvas")).not.toBeInTheDocument();
    expect(screen.queryByTestId("access-map-legend")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /需复核|确凿越权/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("access-map-error-retry"));
    await waitFor(() =>
      expect(screen.getByTestId("access-map-window-range")).toHaveTextContent(
        "2026-10-25T00:00:00.000Z"
      )
    );
    expect(screen.queryByTestId("access-map-error")).not.toBeInTheDocument();
    expect(screen.queryByTestId("access-map-edge-detail")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-map-canvas")).toHaveAttribute("data-updating", "false");
    expect(screen.getByTestId("access-map-back-to-full")).toBeInTheDocument();
    expect(screen.getByTestId("access-map-legend")).toHaveTextContent("实线 = 确凿越权");
    expect(window24Calls).toBe(2);
  });

  it("无授权空态与筛选无匹配分开提示，清空筛选后恢复", async () => {
    const full = makeResponse();
    const empty = makeResponse({ nodes: [], edges: [] });
    empty.render = { nodes: [], edges: [], folded: { nodes: 0, edges: 0 } };
    empty.meta.counts = {
      ...empty.meta.counts,
      agents: 0,
      roles: 0,
      connections: 0,
      tables: 0,
      edges: 0,
      grantPaths: 0,
      accessPaths: 0
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("agent=ghost")) return jsonResponse(empty);
      return jsonResponse(full);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage("/admin/access-map?agent=ghost");
    await waitFor(() => expect(screen.getByTestId("access-map-empty")).toBeInTheDocument());
    const emptyNotice = screen.getByTestId("access-map-empty");
    expect(emptyNotice).toHaveTextContent("当前筛选范围内没有匹配的关系");
    expect(emptyNotice.textContent ?? "").not.toContain("尚无 Agent 授权关系");

    fireEvent.click(screen.getByTestId("access-map-clear-structure"));
    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());
    expect(lastRequestUrl(fetchMock)).not.toContain("agent=");
  });
});

// ─── SC-05 阅读与合法入口 ────────────────────────────────────────────────────

describe("SC-05 阅读、键盘入口与合法范围", () => {
  it("风险徽标键盘激活抽屉，关闭后焦点回到原按钮", async () => {
    const response = singleRiskResponse({
      grantPaths: 0,
      accessPaths: 1,
      state: "needs_review",
      reviewEvaluations: [
        makeEval({ pathKey: "path:a", result: "unknown", reason: "snapshot_missing" })
      ]
    });
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    const button = screen.getByTestId(`access-map-edge-badge-button-${RISK_EDGE_ID}`);
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId("access-map-edge-drawer")).toBeInTheDocument());

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("access-map-edge-drawer")).not.toBeInTheDocument()
    );
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("闲置清单为可聚焦按钮，激活进入同一详情抽屉，关闭后关闭抽屉", async () => {
    const nodes = [
      makeNode("agent:agent_a", "agent", "AGENT A", 0, {
        enabled: true,
        roleIds: ["role_reader"],
        tokenCount: 1,
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 1,
        accessUsers: 1
      }),
      makeNode("role:role_reader", "role", "role_reader", 1, {
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 1,
        accessUsers: 1
      }),
      makeNode("conn:mysql_main", "connection", "mysql_main", 2, {
        grantPaths: 2,
        grantUsers: 1,
        accessPaths: 1,
        accessUsers: 1
      }),
      makeNode("table:mysql_main::finance::orders", "table", "orders", 3, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 1,
        accessUsers: 1
      }),
      makeNode("table:mysql_main::finance::idle_one", "table", "idle_one", 3, {
        grantPaths: 1,
        grantUsers: 1,
        accessPaths: 0,
        accessUsers: 0
      })
    ];
    const edges = [
      makeEdge("agent:agent_a", "role:role_reader", { grantPaths: 2, accessPaths: 1 }),
      makeEdge("role:role_reader", "conn:mysql_main", { grantPaths: 2, accessPaths: 1 }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::orders", {
        grantPaths: 1,
        accessPaths: 1
      }),
      makeEdge("conn:mysql_main", "table:mysql_main::finance::idle_one", {
        grantPaths: 1,
        accessPaths: 0,
        state: "dormant"
      })
    ];
    const response = makeResponse({ nodes, edges });
    response.render = { nodes, edges, folded: { nodes: 0, edges: 0 } };
    stubAccessMap(response);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    const idleEntry = screen.getByTestId("access-map-node-button-idle-agg:conn:mysql_main");
    expect(idleEntry.tagName).toBe("BUTTON");
    idleEntry.focus();
    fireEvent.click(idleEntry);
    const list = await screen.findByTestId("access-map-idle-grant-list");
    const row = within(list).getByTestId(
      "access-map-idle-grant-row-e|conn:mysql_main|table:mysql_main::finance::idle_one"
    );
    expect(row.tagName).toBe("BUTTON");
    fireEvent.click(row);
    await waitFor(() => expect(screen.getByTestId("access-map-edge-drawer")).toBeInTheDocument());
    expect(screen.getByTestId("access-map-edge-detail")).toHaveTextContent("闲置授权");

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("access-map-edge-drawer")).not.toBeInTheDocument()
    );
  });

  it("数据表保持小时明细独立粒度，不把边状态分配给每一行", async () => {
    const detail = makeDetail([
      {
        hour: "2026-10-24T10:00:00+08:00",
        agentId: "agent_a",
        roleId: "role_reader",
        connectionId: "mysql_main",
        schema: "finance",
        table: "orders",
        inquiryKind: "real",
        accessGrade: "query",
        allowCalls: 3,
        denyCalls: 1
      },
      {
        hour: "2026-10-24T11:00:00+08:00",
        agentId: "agent_a",
        roleId: "role_reader",
        connectionId: "mysql_main",
        schema: "finance",
        table: "orders",
        inquiryKind: null,
        accessGrade: "connect",
        allowCalls: 0,
        denyCalls: 2
      }
    ]);
    const response = snapshotScenario("confirmed");
    response.detail = detail;
    stubAccessMap(response);
    renderPage("/admin/access-map?view=table&window=168h");
    await waitFor(() =>
      expect(screen.getByTestId("access-map-hourly-detail")).toBeInTheDocument()
    );

    const table = screen.getByTestId("access-map-hourly-detail");
    expect(within(table).getByRole("columnheader", { name: "小时" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "允许调用" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "拒绝调用" })).toBeInTheDocument();
    expect(within(table).getByTestId("access-map-detail-row-0")).toHaveTextContent("orders");
    expect(within(table).getByTestId("access-map-detail-inquiry-1")).toHaveTextContent("无关联");
    // 小时明细不出现边级风险结论。
    expect(table.textContent ?? "").not.toMatch(/确凿越权|需复核|闲置授权/);
    // 同窗口与图视图共用查询参数。
    expect(screen.getByTestId("access-map-window-range")).toHaveTextContent("2026-10-18T00:00:00.000Z");
  });

  it("密集与截断：展示返回的折叠数量、截断列与范围，不以渲染子集冒充总数", async () => {
    stubAccessMap(foldedFixture("review"));
    renderPage();
    await waitFor(() => expect(screen.getByTestId("access-map-svg")).toBeInTheDocument());

    expect(screen.getByTestId("access-map-folded-badge")).toHaveTextContent("已折叠 2 个节点");
    const notice = screen.getByTestId("access-map-truncation-notice");
    expect(notice).toHaveTextContent("表");
    expect(notice).toHaveTextContent("26");
    expect(notice).toHaveTextContent("24");
    const summary = svgSummary();
    expect(summary).toMatch(/原边[^0-9]{0,4}4/);
    expect(summary).toMatch(/可见带[^0-9]{0,4}3/);
  });

  it("URL 的 agent 限定范围且不要求同时写 focus；清空后恢复全图", async () => {
    const fetchMock = stubAccessMap(makeResponse());
    renderPage("/admin/access-map?agent=agent_a");
    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());
    const firstUrl = String(fetchMock.mock.calls[0]![0]);
    expect(firstUrl).toContain("agent=agent_a");
    expect(firstUrl).not.toContain("focus=");
    expect(screen.getByTestId("access-map-clear-structure")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("access-map-clear-structure"));
    await waitFor(() => expect(lastRequestUrl(fetchMock)).not.toContain("agent="));
    expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument();
  });

  it("未选择对象保留定位提示；focus 存在时显示聚焦位置", async () => {
    stubAccessMap(makeResponse());
    renderPage("/admin/access-map");
    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());
    const hint = screen.getByTestId("access-map-select-object-hint");
    expect(hint).toHaveTextContent("定位");

    cleanup();
    vi.unstubAllGlobals();
    stubAccessMap(makeResponse());
    renderPage("/admin/access-map?focus=conn%3Amysql_main");
    await waitFor(() =>
      expect(screen.getByTestId("access-map-back-to-full")).toBeInTheDocument()
    );
    expect(screen.queryByTestId("access-map-select-object-hint")).not.toBeInTheDocument();
  });

  it("错误参数不被静默改写；修正参数后恢复", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("window=48h")) {
        return errorResponse("统计窗口只能是 24h、168h 或 720h", 400);
      }
      return jsonResponse(makeResponse());
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage("/admin/access-map?window=48h");
    await waitFor(() => expect(screen.getByTestId("access-map-error")).toBeInTheDocument());
    expect(screen.getByTestId("access-map-error")).toHaveTextContent(
      "统计窗口只能是 24h、168h 或 720h"
    );
    expect(screen.queryByTestId("access-map-canvas")).not.toBeInTheDocument();
    expect(lastRequestUrl(fetchMock)).toContain("window=48h");

    fireEvent.click(
      within(screen.getByTestId("access-map-window")).getByRole("tab", { name: "近 24 小时" })
    );
    await waitFor(() => expect(lastRequestUrl(fetchMock)).toContain("window=24h"));
    await waitFor(() => expect(screen.getByTestId("access-map-canvas")).toBeInTheDocument());
    expect(screen.queryByTestId("access-map-error")).not.toBeInTheDocument();
  });

  it("授权不可用优先于审计不可用：不渲染图，只给出授权配置恢复入口", async () => {
    const response = accessUnavailableResponse();
    response.meta.grant = {
      ...response.meta.grant,
      state: "unavailable",
      problem: "access_unreadable"
    };
    stubAccessMap(response);
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("access-map-grant-unavailable")).toBeInTheDocument()
    );
    expect(screen.getByTestId("access-map-grant-unavailable")).toHaveTextContent(
      "授权配置不可读"
    );
    expect(screen.queryByTestId("access-map-canvas")).not.toBeInTheDocument();
    expect(screen.getByText("前往配置审计")).toBeInTheDocument();
  });
});
