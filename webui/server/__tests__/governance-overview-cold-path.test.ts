/**
 * REQ-0159 续作 — overview／tokens 冷路径收束（可打假）。
 *
 * Authority: docs/specs/lucy-20261202-admin-usage-enter-perf-spec.md SC-05；
 * Plan 步骤 4：合并 access_log 扫描、p95 单趟、sources 优先、tokens 单趟聚合。
 * 口径守恒：Default Usage、p95 nearest-rank、activeTable 双源、lastUsed 全历史。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../index";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit";
import { resetGovernanceUsageCachesForTests } from "../admin/governance-observability";
import { runGovernanceAuditQueries } from "../admin/governance-audit-core";

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousEvalDb: string | undefined;

function hoursAgoIso(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

/** Overview 主聚合路径：不含 daily-question-kpi／sources 表专用查询。 */
function isOverviewUsageScan(sql: string): boolean {
  const normalized = sql.replace(/\s+/g, " ");
  if (!/\bFROM access_log\b/i.test(normalized)) return false;
  if (/\baccess_log_sources\b/i.test(normalized) && !/\bjson_each\b/i.test(normalized)) return false;
  if (/\blucy_session_id\b/i.test(normalized)) return false;
  if (/\bconversation_turns\b/i.test(normalized)) return false;
  return true;
}

async function seedMinimalAccess() {
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, ".ktx-ui", "eval"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    `connections:
  mysql:
    driver: mysql
    enabled_tables:
      - dataforai.kx_fact_financial_amount
      - dataforai.orphan_only_table
`,
    "utf8"
  );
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
          names: [kx_fact_financial_amount, orphan_only_table]
      tools: [lucy_query]
users:
  - id: agent-a
    name: Agent A
    enabled: true
    role: finance_readonly
    tokens:
      - hash: sha256:abc123def4560000000000000000000000000000000000000000000000000000
        label: active-token
  - id: agent-b
    name: Agent B
    role: finance_readonly
    tokens:
      - hash: sha256:deadbeef99990000000000000000000000000000000000000000000000000000
        label: stale-token
`,
    "utf8"
  );
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-overview-cold-"));
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousEvalDb = process.env.LUCY_EVAL_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  process.env.LUCY_EVAL_DB = path.join(projectRoot, ".ktx-ui", "eval", "eval.sqlite");
  resetAuditDbForTests();
  resetGovernanceUsageCachesForTests();
  await seedMinimalAccess();
});

afterEach(async () => {
  resetAuditDbForTests();
  resetGovernanceUsageCachesForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousEvalDb === undefined) delete process.env.LUCY_EVAL_DB;
  else process.env.LUCY_EVAL_DB = previousEvalDb;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0159 — overview cold-path aggregate consolidation", () => {
  it("computes nearest-rank p95 and core KPIs from consolidated scans (≤3 usage-path prepares)", async () => {
    const db = await getAuditDb();
    const insert = db.prepare(`
      INSERT INTO access_log
        (ts, user_id, token_hash_prefix, tool, tables, outcome, duration_ms, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    // 20 durations 10..200 step 10 → ceil(20*0.95)-1 = 18 → 190
    // Seed sources so popularTables stays on access_log_sources（规模档主路径，不触发 json_each 回退）。
    const insertSource = db.prepare(`
      INSERT INTO access_log_sources
        (access_log_id, ts, user_id, tool, connection_id, schema_name, source_name,
         physical_table, extraction_method, confidence, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const seedTs = hoursAgoIso(1);
    for (let i = 1; i <= 20; i += 1) {
      insert.run(
        seedTs,
        "agent-a",
        "sha256:abc123def456",
        "lucy_query",
        JSON.stringify([]),
        "ok",
        i * 10,
        `req-p95-${i}`
      );
      insertSource.run(
        i,
        seedTs,
        "agent-a",
        "lucy_query",
        "mysql",
        "dataforai",
        "kx_fact_financial_amount",
        "mysql.dataforai.kx_fact_financial_amount",
        "acl",
        "high",
        seedTs
      );
    }

    let usageScans = 0;
    const originalPrepare = db.prepare.bind(db);
    (db as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
      if (isOverviewUsageScan(sql)) usageScans += 1;
      return originalPrepare(sql);
    }) as typeof db.prepare;

    const app = buildServer();
    await app.ready();
    resetGovernanceUsageCachesForTests();
    usageScans = 0;
    const res = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    expect(res.statusCode).toBe(200);
    const usage = JSON.parse(res.payload).data.usageOverview;
    expect(usage).toMatchObject({
      calls: 20,
      denied: 0,
      p95LatencyMs: 190,
      avgLatencyMs: 105,
      activeAgentCount: 1,
      activeTokenCount: 1,
      metricsState: "ok"
    });
    expect(usageScans).toBeLessThanOrEqual(3);
    await app.close();
  });

  it("keeps hybrid activeTableCount when sources and extra tables JSON both contribute", async () => {
    const db = await getAuditDb();
    const hybridTs = hoursAgoIso(1);
    db.prepare(`
      INSERT INTO access_log
        (ts, user_id, token_hash_prefix, tool, tables, outcome, duration_ms, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      hybridTs,
      "agent-a",
      "sha256:abc123def456",
      "lucy_query",
      JSON.stringify(["mysql.dataforai.orphan_only_table"]),
      "ok",
      40,
      "req-hybrid"
    );
    db.prepare(`
      INSERT INTO access_log_sources
        (access_log_id, ts, user_id, tool, connection_id, schema_name, source_name,
         physical_table, extraction_method, confidence, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      1,
      hybridTs,
      "agent-a",
      "lucy_query",
      "mysql",
      "dataforai",
      "kx_fact_financial_amount",
      "mysql.dataforai.kx_fact_financial_amount",
      "acl",
      "high",
      hybridTs
    );

    const app = buildServer();
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload).data;
    expect(body.usageOverview.activeTableCount).toBe(2);
    expect(body.tableStatsSource).toBe("access_log_sources");
    expect(body.popularTables[0].table).toBe("mysql.dataforai.kx_fact_financial_amount");
    await app.close();
  });

  it("keeps activity counts when latency columns are missing", async () => {
    const db = await getAuditDb();
    db.prepare(`
      INSERT INTO access_log
        (ts, user_id, token_hash_prefix, tool, tables, outcome, duration_ms, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      hoursAgoIso(1),
      "agent-a",
      "sha256:abc123def456",
      "lucy_query",
      JSON.stringify([]),
      "ok",
      55,
      "req-ok"
    );
    db.exec("ALTER TABLE access_log RENAME COLUMN duration_ms TO duration_ms_hidden");

    const app = buildServer();
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    expect(res.statusCode).toBe(200);
    const usage = JSON.parse(res.payload).data.usageOverview;
    expect(usage.p95LatencyMs).toBeNull();
    expect(usage.avgLatencyMs).toBeNull();
    expect(usage.metricsState).toBe("unavailable");
    expect(usage.activeAgentCount).toBe(1);
    expect(usage.activeTokenCount).toBe(1);
    expect(usage.calls).toBe(1);
    await app.close();
  });
});

describe("REQ-0159 — tokens single-pass lastUsed + window activity", () => {
  it("preserves all-history lastUsed while windowing active/calls in one access_log scan", async () => {
    const db = await getAuditDb();
    const insert = db.prepare(`
      INSERT INTO access_log
        (ts, user_id, token_hash_prefix, tool, tables, outcome, duration_ms, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const oldTs = hoursAgoIso(400); // outside 168h window
    const newTs = hoursAgoIso(2);
    insert.run(oldTs, "agent-b", "sha256:deadbeef9999", "lucy_query", JSON.stringify([]), "ok", 10, "req-old");
    insert.run(newTs, "agent-a", "sha256:abc123def456", "lucy_query", JSON.stringify([]), "ok", 20, "req-new");

    let tokenScans = 0;
    const originalPrepare = db.prepare.bind(db);
    (db as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
      const normalized = sql.replace(/\s+/g, " ");
      if (/\bFROM access_log\b/i.test(normalized) && /\btoken_hash_prefix\b/i.test(normalized)) {
        tokenScans += 1;
      }
      return originalPrepare(sql);
    }) as typeof db.prepare;

    const app = buildServer();
    await app.ready();
    resetGovernanceUsageCachesForTests();
    tokenScans = 0;
    const res = await app.inject({ method: "GET", url: "/api/admin/governance/tokens?hours=168" });
    expect(res.statusCode).toBe(200);
    const tokens = JSON.parse(res.payload).data.tokens as Array<{
      agentId: string;
      lastUsed: string | null;
      activeInWindow: boolean;
      calls: number;
      stale: boolean;
    }>;
    const agentA = tokens.find((row) => row.agentId === "agent-a");
    const agentB = tokens.find((row) => row.agentId === "agent-b");
    expect(agentA).toMatchObject({ activeInWindow: true, calls: 1, stale: false });
    expect(agentA?.lastUsed).toBeTruthy();
    expect(agentB).toMatchObject({ activeInWindow: false, calls: 0, stale: true });
    expect(agentB?.lastUsed).toBe(oldTs);
    // REQ-0314 PR2 ASPG-11: the token aggregate moved off the main thread into
    // the read-only governance-audit worker → 0 main-thread scans.
    expect(tokenScans).toBe(0);
    await app.close();

    // The single-access_log-scan property is preserved inside the pure core.
    const coreStatements: string[] = [];
    const countingDb = {
      prepare(sql: string) {
        coreStatements.push(sql);
        return db.prepare(sql);
      }
    } as unknown as typeof db;
    runGovernanceAuditQueries(
      { kinds: ["token-usage-maps"], hours: 168, nowIso: new Date().toISOString() },
      countingDb
    );
    expect(
      coreStatements.filter((sql) => /\bFROM access_log\b/i.test(sql))
    ).toHaveLength(1);
  });
});
