/**
 * REQ-0400 — 访问关系图按审计证据呈现风险与闲置授权：服务端真实聚合合同。
 *
 * 只经 `buildAccessMap` 的真实聚合路径验收（不调用组件内部函数）：
 *   - SC-01 重复调用/候选不计入路径数、token 旧参数不改投影、窗口切换授权不变
 *   - SC-02 同一路径差异换调用时快照：只有确证路径才产生 confirmedUnauthorized
 *   - SC-03 互斥风险来源、混合调用逐调用依据、覆盖率按 pathKey 去重、折叠后恢复 normal
 *   - SC-04 部分授权保留确证、审计不可用不产生确证
 */
import { describe, expect, it } from "vitest";
import {
  buildAccessMap,
  type AccessMapAccessSide,
  type AccessMapAgentRecord,
  type AccessMapAuditRow,
  type AccessMapGrantSide,
  type AccessMapPermissionSnapshot,
  type AccessMapProvider,
  type AccessMapQuery,
  type AccessMapResponse,
  type AccessMapRoleContribution
} from "../admin/access-map.js";
import { buildMetricWindow } from "../admin/metric-window.js";

const DEFAULT_QUERY: AccessMapQuery = {
  agent: null,
  role: null,
  token: null,
  table: null,
  connection: null,
  window: "168h",
  layer: "flat",
  trust: "confirmed",
  inquiryKind: "management",
  accessGrade: "exclude_connect",
  view: "map",
  focus: null
};

function source(connectionId: string, schema: string, sourceName: string) {
  return {
    connectionId,
    schema,
    sourceName,
    physicalTable: `${schema}.${sourceName}`
  };
}

function agent(
  id: string,
  roleIds: string[],
  tokens: Array<{ label: string }> = [{ label: "p0-demo" }]
): AccessMapAgentRecord {
  return {
    id,
    name: id.toUpperCase(),
    enabled: true,
    roleIds,
    tokens: tokens.map((token) => ({
      label: token.label,
      status: "active" as const,
      callCount: 0
    }))
  };
}

function grantSide(overrides: Partial<AccessMapGrantSide> = {}): AccessMapGrantSide {
  const contributions: AccessMapRoleContribution[] = [
    {
      agentId: "agent_a",
      roleId: "role_reader",
      sources: [source("mysql_main", "finance", "orders")]
    }
  ];
  return {
    state: "ok",
    problem: null,
    failures: [],
    identity: {
      configVersion: "cfg-1",
      policyVersion: "pol-1",
      sourceMapVersion: "smap-1",
      capabilityDigest: "cap-1"
    },
    agents: [agent("agent_a", ["role_reader"])],
    contributions,
    orphanGrants: 0,
    enabledConnections: ["mysql_main"],
    ...overrides
  };
}

let auditCounter = 0;

function auditRow(overrides: Partial<AccessMapAuditRow> = {}): AccessMapAuditRow {
  auditCounter += 1;
  return {
    callId: `call-${auditCounter}`,
    userId: "agent_a",
    matchedRoleId: "role_reader",
    roleIds: [],
    tokenLabel: "p0-demo",
    outcome: "allow",
    ts: "2026-12-31T12:00:00.000Z",
    permissionSnapshotHash: null,
    capabilityDigest: null,
    connectionId: "mysql_main",
    schemaName: "finance",
    sourceName: "orders",
    tool: "lucy_query",
    inquiryKind: "real",
    ...overrides
  };
}

type SnapshotFixture = {
  rolesJson: unknown;
  resolvedJson: unknown;
  capabilityDigest: string | null;
};

function accessSide(
  rows: AccessMapAuditRow[],
  snapshots: Record<string, SnapshotFixture> = {},
  extra: Partial<Extract<AccessMapAccessSide, { state: "ok" }>> = {}
): AccessMapAccessSide {
  return {
    state: "ok",
    rows,
    tokenCallCounts: new Map<string, number>(),
    tokenLastUsed: new Map<string, string>(),
    loadSnapshot: (hash: string): AccessMapPermissionSnapshot | null => {
      const found = snapshots[hash];
      if (!found) return null;
      return { hash, ...found };
    },
    echo: {
      enteringAllowCallCount: rows.filter((row) => row.outcome === "allow" || row.outcome === "ok")
        .length,
      enteringAllowCallCountBasis: "pre_structure"
    },
    ...extra
  };
}

function provider(
  grant: AccessMapGrantSide,
  access: AccessMapAccessSide
): AccessMapProvider {
  return {
    loadGrantSide: async () => grant,
    loadAccessSide: async () => access
  };
}

function edgeOf(response: Pick<AccessMapResponse, "edges">, from: string, to: string) {
  const edge = response.edges.find((item) => item.source === from && item.target === to);
  if (!edge) throw new Error(`edge not found: ${from} -> ${to}`);
  return edge;
}

function expectConfirmedEvidenceInvariant(response: AccessMapResponse): void {
  for (const edge of response.edges) {
    const hasConfirmedPath = edge.reviewEvaluations.some(
      (evaluation) => evaluation.result === "confirmed_unauthorized"
    );
    expect(edge.confirmedUnauthorized, edge.id).toBe(hasConfirmedPath);
    for (const evaluation of edge.reviewEvaluations) {
      if (evaluation.result !== "confirmed_unauthorized") continue;
      expect(
        evaluation.evidence.some((item) => item.result === "confirmed_unauthorized"),
        `${edge.id} ${evaluation.pathKey}`
      ).toBe(true);
    }
  }
}

function resolvedSources(list: Array<{ sourceName: string }>) {
  return {
    sources: list.map((item) => ({
      connectionId: "mysql_main",
      schema: "finance",
      sourceName: item.sourceName
    }))
  };
}

describe("REQ-0400 SC-01 访问尺度、候选排除与窗口", () => {
  it("重复调用不放大访问路径数；候选未计入但披露；显式 token 旧参数不改变投影", async () => {
    const grant = grantSide({
      contributions: [
        {
          agentId: "agent_a",
          roleId: "role_reader",
          sources: [
            source("mysql_main", "finance", "orders"),
            source("mysql_main", "finance", "customers")
          ]
        }
      ]
    });
    const rows = [
      auditRow({ callId: "call-1", sourceName: "orders" }),
      auditRow({ callId: "call-2", sourceName: "orders", ts: "2026-12-31T12:01:00.000Z" }),
      auditRow({ callId: "call-3", sourceName: "orders", ts: "2026-12-31T12:02:00.000Z" })
    ];
    const access = accessSide(rows, {}, {
      unconfirmedCalls: 7
    });
    const run = (token: string | null) =>
      buildAccessMap(provider(grant, access), { ...DEFAULT_QUERY, token });

    const base = await run(null);
    const withKnownToken = await run("p0-demo");
    const withLegacyToken = await run("legacy-token");

    const ordersEdge = edgeOf(base, "conn:mysql_main", "table:mysql_main::finance::orders");
    // 3 次调用落在 1 条访问路径上：重复调用不放大路径数/宽度。
    expect(ordersEdge.accessPaths).toBe(1);
    expect(ordersEdge.accessCalls).toBe(3);
    expect(ordersEdge.grantPaths).toBe(1);
    expect(ordersEdge.state).toBe("normal");

    // 仅授权的表保持 0 访问；候选调用没有进入访问路径。
    const customersEdge = edgeOf(base, "conn:mysql_main", "table:mysql_main::finance::customers");
    expect(customersEdge.accessPaths).toBe(0);
    expect(customersEdge.grantPaths).toBe(1);
    expect(customersEdge.state).toBe("dormant");
    expect(base.meta.counts.accessPaths).toBe(1);
    expect(base.meta.counts.grantPaths).toBe(2);
    expect(base.meta.access.unconfirmedCalls).toBe(7);

    // 省略 token、传当前 token、传旧 token：投影一致。
    for (const variant of [withKnownToken, withLegacyToken]) {
      expect(variant.edges).toEqual(base.edges);
      expect(variant.nodes).toEqual(base.nodes);
      expect(variant.meta.counts).toEqual(base.meta.counts);
      expect(variant.meta.signals).toEqual(base.meta.signals);
      expect(variant.meta.snapshotCoverage).toEqual(base.meta.snapshotCoverage);
    }
  });

  it("168h→24h：授权全集不变，T1 已确认访问由 1 条变 0；旧 token 不改投影", async () => {
    const end = "2027-01-01T00:00:00.000Z";
    const w168 = buildMetricWindow(168, new Date(end));
    const w24 = buildMetricWindow(24, new Date(end));
    const oldTs = "2026-12-30T00:00:00.000Z"; // 距终点 48 小时：在 168h 内、在 24h 外
    const rows = [
      auditRow({ callId: "old-1", ts: oldTs, sourceName: "orders" }),
      auditRow({ callId: "old-2", ts: "2026-12-30T00:05:00.000Z", sourceName: "orders" })
    ];

    const windowedProvider: AccessMapProvider = {
      loadGrantSide: async () => grantSide(),
      loadAccessSide: async (input) => {
        const startMs = Date.parse(input.window.startIso);
        const endMs = Date.parse(input.window.endIso);
        const filtered = rows.filter((row) => {
          const ts = Date.parse(row.ts);
          return ts >= startMs && ts < endMs;
        });
        return accessSide(filtered);
      }
    };

    const response168 = await buildAccessMap(windowedProvider, DEFAULT_QUERY, {
      injectedWindow: w168
    });
    const response24 = await buildAccessMap(
      windowedProvider,
      { ...DEFAULT_QUERY, window: "24h" },
      { injectedWindow: w24 }
    );

    // 授权全集不变。
    expect(response168.meta.counts.grantPaths).toBe(response24.meta.counts.grantPaths);
    expect(edgeOf(response168, "agent:agent_a", "role:role_reader").grantPaths).toBe(
      edgeOf(response24, "agent:agent_a", "role:role_reader").grantPaths
    );
    expect(
      edgeOf(response168, "conn:mysql_main", "table:mysql_main::finance::orders").grantPaths
    ).toBe(edgeOf(response24, "conn:mysql_main", "table:mysql_main::finance::orders").grantPaths);

    // T1 已确认访问：168h 内 1 条路径（2 次调用）；24h 内 0 条。
    const orders168 = edgeOf(
      response168,
      "conn:mysql_main",
      "table:mysql_main::finance::orders"
    );
    const orders24 = edgeOf(response24, "conn:mysql_main", "table:mysql_main::finance::orders");
    expect(orders168.accessPaths).toBe(1);
    expect(orders168.accessCalls).toBe(2);
    expect(orders168.state).toBe("normal");
    expect(orders24.accessPaths).toBe(0);
    expect(orders24.state).toBe("dormant");
    expect(response168.meta.counts.accessPaths).toBe(1);
    expect(response24.meta.counts.accessPaths).toBe(0);

    // 24h 下省略 token 与传旧 token 投影一致。
    const response24Legacy = await buildAccessMap(
      windowedProvider,
      { ...DEFAULT_QUERY, window: "24h", token: "p0-demo" },
      { injectedWindow: w24 }
    );
    expect(response24Legacy.edges).toEqual(response24.edges);
    expect(response24Legacy.nodes).toEqual(response24.nodes);
  });
});

describe("REQ-0400 SC-02 同一差异换快照（真实聚合）", () => {
  type SnapshotKind = "covered" | "missing" | "invalid" | "mismatch" | "confirmed";

  function grantForG1A2(): AccessMapGrantSide {
    return grantSide({
      contributions: [
        {
          agentId: "agent_a",
          roleId: "role_reader",
          sources: [source("mysql_main", "finance", "orders")]
        }
      ]
    });
  }

  async function buildFor(kind: SnapshotKind): Promise<AccessMapResponse> {
    const secretHash =
      kind === "covered"
        ? "hash-secret-ok"
        : kind === "missing"
          ? "hash-missing"
          : kind === "invalid"
            ? "hash-secret-bad"
            : kind === "mismatch"
              ? "hash-secret-mismatch"
              : "hash-secret-unauthorized";
    const snapshots: Record<string, SnapshotFixture> = {
      "hash-covered": {
        rolesJson: { role_reader: {} },
        resolvedJson: resolvedSources([{ sourceName: "orders" }]),
        capabilityDigest: null
      }
    };
    if (kind === "covered") {
      snapshots["hash-secret-ok"] = {
        rolesJson: { role_reader: {} },
        resolvedJson: resolvedSources([{ sourceName: "orders" }, { sourceName: "secret" }]),
        capabilityDigest: null
      };
    } else if (kind === "invalid") {
      snapshots["hash-secret-bad"] = {
        rolesJson: { role_reader: {} },
        resolvedJson: "not-json",
        capabilityDigest: null
      };
    } else if (kind === "mismatch") {
      snapshots["hash-secret-mismatch"] = {
        rolesJson: {},
        resolvedJson: resolvedSources([]),
        capabilityDigest: null
      };
    } else if (kind === "confirmed") {
      snapshots["hash-secret-unauthorized"] = {
        rolesJson: { role_reader: {} },
        resolvedJson: resolvedSources([{ sourceName: "orders" }]),
        capabilityDigest: null
      };
    }
    const rows = [
      auditRow({
        callId: "call-orders",
        sourceName: "orders",
        permissionSnapshotHash: "hash-covered"
      }),
      auditRow({
        callId: "call-secret",
        sourceName: "secret",
        permissionSnapshotHash: secretHash
      })
    ];
    return buildAccessMap(provider(grantForG1A2(), accessSide(rows, snapshots)), DEFAULT_QUERY);
  }

  it("同一 G1/A2 与 G0/A1 只换快照：前四种不确证，第五种只有确证路径", async () => {
    const expectedSecret: Record<SnapshotKind, { result: string; reason: string | null }> = {
      covered: { result: "covered_at_call_time", reason: null },
      missing: { result: "unknown", reason: "snapshot_missing" },
      invalid: { result: "unknown", reason: "snapshot_invalid" },
      mismatch: { result: "unknown", reason: "snapshot_identity_mismatch" },
      confirmed: { result: "confirmed_unauthorized", reason: null }
    };

    for (const kind of ["covered", "missing", "invalid", "mismatch", "confirmed"] as const) {
      const response = await buildFor(kind);
      expectConfirmedEvidenceInvariant(response);

      const overflow = edgeOf(response, "role:role_reader", "conn:mysql_main");
      const needsReview = edgeOf(
        response,
        "conn:mysql_main",
        "table:mysql_main::finance::secret"
      );
      const normal = edgeOf(response, "conn:mysql_main", "table:mysql_main::finance::orders");

      // 当前路径差异不随快照变化。
      expect(overflow.grantPaths, kind).toBe(1);
      expect(overflow.accessPaths, kind).toBe(2);
      expect(overflow.state, kind).toBe("overflow");
      expect(needsReview.grantPaths, kind).toBe(0);
      expect(needsReview.accessPaths, kind).toBe(1);
      expect(needsReview.state, kind).toBe("needs_review");
      expect(normal.state, kind).toBe("normal");
      expect(normal.reviewEvaluations, kind).toEqual([]);

      const ordersEval = overflow.reviewEvaluations.find(
        (evaluation) => evaluation.sourceName === "orders"
      );
      expect(ordersEval?.result, kind).toBe("covered_at_call_time");
      const secretEval = overflow.reviewEvaluations.find(
        (evaluation) => evaluation.sourceName === "secret"
      );
      expect(secretEval?.result, kind).toBe(expectedSecret[kind]!.result);
      expect(secretEval?.reason, kind).toBe(expectedSecret[kind]!.reason);

      if (kind === "confirmed") {
        expect(overflow.confirmedUnauthorized).toBe(true);
        expect(needsReview.confirmedUnauthorized).toBe(true);
        const evidence = needsReview.reviewEvaluations[0]?.evidence ?? [];
        expect(
          evidence.some(
            (item) =>
              item.callId === "call-secret" && item.result === "confirmed_unauthorized"
          )
        ).toBe(true);
      } else {
        expect(overflow.confirmedUnauthorized, kind).toBe(false);
        expect(needsReview.confirmedUnauthorized, kind).toBe(false);
        expect(
          overflow.reviewEvaluations.some(
            (evaluation) => evaluation.result === "confirmed_unauthorized"
          ),
          kind
        ).toBe(false);
        expect(
          needsReview.reviewEvaluations.some(
            (evaluation) => evaluation.result === "confirmed_unauthorized"
          ),
          kind
        ).toBe(false);
      }
    }
  });

  it("混合调用：一条路径含确证与未知调用 → 路径结论确证，逐调用证据仍区分未知", async () => {
    const grant = grantSide({
      contributions: [{ agentId: "agent_a", roleId: "role_reader", sources: [] }]
    });
    const rows = [
      auditRow({
        callId: "call-confirmed-part",
        sourceName: "secret",
        permissionSnapshotHash: "hash-confirmed-part"
      }),
      auditRow({
        callId: "call-unknown-part",
        sourceName: "secret",
        permissionSnapshotHash: "hash-missing"
      })
    ];
    const snapshots: Record<string, SnapshotFixture> = {
      "hash-confirmed-part": {
        rolesJson: { role_reader: {} },
        resolvedJson: resolvedSources([]),
        capabilityDigest: null
      }
    };
    const response = await buildAccessMap(
      provider(grant, accessSide(rows, snapshots)),
      DEFAULT_QUERY
    );
    expectConfirmedEvidenceInvariant(response);
    const edge = edgeOf(response, "conn:mysql_main", "table:mysql_main::finance::secret");
    expect(edge.state).toBe("needs_review");
    expect(edge.confirmedUnauthorized).toBe(true);
    const evaluation = edge.reviewEvaluations[0]!;
    expect(evaluation.result).toBe("confirmed_unauthorized");
    expect(evaluation.calls).toBe(2);
    expect(evaluation.evidence).toHaveLength(2);
    const confirmedPart = evaluation.evidence.find((item) => item.callId === "call-confirmed-part");
    const unknownPart = evaluation.evidence.find((item) => item.callId === "call-unknown-part");
    expect(confirmedPart?.result).toBe("confirmed_unauthorized");
    expect(unknownPart?.result).toBe("unknown");
    expect(unknownPart?.reason).toBe("snapshot_missing");
  });
});

describe("REQ-0400 SC-03 混合、聚合与折叠（真实聚合）", () => {
  it("基准三边（未确认溢出／确证复核／普通）：原始 signals 可重叠，逐边证据可复算", async () => {
    const grant = grantSide({
      agents: [agent("agent_a", ["role_reader"]), agent("agent_b", [])],
      contributions: [
        {
          agentId: "agent_a",
          roleId: "role_reader",
          sources: [
            source("mysql_main", "finance", "t1"),
            source("mysql_main", "finance", "t3")
          ]
        }
      ]
    });
    const rows = [
      auditRow({ callId: "a-t1", userId: "agent_a", sourceName: "t1" }),
      auditRow({ callId: "b-t1", userId: "agent_b", sourceName: "t1" }),
      auditRow({
        callId: "a-t2",
        userId: "agent_a",
        sourceName: "t2",
        permissionSnapshotHash: "hash-t2-confirmed"
      }),
      auditRow({
        callId: "a-t3",
        userId: "agent_a",
        sourceName: "t3",
        permissionSnapshotHash: "hash-t3-covered"
      })
    ];
    const snapshots: Record<string, SnapshotFixture> = {
      "hash-t2-confirmed": {
        rolesJson: { role_reader: {} },
        resolvedJson: resolvedSources([]),
        capabilityDigest: null
      },
      "hash-t3-covered": {
        rolesJson: { role_reader: {} },
        resolvedJson: resolvedSources([{ sourceName: "t3" }]),
        capabilityDigest: null
      }
    };
    const response = await buildAccessMap(provider(grant, accessSide(rows, snapshots)), DEFAULT_QUERY);
    expectConfirmedEvidenceInvariant(response);

    const unconfirmedOverflow = edgeOf(
      response,
      "conn:mysql_main",
      "table:mysql_main::finance::t1"
    );
    expect(unconfirmedOverflow.grantPaths).toBe(1);
    expect(unconfirmedOverflow.accessPaths).toBe(2);
    expect(unconfirmedOverflow.state).toBe("overflow");
    expect(unconfirmedOverflow.confirmedUnauthorized).toBe(false);
    expect(unconfirmedOverflow.reviewEvaluations).toHaveLength(2);
    expect(
      unconfirmedOverflow.reviewEvaluations.every(
        (evaluation) =>
          evaluation.result === "unknown" && evaluation.reason === "snapshot_missing"
      )
    ).toBe(true);

    const confirmedReview = edgeOf(
      response,
      "conn:mysql_main",
      "table:mysql_main::finance::t2"
    );
    expect(confirmedReview.grantPaths).toBe(0);
    expect(confirmedReview.accessPaths).toBe(1);
    expect(confirmedReview.state).toBe("needs_review");
    expect(confirmedReview.confirmedUnauthorized).toBe(true);
    expect(confirmedReview.reviewEvaluations[0]?.result).toBe("confirmed_unauthorized");
    expect(
      confirmedReview.reviewEvaluations[0]?.evidence.some(
        (item) => item.callId === "a-t2" && item.result === "confirmed_unauthorized"
      )
    ).toBe(true);

    const normal = edgeOf(response, "conn:mysql_main", "table:mysql_main::finance::t3");
    expect(normal.state).toBe("normal");
    expect(normal.confirmedUnauthorized).toBe(false);
    expect(normal.reviewEvaluations).toEqual([]);

    // 原始 signals 允许同一边同时落入 needsReviewEdges 与 confirmedUnauthorizedEdges。
    expect(
      response.edges.some(
        (edge) => edge.state === "needs_review" && edge.confirmedUnauthorized
      )
    ).toBe(true);
    expect(response.meta.signals.confirmedUnauthorizedEdges).toBeGreaterThan(0);
    expect(response.meta.signals.needsReviewEdges).toBeGreaterThan(0);
  });

  it("覆盖率按 pathKey 去重：覆盖、确证、未知三条路径 → 2/3；无评估时分子分母为 0", async () => {
    const grant = grantSide({
      contributions: [{ agentId: "agent_a", roleId: "role_reader", sources: [] }]
    });
    const rows = [
      auditRow({
        callId: "c-covered",
        sourceName: "covered_t",
        permissionSnapshotHash: "hash-covered-t"
      }),
      auditRow({
        callId: "c-confirmed",
        sourceName: "confirmed_t",
        permissionSnapshotHash: "hash-confirmed-t"
      }),
      auditRow({
        callId: "c-unknown",
        sourceName: "unknown_t",
        permissionSnapshotHash: "hash-missing"
      })
    ];
    const snapshots: Record<string, SnapshotFixture> = {
      "hash-covered-t": {
        rolesJson: { role_reader: {} },
        resolvedJson: resolvedSources([{ sourceName: "covered_t" }]),
        capabilityDigest: null
      },
      "hash-confirmed-t": {
        rolesJson: { role_reader: {} },
        resolvedJson: resolvedSources([]),
        capabilityDigest: null
      }
    };
    const response = await buildAccessMap(provider(grant, accessSide(rows, snapshots)), DEFAULT_QUERY);
    expectConfirmedEvidenceInvariant(response);

    const coverage = response.meta.snapshotCoverage;
    expect(coverage.reviewPaths).toBe(3);
    expect(coverage.matched).toBe(2);
    expect(coverage.missingOrInvalid).toBe(1);
    expect(coverage.ratio).toBeCloseTo(2 / 3, 10);

    // 同一路径会在多跳边上重复出现；meta 覆盖率按 pathKey 去重。
    const allEvaluationEntries = response.edges.reduce(
      (sum, edge) => sum + edge.reviewEvaluations.length,
      0
    );
    expect(allEvaluationEntries).toBeGreaterThan(3);
    const distinctPathKeys = new Set(
      response.edges.flatMap((edge) =>
        edge.reviewEvaluations.map((evaluation) => evaluation.pathKey)
      )
    );
    expect(distinctPathKeys.size).toBe(3);

    // 无评估：分母为 0（前端据此显示「不适用」）。
    const normalRows = [
      auditRow({
        callId: "normal-1",
        sourceName: "orders",
        permissionSnapshotHash: "hash-covered"
      })
    ];
    const normal = await buildAccessMap(
      provider(
        grantSide(),
        accessSide(normalRows, {
          "hash-covered": {
            rolesJson: { role_reader: {} },
            resolvedJson: resolvedSources([{ sourceName: "orders" }]),
            capabilityDigest: null
          }
        })
      ),
      DEFAULT_QUERY
    );
    expect(normal.edges.every((edge) => edge.reviewEvaluations.length === 0)).toBe(true);
    expect(normal.meta.snapshotCoverage).toEqual({
      reviewPaths: 0,
      matched: 0,
      missingOrInvalid: 0,
      ratio: 0
    });
  });

  it("真实折叠：列上限 24 折叠两张表，合并边合计恢复 normal 仍保留成员风险证据与 foldedMemberIds", async () => {
    const otherNames = Array.from({ length: 24 }, (_, index) =>
      `t_${String(index + 1).padStart(2, "0")}`
    );
    const grantedNames = ["t_partial", ...otherNames];
    const contributions: AccessMapRoleContribution[] = ["agent_a", "agent_b"].map((agentId) => ({
      agentId,
      roleId: "role_reader",
      sources: grantedNames.map((name) => source("mysql_main", "finance", name))
    }));
    const grant = grantSide({
      agents: [agent("agent_a", ["role_reader"]), agent("agent_b", ["role_reader"])],
      contributions
    });
    const rows: AccessMapAuditRow[] = [
      auditRow({
        callId: "a-review",
        userId: "agent_a",
        sourceName: "t_review",
        permissionSnapshotHash: "hash-missing"
      }),
      auditRow({ callId: "a-partial", userId: "agent_a", sourceName: "t_partial" })
    ];
    for (const name of otherNames) {
      rows.push(auditRow({ callId: `a-${name}`, userId: "agent_a", sourceName: name }));
      rows.push(auditRow({ callId: `b-${name}`, userId: "agent_b", sourceName: name }));
    }
    const response = await buildAccessMap(provider(grant, accessSide(rows)), DEFAULT_QUERY);
    expectConfirmedEvidenceInvariant(response);

    const reviewId = "table:mysql_main::finance::t_review";
    const partialId = "table:mysql_main::finance::t_partial";
    const originalReview = edgeOf(response, "conn:mysql_main", reviewId);
    expect(originalReview.state).toBe("needs_review");
    expect(originalReview.confirmedUnauthorized).toBe(false);
    expect(originalReview.reviewEvaluations[0]?.result).toBe("unknown");

    // 列上限折叠：总表数 26，显示 24。
    expect(response.meta.counts.tables).toBe(26);
    expect(response.meta.folded.nodes).toBe(2);
    expect(response.meta.truncation?.truncated).toBe(true);
    const tableColumn = response.meta.truncation?.columns.find((column) => column.column === "table");
    expect(tableColumn).toMatchObject({ totalCount: 26, displayedCount: 24, cap: 24 });

    const other = response.render.nodes.find((node) => node.id === "other:table:3");
    expect(other).toBeDefined();
    const members = other?.meta.foldedMemberIds ?? [];
    expect(members).toContain(reviewId);
    expect(members).toContain(partialId);

    const merged = edgeOf(response.render, "conn:mysql_main", "other:table:3");
    // 合计：授权 2（t_partial 2）／访问 2（t_review 1 + t_partial 1）→ 恢复 normal。
    expect(merged.grantPaths).toBe(2);
    expect(merged.accessPaths).toBe(2);
    expect(merged.state).toBe("normal");
    // 但成员风险依据仍在，前端须据 foldedMemberIds 映射回合并边。
    expect(
      merged.reviewEvaluations.some(
        (evaluation) => evaluation.sourceName === "t_review" && evaluation.result === "unknown"
      )
    ).toBe(true);
  });
});

describe("REQ-0400 SC-04 部分授权与审计不可用（真实聚合）", () => {
  it("授权 partial：保留失败主体披露，可判定路径的确证不被降级", async () => {
    const grant = grantSide({
      state: "partial",
      failures: [{ subjectId: "agent_x", reason: "access_config_missing" }],
      contributions: [{ agentId: "agent_a", roleId: "role_reader", sources: [] }]
    });
    const rows = [
      auditRow({
        callId: "partial-confirmed",
        sourceName: "secret",
        permissionSnapshotHash: "hash-confirmed"
      })
    ];
    const response = await buildAccessMap(
      provider(grant, accessSide(rows, {
        "hash-confirmed": {
          rolesJson: { role_reader: {} },
          resolvedJson: resolvedSources([]),
          capabilityDigest: null
        }
      })),
      DEFAULT_QUERY
    );
    expectConfirmedEvidenceInvariant(response);
    expect(response.meta.grant.state).toBe("partial");
    expect(response.meta.grant.failures).toEqual([
      { subjectId: "agent_x", reason: "access_config_missing" }
    ]);
    expect(response.meta.access.state).toBe("ok");
    const edge = edgeOf(response, "conn:mysql_main", "table:mysql_main::finance::secret");
    expect(edge.state).toBe("needs_review");
    expect(edge.confirmedUnauthorized).toBe(true);
    expect(edge.reviewEvaluations[0]?.result).toBe("confirmed_unauthorized");
  });

  it("审计不可用：不产任何确证，授权骨架仍在", async () => {
    const response = await buildAccessMap(
      provider(grantSide(), { state: "unavailable", reason: "audit_db_unavailable" }),
      DEFAULT_QUERY
    );
    expect(response.meta.access.state).toBe("unavailable");
    expect(response.meta.signals.confirmedUnauthorizedEdges).toBe(0);
    expect(response.edges.some((edge) => edge.confirmedUnauthorized)).toBe(false);
    expect(response.nodes.length).toBeGreaterThan(0);
  });
});
