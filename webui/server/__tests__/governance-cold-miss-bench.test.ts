/**
 * REQ-0159 Plan 步骤 4 — 冷 miss 分列测量（本地基准，非 UAT）。
 *
 * 无 Docker 规模档时，用本基准在进程内近似规模档（默认配置 Agent 250 + 7d 窗口
 * 审计行）分列记录 overview／agents（全量 vs 排行投影）／tokens 的单次冷构建
 * 墙钟，说明 SC-05 预算的剩余风险。仅输出测量值，不做 UAT 判定（UEP-05 未跑）。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../index";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit";
import { governanceUsageCachesForTests, resetGovernanceUsageCachesForTests } from "../admin/governance-observability";
import { createInferredTurnMaintainer, inferredRebuildStatus } from "../admin/inferred-turn-maintainer";
import { INFERRED_TURN_REBUILD_LOOKBACK_HOURS, rebuildInferredTurns } from "../proxy/audit";

// 日常基准默认 250 个 Agent。用 LUCY_UEP_BENCH_AGENTS=500 对照原规模，正式 UEP-05 另行验收。
const AGENT_COUNT = Number(process.env.LUCY_UEP_BENCH_AGENTS ?? 250);
const CALLS_PER_AGENT = Number(process.env.LUCY_UEP_BENCH_CALLS ?? 6); // 默认 1500 行 / 7d 窗

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-usage-bench-"));
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  resetAuditDbForTests();
  resetGovernanceUsageCachesForTests();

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
  const users = Array.from({ length: AGENT_COUNT }, (_, i) =>
    `  - id: bench-agent-${String(i + 1).padStart(3, "0")}\n    name: Bench Agent ${i + 1}\n    role: finance_readonly`
  ).join("\n");
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    `roles:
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
`,
    "utf8"
  );

  const db = await getAuditDb();
  const insert = db.prepare(`
    INSERT INTO access_log
      (ts, user_id, tool, tables, outcome, duration_ms, request_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < AGENT_COUNT; i += 1) {
    const userId = `bench-agent-${String(i + 1).padStart(3, "0")}`;
    for (let c = 0; c < CALLS_PER_AGENT; c += 1) {
      insert.run(
        new Date(Date.now() - ((i * CALLS_PER_AGENT + c) % 168) * 60 * 60 * 1000).toISOString(),
        userId,
        "lucy_query",
        JSON.stringify(["mysql.dataforai.kx_fact_financial_amount"]),
        "ok",
        50 + ((i + c) % 40) * 10,
        `req-${userId}-${c}`
      );
    }
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  resetAuditDbForTests();
  resetGovernanceUsageCachesForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0159 — cold-miss per-endpoint wall clock (local bench, NOT UEP-05)", () => {
  it(`measures cold build per endpoint at ${AGENT_COUNT} configured agents`, async () => {
    // Vitest waits for the first audit rebuild inside Fastify's ready hook.
    // Run the real pass inside the test budget, before that hook's 10 s deadline.
    // This prepares only the audit fixture. It does not test a production cold boot.
    const fixture = createInferredTurnMaintainer({
      getDb: getAuditDb,
      rebuild: (userId) => rebuildInferredTurns(userId, { lookbackHours: INFERRED_TURN_REBUILD_LOOKBACK_HOURS })
    });
    const started = performance.now();
    await fixture.catchUp();
    const rebuildMs = performance.now() - started;
    expect(fixture.status().complete).toBe(true);
    const db = await getAuditDb();
    const covered = db.prepare(`
      SELECT COUNT(*) AS agents FROM inferred_rebuild_state s
      JOIN (SELECT user_id, MAX(id) AS newest FROM access_log GROUP BY user_id) a USING (user_id)
      WHERE s.status = 'complete' AND CAST(s.watermark AS INTEGER) >= a.newest
    `).get();
    expect(covered).toEqual({ agents: AGENT_COUNT });

    const app = buildServer();
    const readyStart = performance.now();
    try {
      await app.ready();
      const readyMs = performance.now() - readyStart;
      // The server's own startup scan must find the committed watermarks current.
      expect(inferredRebuildStatus()).toEqual({ complete: true, pendingUsers: 0, lastCompletedAt: null });
      const urls = [
        ["overview", "/api/admin/governance/overview?hours=168", "overviewCache"],
        ["agents(rank)", "/api/admin/governance/agents?hours=168&limit=10&projection=rank", "agentsRankCache"],
        ["agents(full)", "/api/admin/governance/agents?hours=168", "agentsFullCache"],
        ["tokens", "/api/admin/governance/tokens?hours=168", "tokensCache"]
      ] as const;
      const results: Array<[string, number, number]> = [];
      for (const [name, url, cache] of urls) {
        resetGovernanceUsageCachesForTests();
        const run = vi.spyOn(governanceUsageCachesForTests()[cache], "run");
        const startedAt = performance.now();
        const res = await app.inject({ method: "GET", url });
        const wallMs = performance.now() - startedAt;
        expect(res.statusCode).toBe(200);
        expect(run).toHaveBeenCalledTimes(1);
        expect(await run.mock.results[0].value).toMatchObject({ fromCache: false, coalesced: false });
        const { data } = res.json();
        if (cache === "overviewCache") {
          expect(data.usageOverview).toMatchObject({ agentCount: AGENT_COUNT, calls: AGENT_COUNT * CALLS_PER_AGENT });
        }
        if (cache === "agentsRankCache") expect(data.agents).toHaveLength(Math.min(10, AGENT_COUNT));
        if (cache === "agentsFullCache") expect(data.agents).toHaveLength(AGENT_COUNT);
        results.push([name, wallMs, res.payload.length]);
      }
      // 热路径对照（命中缓存）：先冷填 overview，再测同键 hit
      resetGovernanceUsageCachesForTests();
      const overview = vi.spyOn(governanceUsageCachesForTests().overviewCache, "run");
      const fill = await app.inject({ method: "GET", url: urls[0][1] });
      expect(fill.statusCode).toBe(200);
      const hotStartedAt = performance.now();
      const hot = await app.inject({ method: "GET", url: urls[0][1] });
      const hotMs = performance.now() - hotStartedAt;
      expect(hot.statusCode).toBe(200);
      expect(overview).toHaveBeenCalledTimes(2);
      expect(await overview.mock.results[0].value).toMatchObject({ fromCache: false, coalesced: false });
      expect(await overview.mock.results[1].value).toMatchObject({ fromCache: true, coalesced: false });

      const lines = results.map(([name, ms, bytes]) => `  ${name}: ${ms.toFixed(1)} ms, ${(bytes / 1024).toFixed(1)} KiB`);
      console.log(`[REQ-0159 cold-miss bench @ ${AGENT_COUNT} agents / ${AGENT_COUNT * CALLS_PER_AGENT} rows]\n  audit rebuild: ${rebuildMs.toFixed(1)} ms, ready after rebuild: ${readyMs.toFixed(1)} ms\n${lines.join("\n")}\n  overview hot(hit): ${hotMs.toFixed(1)} ms`);
      // 排行投影相对全量 ≥80% 体积下降（SC-03 同口径，规模档下复核）
      const rankBytes = results.find(([n]) => n === "agents(rank)")?.[2] ?? 0;
      const fullBytes = results.find(([n]) => n === "agents(full)")?.[2] ?? 0;
      expect(rankBytes).toBeLessThan(fullBytes * 0.2);
    } finally {
      const closeStart = performance.now();
      await app.close();
      console.log(`[REQ-0159] close: ${(performance.now() - closeStart).toFixed(1)} ms`);
    }
  }, 60_000);
});
