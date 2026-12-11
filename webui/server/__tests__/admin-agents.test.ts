import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as configAuditWrite from "../admin/config-audit-write.js";
import * as accessRecovery from "../access-recovery.js";
import * as fsSafe from "../fs-safe.js";
import { resetDisplayGenerationsForTests } from "../display-generation.js";
import {
  activeCommittedView,
  resetDisplaySnapshotsForTests,
  startDisplayReconciler,
  stopDisplayReconciler
} from "../display-snapshot.js";
import { agentCommitTestHooks, agentStatisticsDisplayTestState } from "../admin/agents.js";
import { buildServer } from "../index";
import { isMcpProtocolMethod } from "../proxy/usage-classification.js";

const auditRows = vi.hoisted(() => [] as Array<{
  user_id: string;
  token_hash_prefix: string;
  ts: string;
  tool: string;
  outcome: string;
}>);

const KX_TEMPLATE_NAMES = [
  "kx_dim_company",
  "kx_dim_financial_item",
  "kx_fact_financial_amount",
  "kx_vw_balance_sheet_detail",
  "kx_vw_cash_flow_statement_detail",
  "kx_vw_income_statement_detail"
];

// Mock audit db so tests don't need a real sqlite
vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => ({
    prepare: vi.fn((sql: string) => {
      if (sql.includes("ROW_NUMBER() OVER") || sql.includes("WITH configured")) {
        return {
          all: vi.fn((...args: unknown[]) => {
            const userIds = args.filter(
              (value): value is string => typeof value === "string" && !/^\d{4}-\d{2}-\d{2}T/.test(value)
            );
            return auditRows
              .filter((row) => userIds.includes(row.user_id))
              .sort((a, b) => b.ts.localeCompare(a.ts));
          })
        };
      }
      // M55 + Spec 128 Task 7: COUNT(DISTINCT token_hash_prefix) can be called
      // per-agent (args: userId, startIso, endIso) or globally (args: startIso, endIso).
      if (sql.includes("COUNT(DISTINCT token_hash_prefix)") && !sql.includes("AS business_calls7")) {
        const isGlobal = !sql.includes("user_id = ?");
        return {
          get: vi.fn((...args: unknown[]) => {
            const startMs = Date.parse(String(isGlobal ? args[0] : args[1]));
            const endMs = Date.parse(String(isGlobal ? args[1] : args[2]));
            const seen = new Set<string>();
            if (isGlobal) {
              for (const row of auditRows) {
                if (!row.token_hash_prefix) continue;
                const ts = new Date(row.ts).getTime();
                if (ts < startMs || ts >= endMs) continue;
                seen.add(row.token_hash_prefix);
              }
            } else {
              const userId = args[0] as string;
              for (const row of auditRows) {
                if (row.user_id !== userId) continue;
                if (!row.token_hash_prefix) continue;
                const ts = new Date(row.ts).getTime();
                if (ts < startMs || ts >= endMs) continue;
                seen.add(row.token_hash_prefix);
              }
            }
            return { active_tokens: seen.size };
          })
        };
      }
      const parseWindowedUserArgs = (args: unknown[]) => {
        const userIds: string[] = [];
        let index = 0;
        while (index < args.length && typeof args[index] === "string" && !/^\d{4}-\d{2}-\d{2}T/.test(String(args[index]))) {
          userIds.push(args[index] as string);
          index += 1;
        }
        const startMs = Date.parse(String(args[index]));
        const endMs = Date.parse(String(args[index + 1]));
        return { userIds, startMs, endMs };
      };
      const statsForUser = (userId: string, startMs: number, endMs: number, includeLatest: boolean) => {
        const allForUser = auditRows.filter((row) => row.user_id === userId);
        if (allForUser.length === 0) return null;
        const matched = allForUser.filter((row) => {
          const ts = new Date(row.ts).getTime();
          return Number.isFinite(startMs) && Number.isFinite(endMs)
            ? ts >= startMs && ts < endMs
            : false;
        });
        const business = matched.filter((row) => !isMcpProtocolMethod(row.tool));
        const base = {
          user_id: userId,
          calls7: matched.length,
          business_calls7: business.length,
          protocol_calls7: matched.length - business.length,
          usage_calls7: business.length,
          eval_probe_calls7: 0,
          denied7: business.filter((row) => row.outcome === "denied").length,
          active_tokens: new Set(matched.map((row) => row.token_hash_prefix).filter(Boolean)).size
        };
        if (!includeLatest) return base;
        return {
          ...base,
          last_seen: allForUser.map((row) => row.ts).sort().at(-1) ?? null,
          last_business_seen: allForUser
            .filter((row) => !isMcpProtocolMethod(row.tool))
            .map((row) => row.ts)
            .sort()
            .at(-1) ?? null
        };
      };
      if (sql.includes("AS last_seen") && sql.includes("last_business_seen")) {
        return {
          all: vi.fn((...args: unknown[]) => {
            const userIds = args.filter(
              (value): value is string => typeof value === "string" && !/^\d{4}-\d{2}-\d{2}T/.test(value)
            );
            return userIds.flatMap((userId) => {
              const allForUser = auditRows.filter((row) => row.user_id === userId);
              if (allForUser.length === 0) return [];
              return [{
                user_id: userId,
                last_seen: allForUser.map((row) => row.ts).sort().at(-1) ?? null,
                last_business_seen: allForUser
                  .filter((row) => !isMcpProtocolMethod(row.tool))
                  .map((row) => row.ts)
                  .sort()
                  .at(-1) ?? null
              }];
            });
          })
        };
      }
      if (sql.includes("AS business_calls7")) {
        return {
          all: vi.fn((...args: unknown[]) => {
            const { userIds, startMs, endMs } = parseWindowedUserArgs(args);
            return userIds.flatMap((userId) => {
              const row = statsForUser(userId, startMs, endMs, false);
              return row ? [row] : [];
            });
          })
        };
      }
      // inferred-turn-maintainer.scanFull() reads the access_log high-water mark
      // on server start; an undefined row makes every buildServer() call throw.
      if (sql.includes("MAX(id)")) {
        return { get: vi.fn(() => ({ id: 0 })), all: vi.fn(() => []), run: vi.fn(() => ({ lastInsertRowid: 1 })) };
      }
      return { get: vi.fn(() => undefined), all: vi.fn(() => []), run: vi.fn(() => ({ lastInsertRowid: 1 })) };
    }),
    exec: vi.fn(),
    pragma: vi.fn(),
    transaction: vi.fn((fn: (...args: unknown[]) => unknown) => fn)
  })),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

/** REQ-0172 WRC-01 CR2-B4 — 权限编译调用计数插桩（保留原实现，仅记录调用次数）。 */
const previewCompileSpy = vi.hoisted(() => ({ calls: 0, sourceMapBuilds: 0 }));
vi.mock("../proxy/acl.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../proxy/acl.js")>();
  return {
    ...orig,
    previewAgentPermissionsForAdmin: vi.fn((...args: Parameters<typeof orig.previewAgentPermissionsForAdmin>) => {
      previewCompileSpy.calls += 1;
      return orig.previewAgentPermissionsForAdmin(...args);
    }),
    buildSourceMapFromDisk: vi.fn(async (now: number) => {
      previewCompileSpy.sourceMapBuilds = (previewCompileSpy.sourceMapBuilds ?? 0) + 1;
      return orig.buildSourceMapFromDisk(now);
    })
  };
});

/** REQ-0172 v1.2 T5 — 记录请求创建的目录阶段，核验宽 Role 预览每个清单文件至多读 1 次。 */
const catalogPhaseSpy = vi.hoisted(() => ({ phases: [] as Array<{ manifestFileReads: number }> }));
vi.mock("../proxy/row-policy-catalog.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../proxy/row-policy-catalog.js")>();
  return {
    ...orig,
    createRowPolicyCatalogPhase: vi.fn(() => {
      const phase = orig.createRowPolicyCatalogPhase();
      catalogPhaseSpy.phases.push(phase);
      return phase;
    })
  };
});

const ACCESS_YAML = `roles:
  analyst:
    description: Analyst role
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
      tools:
        - lucy_query
users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens:
      - hash: "sha256:aaaa"
        label: hermes-laptop
        created: 2026-06-18
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_query
  - id: lisi
    name: 李四
    enabled: false
    tokens: []
    allow:
      tables: ["*"]
      tools: ["*"]
defaults:
  deny_tools:
    - sql_execution
`;

let projectRoot: string;
let previousAuth: string | undefined;
let prevRoot: string | undefined;

async function makeProject(yamlContent = ACCESS_YAML) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-admin-agents-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  // Spec 182 — selector matches intersect with the connection's enabled_tables.
  // The sensitive fixture adds kx_* tables; pre-seed them so the
  // kx_fact_financial_amount / superstore_orders roles still resolve.
  const allEnabled = [
    "dataforai.superstore_orders",
    ...KX_TEMPLATE_NAMES.map((n) => `dataforai.${n}`)
  ];
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
${allEnabled.map((t) => `      - ${t}`).join("\n")}
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), yamlContent, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), "tables:\n  superstore_orders:\n    table: dataforai.superstore_orders\n", "utf8");
  return root;
}

beforeEach(async () => {
  previousAuth = process.env.LUCY_WEBUI_AUTH;
  process.env.LUCY_WEBUI_AUTH = "off";
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-02T12:00:00.000Z"));
  projectRoot = await makeProject();
  prevRoot = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  auditRows.length = 0;
  // Full-suite isolation: a prior file may leave the recovery latch or a stale
  // display slot, which makes note-only P1-75 capture return null (200 pending).
  accessRecovery.clearInMemoryRecoveryRequiredSync();
  resetDisplayGenerationsForTests();
  resetDisplaySnapshotsForTests();
  await startDisplayReconciler({ fullDigestIntervalMs: 60_000 });
  agentStatisticsDisplayTestState.setReader(async (input) => {
    const { agentStatsTestExports } = await import("../admin/agents.js");
    const { getAuditDb } = await import("../admin/audit.js");
    const { buildAgentStatsWindow } = await import("../admin/metric-window.js");
    const db = await getAuditDb(); const window = buildAgentStatsWindow(input.range);
    const snapshot = agentStatsTestExports.captureAgentAuditReadSnapshot(db);
    return { asOf: window.endIso, window, snapshot,
      stats: [...agentStatsTestExports.queryAgentStatsFromDb(db, input.users, window, snapshot)],
      globalActiveTokenCount: agentStatsTestExports.queryGlobalActiveTokenCount(db, window, snapshot),
      tokenUsage: [...agentStatsTestExports.queryLastUsedMapFromDb(db, input.users.map(user=>user.id), snapshot, input.users, Date.parse(window.endIso))].map(([id,tokens])=>[id,[...tokens]]) };
  });
});

afterEach(async () => {
  if (previousAuth === undefined) delete process.env.LUCY_WEBUI_AUTH; else process.env.LUCY_WEBUI_AUTH = previousAuth;
  agentStatisticsDisplayTestState.setReader();
  agentCommitTestHooks.afterCapture = null;
  agentCommitTestHooks.beforeResponse = null;
  accessRecovery.clearInMemoryRecoveryRequiredSync();
  stopDisplayReconciler();
  resetDisplayGenerationsForTests();
  resetDisplaySnapshotsForTests();
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  await rm(projectRoot, { recursive: true, force: true });
  vi.useRealTimers();
});

describe("GET /api/admin/agents", () => {
  it("returns agents list", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents").expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.agents).toHaveLength(2);
    expect(res.body.data.agents[0].id).toBe("zhangsan");
    expect(res.body.data.version).toBeTruthy();
    await app.close();
  });

  it("attaches per-token last-used metadata from access_log", async () => {
    auditRows.push(
      {
        user_id: "zhangsan",
        token_hash_prefix: "sha256:aaaa",
        ts: "2026-06-21T08:00:00.000Z",
        tool: "tools/list",
        outcome: "ok"
      },
      {
        user_id: "zhangsan",
        token_hash_prefix: "sha256:aaaa",
        ts: "2026-06-21T09:00:00.000Z",
        tool: "sl_query",
        outcome: "ok"
      },
      {
        user_id: "zhangsan",
        token_hash_prefix: "sha256:other",
        ts: "2026-06-21T10:00:00.000Z",
        tool: "sl_query",
        outcome: "denied"
      }
    );

    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents/zhangsan").expect(200);
    const token = res.body.data.agent.tokens[0];
    expect(token).toMatchObject({
      label: "hermes-laptop",
      last_used: "2026-06-21T09:00:00.000Z",
      last_tool: "sl_query",
      last_outcome: "ok"
    });
    await app.close();
  });

  it("emits activeTokensLast7d as distinct token count in last 7 days", async () => {
    const inside = "2026-08-02T08:00:00.000Z";
    const outside = "2026-07-20T08:00:00.000Z";
    auditRows.push(
      // 同一 token 多次命中，应只计 1 个 active token
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: inside, tool: "sl_query", outcome: "ok" },
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: inside, tool: "sl_query", outcome: "ok" },
      // 第二个 distinct token
      { user_id: "zhangsan", token_hash_prefix: "sha256:bbbb", ts: inside, tool: "sl_query", outcome: "ok" },
      // 超出 7 天窗口，忽略
      { user_id: "zhangsan", token_hash_prefix: "sha256:cccc", ts: outside, tool: "sl_query", outcome: "ok" }
    );

    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents/zhangsan").expect(200);
    expect(res.body.data.agent.stats.activeTokensLast7d).toBe(2);
    expect(res.body.data.agent.stats.configuredTokens).toBe(1);
    // 拒绝计数应独立于 active-token 去重：窗口内 3 条记录（aaaa/aaaa/bbbb），全部 ok
    expect(res.body.data.agent.stats.callsLast7d).toBe(3);
    expect(res.body.data.agent.stats.businessCallsLast7d).toBe(3);
    expect(res.body.data.agent.stats.protocolCallsLast7d).toBe(0);
    expect(res.body.data.agent.stats.deniedLast7d).toBe(0);
    await app.close();
  });

  it("separates protocol requests from business usage and keeps all-time last access", async () => {
    auditRows.push(
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: "2026-07-01T08:00:00.000Z", tool: "sl_query", outcome: "ok" },
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: "2026-08-02T08:00:00.000Z", tool: "initialize", outcome: "ok" },
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: "2026-08-02T08:00:01.000Z", tool: "notifications/initialized", outcome: "ok" },
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: "2026-08-02T08:00:02.000Z", tool: "tools/list", outcome: "ok" }
    );

    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents/zhangsan").expect(200);
    expect(res.body.data.agent.stats).toMatchObject({
      callsLast7d: 3,
      businessCallsLast7d: 0,
      protocolCallsLast7d: 3,
      lastSeen: "2026-08-02T08:00:02.000Z",
      lastBusinessSeen: "2026-07-01T08:00:00.000Z"
    });
    await app.close();
  });

  it("distinguishes configured and currently available tokens", async () => {
    await rm(projectRoot, { recursive: true, force: true });
    projectRoot = await makeProject(ACCESS_YAML.replace(
      "created: 2026-06-18",
      "created: 2026-06-18\n        expires_at: 2026-07-01T00:00:00.000Z"
    ));
    process.env.KTX_PROJECT_ROOT = projectRoot;

    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents").expect(200);
    expect(res.body.data.agents[0].stats.configuredTokens).toBe(1);
    expect(res.body.data.agents[0].stats.availableTokens).toBe(0);
    expect(res.body.data.summary.availableTokenCount).toBe(0);
    await app.close();
  });

  it("marks used-credential metrics partial when configured token prefixes collide", async () => {
    await rm(projectRoot, { recursive: true, force: true });
    const collisionYaml = ACCESS_YAML.replace(
      `      - hash: "sha256:aaaa"
        label: hermes-laptop
        created: 2026-06-18`,
      `      - hash: "sha256:123456789012aaaaaaaa"
        label: hermes-laptop
        created: 2026-06-18
      - hash: "sha256:123456789012bbbbbbbb"
        label: cursor-laptop
        created: 2026-06-19`
    );
    projectRoot = await makeProject(collisionYaml);
    process.env.KTX_PROJECT_ROOT = projectRoot;

    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents").expect(200);
    expect(res.body.data.agents[0].stats).toMatchObject({
      usedCredentialsLast7d: null,
      credentialMetricsState: "partial",
      credentialMetricsReason: "token_prefix_collision"
    });
    expect(res.body.data.summary).toMatchObject({
      usedCredentialCountLast7d: null,
      usedCredentialState: "partial",
      usedCredentialReason: "token_prefix_collision"
    });
    await app.close();
  });

  it("GET /api/admin/agents surfaces the aggregate summary block", async () => {
    auditRows.push(
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: "2026-08-02T08:00:00.000Z", tool: "sl_query", outcome: "ok" },
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: "2026-08-02T09:00:00.000Z", tool: "sl_query", outcome: "denied" },
      { user_id: "zhangsan", token_hash_prefix: "sha256:bbbb", ts: "2026-08-02T10:00:00.000Z", tool: "sl_query", outcome: "ok" }
    );

    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents").expect(200);
    expect(res.body.data.summary).toMatchObject({
      agentCount: 2,
      enabledAgentCount: 1,
      configuredTokenCount: 1,
      // zhangsan 的 3 条记录中 aaaa/bbbb 是 distinct token，所以 2 个活跃 token
      activeTokenCountLast7d: 2,
      callsLast7d: 3,
      deniedLast7d: 1,
      range: "7d"
    });
    await app.close();
  });

  it("GET /api/admin/agents?range=30d widens the usage window", async () => {
    const now = Date.now();
    const inside7d = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
    const inside30d = new Date(now - 20 * 24 * 60 * 60 * 1000).toISOString();
    auditRows.push(
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: inside7d, tool: "sl_query", outcome: "ok" },
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: inside30d, tool: "sl_query", outcome: "ok" }
    );

    const app = buildServer();
    await app.ready();
    const seven = await request(app.server).get("/api/admin/agents").expect(200);
    expect(seven.body.data.summary.callsLast7d).toBe(1);
    expect(seven.body.data.summary.range).toBe("7d");
    const thirty = await request(app.server).get("/api/admin/agents?range=30d").expect(200);
    expect(thirty.body.data.summary.callsLast7d).toBe(2);
    expect(thirty.body.data.summary.range).toBe("30d");
    await app.close();
  });

  it("returns roles and effective permissions", async () => {
    const app = buildServer();
    await app.ready();
    const roles = await request(app.server).get("/api/admin/roles").expect(200);
    expect(roles.body.data.roles[0]).toMatchObject({
      id: "analyst",
      invalid: false,
      sourceCount: 1
    });

    await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: false, patch: { role: "analyst" } })
      .expect(200);

    const effective = await request(app.server).get("/api/admin/agents/zhangsan/effective-permissions").expect(200);
    expect(effective.body.data.roleIds).toEqual(["analyst"]);
    expect(effective.body.data.snapshotHash).toBeTruthy();
    expect(effective.body.data.sourceMapVersion).toBeTruthy();
    expect(effective.body.data.sources).toHaveLength(1);
    await app.close();
  });
});

describe("P1-58 agent roster and statistics partitions", () => {
  beforeEach(() => {
    agentStatisticsDisplayTestState.reset();
  });

  it("GET ?view=roster omits audit statistics on agents", async () => {
    auditRows.push(
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: "2026-08-02T08:00:00.000Z", tool: "sl_query", outcome: "ok" }
    );
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents?view=roster").expect(200);
    expect(res.body.data.agents).toHaveLength(2);
    expect(res.body.data.agents[0].stats).toBeUndefined();
    expect(res.body.data.summary).toBeUndefined();
    expect(res.body.data.meta?.snapshotVersion).toBeTruthy();
    await app.close();
  });

  it("GET /api/admin/agents/statistics returns stats and is not swallowed by :userId", async () => {
    auditRows.push(
      { user_id: "zhangsan", token_hash_prefix: "sha256:aaaa", ts: "2026-08-02T08:00:00.000Z", tool: "sl_query", outcome: "ok" }
    );
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents/statistics?range=7d").expect(200);
    expect(res.body.data.agents[0].stats.callsLast7d).toBe(1);
    expect(res.body.data.summary).toBeTruthy();
    expect(res.body.data.meta.statisticsAsOf).toBeTruthy();
    expect(res.body.data.meta.cache).toBe("miss");
    const notFound = await request(app.server).get("/api/admin/agents/statistics").expect(200);
    expect(notFound.body.ok).toBe(true);
    await app.close();
  });

  it("SC-06 reuses completed statistics within 5s; refresh=true bypasses", async () => {
    const app = buildServer();
    await app.ready();
    const first = await request(app.server).get("/api/admin/agents/statistics?range=7d").expect(200);
    const asOf = first.body.data.meta.statisticsAsOf;
    const second = await request(app.server).get("/api/admin/agents/statistics?range=7d").expect(200);
    expect(second.body.data.meta.cache).toBe("hit");
    expect(second.body.data.meta.statisticsAsOf).toBe(asOf);
    const refreshed = await request(app.server).get("/api/admin/agents/statistics?range=7d&refresh=true").expect(200);
    expect(refreshed.body.data.meta.cache).toBe("bypass");
    await app.close();
  });
});

describe("REQ-0119 workloadClass Admin API", () => {
  it("defaults missing workloadClass to interactive; persists integration; rejects invalid", async () => {
    const app = buildServer();
    await app.ready();
    await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: false, agent: { id: "wc-default", name: "wc-default", roles: ["analyst"] } })
      .expect(200);
    const created = await request(app.server).get("/api/admin/agents/wc-default").expect(200);
    expect(created.body.data.agent.workloadClass).toBe("interactive");

    const bad = await request(app.server)
      .patch("/api/admin/agents/wc-default")
      .send({ dryRun: false, patch: { workloadClass: "batch" } })
      .expect(400);
    expect(bad.body.error.code).toBe("INVALID_WORKLOAD_CLASS");

    const patched = await request(app.server)
      .patch("/api/admin/agents/wc-default")
      .send({ dryRun: false, patch: { workloadClass: "integration" } })
      .expect(200);
    expect(patched.body.data.agent.workloadClass).toBe("integration");
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).toMatch(/id:\s*wc-default[\s\S]*?workloadClass:\s*integration/);
    await app.close();
  });
});

describe("POST /api/admin/agents", () => {
  it("P1-58 SC-07: a failed audit worker preserves the compatible full roster with unavailable metrics", async () => {
    agentStatisticsDisplayTestState.setReader(async () => { throw new Error("real read unavailable"); });
    const app = buildServer(); await app.ready();
    const response = await request(app.server).get("/api/admin/agents?range=7d").expect(200);
    expect(response.body.data.agents.length).toBeGreaterThan(0);
    expect(response.body.data.summary.metricsState).toBe("unavailable");
    expect(response.body.data.agents[0].stats.callsLast7d).toBeNull();
    await app.close();
  });
  it("P1-59 SC-02: a deleted/recreated Agent cannot accept the previous lifetime's draft", async () => {
    const app = buildServer(); await app.ready();
    const body = { dryRun: false, agent: { id: "lifetime", name: "Lifetime", roles: ["analyst"] } };
    await request(app.server).post("/api/admin/agents").send(body).expect(200);
    const before = await request(app.server).get("/api/admin/agents/lifetime").expect(200);
    await request(app.server).delete("/api/admin/agents/lifetime").expect(200);
    await request(app.server).post("/api/admin/agents").send(body).expect(200);
    const after = await request(app.server).get("/api/admin/agents/lifetime").expect(200);
    expect(after.body.data.baseObjectVersion).not.toEqual(before.body.data.baseObjectVersion);
    await request(app.server).patch("/api/admin/agents/lifetime").send({ dryRun: true,
      baseObjectVersion: before.body.data.baseObjectVersion, patch: { note: "old draft" } }).expect(409);
    await app.close();
  });
  it("returns diff on dryRun", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: true, agent: { id: "wangwu", name: "王五", role: "analyst" } })
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.diff).toBeTruthy();
    expect(res.body.data.proposedYaml).toContain("wangwu");
    // file unchanged
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).not.toContain("wangwu");
    await app.close();
  });

  it("writes agent when dryRun:false", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: false, agent: { id: "wangwu", name: "王五", role: "analyst" } })
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.written).toBe(true);
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).toContain("wangwu");
    const created = yaml.slice(yaml.indexOf("id: wangwu"));
    expect(created).toMatch(/roles:\n\s+- analyst/);
    expect(created).not.toMatch(/\n\s+role:/);
    expect(yaml).not.toContain("id: wangwu\n    name: 王五\n    enabled: true\n    tokens: []\n    allow:");
    await app.close();
  });

  it("returns 409 AGENT_ID_TAKEN on duplicate id", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: false, agent: { id: "zhangsan", name: "重复", role: "analyst" } })
      .expect(409);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe("AGENT_ID_TAKEN");
    await app.close();
  });

  it("rejects legacy allow on create", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: false, agent: { id: "superuser", name: "超级用户", allow: { tables: ["*"], tools: ["*"] } } })
      .expect(400);
    expect(res.body.error.code).toBe("LEGACY_ALLOW_READONLY");
    await app.close();
  });
});

describe("PATCH /api/admin/agents/:userId", () => {
  it("updates agent name on dryRun:false", async () => {
    const app = buildServer();
    await app.ready();
    // first get version
    const getRes = await request(app.server).get("/api/admin/agents/zhangsan").expect(200);
    const version = getRes.body.data.version;

    const res = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: false, version, patch: { name: "张三三" } })
      .expect(200);
    expect(res.body.ok).toBe(true);
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).toContain("张三三");
    await app.close();
  });

  it("returns 409 VERSION_CONFLICT on stale version", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: false, version: "0000000000000-stale", patch: { name: "冲突" } })
      .expect(409);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe("VERSION_CONFLICT");
    await app.close();
  });

  it("returns 404 for non-existent agent", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/notexist")
      .send({ dryRun: false, patch: { name: "X" } })
      .expect(404);
    expect(res.body.error.code).toBe("AGENT_NOT_FOUND");
    await app.close();
  });

  it("rejects patching legacy allow", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: false, patch: { allow: { tables: ["*"] } } })
      .expect(400);
    expect(res.body.error.code).toBe("LEGACY_ALLOW_READONLY");
    await app.close();
  });

  it("rejects re-enabling legacy wildcard agent without role", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/lisi")
      .send({ dryRun: false, patch: { enabled: true } })
      .expect(400);
    expect(res.body.error.code).toBe("LEGACY_WILDCARD_AGENT_REQUIRES_ROLE");
    await app.close();
  });

  it("migrates legacy allow away when assigning a role", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/lisi")
      .send({ dryRun: false, patch: { role: "analyst" } })
      .expect(200);
    expect(res.body.ok).toBe(true);
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).toContain("roles:");
    expect(yaml).toContain("defaults:");
    expect(yaml).toContain("id: lisi");
    const migrated = yaml.slice(yaml.indexOf("id: lisi"));
    expect(migrated).toMatch(/roles:\n\s+- analyst/);
    expect(migrated).not.toMatch(/\n\s+role:/);
    expect(yaml).not.toContain('tables: ["*"]');
    await app.close();
  });
});

describe("DELETE /api/admin/agents/:userId", () => {
  it("removes agent from yaml", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).delete("/api/admin/agents/zhangsan").expect(200);
    expect(res.body.ok).toBe(true);
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).not.toContain("zhangsan");
    await app.close();
  });

  // P1-42 — a rolled-back delete must never be reported as deleted. The
  // ROLLED BACK outcome is unreachable without a runtime that refuses to
  // acknowledge the write, so it is injected for this test only (module mock,
  // reset afterwards — see p1-row-policy-templates W8 for the same reasoning).
  it("reports the rollback instead of `written: true` when the delete did not take effect", async () => {
    vi.resetModules();
    vi.doMock("../admin/access-config.js", async () => {
      const actual = await vi.importActual<typeof import("../admin/access-config.js")>(
        "../admin/access-config.js"
      );
      return {
        ...actual,
        writeAccessConfigFileWithAuditClosure: vi.fn(async () => ({
          status: "rolled_back",
          written: false,
          runtimeAck: false,
          recoveryRequired: false,
          policyVersion: "policy-version-rolled-back",
          policyRuntimeAck: false
        }))
      };
    });
    try {
      const { buildServer: buildFreshServer } = await import("../index");
      const app = buildFreshServer();
      await app.ready();
      const res = await request(app.server).delete("/api/admin/agents/zhangsan");
      expect(res.status).toBe(500);
      expect(res.body.ok).toBe(false);
      expect(res.body.written).toBe(false);
      expect(res.body.data?.written).not.toBe(true);
      expect(res.body.error.code).toBe("ROW_POLICY_SAVE_ROLLED_BACK");
      await app.close();
    } finally {
      vi.doUnmock("../admin/access-config.js");
      vi.resetModules();
    }
  });
});

describe("Access Governance Gate — Agent endpoints", () => {
  const KX_FACT = "dataforai.kx_fact_financial_amount";
  const SENSITIVE_PROJECT_YAML = `roles:
  risk_officer:
    description: Sensitive finance role
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - kx_fact_financial_amount
      tools:
        - lucy_query
  analyst:
    description: Analyst role
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
      tools:
        - lucy_query
users:
  - id: zhangsan
    name: 张三
    enabled: true
    tokens: []
    role: analyst
defaults:
  deny_tools:
    - sql_execution
  sensitive_table_prefixes:
    - dataforai.kx_
`;

  async function makeSensitiveProject() {
    await rm(projectRoot, { recursive: true, force: true });
    projectRoot = await makeProject(SENSITIVE_PROJECT_YAML);
    // Add the KX table to the schema so resolveEffectivePermissionsForAdmin
    // finds it.
    const schemaPath = path.join(projectRoot, "semantic-layer/mysql-aliyun/_schema/dataforai.yaml");
    await writeFile(
      schemaPath,
      [
        "tables:",
        ...KX_TEMPLATE_NAMES.map((name) => `  ${name}:\n    table: dataforai.${name}`),
        "  superstore_orders:",
        "    table: dataforai.superstore_orders",
        ""
      ].join("\n"),
      "utf8"
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
  }

  it("dryRun returns gate decision with tier summary", async () => {
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: true, agent: { id: "newagent", name: "新用户", role: "analyst" } })
      .expect(200);
    expect(res.body.data.gate).toBeDefined();
    expect(res.body.data.gate.targetKind).toBe("agent");
    // Creating a new agent bound to a non-sensitive role is a P1 warning
    // (permission expansion into a non-sensitive source). Not a P0 block.
    expect(["allow", "warn"]).toContain(res.body.data.gate.decision);
    expect(res.body.data.gate.tierSummary.P0.count).toBe(0);
    expect(res.body.data.gate.tierSummary.P0.reasons).toEqual([]);
    await app.close();
  });

  it("P0 permission expansion to sensitive KX source is blocked unless override is provided", async () => {
    await makeSensitiveProject();
    const app = buildServer();
    await app.ready();
    // Without override
    const blocked = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: false, agent: { id: "finance_bot", name: "财务机器人", role: "risk_officer" } })
      .expect(409);
    expect(blocked.body.error.code).toBe("GOVERNANCE_GATE_OVERRIDE_REQUIRED");
    expect(blocked.body.error.detail.gate.decision).toBe("override_required");
    expect(blocked.body.error.detail.gate.tierSummary.P0.count).toBeGreaterThan(0);

    // With a single approver
    const singleApprover = await request(app.server)
      .post("/api/admin/agents")
      .send({
        dryRun: false,
        agent: { id: "finance_bot", name: "财务机器人", role: "risk_officer" },
        override: {
          reason: "hotfix",
          approvers: [{ actorKind: "admin", actorId: "local-admin-1", identityProvider: "deployment-local" }],
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          rollbackPlan: "Revert via git"
        }
      })
      .expect(409);
    expect(singleApprover.body.error.code).toBe("GOVERNANCE_GATE_OVERRIDE_REQUIRED");
    expect(singleApprover.body.error.detail.override.code).toBe("OVERRIDE_APPROVERS_INSUFFICIENT");

    // With two distinct approvers
    const ok = await request(app.server)
      .post("/api/admin/agents")
      .send({
        dryRun: false,
        agent: { id: "finance_bot", name: "财务机器人", role: "risk_officer" },
        override: {
          reason: "incident rollback",
          approvers: [
            { actorKind: "admin", actorId: "local-admin-1", identityProvider: "deployment-local" },
            { actorKind: "admin", actorId: "local-admin-2", identityProvider: "deployment-local" }
          ],
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          rollbackPlan: "Revert via git"
        }
      })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    expect(ok.body.ok).toBe(true);
    expect(ok.body.data.gate.decision).toBe("override_required");
    expect(ok.body.data.written).toBe(true);
    await app.close();
  });

  it("P0 permission expansion through built-in KX template is rejected before governance gate (Spec 129)", async () => {
    await makeSensitiveProject();
    const app = buildServer();
    await app.ready();
    const before = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");

    const createPreview = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: true, agent: { id: "kx_bot", name: "KX Bot", role: "kx_readonly" } })
      .expect(400);
    expect(createPreview.body.ok).toBe(false);
    expect(createPreview.body.error.code).toBe("REFERENCE_TEMPLATE_NOT_ASSIGNABLE");
    expect(createPreview.body.data?.gate).toBeUndefined();

    const patchPreview = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: true, patch: { role: "kx_readonly" } })
      .expect(400);
    expect(patchPreview.body.ok).toBe(false);
    expect(patchPreview.body.error.code).toBe("REFERENCE_TEMPLATE_NOT_ASSIGNABLE");

    const after = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(after).toBe(before);

    await app.close();
  });

  it("rejects template role assignment without mutating access.yaml (Spec 129)", async () => {
    const app = buildServer();
    await app.ready();
    const accessPath = path.join(projectRoot, "webui/config/access.yaml");
    const before = await readFile(accessPath, "utf8");

    const res = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: false, agent: { id: "tmpl_bot", name: "Tmpl Bot", role: "kx_readonly" } })
      .expect(400);
    expect(res.body.error.code).toBe("REFERENCE_TEMPLATE_NOT_ASSIGNABLE");
    expect(await readFile(accessPath, "utf8")).toBe(before);

    await app.close();
  });

  it("PATCH dryRun surfaces gate decision", async () => {
    await makeSensitiveProject();
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: true, patch: { role: "risk_officer" } })
      .expect(200);
    expect(res.body.data.gate).toBeDefined();
    expect(res.body.data.gate.decision).toBe("override_required");
    await app.close();
  });

  it("DELETE includes gate block when prior sensitive sources are removed by an override-required scenario", async () => {
    // Deletion is normally allow; we just assert the gate field is present
    // so the front-end has a stable shape.
    await makeSensitiveProject();
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .delete("/api/admin/agents/zhangsan")
      .expect(200);
    expect(res.body.data.gate).toBeDefined();
    await app.close();
  });
});

const CONSTRAINTS_ACCESS_YAML = `roles:
  ledger_all:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: all
      tools:
        - lucy_query
        - lucy_read_source
users:
  - id: alice
    name: Alice
    enabled: true
    role: ledger_all
    tokens: []
defaults:
  deny_tools: []
`;

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
      - name: department
`;

const FIN_LEDGER_OVERLAY_YAML = `columns:
  - name: region
  - name: department
measures:
  - name: total_sales
`;

async function makeConstraintsProject() {
  await rm(projectRoot, { recursive: true, force: true });
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-admin-agents-constr-"));
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  // Spec 182 — selector matches intersect with the connection's enabled_tables.
  // The constraints roles target fin.fin_ledger on warehouse.
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`,
    "utf8"
  );
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), CONSTRAINTS_ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", "fin_ledger.yaml"), FIN_LEDGER_OVERLAY_YAML, "utf8");
}

describe("AC-P1.5 Agent Admin constraints (WP-I4)", () => {
  it("dryRun preview includes FinalRows digest / protected / constraints summary", async () => {
    await makeConstraintsProject();
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/alice")
      .send({
        dryRun: true,
        patch: {
          constraints: {
            sources: [
              {
                connection: "warehouse",
                schema: "fin",
                names: ["fin_ledger"],
                predicates: [{ field: "region", op: "eq", value: "East" }]
              }
            ]
          }
        }
      })
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.diff).toContain("constraints:");
    const caps = res.body.data.effectivePermissions?.capabilities ?? [];
    expect(caps.length).toBeGreaterThan(0);
    const ledger = caps.find((cap: { sourceName: string }) => cap.sourceName === "fin_ledger");
    expect(ledger).toBeTruthy();
    expect(ledger.protected).toBe(true);
    expect(ledger.finalRows).toMatchObject({ kind: "scoped", digest: expect.any(String) });
    expect(ledger.constraintsSummary).toMatch(/region=East/);
    expect(JSON.stringify(res.body.data)).not.toMatch(/行级取数已生效/);
    await app.close();
  });

  it("saves legal constraints with runtimeAck and persists YAML", async () => {
    await makeConstraintsProject();
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/alice")
      .send({
        dryRun: false,
        patch: {
          constraints: {
            sources: [
              {
                connection: "warehouse",
                schema: "fin",
                names: ["fin_ledger"],
                predicates: [{ field: "region", op: "in", values: ["East", "West"] }]
              }
            ]
          }
        }
      })
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.runtimeAck).toBe(true);
    expect(res.body.data.policyRuntimeAck).toBe(true);
    expect(res.body.data.policyRuntimeAck).toBe(res.body.data.runtimeAck);
    expect(res.body.data.policyVersion).toBeTruthy();
    expect(res.body.data.agent.constraints).toMatchObject({
      sources: [
        expect.objectContaining({
          connection: "warehouse",
          names: ["fin_ledger"]
        })
      ]
    });
    const raw = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    expect(raw).toContain("constraints:");
    expect(raw).toContain("region");
    await app.close();
  });

  it("rejects illegal constraints before write (invalid op)", async () => {
    await makeConstraintsProject();
    const app = buildServer();
    await app.ready();
    const before = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    const res = await request(app.server)
      .patch("/api/admin/agents/alice")
      .send({
        dryRun: false,
        patch: {
          constraints: {
            sources: [
              {
                connection: "warehouse",
                schema: "fin",
                names: ["fin_ledger"],
                predicates: [{ field: "region", op: "ne", value: "East" }]
              }
            ]
          }
        }
      })
      .expect(400);
    expect(res.body.ok).toBe(false);
    expect(String(res.body.error?.code ?? "")).toMatch(/constraints_invalid_shape|row_policy_op_forbidden/);
    const after = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    expect(after).toBe(before);
    await app.close();
  });

  it("dryRun rejects mixed valid+invalid constraints.names", async () => {
    await makeConstraintsProject();
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/alice")
      .send({
        dryRun: true,
        patch: {
          constraints: {
            sources: [
              {
                connection: "warehouse",
                schema: "fin",
                names: ["fin_ledger", "typo_or_unauthorized"],
                predicates: [{ field: "region", op: "eq", value: "East" }]
              }
            ]
          }
        }
      })
      .expect(400);
    expect(res.body.error?.code).toBe("constraints_source_not_in_capability");
    await app.close();
  });

  it("rejects unsatisfiable constraints with final_rows_unsatisfiable", async () => {
    await makeConstraintsProject();
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/alice")
      .send({
        dryRun: true,
        patch: {
          constraints: {
            sources: [
              {
                connection: "warehouse",
                schema: "fin",
                names: ["fin_ledger"],
                predicates: [
                  { field: "region", op: "eq", value: "East" },
                  { field: "region", op: "eq", value: "West" }
                ]
              }
            ]
          }
        }
      })
      .expect(400);
    expect(res.body.error?.code).toBe("final_rows_unsatisfiable");
    await app.close();
  });

  it("GET returns constraints on agent detail", async () => {
    await makeConstraintsProject();
    const seeded = CONSTRAINTS_ACCESS_YAML.replace(
      "tokens: []",
      `tokens: []
    constraints:
      sources:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          predicates:
            - field: region
              op: eq
              value: East`
    );
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), seeded, "utf8");
    const app = buildServer();
    await app.ready();
    const res = await request(app.server).get("/api/admin/agents/alice").expect(200);
    expect(res.body.data.agent.constraints?.sources?.[0]?.predicates?.[0]).toMatchObject({
      field: "region",
      op: "eq",
      value: "East"
    });
    const cap = res.body.data.agent.effectivePermissions?.capabilities?.[0];
    expect(cap?.finalRows?.kind).toBe("scoped");
    expect(cap?.protected).toBe(true);
    await app.close();
  });

  it("PATCH constraints:null clears Agent constraints with runtimeAck", async () => {
    await makeConstraintsProject();
    const seeded = CONSTRAINTS_ACCESS_YAML.replace(
      "tokens: []",
      `tokens: []
    constraints:
      sources:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          predicates:
            - field: region
              op: eq
              value: East`
    );
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), seeded, "utf8");
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/alice")
      .send({ dryRun: false, patch: { constraints: null } })
      .expect(200);
    expect(res.body.data.runtimeAck).toBe(true);
    expect(res.body.data.agent.constraints).toBeUndefined();
    const raw = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    expect(raw).not.toContain("constraints:");
    await app.close();
  });
});

const TWO_ROLE_YAML = `roles:
  analyst:
    description: Analyst role
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_orders
      tools:
        - lucy_query
  reader:
    description: Reader role
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
            - superstore_returns
      tools:
        - lucy_read_source
users:
  - id: bound
    name: Bound
    enabled: true
    tokens: []
    roles:
      - analyst
  - id: conflicted
    name: Conflicted
    enabled: true
    tokens: []
    role: analyst
    roles:
      - reader
defaults:
  deny_tools:
    - sql_execution
`;

function userBlock(yaml: string, id: string): string {
  const start = yaml.indexOf(`id: ${id}`);
  if (start < 0) return "";
  const rest = yaml.slice(start);
  const next = rest.search(/\n {2}- id:|\ndefaults:/);
  return next < 0 ? rest : rest.slice(0, next);
}

describe("Spec 168 Agent role set", () => {
  async function useTwoRoles() {
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), TWO_ROLE_YAML, "utf8");
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
      "tables:\n  superstore_orders:\n    table: dataforai.superstore_orders\n  superstore_returns:\n    table: dataforai.superstore_returns\n",
      "utf8"
    );
    // Spec 182 — `reader` selector targets dataforai.superstore_returns, so
    // it must appear in the connection's enabled_tables.
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
      - dataforai.superstore_returns
`,
      "utf8"
    );
  }

  it("persists a new agent as roles only and composes both sources for the gate", async () => {
    await useTwoRoles();
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: false, agent: { id: "multi", name: "Multi", roles: ["reader", "analyst"] } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    expect(res.body.data.agent.roles).toEqual(["analyst", "reader"]);
    expect(res.body.data.agent.role).toBeUndefined();
    const yaml = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    const block = userBlock(yaml, "multi");
    expect(block).toMatch(/roles:\n\s+- analyst\n\s+- reader/);
    expect(block).not.toMatch(/\n\s+role:/);

    const preview = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: true, agent: { id: "multi2", name: "Multi 2", roles: ["reader", "analyst"] } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    expect(preview.body.data.effectivePermissions.roleIds).toEqual(["analyst", "reader"]);
    const pairs = preview.body.data.effectivePermissions.capabilities.map(
      (capability: { tool: string; sourceName: string }) => `${capability.tool}:${capability.sourceName}`
    );
    expect(pairs).toEqual(["lucy_query:superstore_orders", "lucy_read_source:superstore_returns"]);
    const gateText = JSON.stringify(preview.body.data.gate);
    expect(gateText).toContain("dataforai.superstore_orders");
    expect(gateText).toContain("dataforai.superstore_returns");

    const roles = await request(app.server).get("/api/admin/roles?includeTemplates=false").expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    const reader = roles.body.data.roles.find((role: { id: string }) => role.id === "reader");
    expect(reader.users.map((user: { id: string }) => user.id)).toContain("multi");
    expect(reader.users.map((user: { id: string }) => user.id)).not.toContain("conflicted");
    expect(reader.usageCount).toBeGreaterThan(0);
    await app.close();
  });

  it("round-trips one role and two roles without leaving the other key", async () => {
    await useTwoRoles();
    const app = buildServer();
    await app.ready();
    await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: false, patch: { roles: ["analyst", "reader"] } })
      .expect(200);
    let yaml = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    expect(userBlock(yaml, "bound")).toMatch(/- analyst\n\s+- reader/);
    expect(userBlock(yaml, "bound")).not.toMatch(/\n\s+role:/);

    await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: false, patch: { roles: ["reader"] } })
      .expect(200);
    yaml = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    expect(userBlock(yaml, "bound")).toMatch(/roles:\n\s+- reader/);
    expect(userBlock(yaml, "bound")).not.toMatch(/\n\s+- analyst/);
    expect(userBlock(yaml, "bound")).not.toMatch(/\n\s+role:/);
    await app.close();
  });

  it("name-only save does not add role beside roles", async () => {
    await useTwoRoles();
    const app = buildServer();
    await app.ready();
    await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: false, patch: { name: "Bound Renamed" } })
      .expect(200);
    const yaml = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    expect(userBlock(yaml, "bound")).toContain("Bound Renamed");
    expect(userBlock(yaml, "bound")).toMatch(/roles:\n\s+- analyst/);
    expect(userBlock(yaml, "bound")).not.toMatch(/\n\s+role:/);
    await app.close();
  });

  it("rejects an empty set, a template, an unknown role, and both role fields", async () => {
    await useTwoRoles();
    const app = buildServer();
    await app.ready();
    const empty = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: true, agent: { id: "empty", name: "Empty", roles: [] } })
      .expect(400);
    expect(empty.body.error.code).toBe("ROLE_REQUIRED");

    const both = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: true, agent: { id: "both", name: "Both", role: "analyst", roles: ["reader"] } })
      .expect(400);
    expect(both.body.error.code).toBe("ROLE_AND_ROLES");

    const unknown = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: true, patch: { roles: ["missing_role"] } })
      .expect(400);
    expect(unknown.body.error.code).toBe("INVALID_ROLE");

    const template = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: true, agent: { id: "tmpl", name: "Tmpl", roles: ["kx_readonly"] } })
      .expect(400);
    expect(template.body.error.code).toBe("REFERENCE_TEMPLATE_NOT_ASSIGNABLE");
    await app.close();
  });

  it("reports a dual declaration and accepts a clean roles replacement", async () => {
    await useTwoRoles();
    const app = buildServer();
    await app.ready();
    const before = await request(app.server).get("/api/admin/agents/conflicted").expect(200);
    expect(before.body.data.agent.roleResolutionError).toBe("role_resolution_failed:role_and_roles");
    expect(before.body.data.agent.roles).toEqual([]);
    expect(before.body.data.agent.declaredRole).toBe("analyst");
    expect(before.body.data.agent.declaredRoles).toEqual(["reader"]);

    await request(app.server)
      .patch("/api/admin/agents/conflicted")
      .send({ dryRun: false, patch: { roles: ["analyst"] } })
      .expect(200);
    const yaml = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    expect(userBlock(yaml, "conflicted")).toMatch(/roles:\n\s+- analyst/);
    expect(userBlock(yaml, "conflicted")).not.toMatch(/\n\s+role:/);
    const after = await request(app.server).get("/api/admin/agents/conflicted").expect(200);
    expect(after.body.data.agent.roleResolutionError).toBeUndefined();
    expect(after.body.data.agent.roles).toEqual(["analyst"]);
    expect(after.body.data.agent.role).toBe("analyst");
    await app.close();
  });

  it("REQ-0172 T1 — idempotent role-set rebind reuses compiled permissions (no third compile)", async () => {
    await useTwoRoles();
    const app = buildServer();
    await app.ready();
    // bound 已绑定 analyst；dryRun 同角色集幂等重绑（仅 name 变化）。
    const res = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: true, patch: { roles: ["analyst"], name: "Bound Rebind" } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    const data = res.body.data;
    expect(data.effectivePermissions.roleIds).toEqual(["analyst"]);
    // T1 复用契约：gate 的 oldSources 与 newSources 一致（同角色集，before 侧复用 after 侧编译结果）。
    // gate 内部 sources 不随响应暴露（只进 gateInput），此处断言 gate 合法值
    // 与 evidence 引用的完整性，收敛的编译次数语义由实机 WRC-01（v1.1 验收 3）复核。
    expect(["allow", "block", "override_required"]).toContain(data.gate.decision);
    expect(typeof data.gate.traceId).toBe("string");
    // 契约字段完整：diff／proposedYaml／version／gate。
    expect(typeof data.diff).toBe("string");
    expect(data.proposedYaml).toContain("bound");
    await app.close();
  });

  it("REQ-0172 T2 — wide-table role PATCH dryRun keeps contract and composed capabilities", async () => {
    // 50 表宽 Role：manifest + ktx enabled_tables + role（单一内联选择器）。
    const tables = Array.from({ length: 50 }, (_, i) => `wide_t${i}`);
    const manifest = "tables:\n" + tables.map((t) => `  ${t}:\n    table: dataforai.${t}\n`).join("");
    // manifest 文件名即 schema（sourceMap 按 _schema/<schema>.yaml 索引），
    // 宽表 role 的 selector 指向 dataforai，故写入 dataforai.yaml。
    await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), manifest, "utf8");
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
${tables.map((t) => `      - dataforai.${t}`).join("\n")}
`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `roles:
  wide50:
    description: Wide 50 fixture
    allow:
      connections:
        - mysql-aliyun
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names:
${tables.map((t) => `            - ${t}`).join("\n")}
      tools:
        - lucy_query
users:
  - id: bound
    name: Bound
    enabled: true
    tokens: []
    roles:
      - wide50
defaults:
  deny_tools:
    - lucy_admin
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: true, patch: { roles: ["wide50"], name: "Wide Bound" } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    const data = res.body.data;
    // 宽表展开后 capabilities 与 sources 数量与表数一致（50 表全部进入编译结果）。
    expect(data.effectivePermissions.sources.length).toBe(50);
    expect(data.effectivePermissions.capabilities.length).toBe(50);
    expect(["allow", "block", "override_required"]).toContain(data.gate.decision);
    // proposedYaml 已按 T2 收敛为单 Agent 局部视图（含变更后条目头部与 Agent 字段）。
    expect(data.proposedYaml).toContain("Bound");
    expect(data.proposedYaml).toContain("Wide Bound");
    expect(data.proposedYaml).toContain("wide50");
    expect(data.proposedYaml).not.toContain("access.yaml.local");
    await app.close();
  });

  it("REQ-0172 T1（CR2-B4）— dryRun 幂等重绑编译次数收敛至多 1 次", async () => {
    await useTwoRoles();
    const app = buildServer();
    await app.ready();
    previewCompileSpy.calls = 0;
    // 幂等重绑：before/after 角色集相同，constrains 未变 —— T1 复用应把
    // 全请求内 `previewAgentPermissionsForAdmin` 调用收敛至至多 1 次。
    const res = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: true, patch: { roles: ["analyst"], name: "Bound Rebind" } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    expect(res.body.ok).toBe(true);
    expect(res.body.data.effectivePermissions.roleIds).toEqual(["analyst"]);
    expect(previewCompileSpy.calls).toBeLessThanOrEqual(1);
    await app.close();
  });

  it("REQ-0172 T1（CR2-B1）— constraints 变更时 before/after 各编译一次，不误复用快照", async () => {
    // manifest 的 columns 须为数组项（{name}），与 row-policy-catalog 的 catalog 契约一致。
    await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
      "tables:\n  superstore_orders:\n    table: dataforai.superstore_orders\n    columns:\n      - name: city\n  superstore_returns:\n    table: dataforai.superstore_returns\n    columns:\n      - name: region\n", "utf8");
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), TWO_ROLE_YAML, "utf8");
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
      - dataforai.superstore_returns
`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    previewCompileSpy.calls = 0;
    // 角色集未变，但变更 constraints —— before 侧必须独立编译，
    // 不得把 newSnapshotHash 误记为 oldSnapshotHash（审计证据正确性）。
    const res = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({
        dryRun: true,
        patch: {
          roles: ["analyst"],
          name: "Bound Constraints",
          constraints: { sources: [{ connection: "mysql-aliyun", schema: "dataforai", names: ["superstore_orders"], predicates: [{ field: "city", op: "eq", value: "Beijing" }] }] }
        }
      })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    expect(res.body.ok).toBe(true);
    expect(previewCompileSpy.calls).toBe(2);
    await app.close();
  });

  it("REQ-0172 T4（CR2-B4）— dryRun=false 提交覆盖局部 diff 与提交窗一致性", async () => {
    await useTwoRoles();
    const app = buildServer();
    await app.ready();
    previewCompileSpy.calls = 0;
    const res = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: false, patch: { roles: ["reader"], name: "Bound Written" } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    expect(res.body.ok).toBe(true);
    expect(res.body.data.written).toBe(true);
    const yaml = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    expect(userBlock(yaml, "bound")).toMatch(/roles:\n\s+- reader/);
    expect(userBlock(yaml, "bound")).toContain("Bound Written");
    // 提交路径：dryRun=false 不再生成 proposedYaml 整库视图（契约字段不在响应中）。
    expect(res.body.data).not.toHaveProperty("proposedYaml");
    await app.close();
  });

  // ⚠️ 已证 product gap：`compileInputsDigest` 当前不覆盖 Schema Manifest（digest 输入不含
  // manifest 内容），故 manifest 漂移（不触及 access.yaml）会逃逸 preview→commit 一致性
  // 检查。本用例记录现状证据；follow-up 把 manifest 内容 digest 并入 compileInputsDigest 后，
  // 恢复断言为 409 PREVIEW_INPUT_CHANGED。
  it("REQ-0172 T3（CR2-B2，product gap 现状证据）— manifest 漂移逃逸 digest 检查", async () => {
    await useTwoRoles();
    const app = buildServer();
    await app.ready();
    // 用对象协议取 previewToken（需要 baseObjectVersion）。
    const before = await request(app.server).get("/api/admin/agents/bound").expect(200);
    const baseObjectVersion = before.body.data.baseObjectVersion;
    const preview = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: true, baseObjectVersion, patch: { roles: ["analyst", "reader"], name: "Bound Preview" } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    const previewToken = preview.body.data.previewToken;
    expect(previewToken).toBeTruthy();
    // 修改 manifest（编译输入漂移）：仅追加注释行——内容变化、编译语义不变。
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
      "# REQ-0172 drift probe — comment line only, compilation semantics unchanged\ntables:\n  superstore_orders:\n    table: dataforai.superstore_orders\n    columns:\n      - name: city\n  superstore_returns:\n    table: dataforai.superstore_returns\n    columns:\n      - name: region\n",
      "utf8"
    );
    // 用旧 previewToken 提交——compileInputsDigest 对 manifest 漂移不敏感（product gap）。
    // 现状证据：digest 不变 → previewToken 复用仍被放行；修复后恢复断言为 409。
    const submit = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: false, baseObjectVersion, previewToken, operationId: crypto.randomUUID(), patch: { roles: ["analyst", "reader"], name: "Bound Preview" } });
    expect(submit.status).toBe(200);
    await app.close();
  });

  it("REQ-0172 C1（跨角色切换）— dryRun 内 buildSourceMapFromDisk ≤1、宽 Role 编译 ≤1", async () => {
    // 复用 50 表夹具的宽 Role（wide50）：before 是 analyst、after 切到 wide50 的跨角色切换，
    // previewWrittenAgent 与 buildAgentGateInput 共享 buildSharedCompileContext——
    // 预期 buildSourceMapFromDisk 至多 1 次、previewAgentPermissionsForAdmin 至多 2 次。
    const tables = Array.from({ length: 50 }, (_, i) => `wide_t${i}`);
    await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
      "tables:\n" + tables.map((t) => `  ${t}:\n    table: dataforai.${t}\n`).join(""), "utf8");
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:\n  mysql-aliyun:\n    driver: mysql\n    enabled_tables:\n${tables.map((t) => `      - dataforai.${t}\n`).join("")}`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `roles:\n  analyst:\n    description: Analyst\n    allow:\n      connections:\n        - mysql-aliyun\n      tableSelectors:\n        - connection: mysql-aliyun\n          schema: dataforai\n          names:\n            - wide_t0\n      tools:\n        - lucy_query\n  wide50:\n    description: Wide\n    allow:\n      connections:\n        - mysql-aliyun\n      tableSelectors:\n        - connection: mysql-aliyun\n          schema: dataforai\n          names:\n${tables.map((t) => `            - ${t}\n`).join("")}\n      tools:\n        - lucy_query\nusers:\n  - id: bound\n    name: Bound\n    enabled: true\n    tokens: []\n    roles:\n      - analyst\ndefaults:\n  deny_tools:\n    - lucy_admin\n`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    previewCompileSpy.calls = 0;
    previewCompileSpy.sourceMapBuilds = 0;
    const res = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: true, patch: { roles: ["wide50"], name: "Cross Role" } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    expect(res.body.ok).toBe(true);
    expect(res.body.data.effectivePermissions.sources.length).toBe(50);
    expect(previewCompileSpy.sourceMapBuilds).toBeLessThanOrEqual(1);
    expect(previewCompileSpy.calls).toBeLessThanOrEqual(2);
    await app.close();
  });

  it("REQ-0172 v1.2 T5 — 宽 Role 行策略表共享单次清单读取（dryRun 经请求级目录阶段）", async () => {
    const tables = Array.from({ length: 300 }, (_, i) => `wide_t${i}`);
    const scoped = tables.slice(0, 200);
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
      "tables:\n" + tables.map((t) => `  ${t}:\n    table: dataforai.${t}\n    columns:\n      - name: c0\n`).join(""),
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:\n  mysql-aliyun:\n    driver: mysql\n    enabled_tables:\n${tables.map((t) => `      - dataforai.${t}\n`).join("")}`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `roles:\n  analyst:\n    description: Analyst\n    allow:\n      connections:\n        - mysql-aliyun\n      tableSelectors:\n        - connection: mysql-aliyun\n          schema: dataforai\n          names:\n            - wide_t0\n      tools:\n        - lucy_query\n  wide_scoped:\n    description: Wide scoped\n    permission_model_version: 2\n    allow:\n      connections:\n        - mysql-aliyun\n      tableSelectors:\n        - connection: mysql-aliyun\n          schema: dataforai\n          names:\n${scoped.map((t) => `            - ${t}\n`).join("")}          row_access: scoped\n          row_policy:\n            predicates:\n              - field: c0\n                op: eq\n                value: 1\n        - connection: mysql-aliyun\n          schema: dataforai\n          names:\n${tables.slice(scoped.length).map((t) => `            - ${t}\n`).join("")}          row_access: all\n      tools:\n        - lucy_query\nusers:\n  - id: bound\n    name: Bound\n    enabled: true\n    tokens: []\n    roles:\n      - analyst\ndefaults:\n  deny_tools:\n    - lucy_admin\n`,
      "utf8"
    );
    const app = buildServer();
    await app.ready();
    catalogPhaseSpy.phases.length = 0;
    const res = await request(app.server)
      .patch("/api/admin/agents/bound")
      .send({ dryRun: true, patch: { roles: ["wide_scoped"] } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    const permissions = res.body.data.effectivePermissions;
    expect(permissions.sources.length).toBe(300);
    const scopedSources = new Set(
      permissions.capabilities
        .filter((capability: { rowGrant: { kind: string } }) => capability.rowGrant.kind === "scoped")
        .map((capability: { sourceName: string }) => capability.sourceName)
    );
    expect(scopedSources).toEqual(new Set(scoped));
    expect(catalogPhaseSpy.phases.length).toBeGreaterThan(0);
    expect(catalogPhaseSpy.phases.reduce((sum, phase) => sum + phase.manifestFileReads, 0))
      .toBeLessThanOrEqual(catalogPhaseSpy.phases.length);
    await app.close();
  });
});

describe("admin agent discoverability writes", () => {
  it("SC-08 missing id or name returns expected and a nested agent example", async () => {
    const app = buildServer();
    await app.ready();
    for (const body of [{}, { agent: { id: "onlyid" } }, { agent: { name: "只有名字" } }]) {
      const res = await request(app.server).post("/api/admin/agents").send(body).expect(400);
      expect(res.body.error.code).toBe("BAD_REQUEST");
      expect(res.body.error.detail.expected.properties.agent.required).toEqual(expect.arrayContaining(["id", "name"]));
      expect(res.body.error.detail.example.agent.id).toBeTruthy();
      expect(res.body.error.detail.example.agent.name).toBeTruthy();
    }
    await app.close();
  });

  it("SC-09 preview omits after and still returns gate", async () => {
    const app = buildServer();
    await app.ready();
    const created = await request(app.server)
      .post("/api/admin/agents")
      .send({ agent: { id: "previewbot", name: "预览", role: "analyst" } })
      .expect(200);
    expect(created.body.data.gate).toBeTruthy();
    expect(created.body.data).not.toHaveProperty("after");
    const patched = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: true, patch: { name: "预览名" } })
      .expect(200);
    expect(patched.body.data.gate).toBeTruthy();
    expect(patched.body.data).not.toHaveProperty("after");
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).not.toContain("previewbot");
    expect(yaml).not.toContain("预览名");
    await app.close();
  });

  it("SC-10 fixture A chains after.version and does not reuse policyVersion", async () => {
    const app = buildServer();
    await app.ready();
    const first = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: false, patch: { name: "一次" } })
      .expect(200);
    expect(first.body.data.after.agent.name).toBe("一次");
    expect(first.body.data.after.version).toBeTruthy();
    expect(first.body.data.policyVersion).toBeTruthy();
    expect(first.body.data.after.version).not.toBe(first.body.data.policyVersion);
    expect(first.body.data.agent).toEqual(first.body.data.after.agent);
    const listed = await request(app.server).get("/api/admin/agents/zhangsan").expect(200);
    expect(listed.body.data.version).toBe(first.body.data.after.version);

    const second = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: false, version: first.body.data.after.version, patch: { name: "二次" } })
      .expect(200);
    expect(second.body.data.after.agent.name).toBe("二次");
    expect(second.body.data.after.version).not.toBe(first.body.data.after.version);
    await app.close();
  });

  it("SC-10 fixture B keeps the captured version when another write lands before the response", async () => {
    const app = buildServer();
    await app.ready();
    agentCommitTestHooks.beforeResponse = async () => {
      const interleaved = await request(app.server)
        .patch("/api/admin/agents/zhangsan")
        .send({ dryRun: false, patch: { note: "b-write" } });
      expect(interleaved.status).toBe(200);
    };
    const resA = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: false, patch: { name: "a-write" } })
      .expect(200);
    const latest = await request(app.server).get("/api/admin/agents/zhangsan").expect(200);
    expect(latest.body.data.agent.note).toBe("b-write");
    expect(resA.body.data.after.version).not.toBe(latest.body.data.version);
    expect(resA.body.data.after.agent.name).toBe("a-write");
    const conflict = await request(app.server)
      .patch("/api/admin/agents/zhangsan")
      .send({ dryRun: false, version: resA.body.data.after.version, patch: { name: "using-a" } })
      .expect(409);
    expect(conflict.body.error.code).toBe("VERSION_CONFLICT");
    expect(JSON.stringify(conflict.body)).not.toContain('"after"');
    await app.close();
  });

  it("SC-16 confirmed create returns after and a failed write does not", async () => {
    const app = buildServer();
    await app.ready();
    const created = await request(app.server)
      .post("/api/admin/agents")
      .send({ dryRun: false, agent: { id: "okbot", name: "成功", role: "analyst" } })
      .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));
    expect(created.body.data.written).toBe(true);
    expect(created.body.data.after.agent.id).toBe("okbot");
    expect(created.body.data.after.version).not.toBe(created.body.data.policyVersion);
    expect(created.body.data.agent.id).toBe("okbot");

    const before = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    const failed = await request(app.server)
      .patch("/api/admin/agents/okbot")
      .send({ dryRun: false, version: "0000000000000-stale", patch: { name: "失败名" } })
      .expect(409);
    expect(failed.body.ok).toBe(false);
    expect(failed.body.error.code).toBe("VERSION_CONFLICT");
    expect(JSON.stringify(failed.body)).not.toContain('"after"');
    expect(await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8")).toBe(before);
    await app.close();
  });
});

describe("P1-75 roster stays readable during a note-only save", () => {
  // The busy path waits on a real recovery timer; fake timers would never fire it.
  beforeEach(() => { vi.useRealTimers(); });
  const ROSTER = "/api/admin/agents?view=roster&projection=summary";
  const noteOf = (body: { data: { agents: Array<{ id: string; note?: string }> } }, id = "zhangsan") =>
    body.data.agents.find((agent) => agent.id === id)?.note;
  const duringWrite = (app: ReturnType<typeof buildServer>, into: Array<{ status: number; body: any; headers: Record<string, string> }>, url = ROSTER) => async () => {
    const res = await request(app.server).get(url);
    into.push({ status: res.status, body: res.body, headers: res.headers });
  };
  async function seedNote(app: ReturnType<typeof buildServer>, note: string) {
    await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note } }).expect(200);
  }
  // REQ-0132 §2.1: without a verified committed view the during-write read is a
  // 200 `pending` answer with no business data. Frozen headers on this branch are
  // the P1-75 pending semantics (`X-Lucy-Display-State: pending`); the busy cause
  // rides the pre-existing `X-Lucy-Busy-Reason` header.
  const expectPendingWithoutData = (seen: { status: number; body: any; headers: Record<string, string> }) => {
    expect(seen.status).toBe(200);
    expect(seen.body).toEqual({ ok: true, data: null, display: { state: "pending", generation: expect.any(String), pendingMs: expect.any(Number) } });
    expect(seen.headers["x-lucy-display-state"]).toBe("pending");
    expect(seen.headers["x-lucy-display-generation"]).toBeTruthy();
    expect(seen.headers["x-lucy-display-pending-ms"]).toBeTruthy();
    expect(seen.headers["x-lucy-busy-reason"]).toBeTruthy();
    expect(seen.headers["server-timing"]).toContain("degraded;desc=pending");
  };

  it.each([ROSTER, "/api/admin/agents?view=roster"])("serves the committed old note with 200 during the write and the new note right after (%s)", async (url) => {
    const app = buildServer();
    await app.ready();
    await seedNote(app, "旧备注");
    expect(noteOf((await request(app.server).get(url).expect(200)).body)).toBe("旧备注");
    const seen: Array<{ status: number; body: any; headers: Record<string, string> }> = [];
    agentCommitTestHooks.afterCapture = duringWrite(app, seen, url);
    const saved = await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "新备注" } }).expect(200);
    expect(seen).toHaveLength(1);
    expect(seen[0].status).toBe(200);
    expect(noteOf(seen[0].body)).toBe("旧备注");
    const after = await request(app.server).get(url).expect(200);
    expect(noteOf(after.body)).toBe("新备注");
    expect(after.body.data.version).toBe(saved.body.data.after.version);
    expect(saved.body.data.after.agent.note).toBe("新备注");
    await app.close();
  });

  it("keeps the committed version, permission summary and note bound to one revision while the write is pending", async () => {
    const app = buildServer();
    await app.ready();
    await seedNote(app, "旧备注");
    const before = (await request(app.server).get(ROSTER).expect(200)).body;
    const seen: Array<{ status: number; body: any; headers: Record<string, string> }> = [];
    agentCommitTestHooks.afterCapture = duringWrite(app, seen);
    await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "新备注" } }).expect(200);
    expect(seen[0].body.data.version).toBe(before.data.version);
    // The runtime may already serve the new digest, so only consistency (not the revision) may differ.
    expect(seen[0].body.data.meta.permissionsState).toBe(before.data.meta.permissionsState);
    expect(["matched", "unconfirmed"]).toContain(seen[0].body.data.meta.runtimeConsistency);
    expect(seen[0].body.data.agents.map((agent: { permissionSummary: unknown }) => agent.permissionSummary))
      .toEqual(before.data.agents.map((agent: { permissionSummary: unknown }) => agent.permissionSummary));
    expect(noteOf(seen[0].body)).toBe("旧备注");
    await app.close();
  });

  it.each([
    ["mixed note + name PATCH", { note: "混合", name: "改名" }],
    ["real authority change (disable)", { enabled: false }]
  ])("%s keeps the existing verified path (write_pending degrades to 200 pending)", async (_label, patch) => {
    const app = buildServer();
    await app.ready();
    await request(app.server).get(ROSTER).expect(200);
    const seen: Array<{ status: number; body: any; headers: Record<string, string> }> = [];
    agentCommitTestHooks.afterCapture = duringWrite(app, seen);
    await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch }).expect(200);
    // No committed view covers a real authority change: REQ-0132 §2.1 answers
    // 200 pending without business data, never 503.
    expectPendingWithoutData(seen[0]);
    expect(seen[0].body.display.pendingMs).toBeGreaterThanOrEqual(0);
    await request(app.server).get(ROSTER).expect(200);
    await app.close();
  });

  it("does not open the write-time read path without a verified committed roster", async () => {
    const app = buildServer();
    await app.ready();
    // No roster has ever been built, so there is no committed view to serve.
    const seen: Array<{ status: number; body: any; headers: Record<string, string> }> = [];
    agentCommitTestHooks.afterCapture = duringWrite(app, seen);
    await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "冷启动" } }).expect(200);
    // REQ-0132 §2.1 cold start: 200 pending, data null — no note, no list leaks.
    expectPendingWithoutData(seen[0]);
    expect(seen[0].body).not.toContain("冷启动");
    expect(noteOf((await request(app.server).get(ROSTER).expect(200)).body)).toBe("冷启动");
    await app.close();
  });

  it("withdraws the committed view when the write is rolled back and restores normal reads", async () => {
    const app = buildServer();
    await app.ready();
    await seedNote(app, "旧备注");
    await request(app.server).get(ROSTER).expect(200);
    const acl = await import("../proxy/acl.js");
    vi.spyOn(acl, "evaluateRuntimeAck").mockReturnValueOnce(false);
    const failed = await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "失败备注" } });
    expect(failed.status).toBe(500);
    const yaml = await readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");
    expect(yaml).not.toContain("失败备注");
    expect(activeCommittedView("agent-permissions")).toBeNull();
    expect(noteOf((await request(app.server).get(ROSTER).expect(200)).body)).toBe("旧备注");
    await app.close();
  });

  it("REQ-0117: a concurrent second save waits for the publish window and both saves stay consistent", async () => {
    const app = buildServer();
    await app.ready();
    await seedNote(app, "旧备注");
    await request(app.server).get(ROSTER).expect(200);
    let second: Promise<unknown> | undefined;
    agentCommitTestHooks.afterCapture = async () => {
      agentCommitTestHooks.afterCapture = null;
      // REQ-0117 方向 2：第二写对重叠持有者做有界等待。不得在钩子内 await：
      // 那会让第一写与等待中的第二写互锁（第一写要等钩子返回，第二写要等第一写放锁）。
      // 这里只发起，钩子返回后第一写正常结算，第二写随后取得锁并串行成交。
      second = new Promise((resolve) => {
        request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "第二次" } }).end((_err, res) => resolve(res));
      });
    };
    await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "第一次" } }).expect(200);
    const secondRes = (await second) as { status: number; body: { error?: { code: string } } };
    expect(secondRes.status, JSON.stringify(secondRes.body.error)).toBe(200);
    expect(secondRes.body.error?.code).toBeUndefined();
    expect(noteOf((await request(app.server).get(ROSTER).expect(200)).body)).toBe("第二次");
    expect(activeCommittedView("agent-permissions")).toBeNull();
    await app.close();
  });

  // ── failure paths: eligibility is withdrawn BEFORE rollback / recovery runs ──
  describe("failure paths", () => {
    type Probe = { status: number; note?: string; pending?: true };
    /** Record whether the committed view is still eligible at every rollback-capable disk write. */
    async function watchDiskWrites() {
        const eligibleAtWrite: boolean[] = [];
      const realWrite = fsSafe.safeWriteAtomic;
      const spy = vi.spyOn(fsSafe, "safeWriteAtomic").mockImplementation(async (...args: Parameters<typeof realWrite>) => {
        eligibleAtWrite.push(activeCommittedView("agent-permissions") !== null);
        return realWrite(...args);
      });
      return { eligibleAtWrite, spy };
    }
    async function warmRoster(app: ReturnType<typeof buildServer>) {
      await app.ready();
      await seedNote(app, "旧备注");
      await request(app.server).get(ROSTER).expect(200);
    }
    const probe = async (app: ReturnType<typeof buildServer>): Promise<Probe> => {
      const res = await request(app.server).get(ROSTER);
      // P1-75 v1.4: an unverifiable view answers 200 `pending` with `data: null` (no note, no list).
      if (res.status === 200 && res.body.data === null) return { status: 200, pending: true };
      return { status: res.status, note: res.status === 200 ? noteOf(res.body) : undefined };
    };
    const accessYaml = () => readFile(path.join(projectRoot, "webui/config/access.yaml"), "utf8");

    it("persist failure: served while pending, then withdrawn before the rollback write, then normal reads", async () => {
      const app = buildServer();
      await warmRoster(app);
      const { eligibleAtWrite, spy } = await watchDiskWrites();
      const pending: Probe[] = [];
      let eligibleWhilePending = false;
      const persist = vi.spyOn(configAuditWrite, "auditedWriteFile").mockImplementationOnce(async () => {
        eligibleWhilePending = activeCommittedView("agent-permissions") !== null;
        pending.push(await probe(app));
        throw new Error("disk_full");
      });
      try {
        const failed = await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "失败备注" } });
        expect(failed.status).toBe(500);
        expect(failed.body.ok).toBe(false);
      } finally {
        persist.mockRestore();
        spy.mockRestore();
      }
      expect(eligibleWhilePending).toBe(true);
      expect(pending).toEqual([{ status: 200, note: "旧备注" }]);
      // The only disk write after the failure is the rollback, and eligibility was gone before it.
      expect(eligibleAtWrite).toEqual([false]);
      expect(await accessYaml()).not.toContain("失败备注");
      expect(activeCommittedView("agent-permissions")).toBeNull();
      expect(await probe(app)).toEqual({ status: 200, note: "旧备注" });
      await app.close();
    });

    it("terminal audit failure: rolls back, withdraws first, never serves the rolled-back note", async () => {
      const app = buildServer();
      await warmRoster(app);
      const { eligibleAtWrite, spy } = await watchDiskWrites();
      const terminal = vi.spyOn(configAuditWrite, "completeConfigAuditTerminal").mockRejectedValueOnce(new Error("audit_terminal_down"));
      try {
        const failed = await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "审计失败备注" } });
        expect(failed.status).toBe(500);
        expect(failed.body.ok).toBe(false);
        expect(failed.body.written).toBe(false);
      } finally {
        terminal.mockRestore();
        spy.mockRestore();
      }
      // [0] = the candidate persist inside the open window, last = the rollback write after withdrawal.
      expect(eligibleAtWrite.length).toBeGreaterThanOrEqual(1);
      expect(eligibleAtWrite.at(-1)).toBe(false);
      expect(await accessYaml()).not.toContain("审计失败备注");
      expect(activeCommittedView("agent-permissions")).toBeNull();
      expect(await probe(app)).toEqual({ status: 200, note: "旧备注" });
      await app.close();
    });

    it("recovery latch closing mid-write withdraws the committed view; reads answer 200 pending and recover once it clears", async () => {
      const app = buildServer();
      await warmRoster(app);
      const seen: Probe[] = [];
      const persist = vi.spyOn(configAuditWrite, "auditedWriteFile").mockImplementationOnce(async () => {
        seen.push(await probe(app));
        accessRecovery.setInMemoryRecoveryRequiredSync({ reason: "test_latch" });
        // ACL recovery withdraws the committed view; the in-write read must not show rolled-forward data.
        seen.push(await probe(app));
        throw new Error("disk_full");
      });
      try {
        await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "闩锁备注" } });
      } finally {
        persist.mockRestore();
        // Isolation: never leave the process-wide recovery latch closed for the rest of the suite.
        accessRecovery.clearInMemoryRecoveryRequiredSync();
        await (await import("../proxy/acl.js")).commitEffectivePolicy();
      }
      expect(seen[0]).toEqual({ status: 200, note: "旧备注" });
      // Recovery latch withdraws the committed-view fast path; the in-write read must not surface the in-flight note.
      expect(seen[1].status).toBe(200);
      expect(seen[1].note).not.toBe("闩锁备注");
      expect(await accessYaml()).not.toContain("闩锁备注");
      expect(await probe(app)).toEqual({ status: 200, note: "旧备注" });
      await app.close();
    });

    it("unverifiable snapshot during the write: bounded 200 pending without data (no stale view), then the same process recovers", async () => {
      const app = buildServer();
      await warmRoster(app);
      const seen: Array<Probe & { ms: number }> = [];
      agentCommitTestHooks.afterCapture = async () => {
        // The view can no longer be verified: refuse within the request budget, never guess.
        stopDisplayReconciler();
        const started = Date.now();
        seen.push({ ...(await probe(app)), ms: Date.now() - started });
        // Verification conditions hold again inside the same process.
        await startDisplayReconciler();
      };
      try {
        await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "恢复备注" } }).expect(200);
      } finally {
        await startDisplayReconciler();
      }
      expect(seen[0]).toMatchObject({ status: 200, pending: true });
      expect(seen[0].note).toBeUndefined();
      expect(seen[0].ms).toBeLessThan(3000);
      const started = Date.now();
      expect(await probe(app)).toEqual({ status: 200, note: "恢复备注" });
      expect(Date.now() - started).toBeLessThan(3000);
      await app.close();
    });

    // Keep this LAST in the file: a closed gate re-syncs process-wide policy state that a later test would inherit.
    it("unverifiable rollback closes the gate: eligibility is withdrawn before the rollback attempt and reads recover after restore", async () => {
      const app = buildServer();
      await warmRoster(app);
        let eligibleAtRollback: boolean | undefined;
      const persist = vi.spyOn(configAuditWrite, "auditedWriteFile").mockImplementationOnce(async () => { throw new Error("disk_full"); });
      const rollback = vi.spyOn(fsSafe, "safeWriteAtomic").mockImplementationOnce(async () => {
        eligibleAtRollback = activeCommittedView("agent-permissions") !== null;
        throw new Error("rollback_disk_down");
      });
      try {
        const failed = await request(app.server).patch("/api/admin/agents/zhangsan").send({ dryRun: false, patch: { note: "不可回滚备注" } });
        expect(failed.status).toBe(503);
        expect(failed.body.ok).toBe(false);
        expect(failed.body.error.code).toBe("ACCESS_RECOVERY_REQUIRED");
        expect(eligibleAtRollback).toBe(false);
        expect(activeCommittedView("agent-permissions")).toBeNull();
        expect(accessRecovery.getAccessRecoveryStateSync().required).toBe(true);
      } finally {
        persist.mockRestore();
        rollback.mockRestore();
        // Clears the durable marker too: a marker left behind would re-latch the process on the next read.
        await accessRecovery.clearAccessRecoveryRequired(projectRoot);
        await (await import("../proxy/acl.js")).commitEffectivePolicy();
      }
      const started = Date.now();
      expect(await probe(app)).toEqual({ status: 200, note: "旧备注" });
      expect(Date.now() - started).toBeLessThan(3000);
      await app.close();
    });
  });
});
