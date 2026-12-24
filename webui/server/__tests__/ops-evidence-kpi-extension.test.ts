/**
 * REQ-0312 SC-01–09 自动化：16 源契约、视图补列、问询自排除、
 * 存量 ensureColumn、三张 W2 表、嵌套 gov 形状、时延分位与月留存。
 */

import Database from "better-sqlite3";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCESS_YAML_REL } from "../admin/access-config";
import type { AccessMapProvider } from "../admin/access-map";
import { invalidateContentPathsCache } from "../paths";
import { parseAndStripGovFilters, isGovFilterError } from "../ops-evidence/gov-filters";
import {
  OPS_EVIDENCE_GOVERNANCE_SOURCE_NAMES,
  OPS_EVIDENCE_LEGACY_SOURCE_NAMES,
  OPS_EVIDENCE_SOURCE_NAMES,
  isOpsEvidenceGovernanceSource,
  isOpsEvidenceLegacySource
} from "../ops-evidence/contract";
import {
  GovernanceSnapshotUnreadyError,
  ensureGovernanceSnapshotTables,
  rebuildGovernanceSnapshotAtomic,
  resetGovernanceSnapshotStateForTests
} from "../ops-evidence/governance-snapshot";
import { resolveOpsGovernanceQuery } from "../ops-evidence/ops-governance-query";

const WINDOW = {
  startIso: "2026-10-01T00:00:00.000Z",
  endIso: "2026-11-01T00:00:00.000Z",
  asOf: "2026-10-31T00:00:00.000Z"
};

const VERSIONS = {
  accessConfigVersion: "v1",
  policyVersion: "v1",
  sourceMapVersion: "v1",
  capabilityDigest: "v1"
};

const ACCESS_YAML = `roles: {}
users:
  - id: ada
    name: Ada
    enabled: true
    workloadClass: interactive
    tokens: []
  - id: bot
    name: Bot
    enabled: true
    workloadClass: integration
    tokens: []
`;

function emptyMap(): AccessMapProvider {
  return {
    loadGrantSide: async () => ({
      state: "unavailable",
      problem: "access_unreadable",
      failures: [],
      identity: {
        configVersion: "stub",
        policyVersion: "stub",
        sourceMapVersion: "stub",
        capabilityDigest: "stub"
      },
      agents: [],
      contributions: [],
      orphanGrants: 0,
      enabledConnections: []
    }),
    loadAccessSide: async () => ({ state: "unavailable", reason: "stub" })
  };
}

const resolve = async (connectionId: string, sourceName: string) => {
  if (connectionId === "lucy-ops" && (OPS_EVIDENCE_SOURCE_NAMES as readonly string[]).includes(sourceName)) {
    return { connectionId, sourceName };
  }
  return null;
};

describe("REQ-0312 contract — 16 sources", () => {
  it("W0 is 3 legacy sources and governance is 13", () => {
    expect([...OPS_EVIDENCE_LEGACY_SOURCE_NAMES]).toEqual([
      "ops_calls",
      "ops_call_tables",
      "ops_inquiries"
    ]);
    expect(OPS_EVIDENCE_SOURCE_NAMES).toHaveLength(16);
    expect(OPS_EVIDENCE_GOVERNANCE_SOURCE_NAMES).toHaveLength(13);
    expect(isOpsEvidenceLegacySource("ops_inquiries")).toBe(true);
    expect(isOpsEvidenceGovernanceSource("ops_semantic_coverage")).toBe(true);
    expect(isOpsEvidenceGovernanceSource("ops_latency_daily")).toBe(true);
    expect(isOpsEvidenceGovernanceSource("ops_monthly_retention")).toBe(true);
  });
});

describe("REQ-0312 T1 — nested gov shape and 16-source resolve", () => {
  it("rejects nested and/or that contains gov without guessing source from values", () => {
    const parsed = parseAndStripGovFilters(
      [{ and: [{ field: "gov.calendar_days", op: "eq", value: 7 }] }],
      { connectionId: "lucy-ops" }
    );
    expect(isGovFilterError(parsed)).toBe(true);
    if (isGovFilterError(parsed)) {
      expect(parsed.reason).toMatch(/invalid_arguments|row_policy_query_shape_forbidden/);
    }
  });

  it("classifies omitted-source ops_inquiries as legacy and new W2 sources as governance", async () => {
    const legacy = await resolveOpsGovernanceQuery({
      args: { connectionId: "lucy-ops", measures: ["ops_inquiries.inquiry_count"] },
      resolve
    });
    expect(legacy.kind).toBe("legacy");

    const coverage = await resolveOpsGovernanceQuery({
      args: { connectionId: "lucy-ops", measures: ["ops_semantic_coverage.table_count"] },
      resolve
    });
    expect(coverage.kind).toBe("governance");
    if (coverage.kind === "governance") {
      expect(coverage.sourceName).toBe("ops_semantic_coverage");
    }
  });
});

describe("REQ-0312 T2 — ops_calls columns, ops_inquiries, forbidden question_text", () => {
  let auditDbPath: string | undefined;
  let previousAuditDb: string | undefined;

  beforeEach(async () => {
    previousAuditDb = process.env.LUCY_AUDIT_DB;
    auditDbPath = path.join(await mkdtemp(path.join(os.tmpdir(), "lucy-kpi-views-")), "audit.sqlite");
    process.env.LUCY_AUDIT_DB = auditDbPath;
  });

  afterEach(async () => {
    if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
    else process.env.LUCY_AUDIT_DB = previousAuditDb;
    const audit = await import("../proxy/audit");
    audit.closeAuditDb();
    if (auditDbPath) {
      await rm(path.dirname(auditDbPath), { recursive: true, force: true });
      auditDbPath = undefined;
    }
    vi.resetModules();
  });

  it("exposes call_access_class / effective_turn_id / usability_status and exports percentile", async () => {
    vi.resetModules();
    const audit = await import("../proxy/audit");
    expect(typeof audit.percentile).toBe("function");
    expect(audit.percentile([0, 1, 2], 0.5)).toBe(1);
    expect(audit.OPS_EVIDENCE_FORBIDDEN_SELECT_COLUMNS).toContain("question_text");
    await audit.recreateOpsEvidenceViews();
    const db = new Database(auditDbPath!, { readonly: true });
    try {
      const callCols = (db.prepare("PRAGMA table_info(ops_calls)").all() as Array<{ name: string }>).map(
        (column) => column.name
      );
      expect(callCols).toEqual(expect.arrayContaining(["call_access_class", "effective_turn_id", "usability_status"]));
      const inquiryCols = (db.prepare("PRAGMA table_info(ops_inquiries)").all() as Array<{ name: string }>).map(
        (column) => column.name
      );
      expect(inquiryCols).toEqual(
        expect.arrayContaining([
          "turn_id",
          "agent_id",
          "inquiry_access_class",
          "question_source",
          "created_at",
          "inquiry_day_cst"
        ])
      );
      expect(inquiryCols).not.toContain("question_text");
    } finally {
      db.close();
    }
  });

  it("keeps mixed business+ops turns, excludes ops-only turns, preserves historical NULL class", async () => {
    vi.resetModules();
    const audit = await import("../proxy/audit");
    await audit.recreateOpsEvidenceViews();
    const db = new Database(auditDbPath!);
    try {
      db.prepare(
        `INSERT INTO conversation_turns (turn_id, session_id, user_id, question_source, created_at, inquiry_access_class, question_text)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run("t1", "s1", "ada", "reported", "2026-10-06T04:00:00.000Z", "interactive", "SECRET-OPS");
      db.prepare(
        `INSERT INTO conversation_turns (turn_id, session_id, user_id, question_source, created_at, inquiry_access_class, question_text)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run("t2", "s1", "ada", "reported_tool", "2026-10-06T05:00:00.000Z", "interactive", "SECRET-MIX");
      db.prepare(
        `INSERT INTO conversation_turns (turn_id, session_id, user_id, question_source, created_at, inquiry_access_class, question_text)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run("t3", "s1", "ada", "reported", "2026-10-06T06:00:00.000Z", null, "SECRET-NULL");

      const insertCall = db.prepare(
        `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, effective_turn_id, call_access_class)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertSource = db.prepare(
        `INSERT INTO access_log_sources
           (access_log_id, ts, user_id, tool, connection_id, schema_name, source_name, physical_table, extraction_method, confidence, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const opsOnly = insertCall.run(
        "2026-10-06T04:00:00.000Z",
        "ada",
        "lucy_query",
        "ok",
        10,
        "r1",
        "t1",
        "interactive"
      ).lastInsertRowid as number;
      insertSource.run(opsOnly, "2026-10-06T04:00:00.000Z", "ada", "lucy_query", "lucy-ops", "main", "ops_calls", "ops_calls", "explicit", "high", "2026-10-06T04:00:00.000Z");

      const mixBiz = insertCall.run(
        "2026-10-06T05:00:00.000Z",
        "ada",
        "lucy_query",
        "ok",
        10,
        "r2",
        "t2",
        "interactive"
      ).lastInsertRowid as number;
      insertSource.run(mixBiz, "2026-10-06T05:00:00.000Z", "ada", "lucy_query", "demo-mysql", "dataforai", "orders", "orders", "explicit", "high", "2026-10-06T05:00:00.000Z");
      insertSource.run(mixBiz, "2026-10-06T05:00:00.000Z", "ada", "lucy_query", "lucy-ops", "main", "ops_calls", "ops_calls", "explicit", "high", "2026-10-06T05:00:00.000Z");

      const turns = db.prepare("SELECT turn_id, inquiry_access_class FROM ops_inquiries ORDER BY turn_id").all() as Array<{
        turn_id: string;
        inquiry_access_class: string | null;
      }>;
      expect(turns.map((row) => row.turn_id)).toEqual(["t2", "t3"]);
      expect(turns.find((row) => row.turn_id === "t3")?.inquiry_access_class).toBeNull();
    } finally {
      db.close();
    }
  });
});

describe("REQ-0312 T3 — ensureColumn, W2 tables, latency, retention, coverage", () => {
  let db: Database.Database;
  let root: string;
  let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;

  beforeEach(async () => {
    resetGovernanceSnapshotStateForTests();
    previousRoot = process.env.KTX_PROJECT_ROOT;
    previousContentRoot = process.env.LUCY_CONTENT_ROOT;
    root = await mkdtemp(path.join(os.tmpdir(), "lucy-kpi-gov-"));
    await mkdir(path.join(root, "webui", "config"), { recursive: true });
    await mkdir(path.join(root, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
    await writeFile(path.join(root, ACCESS_YAML_REL), ACCESS_YAML, "utf8");
    await writeFile(
      path.join(root, "ktx.yaml"),
      `connections:
  demo-mysql:
    driver: mysql
    enabled_tables:
      - dataforai.orders
    schemas:
      - dataforai
`,
      "utf8"
    );
    await writeFile(
      path.join(root, "semantic-layer", "demo-mysql", "_schema", "dataforai.yaml"),
      `tables:
  orders:
    table: dataforai.orders
    columns:
      - name: id
        type: number
`,
      "utf8"
    );
    process.env.KTX_PROJECT_ROOT = root;
    process.env.LUCY_CONTENT_ROOT = ".";
    invalidateContentPathsCache();
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY,
        ts TEXT, user_id TEXT, token_label TEXT, tool TEXT,
        outcome TEXT, duration_ms INTEGER, eval_mark INTEGER,
        args_summary TEXT, request_id TEXT,
        call_access_class TEXT, effective_turn_id TEXT, usability_status TEXT
      );
      CREATE TABLE access_log_sources (
        access_log_id INTEGER, connection_id TEXT, schema_name TEXT, source_name TEXT, physical_table TEXT
      );
      CREATE TABLE conversation_turns (
        turn_id TEXT PRIMARY KEY, session_id TEXT, user_id TEXT NOT NULL,
        question_source TEXT NOT NULL, created_at TEXT NOT NULL
      );
    `);
  });

  afterEach(async () => {
    db.close();
    resetGovernanceSnapshotStateForTests();
    if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
    invalidateContentPathsCache();
    await rm(root, { recursive: true, force: true });
  });

  it("idempotently adds workload_class and materialized_at to stock tables missing those columns", () => {
    db.exec(`
      CREATE TABLE ops_agents (
        snapshot_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        agent_name TEXT,
        enabled INTEGER NOT NULL,
        role_id TEXT,
        configured_token_count INTEGER NOT NULL,
        available_token_count INTEGER NOT NULL,
        PRIMARY KEY (snapshot_id, agent_id)
      );
      CREATE TABLE ops_question_kpi_agents (
        snapshot_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        tier TEXT NOT NULL,
        tier_label TEXT NOT NULL,
        protocol_count INTEGER NOT NULL,
        default_usage_count INTEGER NOT NULL,
        query_count INTEGER NOT NULL,
        real_question_count INTEGER NOT NULL,
        PRIMARY KEY (snapshot_id, agent_id)
      );
    `);
    ensureGovernanceSnapshotTables(db);
    ensureGovernanceSnapshotTables(db);
    const agentCols = (db.prepare("PRAGMA table_info(ops_agents)").all() as Array<{ name: string }>).map((c) => c.name);
    const kpiCols = (db.prepare("PRAGMA table_info(ops_question_kpi_agents)").all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    expect(agentCols).toEqual(expect.arrayContaining(["workload_class", "materialized_at"]));
    expect(kpiCols).toEqual(expect.arrayContaining(["workload_class", "materialized_at"]));
  });

  it("materializes workload_class, 12 retention rows, latency buckets, and coverage flags", async () => {
    ensureGovernanceSnapshotTables(db);
    const insert = db.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, outcome, duration_ms, request_id, call_access_class, effective_turn_id, usability_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insert.run(1, "2026-10-20T04:00:00.000Z", "ada", "lucy_query", "ok", 0, "a1", "interactive", "u1", "usable");
    insert.run(2, "2026-10-20T05:00:00.000Z", "ada", "lucy_query", "ok", 10, "a2", "interactive", "u1", "usable");
    insert.run(3, "2026-10-20T06:00:00.000Z", "bot", "data_query_run", "error", 10, "b1", "integration", "u2", "empty");
    insert.run(4, "2026-10-20T07:00:00.000Z", "ada", "GET", "error", 1, "g1", "interactive", null, null);
    db.prepare(
      `INSERT INTO access_log_sources (access_log_id, connection_id, schema_name, source_name, physical_table)
       VALUES (1, 'demo-mysql', 'dataforai', 'orders', 'orders')`
    ).run();

    const bound = await rebuildGovernanceSnapshotAtomic(db, {
      window: WINDOW,
      trust: "confirmed",
      focus: {},
      filtersDigest: "kpi",
      versions: VERSIONS,
      projectRoot: root,
      accessMapProvider: emptyMap(),
      sourceName: "ops_semantic_coverage"
    });

    const agents = db
      .prepare(`SELECT agent_id, workload_class, materialized_at FROM ops_agents WHERE snapshot_id = ? ORDER BY agent_id`)
      .all(bound.materializationId) as Array<{ agent_id: string; workload_class: string; materialized_at: string }>;
    expect(agents.find((row) => row.agent_id === "ada")?.workload_class).toBe("interactive");
    expect(agents.find((row) => row.agent_id === "bot")?.workload_class).toBe("integration");
    expect(agents.every((row) => row.materialized_at.length > 0)).toBe(true);

    const retention = db
      .prepare(
        `SELECT month_cst, call_access_class, active_agents, prev_month_active_agents, retained_agents, m2_retention_rate
         FROM ops_monthly_retention WHERE snapshot_id = ? ORDER BY month_cst, call_access_class`
      )
      .all(bound.materializationId) as Array<{
      month_cst: string;
      call_access_class: string;
      active_agents: number;
      prev_month_active_agents: number;
      retained_agents: number;
      m2_retention_rate: number | null;
    }>;
    expect(retention).toHaveLength(12);
    expect(retention.every((row) => row.month_cst < "2026-11")).toBe(true);

    const latency = db
      .prepare(
        `SELECT call_access_class, query_count, ok_count, duration_sample_count, p50_ms, p95_ms
         FROM ops_latency_daily WHERE snapshot_id = ? ORDER BY call_access_class`
      )
      .all(bound.materializationId) as Array<{
      call_access_class: string;
      query_count: number;
      ok_count: number;
      duration_sample_count: number;
      p50_ms: number | null;
      p95_ms: number | null;
    }>;
    const interactive = latency.find((row) => row.call_access_class === "interactive");
    expect(interactive?.query_count).toBe(2);
    expect(interactive?.ok_count).toBe(2);
    expect(interactive?.duration_sample_count).toBe(2);
    expect(interactive?.p50_ms).toBe(0);
    const integration = latency.find((row) => row.call_access_class === "integration");
    expect(integration?.query_count).toBe(1);
    expect(integration?.ok_count).toBe(0);
    expect(integration?.p50_ms).toBeNull();

    const coverageCols = (
      db.prepare("PRAGMA table_info(ops_semantic_coverage)").all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(coverageCols).toEqual(
      expect.arrayContaining([
        "is_enabled",
        "is_semantically_defined",
        "is_semantically_done",
        "is_granted",
        "successful_query_count",
        "is_top20"
      ])
    );
    const coverage = db
      .prepare(
        `SELECT connection_id, schema_name, source_name, is_enabled, successful_query_count, is_top20
         FROM ops_semantic_coverage WHERE snapshot_id = ?`
      )
      .all(bound.materializationId) as Array<{
      connection_id: string;
      schema_name: string;
      source_name: string;
      is_enabled: number;
      successful_query_count: number;
      is_top20: number;
    }>;
    expect(coverage).toEqual([
      expect.objectContaining({
        connection_id: "demo-mysql",
        schema_name: "dataforai",
        source_name: "orders",
        is_enabled: 1,
        successful_query_count: 1,
        is_top20: 1
      })
    ]);
  });

  it("computes nearest-rank percentiles from ok finite non-negative samples only", async () => {
    const audit = await import("../proxy/audit");
    expect(audit.percentile([0], 0.5)).toBe(0);
    expect(audit.percentile([0], 0.95)).toBe(0);
    const samples = [0, 1, 2];
    expect(audit.percentile(samples, 0.5)).toBe(1);
  });

  it("reuses an extension snapshot until overlay bytes change, and fails closed on unreadable ktx", async () => {
    ensureGovernanceSnapshotTables(db);
    const input = {
      window: WINDOW,
      trust: "confirmed" as const,
      focus: {},
      filtersDigest: "cache",
      versions: VERSIONS,
      projectRoot: root,
      accessMapProvider: emptyMap(),
      sourceName: "ops_semantic_coverage"
    };
    const first = await rebuildGovernanceSnapshotAtomic(db, input);
    const second = await rebuildGovernanceSnapshotAtomic(db, input);
    expect(second.reused).toBe(true);
    expect(second.materializationId).toBe(first.materializationId);

    await writeFile(
      path.join(root, "semantic-layer", "demo-mysql", "orders.yaml"),
      "name: orders\ngrain: [id]\n",
      "utf8"
    );
    const third = await rebuildGovernanceSnapshotAtomic(db, input);
    expect(third.reused).toBe(false);
    expect(third.materializationId).not.toBe(first.materializationId);

    await writeFile(path.join(root, "ktx.yaml"), "connections: [\n", "utf8");
    await expect(rebuildGovernanceSnapshotAtomic(db, { ...input, filtersDigest: "broken" })).rejects.toBeInstanceOf(
      GovernanceSnapshotUnreadyError
    );
  });

  it("keeps original governance sources on the pre-extension query key", async () => {
    ensureGovernanceSnapshotTables(db);
    const original = await rebuildGovernanceSnapshotAtomic(db, {
      window: WINDOW,
      trust: "confirmed",
      focus: {},
      filtersDigest: "orig",
      versions: VERSIONS,
      projectRoot: root,
      accessMapProvider: emptyMap(),
      sourceName: "ops_agents"
    });
    expect(original.reused).toBe(false);
    const agents = db
      .prepare(`SELECT COUNT(*) AS n FROM ops_agents WHERE snapshot_id = ?`)
      .get(original.materializationId) as { n: number };
    expect(agents.n).toBeGreaterThan(0);
    const coverage = db
      .prepare(`SELECT COUNT(*) AS n FROM ops_semantic_coverage WHERE snapshot_id = ?`)
      .get(original.materializationId) as { n: number };
    expect(coverage.n).toBe(0);
  });
});
