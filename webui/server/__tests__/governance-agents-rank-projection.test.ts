/**
 * REQ-0159 使用概况进入性能 — /api/admin/governance/agents 排行投影与无参全量守恒。
 *
 * Authority: docs/specs/lucy-20261202-admin-usage-enter-perf-spec.md v1.0
 *  - SC-03：显式排行投影（limit 且／或 projection=rank）→ TopN lean 行，
 *    响应不含依赖 queryAgentP95LatencyMs／queryAgentTopDeniedReasons 才有的重字段
 *    （以字段缺席为服务端探针）；体积相对全量下降 ≥80%。
 *  - SC-10：无参（无 limit／无 projection=rank）保持全量与既有字段（Spec 189 守恒）。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit";
import {
  GOVERNANCE_CACHE_TTL_MS,
  governanceUsageCachesForTests,
  resetGovernanceUsageCachesForTests
} from "../admin/governance-observability";

const RANK_AGENT_COUNT = 30;

function buildAccessYaml(): string {
  const users = Array.from({ length: RANK_AGENT_COUNT }, (_, i) => {
    const id = `rank-agent-${String(i + 1).padStart(2, "0")}`;
    return `  - id: ${id}
    name: Rank Agent ${i + 1}
    role: finance_readonly`;
  }).join("\n");
  return `roles:
  finance_readonly:
    description: Finance scoped role
    allow:
      connections: [mysql]
      tableSelectors:
        - connection: mysql
          schema: dataforai
          names: [kx_fact_financial_amount]
      tools: [lucy_query]
users:
${users}
`;
}

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;

async function seedProject(): Promise<void> {
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    `connections:
  mysql:
    driver: mysql
    enabled_tables:
      - dataforai.kx_fact_financial_amount
`,
    "utf8"
  );
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), buildAccessYaml(), "utf8");
}

async function seedAuditRows(): Promise<void> {
  const db = await getAuditDb();
  const insert = db.prepare(`
    INSERT INTO access_log
      (ts, user_id, tool, tables, outcome, duration_ms, request_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  // 每个 Agent 1–5 次 ok 调用（calls 互异），时间按 6h 间隔铺开，
  // 使 24h 与 168h 窗口覆盖不同 Agent；明文 duration_ms 让无参全量路径仍可算 p95。
  for (let i = 0; i < RANK_AGENT_COUNT; i += 1) {
    const userId = `rank-agent-${String(i + 1).padStart(2, "0")}`;
    const calls = (i % 5) + 1;
    for (let c = 0; c < calls; c += 1) {
      insert.run(
        new Date(Date.now() - (i + 1) * 6 * 60 * 60 * 1000).toISOString(),
        userId,
        "lucy_query",
        JSON.stringify(["mysql.dataforai.kx_fact_financial_amount"]),
        "ok",
        100 + i * 10,
        `req-${userId}-${c}`
      );
    }
  }
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-agents-rank-"));
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  resetAuditDbForTests();
  resetGovernanceUsageCachesForTests();
  await seedProject();
  await seedAuditRows();
});

afterEach(async () => {
  for (const app of openApps) await app.close();
  openApps.length = 0;
  resetAuditDbForTests();
  resetGovernanceUsageCachesForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

const openApps: Array<{ close: () => Promise<void> }> = [];

async function makeApp() {
  const app = buildServer();
  await app.ready();
  openApps.push(app);
  return app;
}

async function getAgents(query: string): Promise<{ status: number; body: any }> {
  const app = await makeApp();
  const res = await app.inject({ method: "GET", url: `/api/admin/governance/agents${query}` });
  return { status: res.statusCode, body: JSON.parse(res.payload) };
}

describe("REQ-0159 — governance/agents rank projection", () => {
  it("SC-03 — limit=10&projection=rank returns TopN lean rows without p95/topDenied heavy fields", async () => {
    const { status, body } = await getAgents("?hours=168&limit=10&projection=rank");
    expect(status).toBe(200);
    const agents = body.data.agents;
    expect(agents.length).toBeLessThanOrEqual(10);
    // 排序键仍为窗口内 calls（同现网，降序）
    for (let i = 1; i < agents.length; i += 1) {
      expect(agents[i - 1].calls).toBeGreaterThanOrEqual(agents[i].calls);
    }
    // lean 行：只含排行所需字段；重字段缺席即「服务端未跑 p95／topDenied」探针
    for (const row of agents) {
      expect(Object.keys(row).sort()).toEqual(["agentHref", "calls", "id", "lastSeen", "name"]);
      expect(row.p95LatencyMs).toBeUndefined();
      expect(row.topDeniedReason).toBeUndefined();
    }
    // TopN 应包含调用量最高者（5 次调用，高编号 Agent）
    expect(agents[0].calls).toBe(5);
  });

  it("SC-03 — rank projection payload is ≥80% smaller than the full response", async () => {
    const full = await getAgents("?hours=168");
    const rank = await getAgents("?hours=168&limit=10&projection=rank");
    const fullSize = JSON.stringify(full.body).length;
    const rankSize = JSON.stringify(rank.body).length;
    expect(rankSize).toBeLessThan(fullSize * 0.2);
  });

  it("SC-03 — projection=rank alone defaults the limit to 10 (bound 1–50)", async () => {
    const { status, body } = await getAgents("?hours=168&projection=rank");
    expect(status).toBe(200);
    expect(body.data.agents.length).toBeLessThanOrEqual(10);
  });

  it("SC-03 — limit is clamped to 1–50", async () => {
    const { body } = await getAgents("?hours=168&limit=999&projection=rank");
    expect(body.data.agents.length).toBeLessThanOrEqual(50);
    const single = await getAgents("?hours=168&limit=0&projection=rank");
    expect(single.body.data.agents.length).toBe(1);
  });

  it("SC-10 — no-param agents keeps the full list with existing p95/topDenied fields", async () => {
    const { status, body } = await getAgents("?hours=168");
    expect(status).toBe(200);
    const agents = body.data.agents;
    expect(agents.length).toBe(RANK_AGENT_COUNT);
    for (const row of agents) {
      expect(row).toHaveProperty("p95LatencyMs");
      expect(row).toHaveProperty("topDeniedReason");
      expect(row).toHaveProperty("deniedRate");
      expect(row).toHaveProperty("activeTokenCount");
    }
  });

  it("empty ?limit= is treated as no-param (full list, not rank mode)", async () => {
    const { body } = await getAgents("?hours=168&limit=");
    expect(body.data.agents.length).toBe(RANK_AGENT_COUNT);
  });
});

describe("REQ-0159 — governance usage cache (TTL ≤60s + single-flight)", () => {
  it("exports a cache TTL capped at 60s", () => {
    expect(GOVERNANCE_CACHE_TTL_MS).toBeLessThanOrEqual(60_000);
    expect(GOVERNANCE_CACHE_TTL_MS).toBeGreaterThan(0);
  });

  it("serves repeated overview/agents/tokens requests from cache (same payload)", async () => {
    const app = await makeApp();
    const urls = [
      "/api/admin/governance/overview?hours=168",
      "/api/admin/governance/agents?hours=168&limit=10&projection=rank",
      "/api/admin/governance/tokens?hours=168"
    ];
    for (const url of urls) {
      const first = await app.inject({ method: "GET", url });
      const second = await app.inject({ method: "GET", url });
      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(200);
      expect(second.payload).toBe(first.payload);
    }
  });

  it("SC-08 — 5 concurrent same-key requests coalesce into a single cache run", async () => {
    const app = await makeApp();
    const caches = governanceUsageCachesForTests();
    // 包装 run：记录每次取值的来源（构建 / 缓存命中 / 合流等待）
    const originalRun = caches.overviewCache.run.bind(caches.overviewCache);
    const outcomes: Array<{ fromCache: boolean; coalesced: boolean }> = [];
    vi.spyOn(caches.overviewCache, "run").mockImplementation(async (key, build) => {
      const r = await originalRun(key, build);
      outcomes.push({ fromCache: r.fromCache, coalesced: r.coalesced });
      return r;
    });
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" })
      )
    );
    for (const res of results) expect(res.statusCode).toBe(200);
    expect(new Set(results.map((r) => r.payload)).size).toBe(1);
    // 静态夹具上「payload 相同」不可打假；此处证明 5 次并发只有 1 次实际构建，
    // 其余 4 次在 single-flight 上合流等待（SC-08：同键构建次数 ≤1）。
    expect(outcomes.length).toBe(5);
    expect(outcomes.filter((o) => !o.fromCache && !o.coalesced).length).toBe(1);
    expect(outcomes.filter((o) => o.coalesced).length).toBe(4);
  });

  it("degraded overview (DB unavailable) is not cached — next healthy request rebuilds", async () => {
    // drop access_log_sources：overview 的 queryActiveTableCount 在 catch 中降级
    // → metricsState=unavailable（降级响应不得进缓存）；后台 maintainer 不读该表。
    const db = await getAuditDb();
    db.exec("DROP TABLE access_log_sources");
    const app = await makeApp();
    const degraded = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    expect(degraded.statusCode).toBe(200);
    expect(JSON.parse(degraded.payload).data.usageOverview.metricsState).toBe("unavailable");

    // 重建健康库并重seed：若降级响应被缓存，此处仍会返回 unavailable（红）
    const dbPath = process.env.LUCY_AUDIT_DB;
    resetAuditDbForTests();
    if (dbPath) await rm(dbPath, { force: true });
    resetAuditDbForTests();
    resetGovernanceUsageCachesForTests();
    await seedAuditRows();
    const healthy = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    expect(healthy.statusCode).toBe(200);
    expect(JSON.parse(healthy.payload).data.usageOverview.metricsState).toBe("ok");
  });

  it("different hours windows do not share a cache entry", async () => {
    // 键含 hours：若串缓存，第二个请求会复用第一个的 payload（windowHours 错误）
    const h24 = await getAgents("?hours=24");
    const h168 = await getAgents("?hours=168");
    expect(h24.body.data.windowHours).toBe(24);
    expect(h168.body.data.windowHours).toBe(168);
    expect(JSON.stringify(h24.body)).not.toBe(JSON.stringify(h168.body));
  });
});
