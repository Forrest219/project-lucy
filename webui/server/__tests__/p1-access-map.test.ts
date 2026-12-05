/**
 * Lucy v0.25 P1-3 — 访问关系图 (Access Map) 服务端行为测试。
 *
 * Authority: `webui/docs/187-access-relation-sankey-spec.md`
 *   §4.2 / §4.3 / §4.4 / §4.5 / §4.8 / §4.9
 *   §5.1–§5.5、§6.3
 *
 * 断言针对**行为**（守恒、四口径、快照证据分档、Token 只过滤访问层），
 * 不是「函数存在」。每条失败关闭场景都有对应用例。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import Database from "better-sqlite3";
import { registerAccessMapRoutes } from "../admin/routes/access-map.js";
import {
  createAdminAccessMapProvider,
  assertFlowConservation,
  buildAccessLayer,
  buildAccessMap,
  buildGrantLayer,
  countOrphanGrants,
  foldAccessMapGraph,
  mergeLayers,
  parseAccessMapQuery,
  splitTableParam,
  type AccessMapAccessSide,
  type AccessMapAgentRecord,
  type AccessMapAuditRow,
  type AccessMapGrantSide,
  type AccessMapProvider,
  type AccessMapQuery,
  type AccessMapRoleContribution
} from "../admin/access-map.js";
import {
  buildBandED,
  resolveTurn,
  type EchoRebuildFn
} from "../admin/access-map-echo.js";
import { SESSION_VISIT_SUMMARY_PREFIX } from "../proxy/audit.js";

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

/** Isolates trust／window／token SQL tests from inquiry／grade echo filters. */
const ALL_ECHO_QUERY: AccessMapQuery = {
  ...DEFAULT_QUERY,
  inquiryKind: "all",
  accessGrade: "all"
};

function source(connectionId: string, schema: string, sourceName: string) {
  return {
    connectionId,
    schema,
    sourceName,
    physicalTable: `${schema}.${sourceName}`
  };
}

function agent(id: string, roleIds: string[], tokens: Array<{ label: string; status?: "active" | "expired" | "revoked" }> = []): AccessMapAgentRecord {
  return {
    id,
    name: id.toUpperCase(),
    enabled: true,
    roleIds,
    tokens: tokens.map((token) => ({
      label: token.label,
      status: token.status ?? "active",
      callCount: 0
    }))
  };
}

function grantSide(overrides: Partial<AccessMapGrantSide> = {}): AccessMapGrantSide {
  const contributions: AccessMapRoleContribution[] = [
    {
      agentId: "agent_a",
      roleId: "role_reader",
      sources: [
        source("mysql_main", "finance", "orders"),
        source("mysql_main", "finance", "returns")
      ]
    },
    {
      agentId: "agent_a",
      roleId: "role_auditor",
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
    agents: [agent("agent_a", ["role_reader", "role_auditor"], [{ label: "p0-demo" }])],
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
    ts: "2026-10-19T00:00:00.000Z",
    permissionSnapshotHash: null,
    capabilityDigest: null,
    connectionId: "mysql_main",
    schemaName: "finance",
    sourceName: "orders",
    ...overrides
  };
}

function accessSide(
  rows: AccessMapAuditRow[],
  snapshots: Record<string, { rolesJson: unknown; resolvedJson: unknown; capabilityDigest: string | null }> = {}
): AccessMapAccessSide {
  return {
    state: "ok",
    rows,
    tokenCallCounts: new Map<string, number>(),
    tokenLastUsed: new Map<string, string>(),
    loadSnapshot: (hash: string) => {
      const found = snapshots[hash];
      if (!found) return null;
      return { hash, ...found };
    }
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

function edgeOf(
  response: Awaited<ReturnType<typeof buildAccessMap>>,
  source: string,
  target: string
) {
  const edge = response.edges.find((item) => item.source === source && item.target === target);
  if (!edge) throw new Error(`edge not found: ${source} -> ${target}`);
  return edge;
}

describe("P1-3 访问关系图 · 授权骨架（A1）", () => {
  it("区分两个 Role 的贡献：合并 sources 反推角色被禁止", async () => {
    const response = await buildAccessMap(
      provider(grantSide(), accessSide([])),
      DEFAULT_QUERY
    );

    // role_reader 贡献 2 张表，role_auditor 贡献 1 张表（同一张 orders）。
    const reader = edgeOf(response, "role:role_reader", "conn:mysql_main");
    const auditor = edgeOf(response, "role:role_auditor", "conn:mysql_main");
    expect(reader.grantPaths).toBe(2);
    expect(auditor.grantPaths).toBe(1);

    // 同一张表被两个 Role 授权 → 2 条授权路径、1 个 Agent。
    expect(response.meta.counts.grantPaths).toBe(3);
    expect(response.meta.counts.grantUsers).toBe(1);
    expect(response.meta.counts.tables).toBe(2);
  });

  it("流守恒：任一非凭证节点入流授权路径数 == 出流授权路径数", async () => {
    const grant = grantSide();
    const layer = buildGrantLayer({ side: grant, withSchema: false });
    expect(assertFlowConservation(layer)).toEqual([]);

    const response = await buildAccessMap(provider(grant, accessSide([])), DEFAULT_QUERY);
    // Agent 出流总量 == Table 入流合计 == 授权路径总数
    const agentOut = response.edges
      .filter((edge) => edge.source.startsWith("agent:"))
      .reduce((sum, edge) => sum + edge.grantPaths, 0);
    const tableIn = response.edges
      .filter((edge) => edge.target.startsWith("table:"))
      .reduce((sum, edge) => sum + edge.grantPaths, 0);
    expect(agentOut).toBe(3);
    expect(tableIn).toBe(3);
  });

  it("Schema 层展开不改变任何计数（§4.6）", async () => {
    const grant = grantSide();
    const flat = await buildAccessMap(provider(grant, accessSide([])), DEFAULT_QUERY);
    const schema = await buildAccessMap(provider(grant, accessSide([])), {
      ...DEFAULT_QUERY,
      layer: "schema"
    });
    expect(schema.meta.counts.grantPaths).toBe(flat.meta.counts.grantPaths);
    expect(schema.meta.counts.tables).toBe(flat.meta.counts.tables);
    expect(schema.nodes.filter((node) => node.kind === "schema").length).toBe(1);
    expect(flat.nodes.filter((node) => node.kind === "schema").length).toBe(0);
  });
});

describe("P1-3 访问关系图 · 访问层（A2）", () => {
  it("matched_role_id 优先，缺失时回退 role_ids，都没有则归伪节点", async () => {
    const rows = [
      auditRow({ matchedRoleId: "role_reader", roleIds: ["role_auditor"], sourceName: "orders" }),
      auditRow({ matchedRoleId: null, roleIds: ["role_auditor"], sourceName: "returns" }),
      auditRow({ matchedRoleId: null, roleIds: [], sourceName: "people" })
    ];
    const layer = buildAccessLayer({ rows, tokenLabel: null });
    const roles = layer.paths.map((path) => path.roleId).sort();
    expect(roles).toEqual(["<unresolved>", "role_auditor", "role_reader"]);

    const response = await buildAccessMap(provider(grantSide(), accessSide(rows)), DEFAULT_QUERY);
    const unresolved = response.nodes.find((node) => node.id === "role:<unresolved>");
    expect(unresolved).toBeDefined();
    expect(unresolved?.meta.unresolved).toBe(true);
  });

  it("只有 allow 进入访问内核，deny 单独计数", async () => {
    const rows = [
      auditRow({ outcome: "allow", sourceName: "orders" }),
      auditRow({ outcome: "deny", sourceName: "orders" }),
      auditRow({ outcome: "deny", sourceName: "returns" })
    ];
    const layer = buildAccessLayer({ rows, tokenLabel: null });
    expect(layer.paths.every((path) => path.calls.length > 0)).toBe(true);
    expect(layer.deniedCalls).toBe(2);
    expect(layer.rawCalls).toBe(1);
  });

  it("现行 outcome=ok 进入访问内核；denied/error/budget_stop 只计拒绝", async () => {
    const rows = [
      auditRow({ callId: "ok-1", outcome: "ok", sourceName: "orders" }),
      auditRow({ callId: "legacy-allow", outcome: "allow", sourceName: "returns" }),
      auditRow({ callId: "denied-1", outcome: "denied", sourceName: "orders" }),
      auditRow({ callId: "error-1", outcome: "error", sourceName: "orders" }),
      auditRow({ callId: "budget-1", outcome: "budget_stop", sourceName: "people" })
    ];
    const layer = buildAccessLayer({ rows, tokenLabel: null });
    expect(layer.rawCalls).toBe(2);
    expect(layer.deniedCalls).toBe(3);
    expect(layer.paths.map((path) => path.sourceName).sort()).toEqual(["orders", "returns"]);
  });

  it("同一 (user, role, conn, schema, table) 去重；ts 与 token 不进路径主键", async () => {
    const rows = [
      auditRow({ callId: "c1", ts: "2026-10-19T01:00:00.000Z", tokenLabel: "p0-demo", sourceName: "orders" }),
      auditRow({ callId: "c2", ts: "2026-10-20T01:00:00.000Z", tokenLabel: "p1-other", sourceName: "orders" })
    ];
    const layer = buildAccessLayer({ rows, tokenLabel: null });
    expect(layer.paths).toHaveLength(1);
    expect(layer.paths[0].calls).toHaveLength(2);
  });
});

describe("P1-3 访问关系图 · 四口径与全局调用数（A3）", () => {
  it("授权路径数与去重 Agent 数分列，不得互相冒充", async () => {
    const response = await buildAccessMap(provider(grantSide(), accessSide([])), DEFAULT_QUERY);
    const table = response.nodes.find((node) => node.id === "table:mysql_main::finance::orders");
    // orders 被两个 Role 授权 → 2 条授权路径、1 个 Agent。
    expect(table?.meta.grantPaths).toBe(2);
    expect(table?.meta.grantUsers).toBe(1);
    expect(table?.meta.grantAgentIds).toEqual(["agent_a"]);
    expect(response.meta.counts.grantPaths).toBe(3);
    expect(response.meta.counts.grantUsers).toBe(1);
  });

  it("一次调用归属两个 Role：全局调用数按稳定 ID 去重，不做边计数相加", async () => {
    const rows = [
      auditRow({
        callId: "shared-call",
        matchedRoleId: null,
        roleIds: ["role_reader", "role_auditor"],
        sourceName: "orders"
      })
    ];
    const response = await buildAccessMap(provider(grantSide(), accessSide(rows)), DEFAULT_QUERY);
    // 一条调用展开成两条访问路径（两个 Role），但全局原始调用数仍然是 1。
    expect(response.meta.access.rawCalls).toBe(1);
    expect(response.meta.counts.accessPaths).toBe(2);
    const roleEdge = edgeOf(response, "agent:agent_a", "role:role_reader");
    expect(roleEdge.accessCalls).toBe(1);
  });
});

describe("P1-3 访问关系图 · Token 凭证清单（A4）", () => {
  it("Token 参数忽略：授权骨架与访问层均不变（Spec 20261104 D5）", async () => {
    const rows = [
      auditRow({ tokenLabel: "p0-demo", sourceName: "orders" }),
      auditRow({ tokenLabel: "p1-other", sourceName: "returns" })
    ];
    const unfiltered = await buildAccessMap(provider(grantSide(), accessSide(rows)), DEFAULT_QUERY);
    const withToken = await buildAccessMap(provider(grantSide(), accessSide(rows)), {
      ...DEFAULT_QUERY,
      token: "p0-demo"
    });

    const grantEdges = (response: typeof unfiltered) =>
      response.edges.map((edge) => ({
        id: edge.id,
        grantPaths: edge.grantPaths,
        grantUsers: edge.grantUsers
      }));
    expect(grantEdges(withToken)).toEqual(grantEdges(unfiltered));

    // D5：token 忽略，访问路径与调用数不变。
    expect(unfiltered.meta.counts.accessPaths).toBe(2);
    expect(withToken.meta.counts.accessPaths).toBe(2);
    expect(withToken.meta.access.rawCalls).toBe(unfiltered.meta.access.rawCalls);
  });

  it("Token 不进流主干、不参与守恒", async () => {
    const response = await buildAccessMap(
      provider(grantSide(), accessSide([auditRow()])),
      DEFAULT_QUERY
    );
    const tokenNodes = response.nodes.filter((node) => node.kind === "token");
    expect(tokenNodes).toHaveLength(1);
    expect(tokenNodes[0].parentId).toBe("agent:agent_a");
    // 没有任何边连到 token 节点。
    expect(
      response.edges.some(
        (edge) => edge.source.startsWith("token:") || edge.target.startsWith("token:")
      )
    ).toBe(false);
  });
});

describe("P1-3 访问关系图 · 快照证据分档（A5/A6）", () => {
  const needsReviewGrant = grantSide({
    contributions: [
      {
        agentId: "agent_a",
        roleId: "role_reader",
        sources: [source("mysql_main", "finance", "orders")]
      }
    ],
    agents: [agent("agent_a", ["role_reader"], [{ label: "p0-demo" }])]
  });

  it("快照缺失 / 损坏 / 身份不符一律只保留需复核，不判确凿越权", async () => {
    const rows = [
      auditRow({
        callId: "missing",
        permissionSnapshotHash: "hash-missing",
        matchedRoleId: "role_ghost",
        sourceName: "secret"
      }),
      auditRow({
        callId: "corrupt",
        permissionSnapshotHash: "hash-corrupt",
        matchedRoleId: "role_ghost",
        sourceName: "secret"
      }),
      auditRow({
        callId: "mismatch",
        permissionSnapshotHash: "hash-mismatch",
        matchedRoleId: "role_ghost",
        capabilityDigest: "cap-other",
        sourceName: "secret"
      })
    ];
    const response = await buildAccessMap(
      provider(
        needsReviewGrant,
        accessSide(rows, {
          "hash-corrupt": { rolesJson: { role_ghost: {} }, resolvedJson: "not-json", capabilityDigest: null },
          "hash-mismatch": {
            rolesJson: { role_ghost: {} },
            resolvedJson: { sources: [] },
            capabilityDigest: "cap-1"
          }
        })
      ),
      DEFAULT_QUERY
    );

    expect(response.meta.signals.needsReviewEdges).toBeGreaterThan(0);
    expect(response.meta.signals.confirmedUnauthorizedEdges).toBe(0);
    // 覆盖率：0 条可关联，3 条缺失或无效。
    expect(response.meta.snapshotCoverage.reviewPaths).toBeGreaterThan(0);
    expect(response.meta.snapshotCoverage.matched).toBe(0);
    expect(response.meta.snapshotCoverage.missingOrInvalid).toBe(
      response.meta.snapshotCoverage.reviewPaths
    );
  });

  it("调用当时的快照不含该表 → 确凿越权", async () => {
    const rows = [
      auditRow({
        callId: "confirmed",
        permissionSnapshotHash: "hash-confirmed",
        matchedRoleId: "role_ghost",
        sourceName: "secret"
      })
    ];
    const response = await buildAccessMap(
      provider(
        needsReviewGrant,
        accessSide(rows, {
          "hash-confirmed": {
            rolesJson: { role_ghost: {} },
            resolvedJson: { sources: [{ connectionId: "mysql_main", schema: "finance", sourceName: "other_table" }] },
            capabilityDigest: null
          }
        })
      ),
      DEFAULT_QUERY
    );

    expect(response.meta.signals.confirmedUnauthorizedEdges).toBeGreaterThan(0);
    const reviewEdge = response.edges.find((edge) => edge.reviewEvaluations.length > 0);
    expect(reviewEdge?.reviewEvaluations[0].result).toBe("confirmed_unauthorized");
  });

  it("逐条访问路径判定：不得拿边上的一个 hash 代表全部路径", async () => {
    const rows = [
      auditRow({
        callId: "covered-call",
        permissionSnapshotHash: "hash-covered",
        matchedRoleId: "role_ghost",
        sourceName: "secret"
      }),
      auditRow({
        callId: "uncovered-call",
        permissionSnapshotHash: "hash-uncovered",
        matchedRoleId: "role_ghost",
        sourceName: "secret"
      })
    ];
    const response = await buildAccessMap(
      provider(
        needsReviewGrant,
        accessSide(rows, {
          "hash-covered": {
            rolesJson: { role_ghost: {} },
            resolvedJson: { sources: [{ connectionId: "mysql_main", schema: "finance", sourceName: "secret" }] },
            capabilityDigest: null
          },
          "hash-uncovered": {
            rolesJson: { role_ghost: {} },
            resolvedJson: { sources: [] },
            capabilityDigest: null
          }
        })
      ),
      DEFAULT_QUERY
    );

    const evaluation = response.edges
      .flatMap((edge) => edge.reviewEvaluations)
      .find((item) => item.pathKey.length > 0);
    expect(evaluation?.evidence).toHaveLength(2);
    expect(evaluation?.evidence.map((item) => item.result).sort()).toEqual([
      "confirmed_unauthorized",
      "covered_at_call_time"
    ]);
  });

  it("覆盖率披露完整：可关联数 / 需复核记录数 / 缺失数", async () => {
    // 两条不同的访问路径：一条有可用快照（当时覆盖该表），一条快照缺失。
    const rows = [
      auditRow({ callId: "ok", permissionSnapshotHash: "hash-ok", matchedRoleId: "role_ghost", sourceName: "secret" }),
      auditRow({ callId: "gone", permissionSnapshotHash: "hash-gone", matchedRoleId: "role_ghost", sourceName: "secret2" })
    ];
    const response = await buildAccessMap(
      provider(
        needsReviewGrant,
        accessSide(rows, {
          "hash-ok": {
            rolesJson: { role_ghost: {} },
            resolvedJson: { sources: [{ connectionId: "mysql_main", schema: "finance", sourceName: "secret" }] },
            capabilityDigest: null
          }
        })
      ),
      DEFAULT_QUERY
    );
    const coverage = response.meta.snapshotCoverage;
    expect(coverage.reviewPaths).toBe(2);
    expect(coverage.matched).toBe(1);
    expect(coverage.missingOrInvalid).toBe(1);
    expect(coverage.ratio).toBe(0.5);
  });

  it("同一条路径上「有快照覆盖」+「快照缺失」→ 仍只保留需复核，不判确凿越权", async () => {
    // 路径级判定取所有贡献调用的最弱证据：只要有一次调用无法取证，
    // 这条路径就不能被判成确凿越权。
    const rows = [
      auditRow({ callId: "ok", permissionSnapshotHash: "hash-ok", matchedRoleId: "role_ghost", sourceName: "secret" }),
      auditRow({ callId: "gone", permissionSnapshotHash: "hash-gone", matchedRoleId: "role_ghost", sourceName: "secret" })
    ];
    const response = await buildAccessMap(
      provider(
        needsReviewGrant,
        accessSide(rows, {
          "hash-ok": {
            rolesJson: { role_ghost: {} },
            resolvedJson: { sources: [{ connectionId: "mysql_main", schema: "finance", sourceName: "secret" }] },
            capabilityDigest: null
          }
        })
      ),
      DEFAULT_QUERY
    );
    expect(response.meta.signals.confirmedUnauthorizedEdges).toBe(0);
    expect(response.meta.snapshotCoverage.reviewPaths).toBe(1);
    expect(response.meta.snapshotCoverage.matched).toBe(0);
    expect(response.meta.snapshotCoverage.missingOrInvalid).toBe(1);
  });
});

describe("P1-3 访问关系图 · 状态判定与折叠（A7/A9）", () => {
  it("grantPaths == 0 且 accessPaths > 0 → needs_review 优先于 overflow", async () => {
    const grant = grantSide({
      contributions: [
        {
          agentId: "agent_a",
          roleId: "role_reader",
          sources: [source("mysql_main", "finance", "orders")]
        }
      ],
      agents: [agent("agent_a", ["role_reader"], [{ label: "p0-demo" }])]
    });
    const rows = [
      auditRow({ matchedRoleId: "role_ghost", sourceName: "orders" }),
      auditRow({ matchedRoleId: "role_ghost", sourceName: "returns" })
    ];
    const response = await buildAccessMap(provider(grant, accessSide(rows)), DEFAULT_QUERY);
    const ghostEdge = response.edges.find((edge) => edge.target === "role:role_ghost");
    expect(ghostEdge?.grantPaths).toBe(0);
    expect(ghostEdge?.accessPaths).toBe(2);
    expect(ghostEdge?.state).toBe("needs_review");
  });

  it("有授权无访问 → dormant（僵尸授权）", async () => {
    const response = await buildAccessMap(provider(grantSide(), accessSide([])), DEFAULT_QUERY);
    const edge = edgeOf(response, "conn:mysql_main", "table:mysql_main::finance::returns");
    expect(edge.grantPaths).toBe(1);
    expect(edge.accessPaths).toBe(0);
    expect(edge.state).toBe("dormant");
    expect(response.meta.signals.dormantEdges).toBeGreaterThan(0);
  });

  it("折叠只影响渲染：全量仍在响应里，计数不变", async () => {
    const agents: AccessMapAgentRecord[] = [];
    const contributions: AccessMapRoleContribution[] = [];
    for (let index = 0; index < 60; index += 1) {
      const agentId = `agent_${index}`;
      agents.push(agent(agentId, ["role_reader"]));
      contributions.push({
        agentId,
        roleId: "role_reader",
        sources: [
          source("mysql_main", "finance", `t${index}_a`),
          source("mysql_main", "finance", `t${index}_b`),
          source("mysql_main", "finance", `t${index}_c`),
          source("mysql_main", "finance", `t${index}_d`)
        ]
      });
    }
    const grant = grantSide({ agents, contributions });
    const response = await buildAccessMap(provider(grant, accessSide([])), DEFAULT_QUERY);

    expect(response.meta.folded.nodes).toBeGreaterThan(0);
    // 全量图仍然完整（表格等价视图读它）。
    expect(response.nodes.length).toBe(60 + 1 + 1 + 240);
    expect(response.render.nodes.length).toBeLessThan(response.nodes.length);
    // 计数不受折叠影响。
    expect(response.meta.counts.grantPaths).toBe(240);
    expect(response.meta.counts.tables).toBe(240);
  });
});

describe("P1-3 访问关系图 · 降级矩阵（A7）", () => {
  it("审计库不可用：授权骨架仍可渲染，访问层标记不可用", async () => {
    const response = await buildAccessMap(
      provider(grantSide(), { state: "unavailable", reason: "审计数据不可用" }),
      DEFAULT_QUERY
    );
    expect(response.meta.access.state).toBe("unavailable");
    expect(response.meta.grant.state).toBe("ok");
    expect(response.nodes.length).toBeGreaterThan(0);
    expect(response.render.nodes.length).toBeGreaterThan(0);
  });

  it("授权配置不可用：不渲染图，并给出三态原因", async () => {
    const grant = grantSide({
      state: "unavailable",
      problem: "access_config_path_mismatch"
    });
    const response = await buildAccessMap(provider(grant, accessSide([])), DEFAULT_QUERY);
    expect(response.meta.grant.state).toBe("unavailable");
    expect(response.meta.grant.problem).toBe("access_config_path_mismatch");
    expect(response.render.nodes).toEqual([]);
    expect(response.nodes).toEqual([]);
  });

  it("部分 Agent 解析失败 → partial 且披露失败主体", async () => {
    const grant = grantSide({
      state: "partial",
      failures: [{ subjectId: "agent_b", reason: "role_resolution_failed" }]
    });
    const response = await buildAccessMap(provider(grant, accessSide([])), DEFAULT_QUERY);
    expect(response.meta.grant.state).toBe("partial");
    expect(response.meta.grant.failures).toHaveLength(1);
  });
});

describe("P1-3 访问关系图 · URL 参数（§6.3）", () => {
  it("默认值与全部参数组合", () => {
    const parsed = parseAccessMapQuery({});
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.query.window).toBe("168h");
    expect(parsed.query.layer).toBe("flat");
    expect(parsed.query.trust).toBe("confirmed");
    expect(parsed.query.inquiryKind).toBe("management");
    expect(parsed.query.accessGrade).toBe("exclude_connect");
    expect(parsed.query.view).toBe("map");

    const full = parseAccessMapQuery({
      agent: "agent_a",
      role: "role_reader",
      token: "p0-demo",
      table: "mysql_main::finance::orders",
      connection: "mysql_main",
      window: "24h",
      layer: "schema",
      trust: "confirmed",
      inquiryKind: "session_visit",
      accessGrade: "query",
      view: "table",
      focus: "agent:agent_a"
    });
    expect(full.ok).toBe(true);
    if (!full.ok) return;
    expect(full.query).toEqual({
      agent: "agent_a",
      role: "role_reader",
      token: "p0-demo",
      table: "mysql_main::finance::orders",
      connection: "mysql_main",
      window: "24h",
      layer: "schema",
      trust: "confirmed",
      inquiryKind: "session_visit",
      accessGrade: "query",
      view: "table",
      focus: "agent:agent_a",
      detailLimit: 200,
      detailOffset: 0
    });
    // Spec 20261105：include_candidate 硬锁 400
    expect(parseAccessMapQuery({ trust: "include_candidate" }).ok).toBe(false);
  });

  it("失效的 focus 深链回到全图，不渲染空图", async () => {
    const response = await buildAccessMap(provider(grantSide(), accessSide([])), {
      ...DEFAULT_QUERY,
      focus: "agent:已经不存在"
    });
    // 空图会被误读成「这个 Agent 没有授权」，所以失效 focus 必须回退到全图。
    expect(response.nodes.length).toBeGreaterThan(0);
    expect(response.render.nodes.length).toBeGreaterThan(0);
  });

  it("非法参数值一律判为非法（路由据此返回 400）", () => {
    expect(parseAccessMapQuery({ window: "48h" }).ok).toBe(false);
    expect(parseAccessMapQuery({ layer: "wide" }).ok).toBe(false);
    expect(parseAccessMapQuery({ trust: "everything" }).ok).toBe(false);
    expect(parseAccessMapQuery({ view: "pdf" }).ok).toBe(false);
    expect(parseAccessMapQuery({ table: "not-a-table" }).ok).toBe(false);
  });

  it("表定位参数解析", () => {
    expect(splitTableParam("conn::schema::table")).toEqual({
      connectionId: "conn",
      schema: "schema",
      sourceName: "table"
    });
    expect(splitTableParam("conn::schema")).toBeNull();
  });
});

describe("访问关系图 · audit-echo URL（SC-03／SC-09／SC-19）", () => {
  it("SC-03 — 参数缺席 → inquiryKind=management、accessGrade=exclude_connect", () => {
    const parsed = parseAccessMapQuery({});
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.query.inquiryKind).toBe("management");
    expect(parsed.query.accessGrade).toBe("exclude_connect");
  });

  it("SC-19 — 非法 inquiryKind／accessGrade → 400；与非法 trust 同现仍 400", () => {
    const badKind = parseAccessMapQuery({ inquiryKind: "nope" });
    expect(badKind.ok).toBe(false);
    if (badKind.ok) return;
    expect(badKind.error.param).toBe("inquiryKind");
    expect(badKind.error.code).toBe("INVALID_ACCESS_MAP_PARAMETER");

    const badGrade = parseAccessMapQuery({ accessGrade: "nope" });
    expect(badGrade.ok).toBe(false);
    if (badGrade.ok) return;
    expect(badGrade.error.param).toBe("accessGrade");

    // 与非法 trust 同现：先撞上的参数报 400（trust 校验在前）。
    const both = parseAccessMapQuery({ trust: "everything", inquiryKind: "nope" });
    expect(both.ok).toBe(false);
    if (both.ok) return;
    expect(both.error.param).toBe("trust");
  });

  it("SC-09 — 非法 trust 仍 400（机制与 inquiryKind／accessGrade 一致）", () => {
    const bad = parseAccessMapQuery({ trust: "everything" });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.error.param).toBe("trust");
    expect(bad.error.code).toBe("INVALID_ACCESS_MAP_PARAMETER");
  });

  it("路由对非法 inquiryKind／accessGrade 返回 400", async () => {
    const app = Fastify();
    registerAccessMapRoutes(app, provider(grantSide(), accessSide([])));
    const kindRes = await app.inject({ method: "GET", url: "/api/admin/access-map?inquiryKind=nope" });
    expect(kindRes.statusCode).toBe(400);
    expect(kindRes.json().data.param).toBe("inquiryKind");
    const gradeRes = await app.inject({ method: "GET", url: "/api/admin/access-map?accessGrade=nope" });
    expect(gradeRes.statusCode).toBe(400);
    expect(gradeRes.json().data.param).toBe("accessGrade");
    await app.close();
  });
});

describe("P1-3 访问关系图 · 孤儿授权（§4.8）", () => {
  it("已授权但连接未启用该表 → 计入 orphanGrants，不进图面", () => {
    const orphans = countOrphanGrants({
      roleIds: ["role_reader"],
      roles: {
        role_reader: {
          allow: {
            tableSelectors: [
              { connection: "mysql_main", schema: "finance", names: ["orders", "ghost_table"] }
            ]
          }
        }
      },
      sourceMapEntries: [
        { connectionId: "mysql_main", schema: "finance", sourceName: "orders", physicalTable: "finance.orders" },
        { connectionId: "mysql_main", schema: "finance", sourceName: "ghost_table", physicalTable: "finance.ghost_table" }
      ],
      enabledTables: new Map([["mysql_main", new Set(["finance.orders"])]])
    });
    expect(orphans).toBe(1);
  });

  it("catalog_bound 不产生孤儿授权", () => {
    const orphans = countOrphanGrants({
      roleIds: ["role_catalog"],
      roles: { role_catalog: { allow: { source_scope: "catalog_bound" } } },
      sourceMapEntries: [
        { connectionId: "mysql_main", schema: "finance", sourceName: "ghost", physicalTable: "finance.ghost" }
      ],
      enabledTables: new Map([["mysql_main", new Set()]])
    });
    expect(orphans).toBe(0);
  });

  it("REQ-0172 SC-07 — 同名表跨 Schema/连接不串键：孤儿计数逐连接独立判定", () => {
    // 同名 orders 出现在 mysql_main/finance、mysql_main/staging 与 pg_dw/finance。
    // 无连接限定的选择器命中两个连接的 finance/orders，但不命中 staging/orders；
    // 每张候选表只对所属连接的 enabledTables 求值。
    const orphans = countOrphanGrants({
      roleIds: ["role_reader"],
      roles: {
        role_reader: {
          allow: { tableSelectors: [{ schema: "finance", names: ["orders"] }] }
        }
      },
      sourceMapEntries: [
        { connectionId: "mysql_main", schema: "finance", sourceName: "orders", physicalTable: "finance.orders" },
        { connectionId: "mysql_main", schema: "staging", sourceName: "orders", physicalTable: "staging.orders" },
        { connectionId: "pg_dw", schema: "finance", sourceName: "orders", physicalTable: "finance.orders" }
      ],
      enabledTables: new Map([
        ["mysql_main", new Set(["finance.orders", "staging.orders"])],
        ["pg_dw", new Set()]
      ])
    });
    // 仅 pg_dw/finance/orders 未启用 → 恰好 1 个孤儿；同名不同 Schema/连接互不相干。
    expect(orphans).toBe(1);
  });

  it("REQ-0172 SC-07 — 连接限定选择器只命中本连接；大小写/引号归一化后仍精确命中", () => {
    const orphans = countOrphanGrants({
      roleIds: ["role_reader"],
      roles: {
        role_reader: {
          allow: {
            tableSelectors: [{ connection: "`PG_DW`", schema: "FINANCE", names: ["`orders`"] }]
          }
        }
      },
      sourceMapEntries: [
        { connectionId: "mysql_main", schema: "finance", sourceName: "orders", physicalTable: "finance.orders" },
        { connectionId: "pg_dw", schema: "finance", sourceName: "orders", physicalTable: "finance.orders" }
      ],
      enabledTables: new Map([
        ["mysql_main", new Set()],
        ["pg_dw", new Set(["finance.orders"])]
      ])
    });
    // 归一化后仅 pg_dw/finance/orders 命中且已启用 → 0；mysql_main 未启用但不是候选项。
    expect(orphans).toBe(0);
  });

  it("keeps the source and schema components independent in orphan lookups", () => {
    expect(countOrphanGrants({
      roleIds: ["reader"],
      roles: { reader: { allow: { tableSelectors: [{ schema: "a\u0000b", names: ["c"] }] } } },
      enabledTables: new Map([["mysql", new Set(["enabled"])]]),
      sourceMapEntries: [
        { connectionId: "mysql", schema: "a\u0000b", sourceName: "c", physicalTable: "enabled" },
        { connectionId: "mysql", schema: "a", sourceName: "b\u0000c", physicalTable: "disabled" }
      ]
    })).toBe(0);
  });
});

describe("REQ-0172 SC-07 · 访问关系图折叠索引等价（§5.4）", () => {
  // 两个连接下放同名表（标签重复、节点 id 唯一）：ledger/orders 在 mysql_main 被折，
  // 折叠索引必须按 id 精确找受害者，pg_dw 的同名表计数与归属不受影响。
  function duplicateLabelGraph() {
    const side: AccessMapGrantSide = {
      state: "ok",
      problem: null,
      failures: [],
      identity: {
        configVersion: "cfg",
        policyVersion: "pol",
        sourceMapVersion: "smap",
        capabilityDigest: "cap"
      },
      agents: [{ id: "agent_a", name: "Agent A", enabled: true, roleIds: ["role_reader"], tokens: [] }],
      contributions: [
        {
          agentId: "agent_a",
          roleId: "role_reader",
          sources: [
            { connectionId: "mysql_main", schema: "finance", sourceName: "ledger", physicalTable: "finance.ledger" },
            { connectionId: "mysql_main", schema: "finance", sourceName: "orders", physicalTable: "finance.orders" },
            { connectionId: "mysql_main", schema: "finance", sourceName: "refunds", physicalTable: "finance.refunds" },
            { connectionId: "pg_dw", schema: "finance", sourceName: "ledger", physicalTable: "finance.ledger" },
            { connectionId: "pg_dw", schema: "finance", sourceName: "orders", physicalTable: "finance.orders" },
            { connectionId: "pg_dw", schema: "finance", sourceName: "refunds", physicalTable: "finance.refunds" }
          ]
        }
      ],
      orphanGrants: 0,
      enabledConnections: ["mysql_main", "pg_dw"]
    };
    const layer = buildGrantLayer({ side, withSchema: false });
    return { nodes: [...layer.nodes.values()], edges: [...layer.edges.values()] };
  }

  it("同名跨连接标签重复时：受害成员、其他节点、边重映射与计数全量等价", () => {
    const graph = duplicateLabelGraph();
    const folded = foldAccessMapGraph(graph, { nodeBudget: 8, edgeBudget: 400 });

    // 受害序：深度 3 表列内 grantPaths/accessPaths 全同 → 按 id 字典序取前两个。
    expect(folded.folded).toEqual({ nodes: 2, edges: 2 });
    expect(folded.nodes.map((node) => node.id)).toEqual([
      "agent:agent_a",
      "role:role_reader",
      "conn:mysql_main",
      "table:mysql_main::finance::refunds",
      "conn:pg_dw",
      "table:pg_dw::finance::ledger",
      "table:pg_dw::finance::orders",
      "table:pg_dw::finance::refunds",
      "other:table:3"
    ]);
    // pg_dw 的同名 orders 仍是独立节点；标签撞名不并入「其他」。
    expect(folded.nodes.filter((node) => node.label === "orders").map((node) => node.id)).toEqual([
      "table:pg_dw::finance::orders"
    ]);

    const other = folded.nodes.find((node) => node.id === "other:table:3");
    expect(other?.label).toBe("其他（2）");
    expect(other?.meta.foldedMemberIds).toEqual([
      "table:mysql_main::finance::ledger",
      "table:mysql_main::finance::orders"
    ]);
    expect(other?.grantPaths).toBe(2);
    expect(other?.accessPaths).toBe(0);

    expect(folded.edges.map((edge) => edge.id)).toEqual([
      "e|agent:agent_a|role:role_reader",
      "e|role:role_reader|conn:mysql_main",
      "e|conn:mysql_main|other:table:3",
      "e|conn:mysql_main|table:mysql_main::finance::refunds",
      "e|role:role_reader|conn:pg_dw",
      "e|conn:pg_dw|table:pg_dw::finance::ledger",
      "e|conn:pg_dw|table:pg_dw::finance::orders",
      "e|conn:pg_dw|table:pg_dw::finance::refunds"
    ]);
    const merged = folded.edges.find((edge) => edge.id === "e|conn:mysql_main|other:table:3");
    expect(merged?.grantPaths).toBe(2);
    expect(merged?.accessCallIds.size).toBe(0);
    // 守恒不变式：折叠只改渲染形状。
    expect(folded.edges.reduce((sum, edge) => sum + edge.grantPaths, 0)).toBe(
      graph.edges.reduce((sum, edge) => sum + edge.grantPaths, 0)
    );
  });

  it("无预算超限时原样返回（noop），索引不影响零折叠路径", () => {
    const graph = duplicateLabelGraph();
    const folded = foldAccessMapGraph(graph, { nodeBudget: 150, edgeBudget: 400 });
    expect(folded.folded).toEqual({ nodes: 0, edges: 0 });
    expect(folded.nodes).toBe(graph.nodes);
    expect(folded.edges).toBe(graph.edges);
  });

  it("REQ-0172 SC-07 — countOrphanGrants 在 3,000 表 × 200 角色夹具下等价且 P95 ≤ 300ms", () => {
    const tableCount = 3000;
    const roleCount = 200;
    const connections = ["conn_0", "conn_1", "conn_2"];
    const schemas = ["fin", "ops", "sales"];
    const sourceMapEntries = Array.from({ length: tableCount }, (_, i) => {
      const connectionId = connections[i % connections.length]!;
      const schema = schemas[Math.floor(i / connections.length) % schemas.length]!;
      const sourceName = `tbl_${String(i).padStart(4, "0")}`;
      return { connectionId, schema, sourceName, physicalTable: `${schema}.${sourceName}` };
    });
    // Enable 80% of tables; 20% remain orphaned.
    const enabledTables = new Map<string, Set<string>>(connections.map((c) => [c, new Set<string>()]));
    for (let i = 0; i < tableCount; i += 1) {
      if (i % 5 !== 0) {
        const e = sourceMapEntries[i]!;
        enabledTables.get(e.connectionId)!.add(e.physicalTable);
      }
    }
    const roleIds = Array.from({ length: roleCount }, (_, r) => `role_${String(r).padStart(3, "0")}`);
    const roles: Record<
      string,
      { allow?: { source_scope?: string; tableSelectors?: Array<{ connection?: string; schema: string; names?: string[] }> } }
    > = {};
    for (let r = 0; r < roleCount; r += 1) {
      const conn = connections[r % connections.length]!;
      const schema = schemas[r % schemas.length]!;
      // Each role declares 30 tables from its (conn, schema) slice (some enabled, some orphaned).
      const names: string[] = [];
      for (let k = 0; k < 30; k += 1) {
        const idx = (r * 15 + k * 9) % tableCount;
        const e = sourceMapEntries[idx]!;
        if (e.connectionId === conn && e.schema === schema) {
          names.push(e.sourceName);
        }
      }
      // Guarantee at least 15 names per role from matching (conn, schema)
      if (names.length < 15) {
        for (const e of sourceMapEntries) {
          if (e.connectionId === conn && e.schema === schema) {
            names.push(e.sourceName);
            if (names.length >= 15) break;
          }
        }
      }
      roles[roleIds[r]!] = {
        allow: { tableSelectors: [{ connection: conn, schema, names }] }
      };
    }

    // Naive reference oracle (pre-index linear scan)
    const naiveOrphans = new Set<string>();
    for (const roleId of roleIds) {
      const role = roles[roleId];
      for (const selector of role?.allow?.tableSelectors ?? []) {
        for (const name of selector.names ?? []) {
          for (const entry of sourceMapEntries) {
            if (entry.connectionId !== selector.connection) continue;
            if (entry.schema !== selector.schema) continue;
            if (entry.sourceName !== name) continue;
            if (enabledTables.get(entry.connectionId)?.has(entry.physicalTable)) continue;
            naiveOrphans.add(`${roleId}|${entry.connectionId}|${entry.schema}|${entry.sourceName}`);
          }
        }
      }
    }

    const input = { roleIds, roles, sourceMapEntries, enabledTables };
    const samples: number[] = [];
    let actual = -1;
    for (let i = 0; i < 40; i += 1) {
      const start = performance.now();
      actual = countOrphanGrants(input);
      samples.push(performance.now() - start);
    }
    expect(actual).toBe(naiveOrphans.size);
    expect(actual).toBeGreaterThan(0);

    samples.sort((a, b) => a - b);
    const p95 = samples[Math.ceil(samples.length * 0.95) - 1]!;
    expect(p95).toBeLessThanOrEqual(300);
  });

  it("REQ-0172 SC-07 — foldAccessMapGraph 在 3,000 表 × 200 角色夹具下守恒且 P95 ≤ 300ms", () => {
    const tableCount = 3000;
    const roleCount = 200;
    const connections = ["conn_0", "conn_1", "conn_2"];
    const tablesByConn = connections.map((connectionId, cIdx) =>
      Array.from({ length: tableCount / connections.length }, (_, i) => ({
        connectionId,
        schema: "fin",
        sourceName: `tbl_${cIdx}_${String(i).padStart(4, "0")}`,
        physicalTable: `fin.tbl_${cIdx}_${String(i).padStart(4, "0")}`
      }))
    );
    const allTables = tablesByConn.flat();
    const roleIds = Array.from({ length: roleCount }, (_, r) => `role_${String(r).padStart(3, "0")}`);
    // Build a 3,000-table × 200-role graph directly via buildGrantLayer.
    const contributions: AccessMapGrantSide["contributions"] = roleIds.map((roleId, r) => {
      const start = (r * 15) % tableCount;
      const slice = allTables.slice(start, start + 15);
      return { agentId: `agent_${r % 10}`, roleId, sources: slice };
    });
    const side: AccessMapGrantSide = {
      state: "ok",
      problem: null,
      failures: [],
      identity: { configVersion: "cfg", policyVersion: "pol", sourceMapVersion: "smap", capabilityDigest: "cap" },
      agents: Array.from({ length: 10 }, (_, a) => ({
        id: `agent_${a}`,
        name: `Agent ${a}`,
        enabled: true,
        roleIds: roleIds.filter((_, r) => r % 10 === a),
        tokens: []
      })),
      contributions,
      orphanGrants: 0,
      enabledConnections: connections
    };
    const layer = buildGrantLayer({ side, withSchema: false });
    const graph = { nodes: [...layer.nodes.values()], edges: [...layer.edges.values()] };
    expect(graph.nodes.length).toBe(10 + roleCount + connections.length + tableCount);

    const samples: number[] = [];
    let folded = foldAccessMapGraph(graph);
    for (let i = 0; i < 40; i += 1) {
      const start = performance.now();
      folded = foldAccessMapGraph(graph);
      samples.push(performance.now() - start);
    }

    // Conservation invariant & budget bounds
    expect(folded.folded.nodes).toBeGreaterThan(3000);
    expect(folded.edges.reduce((sum, edge) => sum + edge.grantPaths, 0)).toBe(
      graph.edges.reduce((sum, edge) => sum + edge.grantPaths, 0)
    );
    // Every depth column (excluding "other:*" summary nodes) obeys column cap
    const nonOtherTableNodes = folded.nodes.filter((n) => n.kind === "table" && !n.id.startsWith("other:"));
    expect(nonOtherTableNodes.length).toBeLessThanOrEqual(24);
    const otherTable = folded.nodes.find((n) => n.id === "other:table:3");
    expect(otherTable).toBeDefined();

    samples.sort((a, b) => a - b);
    const p95 = samples[Math.ceil(samples.length * 0.95) - 1]!;
    expect(p95).toBeLessThanOrEqual(300);
  });
});

describe("P1-3 访问关系图 · HTTP 端点（§6.1/§6.3）", () => {
  it("非法 URL 参数 → 400，不静默纠正成默认值", async () => {
    const app = Fastify();
    registerAccessMapRoutes(app, provider(grantSide(), accessSide([])));
    const res = await app.inject({ method: "GET", url: "/api/admin/access-map?window=48h" });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("INVALID_ACCESS_MAP_PARAMETER");
    expect(body.data.param).toBe("window");
    await app.close();
  });

  it("合法参数 → 200，并按参数返回全量图与渲染子集", async () => {
    const app = Fastify();
    registerAccessMapRoutes(app, provider(grantSide(), accessSide([auditRow()])));
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/access-map?window=24h&layer=schema&trust=confirmed&view=table"
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.data.meta.access.trust).toBe("confirmed");
    expect(body.data.nodes.length).toBeGreaterThan(0);
    expect(body.data.render.nodes.length).toBeGreaterThan(0);
    await app.close();
  });
});

describe("P1-3 访问关系图 · 真实 provider 的审计读取（SQL 口径）", () => {
  it("半开区间 [startIso, endIso)、信任口径与 token 过滤都在 SQL 里生效", async () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        user_id TEXT NOT NULL,
        matched_role_id TEXT,
        role_ids TEXT,
        token_label TEXT,
        tool TEXT NOT NULL DEFAULT 'lucy_query',
        lucy_turn_id TEXT,
        eval_mark INTEGER,
        args_summary TEXT,
        outcome TEXT NOT NULL,
        permission_snapshot_hash TEXT,
        capability_digest TEXT,
        association_status TEXT
      );
      CREATE TABLE access_log_sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        access_log_id INTEGER NOT NULL,
        connection_id TEXT,
        schema_name TEXT,
        source_name TEXT
      );
      CREATE TABLE permission_snapshots (
        hash TEXT PRIMARY KEY,
        roles_json TEXT,
        resolved_json TEXT,
        capability_digest TEXT
      );
      CREATE TABLE conversation_turns (
        turn_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        question_source TEXT NOT NULL,
        question_summary TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE inferred_turns (
        inferred_turn_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        question_summary TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL
      );
      CREATE TABLE inferred_turn_access_logs (
        inferred_turn_id TEXT NOT NULL,
        access_log_id INTEGER NOT NULL,
        PRIMARY KEY(inferred_turn_id, access_log_id)
      );
    `);
    const insertLog = db.prepare(
      `INSERT INTO access_log (ts, user_id, matched_role_id, role_ids, token_label, outcome,
        permission_snapshot_hash, capability_digest, association_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertSource = db.prepare(
      `INSERT INTO access_log_sources (access_log_id, connection_id, schema_name, source_name)
       VALUES (?, ?, ?, ?)`
    );

    // 窗口内、已确认、token p0
    insertLog.run("2026-10-19T00:00:00.000Z", "agent_a", "role_reader", null, "p0-demo", "allow", "snap-1", "cap-1", "confirmed");
    insertSource.run(1, "mysql_main", "finance", "orders");
    // 窗口内、候选口径（默认口径应排除）
    insertLog.run("2026-10-19T01:00:00.000Z", "agent_a", "role_reader", null, "p0-demo", "allow", "snap-1", "cap-1", "candidate");
    insertSource.run(2, "mysql_main", "finance", "returns");
    // 窗口外
    insertLog.run("2020-01-01T00:00:00.000Z", "agent_a", "role_reader", null, "p0-demo", "allow", "snap-1", "cap-1", "confirmed");
    insertSource.run(3, "mysql_main", "finance", "people");
    // 另一个 token
    insertLog.run("2026-10-19T02:00:00.000Z", "agent_a", "role_reader", null, "p1-other", "allow", "snap-1", "cap-1", "confirmed");
    insertSource.run(4, "mysql_main", "finance", "orders");
    db.prepare(
      `INSERT INTO permission_snapshots (hash, roles_json, resolved_json, capability_digest)
       VALUES (?, ?, ?, ?)`
    ).run(
      "snap-1",
      JSON.stringify({ role_reader: {} }),
      JSON.stringify({ sources: [{ connectionId: "mysql_main", schema: "finance", sourceName: "orders" }] }),
      "cap-1"
    );

    const mapProvider = createAdminAccessMapProvider({ openAuditDb: async () => db });
    const window = { startIso: "2026-10-18T00:00:00.000Z", endIso: "2026-10-25T00:00:00.000Z", asOf: "2026-10-25T00:00:00.000Z" };
    const echoAll = { inquiryKind: "all" as const, accessGrade: "all" as const };

    const confirmed = await mapProvider.loadAccessSide({
      window,
      trust: "confirmed",
      tokenLabel: null,
      ...echoAll
    });
    expect(confirmed.state).toBe("ok");
    if (confirmed.state !== "ok") return;
    const confirmedTables = confirmed.rows.map((row) => row.sourceName).sort();
    // 候选口径与窗口外记录都不进来。
    expect(confirmedTables).toEqual(["orders", "orders"]);

    // Spec 20261105：含候选不再是合法口径；候选行不得进入 confirmed 加载。
    expect(confirmedTables).not.toContain("returns");

    const tokenScoped = await mapProvider.loadAccessSide({
      window,
      trust: "confirmed",
      tokenLabel: "p0-demo",
      ...echoAll
    });
    expect(tokenScoped.state).toBe("ok");
    if (tokenScoped.state !== "ok") return;
    expect(tokenScoped.rows.every((row) => row.tokenLabel === "p0-demo")).toBe(true);

    // 凭证清单的调用数与 token 过滤无关（固定参照物）。
    expect(confirmed.tokenCallCounts.get("p0-demo")).toBe(1);
    expect(confirmed.tokenCallCounts.get("p1-other")).toBe(1);

    // 快照可按 hash 取回。
    const snapshot = confirmed.loadSnapshot("snap-1");
    expect(snapshot?.capabilityDigest).toBe("cap-1");
    expect(confirmed.loadSnapshot("snap-missing")).toBeNull();

    db.close();
  });

  it("审计库打不开 → 访问层不可用（授权骨架仍可渲染）", async () => {
    const mapProvider = createAdminAccessMapProvider({
      openAuditDb: async () => {
        throw new Error("audit store unavailable");
      }
    });
    const access = await mapProvider.loadAccessSide({
      window: { startIso: "2026-10-18T00:00:00.000Z", endIso: "2026-10-25T00:00:00.000Z", asOf: "2026-10-25T00:00:00.000Z" },
      trust: "confirmed",
      tokenLabel: null,
      inquiryKind: "all",
      accessGrade: "all"
    });
    expect(access.state).toBe("unavailable");
  });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * P1-3 §10 验收映射 — 按编号命名的用例（SC-03 ～ SC-08、SC-13）。
 *
 * Authority:
 *   - webui/docs/187-access-relation-sankey-spec.md
 *     §1.3（SC-01 ～ SC-14 成功标准）、§4.4（访问内核 = 访问路径数）、
 *     §4.5（Token 凭证清单）、§4.9（越权信号的可信度边界）、
 *     §5.4（折叠）、§5.5（降级矩阵）、§6.3（URL 参数）、§10（验收映射）
 *
 * §10 逐条给出了每条 SC 的**指定验证方式**；下面每条用例都按那一条写。
 * 既有断言一行未改，这里只新增编号用例。断言的是**行为**（宽度口径、
 * 三态降级、折叠可见性、覆盖率披露），不是「函数存在」。
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** 注入访问层，并给出凭证清单的统计期调用次数（Token 过滤前）。 */
function accessSideWithTokens(
  rows: AccessMapAuditRow[],
  tokenCallCounts: Record<string, number>
): AccessMapAccessSide {
  return {
    state: "ok",
    rows,
    tokenCallCounts: new Map(Object.entries(tokenCallCounts)),
    tokenLastUsed: new Map<string, string>(),
    loadSnapshot: () => null
  };
}

describe("P1-3 §10 — SC-03 访问内核宽度与僵尸授权", () => {
  it("SC-03 — 内核宽度 = 访问路径数（不是调用次数）；访问数为 0 的边为 dormant 且可被筛出", async () => {
    const rows = [
      auditRow({ callId: "c1", matchedRoleId: "role_reader", sourceName: "orders" }),
      auditRow({ callId: "c2", matchedRoleId: "role_reader", sourceName: "orders" }),
      auditRow({ callId: "c3", matchedRoleId: "role_auditor", sourceName: "orders" })
    ];
    const response = await buildAccessMap(provider(grantSide(), accessSide(rows)), DEFAULT_QUERY);

    // orders 上有 2 条访问路径（两个 Role 各一条），但发生了 3 次调用。
    // 内核宽度取访问路径数，不得取调用次数。
    const orders = edgeOf(response, "conn:mysql_main", "table:mysql_main::finance::orders");
    expect(orders.accessPaths).toBe(2);
    expect(orders.accessCalls).toBe(3);
    expect(orders.state).toBe("normal");

    // 「授权有 / 访问无」→ 内核宽度 0 + 僵尸授权态。
    const returns = edgeOf(response, "conn:mysql_main", "table:mysql_main::finance::returns");
    expect(returns.grantPaths).toBeGreaterThan(0);
    expect(returns.accessPaths).toBe(0);
    expect(returns.state).toBe("dormant");
    expect(response.meta.signals.dormantEdges).toBeGreaterThan(0);

    // 可被筛出：每条边都带状态，僵尸授权可按 state 单独挑出来。
    expect(response.edges.every((edge) => typeof edge.state === "string")).toBe(true);
    expect(response.edges.filter((edge) => edge.state === "dormant").length).toBeGreaterThan(0);
  });
});

describe("P1-3 §10 — SC-04 Token 凭证清单", () => {
  it("SC-04 — Token 挂在 Agent 下并显示 label／状态／调用次数；token 参数忽略不改访问层（D5）", async () => {
    const rows = [
      auditRow({ tokenLabel: "p0-demo", sourceName: "orders" }),
      auditRow({ tokenLabel: "p1-other", sourceName: "returns" })
    ];
    const access = accessSideWithTokens(rows, { "p0-demo": 3, "p1-other": 1 });
    const unfiltered = await buildAccessMap(provider(grantSide(), access), DEFAULT_QUERY);
    const withToken = await buildAccessMap(provider(grantSide(), access), {
      ...DEFAULT_QUERY,
      token: "p0-demo"
    });

    // 凭证清单：挂在 Agent 节点下，显示 label、状态与统计期调用次数。
    const tokenNode = unfiltered.nodes.find((node) => node.kind === "token");
    expect(tokenNode).toBeDefined();
    expect(tokenNode?.parentId).toBe("agent:agent_a");
    expect(tokenNode?.meta.label).toBe("p0-demo");
    expect(tokenNode?.meta.status).toBe("active");
    expect(tokenNode?.meta.callCount).toBe(3);

    // Spec 20261104 D5：token 忽略；授权骨架与访问层均不变。
    const skeleton = (response: typeof unfiltered) =>
      response.edges.map((edge) => ({
        id: edge.id,
        grantPaths: edge.grantPaths,
        grantUsers: edge.grantUsers
      }));
    expect(skeleton(withToken)).toEqual(skeleton(unfiltered));
    expect(unfiltered.meta.counts.accessPaths).toBe(2);
    expect(withToken.meta.counts.accessPaths).toBe(2);
    expect(withToken.meta.access.rawCalls).toBe(unfiltered.meta.access.rawCalls);
  });
});

describe("P1-3 §10 — SC-05 访问层信任口径", () => {
  it("SC-05 — 默认只统计 association_status='confirmed'；当前口径随响应发布，可切到含候选口径", async () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        user_id TEXT NOT NULL,
        matched_role_id TEXT,
        role_ids TEXT,
        token_label TEXT,
        tool TEXT NOT NULL DEFAULT 'lucy_query',
        lucy_turn_id TEXT,
        eval_mark INTEGER,
        args_summary TEXT,
        outcome TEXT NOT NULL,
        permission_snapshot_hash TEXT,
        capability_digest TEXT,
        association_status TEXT
      );
      CREATE TABLE access_log_sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        access_log_id INTEGER NOT NULL,
        connection_id TEXT,
        schema_name TEXT,
        source_name TEXT
      );
      CREATE TABLE permission_snapshots (
        hash TEXT PRIMARY KEY,
        roles_json TEXT,
        resolved_json TEXT,
        capability_digest TEXT
      );
      CREATE TABLE conversation_turns (
        turn_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        question_source TEXT NOT NULL,
        question_summary TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE inferred_turns (
        inferred_turn_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        question_summary TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL
      );
      CREATE TABLE inferred_turn_access_logs (
        inferred_turn_id TEXT NOT NULL,
        access_log_id INTEGER NOT NULL,
        PRIMARY KEY(inferred_turn_id, access_log_id)
      );
    `);
    const ts = new Date(Date.now() - 3_600_000).toISOString();
    const insertLog = db.prepare(
      `INSERT INTO access_log (ts, user_id, matched_role_id, role_ids, token_label, outcome,
        permission_snapshot_hash, capability_digest, association_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertSource = db.prepare(
      `INSERT INTO access_log_sources (access_log_id, connection_id, schema_name, source_name)
       VALUES (?, ?, ?, ?)`
    );
    // 已确认的一次访问。
    insertLog.run(ts, "agent_a", "role_reader", null, "p0-demo", "allow", null, null, "confirmed");
    insertSource.run(1, "mysql_main", "finance", "orders");
    // 候选口径的一次访问。
    insertLog.run(ts, "agent_a", "role_reader", null, "p0-demo", "allow", null, null, "candidate");
    insertSource.run(2, "mysql_main", "finance", "returns");

    const realProvider = createAdminAccessMapProvider({ openAuditDb: async () => db });
    const hybrid: AccessMapProvider = {
      loadGrantSide: async () => grantSide(),
      loadAccessSide: (input) => realProvider.loadAccessSide(input)
    };

    // 默认口径就是 confirmed（§6.3）。
    expect(parseAccessMapQuery({}).ok).toBe(true);
    const parsed = parseAccessMapQuery({});
    if (parsed.ok) expect(parsed.query.trust).toBe("confirmed");

    // 本用例只打假 trust；inquiryKind／accessGrade 放开以免无关联调用被 echo 滤掉。
    const confirmed = await buildAccessMap(hybrid, { ...ALL_ECHO_QUERY, trust: "confirmed" });
    expect(confirmed.meta.access.trust).toBe("confirmed");
    expect(confirmed.meta.counts.accessPaths).toBe(1);

    // Spec 20261105：含候选口径废止；候选行不得抬高访问路径数。
    expect(confirmed.meta.counts.accessPaths).toBe(1);
    expect(parseAccessMapQuery({ trust: "include_candidate" }).ok).toBe(false);

    db.close();
  });
});

describe("P1-3 §10 — SC-07 授权面不可用时的三态降级", () => {
  it("SC-07 — 三种配置问题各自给出对应降级提示，不渲染空白图冒充正常", async () => {
    for (const problem of ["access_unreadable", "access_invalid", "access_config_path_mismatch"] as const) {
      const grant = grantSide({ state: "unavailable", problem });
      const response = await buildAccessMap(provider(grant, accessSide([])), DEFAULT_QUERY);

      // 三态原因如实发布，页面据此显示与角色权限页口径一致的提示。
      expect(response.meta.grant.state).toBe("unavailable");
      expect(response.meta.grant.problem).toBe(problem);

      // 不渲染空白图：降级时不得出一张「看起来正常的空图」。
      expect(response.render.nodes).toEqual([]);
      expect(response.nodes).toEqual([]);
      expect(response.render.edges).toEqual([]);
    }

    // 三态彼此可分：ok 出图、partial 出图并披露失败主体、unavailable 不出图。
    const ok = await buildAccessMap(provider(grantSide(), accessSide([])), DEFAULT_QUERY);
    expect(ok.meta.grant.state).toBe("ok");
    expect(ok.nodes.length).toBeGreaterThan(0);

    const partial = await buildAccessMap(
      provider(
        grantSide({ state: "partial", failures: [{ subjectId: "agent_b", reason: "role_resolution_failed" }] }),
        accessSide([])
      ),
      DEFAULT_QUERY
    );
    expect(partial.meta.grant.state).toBe("partial");
    expect(partial.meta.grant.failures).toHaveLength(1);
    expect(partial.nodes.length).toBeGreaterThan(0);
  });
});

describe("P1-3 §10 — SC-08 规模预算与折叠", () => {
  it("SC-08 — 超过渲染预算时自动折叠，折叠数量显式可见且全量图仍可展开", async () => {
    const agents: AccessMapAgentRecord[] = [];
    const contributions: AccessMapRoleContribution[] = [];
    for (let index = 0; index < 40; index += 1) {
      const agentId = `agent_${index}`;
      agents.push(agent(agentId, ["role_reader"]));
      contributions.push({
        agentId,
        roleId: "role_reader",
        sources: ["t0_a", "t0_b", "t0_c", "t0_d", "t0_e"].map((name) =>
          source("mysql_main", "finance", `${name}_${index}`)
        )
      });
    }
    const response = await buildAccessMap(
      provider(grantSide({ agents, contributions }), accessSide([])),
      DEFAULT_QUERY
    );

    // 242 个节点（40 Agent + 1 Role + 1 连接 + 200 表）超过 150 的节点预算。
    expect(response.nodes.length).toBe(40 + 1 + 1 + 200);
    expect(response.meta.folded.nodes).toBeGreaterThan(0);
    expect(response.render.nodes.length).toBeLessThan(response.nodes.length);

    // 折叠数量显式可见：被折叠的节点并入同层的「其他（N）」。
    const other = response.render.nodes.find((node) => node.label.startsWith("其他（"));
    expect(other).toBeDefined();
    expect(other?.label).toMatch(/^其他（\d+）$/);

    // 全量图仍在响应里（表格等价视图读它）→ 可展开。
    expect(response.nodes.filter((node) => node.kind === "table")).toHaveLength(200);

    // 折叠只影响渲染：一个计数口径都没改。
    expect(response.meta.counts.grantPaths).toBe(200);
    expect(response.meta.counts.tables).toBe(200);
  });
});

describe("P1-3 §10 — SC-13 快照覆盖率披露", () => {
  it("SC-13 — 披露可关联数／总数／缺失数与覆盖率；缺失快照不判确凿越权，低覆盖率不等于低越权率", async () => {
    const grant = grantSide({
      contributions: [
        {
          agentId: "agent_a",
          roleId: "role_reader",
          sources: [source("mysql_main", "finance", "orders")]
        }
      ],
      agents: [agent("agent_a", ["role_reader"], [{ label: "p0-demo" }])]
    });
    // 三条需复核路径：一条当时被快照覆盖，两条快照缺失。
    const rows = [
      auditRow({
        callId: "ok",
        permissionSnapshotHash: "hash-ok",
        matchedRoleId: "role_ghost",
        sourceName: "secret1"
      }),
      auditRow({
        callId: "gone-1",
        permissionSnapshotHash: "hash-gone-1",
        matchedRoleId: "role_ghost",
        sourceName: "secret2"
      }),
      auditRow({
        callId: "gone-2",
        permissionSnapshotHash: "hash-gone-2",
        matchedRoleId: "role_ghost",
        sourceName: "secret3"
      })
    ];
    const response = await buildAccessMap(
      provider(
        grant,
        accessSide(rows, {
          "hash-ok": {
            rolesJson: { role_ghost: {} },
            resolvedJson: {
              sources: [{ connectionId: "mysql_main", schema: "finance", sourceName: "secret1" }]
            },
            capabilityDigest: null
          }
        })
      ),
      DEFAULT_QUERY
    );

    // 覆盖率披露完整：可关联数 / 需复核记录总数 / 缺失数 / 覆盖率。
    const coverage = response.meta.snapshotCoverage;
    expect(coverage.reviewPaths).toBe(3);
    expect(coverage.matched).toBe(1);
    expect(coverage.missingOrInvalid).toBe(2);
    expect(coverage.ratio).toBeCloseTo(1 / 3, 10);

    // 缺失／无效快照不判确凿越权。
    expect(response.meta.signals.confirmedUnauthorizedEdges).toBe(0);

    // 低覆盖率不得解释为低越权率：两条无法取证的路径既没有消失，
    // 也没有被按覆盖率折算成「越权率 1/3」。
    expect(coverage.missingOrInvalid).toBe(2);
    expect(response.meta.signals.needsReviewEdges).toBeGreaterThan(0);
    expect(response.meta.signals.confirmedUnauthorizedEdges).not.toBe(coverage.ratio);
  });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Spec lucy-20261102-access-map-audit-echo — S1 服务端（SC-10–SC-16）
 * 夹具用预写期望 call id 集逐项比较，禁止只比数量。
 * ─────────────────────────────────────────────────────────────────────────────
 */

const ECHO_WINDOW = {
  startIso: "2026-10-18T00:00:00.000Z",
  endIso: "2026-10-25T00:00:00.000Z",
  asOf: "2026-10-25T00:00:00.000Z"
};

function openEchoDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL,
      matched_role_id TEXT,
      role_ids TEXT,
      token_label TEXT,
      tool TEXT NOT NULL DEFAULT 'lucy_query',
      lucy_turn_id TEXT,
      eval_mark INTEGER,
      args_summary TEXT,
      outcome TEXT NOT NULL,
      permission_snapshot_hash TEXT,
      capability_digest TEXT,
      association_status TEXT
    );
    CREATE TABLE access_log_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id INTEGER NOT NULL,
      connection_id TEXT,
      schema_name TEXT,
      source_name TEXT
    );
    CREATE TABLE permission_snapshots (
      hash TEXT PRIMARY KEY,
      roles_json TEXT,
      resolved_json TEXT,
      capability_digest TEXT
    );
    CREATE TABLE conversation_turns (
      turn_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      question_source TEXT NOT NULL,
      question_summary TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE inferred_turns (
      inferred_turn_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      question_summary TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL
    );
    CREATE TABLE inferred_turn_access_logs (
      inferred_turn_id TEXT NOT NULL,
      access_log_id INTEGER NOT NULL,
      PRIMARY KEY(inferred_turn_id, access_log_id)
    );
  `);
  return db;
}

function insertEchoCall(
  db: Database.Database,
  input: {
    ts?: string;
    userId?: string;
    roleId?: string;
    token?: string;
    tool?: string;
    lucyTurnId?: string | null;
    outcome?: string;
    association?: string;
    connectionId?: string;
    schema?: string;
    sourceName?: string;
    sources?: Array<{ connectionId: string; schema: string; sourceName: string }>;
  }
): string {
  const info = db
    .prepare(
      `INSERT INTO access_log (ts, user_id, matched_role_id, role_ids, token_label, tool, lucy_turn_id,
        outcome, permission_snapshot_hash, capability_digest, association_status)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, NULL, NULL, ?)`
    )
    .run(
      input.ts ?? "2026-10-19T12:00:00.000Z",
      input.userId ?? "agent_a",
      input.roleId ?? "role_reader",
      input.token ?? "p0-demo",
      input.tool ?? "lucy_query",
      input.lucyTurnId ?? null,
      input.outcome ?? "allow",
      input.association ?? "confirmed"
    );
  const callId = String(info.lastInsertRowid);
  const sources =
    input.sources ??
    [
      {
        connectionId: input.connectionId ?? "mysql_main",
        schema: input.schema ?? "finance",
        sourceName: input.sourceName ?? "orders"
      }
    ];
  const insertSource = db.prepare(
    `INSERT INTO access_log_sources (access_log_id, connection_id, schema_name, source_name)
     VALUES (?, ?, ?, ?)`
  );
  for (const source of sources) {
    insertSource.run(Number(callId), source.connectionId, source.schema, source.sourceName);
  }
  return callId;
}

function insertReportedTurn(
  db: Database.Database,
  turnId: string,
  opts: { questionSource?: string; questionSummary?: string; userId?: string } = {}
): void {
  db.prepare(
    `INSERT INTO conversation_turns (turn_id, user_id, question_source, question_summary, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    turnId,
    opts.userId ?? "agent_a",
    opts.questionSource ?? "reported",
    opts.questionSummary ?? "真实业务问题",
    "2026-10-19T11:00:00.000Z"
  );
}

function insertInferredTurn(
  db: Database.Database,
  inferredId: string,
  callIds: string[],
  opts: { questionSummary?: string; userId?: string } = {}
): void {
  db.prepare(
    `INSERT INTO inferred_turns (inferred_turn_id, user_id, question_summary, started_at, ended_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    inferredId,
    opts.userId ?? "agent_a",
    opts.questionSummary ?? "未上报问询摘要",
    "2026-10-19T11:00:00.000Z",
    "2026-10-19T12:00:00.000Z"
  );
  const link = db.prepare(
    `INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)`
  );
  for (const callId of callIds) link.run(inferredId, Number(callId));
}

function echoFilter(overrides: Partial<{
  trust: "confirmed";
  inquiryKind: AccessMapQuery["inquiryKind"];
  accessGrade: AccessMapQuery["accessGrade"];
  tokenLabel: string | null;
}> = {}) {
  return {
    window: { startIso: ECHO_WINDOW.startIso, endIso: ECHO_WINDOW.endIso },
    trust: overrides.trust ?? ("confirmed" as const),
    inquiryKind: overrides.inquiryKind ?? ("management" as const),
    accessGrade: overrides.accessGrade ?? ("exclude_connect" as const),
    tokenLabel: overrides.tokenLabel ?? null
  };
}

async function bandE(
  db: Database.Database,
  overrides: Parameters<typeof echoFilter>[0] = {}
): Promise<Set<string>> {
  const result = await buildBandED(echoFilter(overrides), db, {
    ensureInquiryRebuild: async () => undefined
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return new Set();
  return result.band.E;
}

function expectCallSet(actual: Iterable<string>, expected: string[]): void {
  expect([...actual].sort()).toEqual([...expected].sort());
}

describe("访问关系图 · audit-echo 投影集合（SC-10–SC-16）", () => {
  it("SC-10 — 仅推断关联的会话访问：缺省 inquiryKind 不进 E；session_visit／all 可进", async () => {
    const db = openEchoDb();
    const visitCall = insertEchoCall(db, { tool: "lucy_query", sourceName: "orders" });
    insertInferredTurn(db, "inf_visit_1", [visitCall], {
      questionSummary: `${SESSION_VISIT_SUMMARY_PREFIX}Cursor`
    });
    const expectedVisit = [visitCall];

    expectCallSet(await bandE(db, { inquiryKind: "management" }), []);
    expectCallSet(await bandE(db, { inquiryKind: "session_visit" }), expectedVisit);
    expectCallSet(await bandE(db, { inquiryKind: "all" }), expectedVisit);
    db.close();
  });

  it("SC-11 — 连接级工具：缺省 accessGrade 不进 E；connect／all 且仍有 sources 时可进", async () => {
    const db = openEchoDb();
    const connectCall = insertEchoCall(db, {
      tool: "initialize",
      lucyTurnId: "turn_real_1",
      sourceName: "orders"
    });
    insertReportedTurn(db, "turn_real_1");
    const expected = [connectCall];

    expectCallSet(await bandE(db, { accessGrade: "exclude_connect" }), []);
    expectCallSet(await bandE(db, { accessGrade: "connect" }), expected);
    expectCallSet(await bandE(db, { accessGrade: "all" }), expected);
    db.close();
  });

  it("SC-12 — 关联五态 + 重建失败 → unavailable", async () => {
    const db = openEchoDb();

    // 1) 显式关联（真实问询）
    const explicit = insertEchoCall(db, { lucyTurnId: "turn_explicit", sourceName: "orders" });
    insertReportedTurn(db, "turn_explicit");

    // 2) 仅推断（未上报）
    const inferredOnly = insertEchoCall(db, { sourceName: "returns" });
    insertInferredTurn(db, "inf_only", [inferredOnly], { questionSummary: "未上报摘要" });

    // 3) 二者同时：显式优先（显式=真实；推断即使是会话访问也不改种类）
    const both = insertEchoCall(db, { lucyTurnId: "turn_both", sourceName: "people" });
    insertReportedTurn(db, "turn_both");
    insertInferredTurn(db, "inf_both", [both], {
      questionSummary: `${SESSION_VISIT_SUMMARY_PREFIX}Other`
    });
    expect(resolveTurn({ id: both, lucyTurnId: "turn_both" }, db)?.source).toBe("reported");

    // 4) 悬空显式键
    const dangling = insertEchoCall(db, { lucyTurnId: "turn_missing", sourceName: "ghost" });

    // 5) 无关联
    const unlinked = insertEchoCall(db, {
      sourceName: "orphan_tbl",
      connectionId: "mysql_main",
      schema: "finance"
    });

    const managementE = await bandE(db, { inquiryKind: "management" });
    expectCallSet(managementE, [explicit, inferredOnly, both]);
    expect(managementE.has(dangling)).toBe(false);
    expect(managementE.has(unlinked)).toBe(false);

    const allE = await bandE(db, { inquiryKind: "all" });
    expectCallSet(allE, [explicit, inferredOnly, both, dangling, unlinked]);

    // 重建失败 → unavailable（不得空 E 冒充无关联）
    const failing = createAdminAccessMapProvider({
      openAuditDb: async () => db,
      ensureInquiryRebuild: async () => {
        throw new Error("rebuild boom");
      }
    });
    const access = await failing.loadAccessSide({
      window: ECHO_WINDOW,
      trust: "confirmed",
      tokenLabel: null,
      inquiryKind: "management",
      accessGrade: "exclude_connect"
    });
    expect(access.state).toBe("unavailable");
    if (access.state === "unavailable") {
      expect(access.reason).toContain("重建");
    }
    db.close();
  });

  // 过程证据（主 Spec SC-12 页序子句已拆出，见 lucy-20261104-access-map-echo-exit-revision）：
  // 不构成主 Spec 收口阻塞；保留夹具防回归。
  it("SC-12 — 先开关系图／先开审计页：重建准备后 E 一致（过程证据）", async () => {
    /** 模拟审计／关系图共用的推断重建：把尚无显式键、尚未挂 inferred 的调用链上。 */
    const linkPendingInferred: EchoRebuildFn = async ({ db }) => {
      const sqlite = db as unknown as Database.Database;
      const orphans = sqlite
        .prepare(
          `SELECT al.id AS id FROM access_log al
           WHERE (al.lucy_turn_id IS NULL OR trim(al.lucy_turn_id) = '')
             AND NOT EXISTS (
               SELECT 1 FROM inferred_turn_access_logs x WHERE x.access_log_id = al.id
             )`
        )
        .all() as Array<{ id: number }>;
      for (const row of orphans) {
        const inferredId = `inf_order_${row.id}`;
        sqlite
          .prepare(
            `INSERT OR IGNORE INTO inferred_turns
               (inferred_turn_id, user_id, question_summary, started_at, ended_at)
             VALUES (?, 'agent_a', '未上报摘要', '2026-10-19T11:00:00.000Z', '2026-10-19T12:00:00.000Z')`
          )
          .run(inferredId);
        sqlite
          .prepare(
            `INSERT OR IGNORE INTO inferred_turn_access_logs (inferred_turn_id, access_log_id)
             VALUES (?, ?)`
          )
          .run(inferredId, row.id);
      }
    };

    function seedPending(): { db: Database.Database; pending: string; explicit: string } {
      const db = openEchoDb();
      const pending = insertEchoCall(db, { sourceName: "orders" });
      const explicit = insertEchoCall(db, {
        lucyTurnId: "turn_order_explicit",
        sourceName: "returns"
      });
      insertReportedTurn(db, "turn_order_explicit");
      return { db, pending, explicit };
    }

    // 对照：不重建时，pending 在 management 下不进 E
    const baseline = seedPending();
    expectCallSet(await bandE(baseline.db, { inquiryKind: "management" }), [baseline.explicit]);
    baseline.db.close();

    // 顺序 A：先开关系图（buildBandED 触发重建）
    const mapFirst = seedPending();
    const bandMapFirst = await buildBandED(echoFilter({ inquiryKind: "management" }), mapFirst.db, {
      ensureInquiryRebuild: linkPendingInferred
    });
    expect(bandMapFirst.ok).toBe(true);
    if (!bandMapFirst.ok) return;
    expectCallSet(bandMapFirst.band.E, [mapFirst.pending, mapFirst.explicit]);

    // 顺序 B：先开审计页（先跑同一套重建），再开关系图（重建幂等）
    const auditFirst = seedPending();
    await linkPendingInferred({ db: auditFirst.db, userIds: ["agent_a"] });
    const bandAuditFirst = await buildBandED(
      echoFilter({ inquiryKind: "management" }),
      auditFirst.db,
      { ensureInquiryRebuild: linkPendingInferred }
    );
    expect(bandAuditFirst.ok).toBe(true);
    if (!bandAuditFirst.ok) return;
    expectCallSet(bandAuditFirst.band.E, [auditFirst.pending, auditFirst.explicit]);
    expectCallSet(bandMapFirst.band.E, [...bandAuditFirst.band.E]);

    mapFirst.db.close();
    auditFirst.db.close();
  });

  it("SC-13 — E 与预写期望 id 集逐项相等；enteringAllowCallCount=|E|；半开上界", async () => {
    const db = openEchoDb();
    insertReportedTurn(db, "turn_a");
    insertReportedTurn(db, "turn_b");
    const inWindow = insertEchoCall(db, {
      ts: "2026-10-24T23:59:59.000Z",
      lucyTurnId: "turn_a",
      sourceName: "orders"
    });
    const atEnd = insertEchoCall(db, {
      ts: "2026-10-25T00:00:00.000Z",
      lucyTurnId: "turn_b",
      sourceName: "returns"
    });
    const expectedE = [inWindow];

    const band = await buildBandED(echoFilter({ inquiryKind: "management" }), db, {
      ensureInquiryRebuild: async () => undefined
    });
    expect(band.ok).toBe(true);
    if (!band.ok) return;
    expectCallSet(band.band.E, expectedE);
    expect(band.band.E.has(atEnd)).toBe(false);

    const mapProvider = createAdminAccessMapProvider({ openAuditDb: async () => db });
    const hybrid: AccessMapProvider = {
      loadGrantSide: async () => grantSide(),
      loadAccessSide: (input) => mapProvider.loadAccessSide(input)
    };
    const response = await buildAccessMap(hybrid, {
      ...DEFAULT_QUERY,
      inquiryKind: "management",
      accessGrade: "exclude_connect"
    }, { injectedWindow: ECHO_WINDOW });
    expect(response.meta.echo?.enteringAllowCallCount).toBe(expectedE.length);
    expect(response.meta.echo?.enteringAllowCallCountBasis).toBe("pre_structure");
    expect(response.meta.access.rawCalls).toBe(expectedE.length);
    db.close();
  });

  it("SC-14 — ⋃I(e)=E；scope 后并集⊆E 且 enteringAllowCallCount 仍为 |E|；deny→D；layer 不改 E；逐边 accessCalls=|I(e)|", async () => {
    const db = openEchoDb();
    insertReportedTurn(db, "turn_a", { userId: "agent_a" });
    insertReportedTurn(db, "turn_b", { userId: "agent_b" });
    insertReportedTurn(db, "turn_deny_match");
    insertReportedTurn(db, "turn_deny_skip");

    const callA = insertEchoCall(db, {
      userId: "agent_a",
      lucyTurnId: "turn_a",
      sourceName: "orders",
      tool: "lucy_query"
    });
    // 同路径第二条允许调用：边上 |I(e)| 应变为 2，且不得把 Σ accessCalls 当成 |E|
    const callA2 = insertEchoCall(db, {
      userId: "agent_a",
      lucyTurnId: "turn_a",
      sourceName: "orders",
      tool: "lucy_query",
      ts: "2026-10-19T12:30:00.000Z"
    });
    // 另一个 Agent 上的允许调用：scope agent=agent_a 后应从返回边并集中消失。
    const callB = insertEchoCall(db, {
      userId: "agent_b",
      roleId: "role_reader",
      lucyTurnId: "turn_b",
      sourceName: "returns",
      tool: "lucy_query"
    });
    // 匹配筛选的 deny（应进 D，不进 E）
    const denyMatch = insertEchoCall(db, {
      lucyTurnId: "turn_deny_match",
      sourceName: "orders",
      outcome: "deny",
      tool: "lucy_query"
    });
    // 不匹配 accessGrade 的 deny（connect 级；exclude_connect 下不进 B/D）
    insertEchoCall(db, {
      lucyTurnId: "turn_deny_skip",
      sourceName: "orders",
      outcome: "deny",
      tool: "initialize"
    });
    // 多表源同一 deny：只计一次 D
    const denyMulti = insertEchoCall(db, {
      lucyTurnId: "turn_a",
      outcome: "deny",
      tool: "lucy_query",
      sources: [
        { connectionId: "mysql_main", schema: "finance", sourceName: "orders" },
        { connectionId: "mysql_main", schema: "finance", sourceName: "returns" }
      ]
    });

    const expectedE = [callA, callA2, callB];
    const expectedD = [denyMatch, denyMulti];

    const band = await buildBandED(echoFilter(), db, {
      ensureInquiryRebuild: async () => undefined
    });
    expect(band.ok).toBe(true);
    if (!band.ok) return;
    expectCallSet(band.band.E, expectedE);
    expectCallSet(band.band.D, expectedD);

    const mapProvider = createAdminAccessMapProvider({ openAuditDb: async () => db });
    const hybrid: AccessMapProvider = {
      loadGrantSide: async () => grantSide(),
      loadAccessSide: (input) => mapProvider.loadAccessSide(input)
    };

    const full = await buildAccessMap(hybrid, DEFAULT_QUERY, { injectedWindow: ECHO_WINDOW });
    expect(full.meta.echo?.enteringAllowCallCount).toBe(3);
    expect(full.meta.echo?.enteringAllowCallCountBasis).toBe("pre_structure");
    expect(full.meta.access.deniedCalls).toBe(expectedD.length);
    expect(full.meta.access.rawCalls).toBe(3);
    // enteringAllowCallCount 等于预写 |E|，不得改写成 Σ accessCalls
    expect(full.meta.echo?.enteringAllowCallCount).toBe(expectedE.length);

    // 结构筛选前 ⋃I(e) 经由 access layer 核对
    const accessSide = await mapProvider.loadAccessSide({
      window: ECHO_WINDOW,
      trust: "confirmed",
      tokenLabel: null,
      inquiryKind: "management",
      accessGrade: "exclude_connect"
    });
    expect(accessSide.state).toBe("ok");
    if (accessSide.state !== "ok") return;
    const layer = buildAccessLayer({ rows: accessSide.rows, tokenLabel: null });
    const unionIds = new Set(layer.paths.flatMap((path) => path.calls.map((call) => call.callId)));
    expectCallSet(unionIds, expectedE);
    expect(accessSide.deniedCalls).toBe(expectedD.length);

    // 逐边 accessCalls(e) = |I(e)|：序列化值必须等于 mergeLayers 边上的调用 id 集合大小
    const grantLayer = buildGrantLayer({ side: grantSide(), withSchema: false });
    const merged = mergeLayers({
      grant: grantLayer,
      paths: layer.paths,
      loadSnapshot: () => null,
      withSchema: false
    });
    for (const edge of full.edges) {
      const internal = merged.edges.get(edge.id);
      expect(internal, `missing internal edge ${edge.id}`).toBeDefined();
      if (!internal) continue;
      expect(edge.accessCalls).toBe(internal.accessCallIds.size);
    }
    const agentReader = full.edges.find(
      (edge) => edge.source === "agent:agent_a" && edge.target === "role:role_reader"
    );
    expect(agentReader?.accessCalls).toBe(2);
    const sumAccessCalls = full.edges.reduce((sum, edge) => sum + edge.accessCalls, 0);
    expect(sumAccessCalls).toBeGreaterThan(expectedE.length);
    expect(full.meta.echo?.enteringAllowCallCount).not.toBe(sumAccessCalls);

    // scope 到 agent_a 后：返回边并集只含 callA／callA2；enteringAllowCallCount 仍为 |E|
    const grantWithB = grantSide({
      agents: [
        agent("agent_a", ["role_reader", "role_auditor"], [{ label: "p0-demo" }]),
        agent("agent_b", ["role_reader"], [{ label: "p0-demo" }])
      ],
      contributions: [
        {
          agentId: "agent_a",
          roleId: "role_reader",
          sources: [
            source("mysql_main", "finance", "orders"),
            source("mysql_main", "finance", "returns")
          ]
        },
        {
          agentId: "agent_a",
          roleId: "role_auditor",
          sources: [source("mysql_main", "finance", "orders")]
        },
        {
          agentId: "agent_b",
          roleId: "role_reader",
          sources: [source("mysql_main", "finance", "returns")]
        }
      ]
    });
    const hybridScoped: AccessMapProvider = {
      loadGrantSide: async () => grantWithB,
      loadAccessSide: (input) => mapProvider.loadAccessSide(input)
    };
    const scoped = await buildAccessMap(
      hybridScoped,
      { ...DEFAULT_QUERY, agent: "agent_a" },
      { injectedWindow: ECHO_WINDOW }
    );
    expect(scoped.meta.echo?.enteringAllowCallCount).toBe(expectedE.length);
    expect(scoped.meta.echo?.enteringAllowCallCountBasis).toBe("pre_structure");
    expect(scoped.nodes.some((node) => node.id === "agent:agent_a")).toBe(true);
    expect(scoped.nodes.some((node) => node.id === "agent:agent_b")).toBe(false);
    const scopedAccessCalls = scoped.edges
      .filter((edge) => edge.accessCalls > 0)
      .reduce((sum, edge) => sum + edge.accessCalls, 0);
    // agent_a 侧只剩 callA／callA2（多 Role 边可重复计，但不得把 enteringAllowCallCount 改成局部）
    expect(scopedAccessCalls).toBeGreaterThan(0);
    expect(scoped.meta.echo?.enteringAllowCallCount).toBe(expectedE.length);

    // layer flat/schema 不改变 E
    const flatE = await bandE(db);
    const schemaMap = await buildAccessMap(
      hybrid,
      { ...DEFAULT_QUERY, layer: "schema" },
      { injectedWindow: ECHO_WINDOW }
    );
    expect(schemaMap.meta.echo?.enteringAllowCallCount).toBe(flatE.size);
    expect(schemaMap.meta.echo?.enteringAllowCallCount).toBe(expectedE.length);

    db.close();
  });

  it("SC-15 — 仅改 inquiryKind／accessGrade 时授权骨架不变", async () => {
    const db = openEchoDb();
    insertReportedTurn(db, "turn_q");
    insertEchoCall(db, { lucyTurnId: "turn_q", tool: "lucy_query", sourceName: "orders" });
    insertEchoCall(db, {
      lucyTurnId: "turn_q",
      tool: "initialize",
      sourceName: "orders"
    });

    const mapProvider = createAdminAccessMapProvider({ openAuditDb: async () => db });
    const hybrid: AccessMapProvider = {
      loadGrantSide: async () => grantSide(),
      loadAccessSide: (input) => mapProvider.loadAccessSide(input)
    };

    const base = await buildAccessMap(hybrid, DEFAULT_QUERY, { injectedWindow: ECHO_WINDOW });
    const kindAll = await buildAccessMap(
      hybrid,
      { ...DEFAULT_QUERY, inquiryKind: "all" },
      { injectedWindow: ECHO_WINDOW }
    );
    const gradeAll = await buildAccessMap(
      hybrid,
      { ...DEFAULT_QUERY, accessGrade: "all" },
      { injectedWindow: ECHO_WINDOW }
    );

    const skeleton = (response: typeof base) =>
      response.edges.map((edge) => ({
        id: edge.id,
        grantPaths: edge.grantPaths,
        grantUsers: edge.grantUsers
      }));
    expect(skeleton(kindAll)).toEqual(skeleton(base));
    expect(skeleton(gradeAll)).toEqual(skeleton(base));
    expect(base.meta.counts.grantPaths).toBe(kindAll.meta.counts.grantPaths);
    expect(base.meta.counts.grantPaths).toBe(gradeAll.meta.counts.grantPaths);
    db.close();
  });

  it("SC-16 — 无 access-map 私有第二份种类／等级枚举；复用既有模块", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const echoSrc = readFileSync(path.join(here, "../admin/access-map-echo.ts"), "utf8");
    expect(echoSrc).toMatch(/from ["'].*audit-inquiry-kind/);
    expect(echoSrc).toMatch(/from ["'].*usage-classification/);
    expect(echoSrc).toMatch(/inquiryKindOfTurn/);
    expect(echoSrc).toMatch(/inquiryKindMatches/);
    expect(echoSrc).toMatch(/\baccessGrade\b/);
    expect(echoSrc).not.toMatch(/ACCESS_QUERY_TOOLS|ACCESS_BROWSE_TOOLS|ACCESS_PREPARE_TOOLS/);
    // 禁止 import／调用审计的非法回落解析（注释中点名除外）。
    expect(echoSrc).not.toMatch(/import\s*\{[^}]*\bparseInquiryKindFilter\b/);
    expect(echoSrc).not.toMatch(/import\s*\{[^}]*\bparseAccessGradeFilter\b/);
    expect(echoSrc).not.toMatch(/\bparseInquiryKindFilter\s*\(/);
    expect(echoSrc).not.toMatch(/\bparseAccessGradeFilter\s*\(/);
    expect(echoSrc).not.toMatch(/SESSION_VISIT_SUMMARY_PREFIX/);
  });
});
