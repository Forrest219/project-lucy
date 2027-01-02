/**
 * REQ-0397 — call-monitor snapshot core hardening regressions.
 *
 * Covers legacy access_log schemas (optional columns), summary whitelist
 * projection vs page-row loading, stable ordering/paging, bounded SQL
 * variables for large pages, and large-field rejection preservation.
 */
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { MCP_TOOL_MAPPING_VERSION } from "../mcp/tool-name-projection.js";
import { callMonitorWindow } from "../../src/lib/callMonitorWindow";
import {
  aggregateCalls,
  MonitorLimitError
} from "../ops/call-monitor-aggregate.js";
import {
  MonitorSnapshotExpiredError,
  scanMonitorSnapshotRows,
  type MonitorSnapshotSelection
} from "../ops/monitor-snapshot-core.js";

const NOW = new Date("2027-01-01T12:00:00.000Z");
const PLAN = callMonitorWindow("24h", NOW);
const SINCE = PLAN.since;
const UNTIL = PLAN.until;
const T_SAME = "2027-01-01T10:00:00.000Z";
const OUT_BEFORE = new Date(Date.parse(SINCE) - 1).toISOString();
const OUT_AFTER = new Date(Date.parse(UNTIL) + 1).toISOString();
const JOB = {
  dbPath: ":memory:",
  range: "24h" as const,
  now: NOW,
  thresholds: { p95LatencyMs: 1000, maxErrorRate: 1, maxDeniedRate: 1 }
};

const MODERN_SCHEMA = `
  CREATE TABLE access_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    user_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    tables TEXT,
    outcome TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    endpoint_id TEXT,
    channel TEXT,
    mcp_requested_name TEXT,
    mcp_capability_id TEXT,
    mcp_mapping_version TEXT,
    mcp_execution_name TEXT,
    primary_status TEXT,
    trace_id TEXT,
    decision_reason TEXT,
    eval_mark INTEGER,
    args_summary TEXT,
    ingress_kind TEXT,
    error_detail TEXT,
    generated_sql TEXT
  )
`;

// REQ-0378 SC-05 shape: optional MCP columns present, no primary_status/tables.
const LEGACY_MCP_SCHEMA = `
  CREATE TABLE access_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    user_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    outcome TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    trace_id TEXT,
    decision_reason TEXT,
    eval_mark INTEGER,
    args_summary TEXT,
    ingress_kind TEXT,
    error_detail TEXT,
    endpoint_id TEXT,
    channel TEXT,
    mcp_requested_name TEXT,
    mcp_capability_id TEXT,
    mcp_mapping_version TEXT,
    mcp_execution_name TEXT
  )
`;

// Minimal legacy schema: no MCP columns, no primary_status/tables.
const LEGACY_MINIMAL_SCHEMA = `
  CREATE TABLE access_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    user_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    outcome TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    trace_id TEXT,
    decision_reason TEXT,
    eval_mark INTEGER,
    args_summary TEXT,
    ingress_kind TEXT,
    error_detail TEXT
  )
`;

function insert(db: Database.Database, row: Record<string, unknown>): void {
  const cols = Object.keys(row);
  db.prepare(
    `INSERT INTO access_log (${cols.join(", ")}) VALUES (${cols.map((c) => `@${c}`).join(", ")})`
  ).run(row);
}

function baseRow(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    ts: T_SAME,
    user_id: "fixture_user",
    tool: "lucy_query",
    outcome: "ok",
    duration_ms: 5,
    endpoint_id: "mcp-http",
    channel: null,
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
    mcp_execution_name: null,
    primary_status: null,
    trace_id: null,
    decision_reason: null,
    eval_mark: 0,
    args_summary: null,
    ingress_kind: null,
    error_detail: null,
    ...overrides
  };
}

function selectionOf(
  snapshot: ReturnType<typeof aggregateCalls>,
  tool: string,
  extra: Partial<MonitorSnapshotSelection> = {}
): MonitorSnapshotSelection {
  const meta = snapshot.__monitorSnapshot;
  expect(meta).toBeTruthy();
  const toolMeta = meta!.tools[tool];
  expect(toolMeta, `monitor tools should contain ${tool}`).toBeTruthy();
  return {
    tool,
    toolMode: toolMeta.toolMode,
    capabilityId: toolMeta.capabilityId,
    since: SINCE,
    until: UNTIL,
    maxAccessLogId: meta!.maxAccessLogId,
    membershipGeneration: meta!.membershipGeneration,
    count: toolMeta.count,
    setDigest: toolMeta.digest,
    ...extra
  };
}

function capturePrepare(db: Database.Database): { sql: string[]; restore: () => void } {
  const sql: string[] = [];
  const original = db.prepare.bind(db);
  (db as unknown as { prepare: typeof db.prepare }).prepare = ((text: string) => {
    sql.push(text);
    return original(text);
  }) as typeof db.prepare;
  return {
    sql,
    restore: () => {
      (db as unknown as { prepare: typeof db.prepare }).prepare = original;
    }
  };
}

function seedModern(db: Database.Database): void {
  insert(db, baseRow({ id: 1, ts: SINCE, request_id: "req-1", generated_sql: "SELECT 1" }));
  insert(db, baseRow({ id: 2, ts: T_SAME, outcome: "error", request_id: "req-2", generated_sql: "SELECT 2" }));
  insert(db, baseRow({ id: 3, ts: T_SAME, outcome: "denied", request_id: "req-3", generated_sql: "SELECT 3" }));
  insert(db, baseRow({ id: 4, ts: UNTIL, request_id: "req-4", generated_sql: "SELECT 4" }));
  insert(db, baseRow({ id: 5, ts: OUT_BEFORE, request_id: "req-out-before" }));
  insert(db, baseRow({ id: 6, ts: OUT_AFTER, request_id: "req-out-after" }));
  insert(db, baseRow({
    id: 7,
    ts: T_SAME,
    tool: "data_catalog_list",
    mcp_requested_name: "data_catalog_list",
    mcp_capability_id: null,
    request_id: "req-7",
    generated_sql: "SELECT 7"
  }));
  insert(db, baseRow({
    id: 8,
    ts: T_SAME,
    channel: "data_api",
    endpoint_id: "data-api-http",
    request_id: "req-data-api",
    generated_sql: "SELECT 8"
  }));
  insert(db, baseRow({
    id: 9,
    ts: T_SAME,
    tool: "tools/list",
    mcp_requested_name: null,
    mcp_capability_id: null,
    request_id: "req-protocol",
    generated_sql: "SELECT 9"
  }));
  insert(db, baseRow({
    id: 10,
    ts: T_SAME,
    eval_mark: 1,
    args_summary: JSON.stringify({ connection: "probe-demo" }),
    request_id: "req-eval-probe",
    generated_sql: "SELECT 10"
  }));
  insert(db, baseRow({
    id: 11,
    ts: T_SAME,
    primary_status: "budget_stopped",
    tables: '["orders"]',
    request_id: "req-11",
    generated_sql: "SELECT 11"
  }));
}

describe("REQ-0397 — legacy access_log compatibility", () => {
  it("aggregates a legacy schema without primary_status/tables (REQ-0378 SC-05 shape)", () => {
    const db = new Database(":memory:");
    try {
      db.exec(LEGACY_MCP_SCHEMA);
      // Keep the suite at ten ranking groups total: REQ-0397 only issues
      // snapshot metadata for the top ten tools.
      for (let i = 0; i < 9; i += 1) {
        for (let j = 0; j < 5; j += 1) {
          insert(db, {
            ts: T_SAME,
            user_id: "ops_agent",
            tool: `other_tool_${i}`,
            outcome: "ok",
            duration_ms: 20,
            request_id: `cm-other-${i}-${j}`,
            endpoint_id: "mcp-http"
          });
        }
      }
      insert(db, {
        ts: T_SAME,
        user_id: "ops_agent",
        tool: "lucy_read_source",
        outcome: "ok",
        duration_ms: 20,
        request_id: "cm-alias-1",
        endpoint_id: "mcp-http",
        mcp_requested_name: "data_schema_get",
        mcp_capability_id: "cap.data.schema.get",
        mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
        mcp_execution_name: "lucy_read_source"
      });
      insert(db, {
        ts: T_SAME,
        user_id: "ops_agent",
        tool: "lucy_read_source",
        outcome: "error",
        duration_ms: 20,
        request_id: "cm-alias-2",
        decision_reason: "upstream_error",
        endpoint_id: "mcp-http",
        mcp_requested_name: "data_schema_get",
        mcp_capability_id: "cap.data.schema.get",
        mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
        mcp_execution_name: "lucy_read_source"
      });

      const snapshot = aggregateCalls(db, JOB, process.pid);
      expect(snapshot.traffic.businessCalls).toBe(47);
      const selection = selectionOf(snapshot, "data_schema_get");
      expect(selection.toolMode).toBe("capability");
      expect(selection.capabilityId).toBe("cap.data.schema.get");
      expect(selection.count).toBe(2);
      expect(selection.setDigest).toMatch(/^[0-9a-f]{64}$/);

      const scanned = scanMonitorSnapshotRows(db, selection, { kind: "offset", offset: 0, limit: 10 });
      expect(scanned.count).toBe(2);
      expect(scanned.rows.map((row) => Number(row.id))).toEqual([47, 46]);
      expect(scanned.rows[0]!.outcome).toBe("error");
      expect(scanned.deniedCalls).toBe(0);
      expect(scanned.dataBearingCalls).toBe(0);
    } finally {
      db.close();
    }
  });

  it("aggregates and replays a minimal legacy schema without any optional columns", () => {
    const db = new Database(":memory:");
    try {
      db.exec(LEGACY_MINIMAL_SCHEMA);
      insert(db, {
        ts: T_SAME,
        user_id: "legacy_user",
        tool: "plain_tool",
        outcome: "ok",
        duration_ms: 7,
        request_id: "legacy-1"
      });
      insert(db, {
        ts: T_SAME,
        user_id: "legacy_user",
        tool: "plain_tool",
        outcome: "denied",
        duration_ms: 9,
        request_id: "legacy-2"
      });

      const snapshot = aggregateCalls(db, JOB, process.pid);
      expect(snapshot.traffic.businessCalls).toBe(2);
      expect(snapshot.topTools[0]).toMatchObject({
        tool: "plain_tool",
        calls: 2,
        denied: 1,
        capabilityId: null
      });
      const selection = selectionOf(snapshot, "plain_tool");
      expect(selection.toolMode).toBe("record");

      const captured = capturePrepare(db);
      let scanned: ReturnType<typeof scanMonitorSnapshotRows>;
      try {
        scanned = scanMonitorSnapshotRows(db, selection, { kind: "offset", offset: 0, limit: 10 });
      } finally {
        captured.restore();
      }
      expect(scanned.count).toBe(2);
      expect(scanned.rows.map((row) => Number(row.id))).toEqual([2, 1]);
      expect(scanned.deniedCalls).toBe(1);
      expect(scanned.groups).toEqual([{ primary_status: null, outcome: "denied", cnt: 1 }, { primary_status: null, outcome: "ok", cnt: 1 }]);
      const summarySql = captured.sql.find((text) => text.includes("ORDER BY access_log.ts DESC"));
      expect(summarySql).toBeTruthy();
      expect(summarySql).toContain("NULL AS endpoint_id");
      expect(summarySql).toContain("NULL AS primary_status");
      expect(summarySql).toContain("NULL AS tables");
      expect(summarySql).not.toContain("SELECT *");
    } finally {
      db.close();
    }
  });

  it("keeps large-field rejection working on legacy schemas", () => {
    const db = new Database(":memory:");
    try {
      db.exec(LEGACY_MCP_SCHEMA);
      insert(db, {
        ts: T_SAME,
        user_id: "ops_agent",
        tool: "lucy_read_source",
        outcome: "ok",
        duration_ms: 20,
        request_id: "cm-huge",
        endpoint_id: "mcp-http",
        args_summary: "x".repeat(4 * 1024 * 1024 + 16)
      });
      expect(() => aggregateCalls(db, JOB, process.pid)).toThrow(MonitorLimitError);
    } finally {
      db.close();
    }
  });
});

describe("REQ-0397 — snapshot scan projection, ordering and paging", () => {
  it("computes the summary on a whitelist projection and loads only the page rows", () => {
    const db = new Database(":memory:");
    try {
      db.exec(MODERN_SCHEMA);
      seedModern(db);
      const snapshot = aggregateCalls(db, JOB, process.pid);
      expect(snapshot.topTools.find((tool) => tool.tool === "data_query_run")?.calls).toBe(5);
      const selection = selectionOf(snapshot, "data_query_run");

      const captured = capturePrepare(db);
      let page1: ReturnType<typeof scanMonitorSnapshotRows> | undefined;
      try {
        page1 = scanMonitorSnapshotRows(db, selection, { kind: "offset", offset: 0, limit: 2 });
      } finally {
        captured.restore();
      }
      expect(page1).toBeTruthy();
      expect(page1!.count).toBe(5);
      expect(page1!.rows.map((row) => Number(row.id))).toEqual([4, 11]);
      expect(page1!.deniedCalls).toBe(1);
      expect(page1!.dataBearingCalls).toBe(1);
      expect(page1!.groups).toEqual([
        { primary_status: null, outcome: "ok", cnt: 2 },
        { primary_status: "budget_stopped", outcome: "ok", cnt: 1 },
        { primary_status: null, outcome: "denied", cnt: 1 },
        { primary_status: null, outcome: "error", cnt: 1 }
      ]);
      // Returned page rows keep the full row shape (SELECT * only for page ids).
      expect(page1!.rows[0]!.generated_sql).toBe("SELECT 4");

      const summarySql = captured.sql.find((text) => text.includes("ORDER BY access_log.ts DESC"));
      expect(summarySql).toBeTruthy();
      expect(summarySql).not.toContain("SELECT *");
      expect(summarySql).not.toContain("generated_sql");
      expect(summarySql).toContain("primary_status");
      expect(summarySql).toContain("tables");
      const pageSql = captured.sql.filter((text) => text.includes("FROM access_log") && text.includes("WHERE id IN"));
      expect(pageSql.length).toBeGreaterThan(0);
      for (const query of captured.sql) {
        if (query.includes("SELECT *")) {
          expect(query).toContain("WHERE id IN");
        }
      }

      // Stable ts DESC, id DESC paging via offset and after cursor.
      const page2 = scanMonitorSnapshotRows(db, selection, { kind: "offset", offset: 2, limit: 2 });
      expect(page2.rows.map((row) => Number(row.id))).toEqual([3, 2]);
      const page3 = scanMonitorSnapshotRows(db, selection, { kind: "offset", offset: 4, limit: 2 });
      expect(page3.rows.map((row) => Number(row.id))).toEqual([1]);
      const union = [...page1!.rows, ...page2.rows, ...page3.rows]
        .map((row) => Number(row.id))
        .sort((a, b) => a - b);
      expect(union).toEqual([1, 2, 3, 4, 11]);

      const after = scanMonitorSnapshotRows(db, selection, {
        kind: "after",
        after: { ts: T_SAME, id: 11 },
        limit: 10
      });
      expect(after.rows.map((row) => Number(row.id))).toEqual([3, 2, 1]);
    } finally {
      db.close();
    }
  });

  it("pages large slices with bounded SQL variables and preserves order", () => {
    const db = new Database(":memory:");
    try {
      db.exec(MODERN_SCHEMA);
      const total = 1200;
      const insertStmt = db.prepare(
        `INSERT INTO access_log (id, ts, user_id, tool, outcome, duration_ms, request_id, endpoint_id, mcp_requested_name, mcp_capability_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      db.transaction(() => {
        for (let i = 1; i <= total; i += 1) {
          insertStmt.run(
            i,
            i % 3 === 0 ? T_SAME : new Date(Date.parse(SINCE) + i * 1000).toISOString(),
            "bulk_user",
            "lucy_query",
            "ok",
            5,
            `bulk-${i}`,
            "mcp-http",
            "data_query_run",
            "cap.data.query.run"
          );
        }
      })();

      const snapshot = aggregateCalls(db, JOB, process.ppid);
      const selection = selectionOf(snapshot, "data_query_run");
      expect(selection.count).toBe(total);

      const captured = capturePrepare(db);
      let scanned: ReturnType<typeof scanMonitorSnapshotRows> | undefined;
      try {
        scanned = scanMonitorSnapshotRows(db, selection, { kind: "offset", offset: 0, limit: total });
      } finally {
        captured.restore();
      }
      expect(scanned).toBeTruthy();
      expect(scanned!.rows).toHaveLength(total);
      const returnedIds = scanned!.rows.map((row) => Number(row.id));
      expect(new Set(returnedIds).size).toBe(total);
      // Verify ts DESC, id DESC ordering on a sample of adjacent pairs.
      for (let i = 1; i < 200; i += 1) {
        const prev = scanned!.rows[i - 1]!;
        const next = scanned!.rows[i]!;
        const prevTs = String(prev.ts);
        const nextTs = String(next.ts);
        if (prevTs === nextTs) expect(Number(prev.id)).toBeGreaterThan(Number(next.id));
        else expect(prevTs > nextTs).toBe(true);
      }
      const pageSql = captured.sql.filter((text) => text.includes("WHERE id IN"));
      expect(pageSql.length).toBeGreaterThanOrEqual(3);
      for (const query of pageSql) {
        const variables = (query.match(/\?/g) ?? []).length;
        expect(variables).toBeGreaterThan(0);
        expect(variables).toBeLessThanOrEqual(500);
      }
    } finally {
      db.close();
    }
  });

  it("serializes only top-ten tool summaries and preserves ranking/tie order", () => {
    const db = new Database(":memory:");
    try {
      db.exec(LEGACY_MINIMAL_SCHEMA);
      // 12 groups (>10) including ties and reserved object-key tool names.
      const counts: Array<[string, number]> = [
        ["__proto__", 12],
        ["constructor", 12],
        ["rank_tool_0", 11],
        ["rank_tool_1", 10],
        ["rank_tool_2", 9],
        ["rank_tool_3", 8],
        ["rank_tool_4", 7],
        ["rank_tool_5", 7],
        ["rank_tool_6", 6],
        ["rank_tool_7", 6],
        ["rank_tool_8", 5],
        ["rank_tool_9", 4]
      ];
      let id = 0;
      let seq = 0;
      db.transaction(() => {
        for (const [tool, calls] of counts) {
          for (let i = 0; i < calls; i += 1) {
            id += 1;
            seq += 1;
            insert(db, {
              id,
              ts: T_SAME,
              user_id: "rank_user",
              tool,
              outcome: "ok",
              duration_ms: 5,
              request_id: `rank-${seq}`
            });
          }
        }
      })();
      const snapshot = aggregateCalls(db, JOB, process.pid);
      expect(snapshot.topTools).toHaveLength(10);
      const topTools = snapshot.topTools.map((tool) => tool.tool);
      // Tie order follows the existing stable aggregation order: rank_tool_5
      // was first encountered before rank_tool_4 (same ts, higher ids first).
      expect(topTools.indexOf("rank_tool_5")).toBeLessThan(topTools.indexOf("rank_tool_4"));
      expect(topTools).toContain("__proto__");
      expect(topTools).toContain("constructor");
      expect(topTools).not.toContain("rank_tool_8");
      expect(topTools).not.toContain("rank_tool_9");

      const meta = snapshot.__monitorSnapshot!;
      const snapshotToolKeys = Object.keys(meta.tools);
      expect(snapshotToolKeys).toHaveLength(10);
      expect(snapshotToolKeys).toEqual(topTools);
      expect(Object.getPrototypeOf(meta.tools)).toBeNull();
      expect(Object.prototype.hasOwnProperty.call(meta.tools, "__proto__")).toBe(true);
      expect(meta.tools.__proto__).toMatchObject({
        toolMode: "record",
        count: 12
      });
      expect(meta.tools.rank_tool_9).toBeUndefined();
      expect(JSON.stringify(snapshot)).not.toContain("rank_tool_8");
    } finally {
      db.close();
    }
  });

  it("throws MonitorSnapshotExpiredError when the bound set changed", () => {
    const db = new Database(":memory:");
    try {
      db.exec(MODERN_SCHEMA);
      seedModern(db);
      const snapshot = aggregateCalls(db, JOB, process.pid);
      const selection = selectionOf(snapshot, "data_query_run");
      db.prepare("UPDATE access_log SET request_id = ? WHERE id = 2").run("changed");
      expect(() => scanMonitorSnapshotRows(db, selection, { kind: "offset", offset: 0, limit: 10 }))
        .toThrow(MonitorSnapshotExpiredError);
    } finally {
      db.close();
    }
  });
});
