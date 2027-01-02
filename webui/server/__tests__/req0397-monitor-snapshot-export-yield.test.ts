/**
 * REQ-0397 — snapshot scan yielding / keyset regression for comparable export.
 *
 * The export path must replay the ranking set in bounded SQLite keyset batches
 * and yield to the event loop between batches instead of synchronously
 * iterating the whole time window twice on the main thread.
 */
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../admin/yield-slices.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../admin/yield-slices.js")>();
  return {
    ...actual,
    yieldToEventLoop: vi.fn(actual.yieldToEventLoop)
  };
});

import * as yieldSlices from "../admin/yield-slices.js";
import { MCP_TOOL_MAPPING_VERSION } from "../mcp/tool-name-projection.js";
import { callMonitorWindow } from "../../src/lib/callMonitorWindow";
import { aggregateCalls } from "../ops/call-monitor-aggregate.js";
import {
  MonitorSnapshotExpiredError,
  scanMonitorSnapshotPageYielding,
  scanMonitorSnapshotRows,
  type MonitorSnapshotSelection
} from "../ops/monitor-snapshot-core.js";

const NOW = new Date("2027-01-01T12:00:00.000Z");
const PLAN = callMonitorWindow("24h", NOW);
const SINCE = PLAN.since;
const UNTIL = PLAN.until;
const T_SAME = "2027-01-01T10:00:00.000Z";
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

function selectionOf(
  snapshot: ReturnType<typeof aggregateCalls>,
  tool: string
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
    setDigest: toolMeta.digest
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

function seedMatching(db: Database.Database, total: number): void {
  const insertStmt = db.prepare(
    `INSERT INTO access_log (id, ts, user_id, tool, outcome, duration_ms, request_id, endpoint_id, mcp_requested_name, mcp_capability_id, mcp_mapping_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.transaction(() => {
    for (let i = 1; i <= total; i += 1) {
      insertStmt.run(
        i,
        i % 3 === 0 ? T_SAME : new Date(Date.parse(SINCE) + i * 1000).toISOString(),
        "bulk_user",
        "lucy_query",
        i % 7 === 0 ? "denied" : "ok",
        5,
        `bulk-${i}`,
        "mcp-http",
        "data_query_run",
        "cap.data.query.run",
        MCP_TOOL_MAPPING_VERSION
      );
    }
  })();
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("REQ-0397 — yielding snapshot scan for comparable export", () => {
  it("matches the synchronous scan in bounded keyset batches and yields between them", async () => {
    const db = new Database(":memory:");
    try {
      db.exec(MODERN_SCHEMA);
      const total = 950;
      seedMatching(db, total);
      const snapshot = aggregateCalls(db, JOB, process.pid);
      const selection = selectionOf(snapshot, "data_query_run");
      expect(selection.count).toBe(total);

      const sync = scanMonitorSnapshotRows(db, selection, { kind: "offset", offset: 430, limit: 40 });
      const captured = capturePrepare(db);
      let scanned: Awaited<ReturnType<typeof scanMonitorSnapshotPageYielding>>;
      try {
        scanned = await scanMonitorSnapshotPageYielding(db, selection, {
          kind: "offset",
          offset: 430,
          limit: 40
        });
      } finally {
        captured.restore();
      }

      expect(scanned.count).toBe(sync.count);
      expect(scanned.groups).toEqual(sync.groups);
      expect(scanned.deniedCalls).toBe(sync.deniedCalls);
      expect(scanned.dataBearingCalls).toBe(sync.dataBearingCalls);
      expect(scanned.pageIds).toEqual(sync.rows.map((row) => Number(row.id)));
      expect(scanned.pageIds).toHaveLength(40);

      const summarySql = captured.sql.filter((text) => text.includes("ORDER BY access_log.ts DESC"));
      expect(summarySql.length).toBeGreaterThanOrEqual(2);
      for (const query of summarySql) {
        expect(query).toContain("LIMIT @batchLimit");
        expect(query).toContain("+access_log.id <= @maxAccessLogId");
        expect(query).not.toContain("SELECT *");
      }
      expect(
        summarySql.filter((query) => !query.includes("access_log.ts < @cursorTs"))
      ).toHaveLength(1);
      expect(summarySql.some((query) => query.includes("access_log.ts < @cursorTs"))).toBe(true);

      expect(vi.mocked(yieldSlices.yieldToEventLoop).mock.calls.length).toBeGreaterThanOrEqual(3);
    } finally {
      db.close();
    }
  });

  it("replays after-cursor pages in snapshot order and bounds candidate IDs", async () => {
    const db = new Database(":memory:");
    try {
      db.exec(MODERN_SCHEMA);
      const total = 600;
      seedMatching(db, total);
      const snapshot = aggregateCalls(db, JOB, process.pid);
      const selection = selectionOf(snapshot, "data_query_run");

      const first = await scanMonitorSnapshotPageYielding(db, selection, {
        kind: "offset",
        offset: 0,
        limit: 2
      });
      expect(first.pageIds).toHaveLength(2);
      const firstRows = scanMonitorSnapshotRows(db, selection, { kind: "offset", offset: 0, limit: 2 }).rows;
      const last = firstRows[firstRows.length - 1]!;
      const after = await scanMonitorSnapshotPageYielding(db, selection, {
        kind: "after",
        after: { ts: String(last.ts), id: Number(last.id) },
        limit: 5
      });
      expect(after.pageIds).toHaveLength(5);
      expect(after.pageIds).toEqual(
        scanMonitorSnapshotRows(db, selection, {
          kind: "after",
          after: { ts: String(last.ts), id: Number(last.id) },
          limit: 5
        }).rows.map((row) => Number(row.id))
      );
      // Bounded candidate IDs: only the requested page is retained.
      const verifyOnly = await scanMonitorSnapshotPageYielding(db, selection, {
        kind: "offset",
        offset: 0,
        limit: 0
      });
      expect(verifyOnly.pageIds).toEqual([]);
      expect(verifyOnly.count).toBe(total);
    } finally {
      db.close();
    }
  });

  it("rejects same-count different-row changes during the yielding scan", async () => {
    const db = new Database(":memory:");
    try {
      db.exec(MODERN_SCHEMA);
      seedMatching(db, 450);
      const snapshot = aggregateCalls(db, JOB, process.pid);
      const selection = selectionOf(snapshot, "data_query_run");
      db.prepare("UPDATE access_log SET request_id = ? WHERE id = 10").run("changed");
      await expect(
        scanMonitorSnapshotPageYielding(db, selection, { kind: "offset", offset: 0, limit: 10 })
      ).rejects.toBeInstanceOf(MonitorSnapshotExpiredError);
    } finally {
      db.close();
    }
  });
});
