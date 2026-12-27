import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../index";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit";
import { resetGovernanceUsageCachesForTests } from "../admin/governance-observability";
import { resetEvalDb } from "../eval/db";

let projectRoot: string;
let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousEvalDb: string | undefined;

const ACCESS_YAML = `roles:
  finance_readonly:
    description: Finance scoped role
    allow:
      connections: [mysql]
      tableSelectors:
        - connection: mysql
          schema: dataforai
          names: [kx_fact_financial_amount]
      tools: [lucy_query]
  broken_role:
    description: Missing tool scope
    allow:
      tableSelectors: []
      tools: []
  wildcard_role:
    description: Legacy wildcard
    allow:
      tables: ["*"]
      tools: ["*"]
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
    role: wildcard_role
    tokens:
      - hash: sha256:deadbeef99990000000000000000000000000000000000000000000000000000
        label: stale-token
defaults:
  sensitive_table_prefixes:
    - dataforai.kx_
`;

function hoursAgoIso(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

async function seedProject() {
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, ".ktx-ui", "eval"), { recursive: true });
  // Spec 182 — selector matches intersect with the connection's enabled_tables.
  // The finance_readonly selector targets dataforai.kx_fact_financial_amount
  // on connection "mysql", so that table must appear in enabled_tables.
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
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
}

async function insertAuditFixture(options?: { withSources?: boolean; extraTablesOnly?: boolean }) {
  const withSources = options?.withSources !== false;
  const db = await getAuditDb();
  const insert = db.prepare(`
    INSERT INTO access_log
      (ts, user_id, token_label, token_hash_prefix, tool, tables, args_summary,
       query_preview, outcome, error_detail, duration_ms, request_id, trace_id,
       role_ids, permission_snapshot_hash, decision_reason)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const deniedTs = hoursAgoIso(3);
  const okTs = hoursAgoIso(2);
  const deniedTables = options?.extraTablesOnly
    ? []
    : ["mysql.dataforai.kx_fact_financial_amount"];
  const okTables = options?.extraTablesOnly
    ? ["mysql.dataforai.fallback_only_table"]
    : [];
  insert.run(
    deniedTs,
    "agent-a",
    "active-token",
    "sha256:abc123def456",
    "lucy_query",
    JSON.stringify(deniedTables),
    "secret raw args should not leave backend",
    "select * from salary",
    "denied",
    "table_forbidden",
    120,
    "req-denied",
    "trace-denied",
    JSON.stringify(["finance_readonly"]),
    "sha256:snapshot",
    "table_forbidden"
  );
  insert.run(
    okTs,
    "agent-a",
    "active-token",
    "sha256:abc123def456",
    "lucy_catalog",
    JSON.stringify(okTables),
    null,
    null,
    "ok",
    null,
    20,
    "req-ok",
    "trace-ok",
    JSON.stringify(["finance_readonly"]),
    "sha256:snapshot",
    null
  );

  if (withSources) {
    db.prepare(`
      INSERT INTO access_log_sources
        (access_log_id, ts, user_id, tool, connection_id, schema_name, source_name,
         physical_table, extraction_method, confidence, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      1,
      deniedTs,
      "agent-a",
      "lucy_query",
      "mysql",
      "dataforai",
      "kx_fact_financial_amount",
      "mysql.dataforai.kx_fact_financial_amount",
      "acl",
      "high",
      deniedTs
    );
  }

  db.prepare(`
    INSERT INTO config_change_log
      (ts, actor, file_path, change_type, target_id, request_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(hoursAgoIso(1), "local-admin", "webui/config/access.yaml", "update", "finance_readonly", "req-config");
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-governance-"));
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousEvalDb = process.env.LUCY_EVAL_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  process.env.LUCY_EVAL_DB = path.join(projectRoot, ".ktx-ui", "eval", "runs.sqlite");
  resetAuditDbForTests();
  resetEvalDb();
  await seedProject();
  await insertAuditFixture();
});

afterEach(async () => {
  resetAuditDbForTests();
  resetEvalDb();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousEvalDb === undefined) delete process.env.LUCY_EVAL_DB;
  else process.env.LUCY_EVAL_DB = previousEvalDb;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("admin governance observability", () => {
  it("returns usageOverview aggregates without raw SQL or args", async () => {
    const app = buildServer();
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);

    expect(body.data.usageOverview).toMatchObject({
      agentCount: 2,
      activeAgentCount: 1,
      agentActiveRate: 50,
      configuredTokenCount: 2,
      activeTokenCount: 1,
      tokenActiveRate: 50,
      configuredTableCount: 1,
      activeTableCount: 1,
      hasOpenEndedTableScope: true,
      calls: 2,
      p95LatencyMs: 120,
      avgLatencyMs: 70
    });
    expect(body.data.tableStatsSource).toBe("access_log_sources");
    expect(body.data.popularTables).toEqual([
      expect.objectContaining({
        table: "mysql.dataforai.kx_fact_financial_amount",
        calls: 1
      })
    ]);
    // Compat cards remain available but are not the primary usage contract.
    // p95 over [20, 120] => index ceil(2*0.95)-1 = 1 => 120 (not avg 70).
    expect(body.data.cards).toMatchObject({
      calls: 2,
      denied: 1,
      deniedRate: 50,
      activeTokenCount: 1,
      p95LatencyMs: 120,
      avgLatencyMs: 70,
      brokenRoleCount: 1,
      overBroadRoleCount: 1,
      configChangeCount: 1
    });
    expect(body.data.cards.p95LatencyMs).not.toBe(body.data.cards.avgLatencyMs);
    expect(JSON.stringify(body)).not.toContain("select * from salary");
    expect(JSON.stringify(body)).not.toContain("secret raw args");
    expect(JSON.stringify(body)).not.toMatch(/sha256:[a-f0-9]{64}/i);

    await app.close();
  });

  it("keeps activity counts when latency aggregation fails", async () => {
    const db = await getAuditDb();
    db.exec("ALTER TABLE access_log RENAME COLUMN duration_ms TO duration_ms_hidden");
    const app = buildServer();
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    expect(res.statusCode).toBe(200);
    const usage = JSON.parse(res.payload).data.usageOverview;
    expect(usage.p95LatencyMs).toBeNull();
    expect(usage.metricsState).toBe("unavailable");
    expect(usage.activeAgentCount).toBe(1);
    expect(usage.activeTokenCount).toBe(1);
    expect(usage.activeTableCount).toBe(1);
    await app.close();
  });

  it("reports every window metric as null — never 0 — when the audit store is unavailable (SC-14)", async () => {
    const db = await getAuditDb();
    // access_log_sources has an FK to access_log — drop the child first.
    db.exec("DROP TABLE access_log_sources");
    db.exec("DROP TABLE access_log");

    // Dropping the audit tables makes scanFullOnce throw "no such table: access_log".
    // In production that error is caught and logged; in VITEST the first scan runs
    // synchronously inside onReady and would propagate.  Pause the maintainer so
    // buildServer() / app.ready() can complete without the broken tables causing a
    // startup failure, while keeping every assertion on metricsState="unavailable"
    // intact (the governance endpoint itself reads the same dropped tables).
    const prevMaintainer = process.env.LUCY_INFERRED_MAINTAINER;
    process.env.LUCY_INFERRED_MAINTAINER = "off";
    let app: Awaited<ReturnType<typeof buildServer>> | undefined;
    try {
      app = buildServer();
      await app.ready();
      const res = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
      expect(res.statusCode).toBe(200);
      const payload = JSON.parse(res.payload).data;
      const usage = payload.usageOverview;

      expect(usage.metricsState).toBe("unavailable");
      expect(usage.calls).toBeNull();
      expect(usage.denied).toBeNull();
      expect(usage.p95LatencyMs).toBeNull();
      expect(usage.avgLatencyMs).toBeNull();
      expect(usage.activeAgentCount).toBeNull();
      expect(usage.activeTokenCount).toBeNull();
      expect(usage.activeTableCount).toBeNull();
      expect(usage.agentActiveRate).toBeNull();
      expect(usage.tokenActiveRate).toBeNull();

      // The compatibility cards payload must not fabricate zeros either.
      const cards = payload.cards;
      expect(cards.calls).toBeNull();
      expect(cards.denied).toBeNull();
      expect(cards.errors).toBeNull();
      expect(cards.p95LatencyMs).toBeNull();
      expect(cards.avgLatencyMs).toBeNull();
      expect(cards.activeAgentCount).toBeNull();
      expect(cards.activeTokenCount).toBeNull();
      expect(cards.highDenialAgentCount).toBeNull();
      expect(cards.staleTokenCount).toBeNull();
    } finally {
      await app?.close();
      if (prevMaintainer === undefined) {
        delete process.env.LUCY_INFERRED_MAINTAINER;
      } else {
        process.env.LUCY_INFERRED_MAINTAINER = prevMaintainer;
      }
    }
  });

  it("falls back to access_log.tables when access_log_sources has no rows", async () => {
    resetAuditDbForTests();
    await rm(process.env.LUCY_AUDIT_DB!, { force: true });
    await insertAuditFixture({ withSources: false, extraTablesOnly: true });

    const app = buildServer();
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.data.tableStatsSource).toBe("access_log.tables");
    expect(body.data.popularTables).toEqual([
      expect.objectContaining({
        table: "mysql.dataforai.fallback_only_table",
        calls: 1
      })
    ]);
    expect(body.data.popularTables.some((row: { table: string }) => row.table.includes("kx_fact_financial_amount"))).toBe(false);
    // Union still counts the fallback-only table even though it never appears in access_log_sources.
    expect(body.data.usageOverview.activeTableCount).toBe(1);

    await app.close();
  });

  it("counts legacy allow.tables when tableSelectors is an empty array", async () => {
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `roles:
  hybrid_legacy:
    description: Empty selectors with legacy tables
    allow:
      tableSelectors: []
      tables: ["dataforai.legacy_orders", "*"]
      tools: [lucy_query]
users:
  - id: agent-a
    name: Agent A
    role: hybrid_legacy
    tokens: []
`,
      "utf8"
    );

    const app = buildServer();
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.data.usageOverview.configuredTableCount).toBe(1);
    expect(body.data.usageOverview.hasOpenEndedTableScope).toBe(true);
    await app.close();
  });

  it("scopes active agent/token/table counts and popular tables to the requested window", async () => {
    resetAuditDbForTests();
    await rm(process.env.LUCY_AUDIT_DB!, { force: true });
    await seedProject();
    const db = await getAuditDb();
    // A distinct agent/table pair whose only activity is 30h ago: inside the
    // 7-day window but outside the 24-hour window.
    db.prepare(`
      INSERT INTO access_log
        (ts, user_id, token_label, token_hash_prefix, tool, tables, args_summary,
         query_preview, outcome, error_detail, duration_ms, request_id, trace_id,
         role_ids, permission_snapshot_hash, decision_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      hoursAgoIso(30),
      "agent-b",
      "stale-token",
      "sha256:deadbeef9999",
      "lucy_query",
      JSON.stringify(["mysql.dataforai.older_window_table"]),
      null,
      null,
      "ok",
      null,
      15,
      "req-old-window",
      "trace-old-window",
      JSON.stringify(["wildcard_role"]),
      "sha256:snapshot",
      null
    );
    await insertAuditFixture();

    const app = buildServer();
    await app.ready();

    const res24 = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=24" });
    const res168 = await app.inject({ method: "GET", url: "/api/admin/governance/overview?hours=168" });
    const body24 = JSON.parse(res24.payload);
    const body168 = JSON.parse(res168.payload);

    // Configured counts must not move with the window.
    expect(body24.data.usageOverview.agentCount).toBe(body168.data.usageOverview.agentCount);
    expect(body24.data.usageOverview.configuredTokenCount).toBe(body168.data.usageOverview.configuredTokenCount);
    expect(body24.data.usageOverview.configuredTableCount).toBe(body168.data.usageOverview.configuredTableCount);

    // Active/usage counts must follow the requested window.
    expect(body24.data.usageOverview.activeAgentCount).toBe(1);
    expect(body168.data.usageOverview.activeAgentCount).toBe(2);
    expect(body24.data.usageOverview.activeTokenCount).toBe(1);
    expect(body168.data.usageOverview.activeTokenCount).toBe(2);
    expect(body24.data.usageOverview.activeTableCount).toBe(1);
    expect(body168.data.usageOverview.activeTableCount).toBe(2);

    await app.close();
  });

  it("surfaces agent usage stats with window-scoped active tokens", async () => {
    const app = buildServer();
    await app.ready();

    const agents = await app.inject({ method: "GET", url: "/api/admin/governance/agents?hours=24" });
    expect(agents.statusCode).toBe(200);
    const agentBody = JSON.parse(agents.payload);
    expect(agentBody.data.agents[0]).toMatchObject({
      id: "agent-a",
      calls: 2,
      avgLatencyMs: 70,
      p95LatencyMs: 120,
      activeTokenCount: 1,
      configuredTokenCount: 1,
      topDeniedReason: "table_forbidden"
    });
    expect(agentBody.data.agents[0].lastSeen).toBeTruthy();
    expect(agentBody.data.agents.map((row: { id: string }) => row.id)).toEqual(["agent-a", "agent-b"]);

    const roles = await app.inject({ method: "GET", url: "/api/admin/governance/roles?hours=168" });
    expect(roles.statusCode).toBe(200);
    const rolesBody = JSON.parse(roles.payload);
    // Spec 189 §5.3 / SC-13 — the roles usage path is a full-window SQL
    // aggregate, so the legacy 5000-row compat truncation no longer applies.
    expect(rolesBody.data.compatTruncation).toEqual({ auditRowsLimit: null });
    expect(rolesBody.data.roles).toContainEqual(expect.objectContaining({ id: "broken_role", status: "broken" }));
    expect(rolesBody.data.roles).toContainEqual(expect.objectContaining({ id: "wildcard_role", status: "over_broad" }));

    const tokens = await app.inject({ method: "GET", url: "/api/admin/governance/tokens?hours=168" });
    expect(tokens.statusCode).toBe(200);
    const tokensBody = JSON.parse(tokens.payload);
    expect(tokensBody.data.tokens).toContainEqual(expect.objectContaining({
      agentId: "agent-a",
      tokenHashPrefix: "sha256:abc123def456",
      activeInWindow: true,
      // Deprecated twin must mirror activeInWindow for one release.
      activeInLast7d: true,
      configured: true,
      stale: false,
      calls: expect.any(Number)
    }));
    expect(tokensBody.data.tokens.find((row: { agentId: string }) => row.agentId === "agent-a").calls).toBeGreaterThan(0);
    expect(tokensBody.data.tokens).toContainEqual(expect.objectContaining({
      agentId: "agent-b",
      activeInWindow: false,
      activeInLast7d: false,
      configured: true,
      stale: true,
      calls: 0
    }));
    const tokenCallOrder = tokensBody.data.tokens.map((row: { calls: number }) => row.calls);
    expect(tokenCallOrder).toEqual([...tokenCallOrder].sort((a, b) => b - a));
    expect(JSON.stringify(tokensBody)).not.toMatch(/sha256:[a-f0-9]{64}/i);

    const denials = await app.inject({ method: "GET", url: "/api/admin/governance/denials?hours=168" });
    expect(denials.statusCode).toBe(200);
    const denialsBody = JSON.parse(denials.payload);
    expect(denialsBody.data.reasonCounts).toContainEqual({ reason: "table_forbidden", count: 1 });
    expect(denialsBody.data.topSources).toContainEqual(expect.objectContaining({
      source: "mysql.dataforai.kx_fact_financial_amount",
      count: 1
    }));

    await app.close();
  });

  it("matches token activity for bare-hex historical prefixes", async () => {
    resetAuditDbForTests();
    await rm(process.env.LUCY_AUDIT_DB!, { force: true });
    await seedProject();
    const db = await getAuditDb();
    db.prepare(`
      INSERT INTO access_log
        (ts, user_id, token_label, token_hash_prefix, tool, tables, args_summary,
         query_preview, outcome, error_detail, duration_ms, request_id, trace_id,
         role_ids, permission_snapshot_hash, decision_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      hoursAgoIso(1),
      "agent-a",
      "active-token",
      "abc123def456",
      "lucy_query",
      JSON.stringify([]),
      null,
      null,
      "ok",
      null,
      30,
      "req-bare-prefix",
      "trace-bare-prefix",
      JSON.stringify(["finance_readonly"]),
      "sha256:snapshot",
      null
    );

    const app = buildServer();
    await app.ready();
    const tokens = await app.inject({ method: "GET", url: "/api/admin/governance/tokens?hours=168" });
    expect(tokens.statusCode).toBe(200);
    const tokensBody = JSON.parse(tokens.payload);
    expect(tokensBody.data.tokens).toContainEqual(expect.objectContaining({
      agentId: "agent-a",
      tokenHashPrefix: "sha256:abc123def456",
      activeInWindow: true,
      lastUsed: expect.any(String)
    }));
    await app.close();
  });
});

// ---------------------------------------------------------------------------
// REQ-0173 T06 — /api/admin/governance/agents 完整明细的单语句分组 P95
//
// Authority: docs/specs/lucy-20261202-runtime-work-deduplication-spec.md
//  - §5「使用概况完整 API」：无 limit／无 projection=rank 时用同一 SQLite 读
//    快照内的一条查询求各 Agent 的 P95，保留既有窗口、Default Usage Call
//    过滤、最近秩 ceil(n*0.95)、并列、缺失时长的排序与归零、空结果和输出字段。
//  - SC-06：完整 API 冷 miss 每次 P95 统计 SQL = 1，字段逐项等价；显式
//    排行执行 P95 统计 SQL = 0。
// ---------------------------------------------------------------------------

const AGENT_P95_ACCESS_YAML = `roles:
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
  - id: p95-multi
    name: P95 Multi Agent
    role: finance_readonly
    tokens: []
  - id: p95-null-heavy
    name: P95 Null Heavy Agent
    role: finance_readonly
    tokens: []
  - id: p95-single
    name: P95 Single Agent
    role: finance_readonly
    tokens: []
  - id: p95-ties
    name: P95 Ties Agent
    role: finance_readonly
    tokens: []
  - id: p95-idle
    name: P95 Idle Agent
    role: finance_readonly
    tokens: []
`;

/**
 * 现网早期库的 duration_ms 可能可空（SQLite ADD COLUMN 迁移无法保留
 * NOT NULL）。本测试重建的全新审计库是 NOT NULL；为覆盖「缺失时长的
 * 排序与归零」兼容分支，用标准表重建把该列放宽为可空
 * （legacy_alter_table 保持子表 access_log_sources 的 FK 文本不被改写；
 * writable_schema 在 better-sqlite3 的 defensive 构建下被禁用，不可用）。
 */
async function relaxDurationMsColumn(): Promise<void> {
  const db = await getAuditDb();
  const ddl = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'access_log'"
  ).get() as { sql: string };
  const relaxed = ddl.sql.replace(/duration_ms\s+INTEGER\s+NOT\s+NULL/i, "duration_ms INTEGER");
  expect(relaxed).not.toBe(ddl.sql);
  db.pragma("foreign_keys = OFF");
  db.pragma("legacy_alter_table = ON");
  db.exec("ALTER TABLE access_log RENAME TO access_log_strict");
  db.exec(relaxed);
  db.exec("INSERT INTO access_log SELECT * FROM access_log_strict");
  db.exec("DROP TABLE access_log_strict");
  db.pragma("legacy_alter_table = OFF");
  db.pragma("foreign_keys = ON");
}

/**
 * 确定性多 Agent 夹具：边界 n、并列、NULL 时长、denied／error 结果态与
 * 被排除行（协议事件、窗口外）。期望 p95 全为最近秩 ceil(n*0.95) 精确值。
 */
async function seedAgentP95Fixture() {
  const db = await getAuditDb();
  const insert = db.prepare(`
    INSERT INTO access_log
      (ts, user_id, tool, tables, outcome, duration_ms, request_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  let seq = 0;
  const add = (
    userId: string,
    durationMs: number | null,
    options: { tool?: string; outcome?: string; hoursAgo?: number } = {}
  ) => {
    seq += 1;
    insert.run(
      hoursAgoIso(options.hoursAgo ?? 1),
      userId,
      options.tool ?? "lucy_query",
      JSON.stringify([]),
      options.outcome ?? "ok",
      durationMs,
      `req-p95-${String(seq).padStart(3, "0")}`
    );
  };

  // n=20（10..200 步进 10），rank=ceil(19)=19 → 190；denied／error 结果态
  // 仍计入 P95 总体；协议事件与窗口外行必须被过滤（计入则 rank 位移）。
  for (let step = 1; step <= 20; step += 1) {
    const duration = step * 10;
    add("p95-multi", duration, { outcome: step === 20 ? "error" : step === 18 ? "denied" : "ok" });
  }
  add("p95-multi", 99999, { tool: "ping" });
  add("p95-multi", 88888, { tool: "initialize" });
  add("p95-multi", 77777, { tool: "server/discover" });
  add("p95-multi", 66666, { hoursAgo: 200 });

  // n=20 且 19 条缺失时长：NULL 升序排前占满 rank1–19，rank19 → NULL → 0。
  for (let i = 0; i < 19; i += 1) add("p95-null-heavy", null);
  add("p95-null-heavy", 42);

  // n=1 边界，denied 结果态参与排序：rank=ceil(0.95)=1 → 55。
  add("p95-single", 55, { outcome: "denied" });

  // 并列精确落在 rank 边界：[50×19, 999]，rank19 → 50。
  for (let i = 0; i < 19; i += 1) add("p95-ties", 50, { outcome: i % 2 === 0 ? "ok" : "error" });
  add("p95-ties", 999);

  // p95-idle：窗口内无记录，保留空 Agent 的 0 回退。
}

describe("REQ-0173 T06 — governance/agents single-statement grouped p95", () => {
  it("full agents payload keeps exact per-agent p95 across boundary/tie/null/outcome cases", async () => {
    resetAuditDbForTests();
    await rm(process.env.LUCY_AUDIT_DB!, { force: true });
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), AGENT_P95_ACCESS_YAML, "utf8");
    await relaxDurationMsColumn();
    await seedAgentP95Fixture();

    const app = buildServer();
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/admin/governance/agents?hours=168" });
    expect(res.statusCode).toBe(200);
    const agents = JSON.parse(res.payload).data.agents as Array<{
      id: string;
      calls: number;
      p95LatencyMs: number;
    }>;
    const byId = new Map(agents.map((row) => [row.id, row]));

    expect(agents.map((row) => row.id).sort()).toEqual(
      ["p95-multi", "p95-null-heavy", "p95-single", "p95-ties", "p95-idle"].sort()
    );
    // 精确 P95（最近秩 ceil(n*0.95)）：协议事件／窗口外行不改变总体。
    expect(byId.get("p95-multi")).toMatchObject({ calls: 20, p95LatencyMs: 190 });
    // 缺失时长按升序排前并在命中时归零。
    expect(byId.get("p95-null-heavy")).toMatchObject({ calls: 20, p95LatencyMs: 0 });
    // n=1 边界，denied 结果态参与排序。
    expect(byId.get("p95-single")).toMatchObject({ calls: 1, p95LatencyMs: 55 });
    // 并列命中 rank 边界取值确定。
    expect(byId.get("p95-ties")).toMatchObject({ calls: 20, p95LatencyMs: 50 });
    // 空 Agent 无窗口记录：map 缺席 → payload 既有 0 回退。
    expect(byId.get("p95-idle")).toMatchObject({ calls: 0, p95LatencyMs: 0 });

    await app.close();
  });

  it("offloads p95 to the read-only worker (0 main-thread statements) and caches warm/rank", async () => {
    resetGovernanceUsageCachesForTests();
    const db = await getAuditDb();
    // 语句计数探针：新 P95 语句是唯一同时含 duration_ms 与
    // 「PARTITION BY user_id」的 statement（topDenied 的窗口函数不含
    // duration_ms，windowStats 的 AVG(duration_ms) 无 PARTITION 子句）。
    let p95Statements = 0;
    const originalPrepare = db.prepare.bind(db);
    (db as unknown as { prepare: (source: string) => unknown }).prepare = (source: string) => {
      if (/duration_ms/i.test(source) && /PARTITION\s+BY\s+user_id/i.test(source)) p95Statements += 1;
      return originalPrepare(source);
    };
    try {
      const app = buildServer();
      await app.ready();

      // REQ-0314 T9：冷 miss 完整 API 的 P95 统计 SQL 已迁入只读 Worker，主线程 0 条。
      const cold = await app.inject({ method: "GET", url: "/api/admin/governance/agents?hours=168" });
      expect(cold.statusCode).toBe(200);
      expect(p95Statements).toBe(0);
      // 夹具锚点：agent-a [20, 120] → rank=ceil(2*0.95)=2 → 120。
      const coldAgents = JSON.parse(cold.payload).data.agents as Array<{ id: string; p95LatencyMs: number }>;
      expect(coldAgents.find((row) => row.id === "agent-a")?.p95LatencyMs).toBe(120);

      // 暖命中（REQ-0159 60s TTL 缓存）：不再执行任何 P95 语句。
      p95Statements = 0;
      const warm = await app.inject({ method: "GET", url: "/api/admin/governance/agents?hours=168" });
      expect(warm.statusCode).toBe(200);
      expect(p95Statements).toBe(0);

      // 显式排行投影：执行 P95 统计 SQL = 0（SC-06 排行侧）。
      p95Statements = 0;
      const rank = await app.inject({
        method: "GET",
        url: "/api/admin/governance/agents?hours=168&projection=rank"
      });
      expect(rank.statusCode).toBe(200);
      expect(p95Statements).toBe(0);

      await app.close();
    } finally {
      (db as unknown as { prepare: unknown }).prepare = originalPrepare;
    }
  });
});
