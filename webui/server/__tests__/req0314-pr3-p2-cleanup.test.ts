/**
 * REQ-0314 PR3 / T10 — P2 long-tail cleanups (SC-13) + zero-regression gate (SC-14).
 *
 * Covers:
 *  - daily-question-kpi reportedSessions bounded lookup (equivalence + EXPLAIN);
 *  - ui-usage SQL `strftime` bucket aggregation equivalence (24h / 168h);
 *  - live-tables / schema-structure / live-discovery keyset pagination on
 *    >10,000-table Schemas while default unpaged reads stay fail-closed.
 */
import Database from "better-sqlite3";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SqlResult } from "../ktx";
import type { ConnectionInfo } from "../model";
import { buildMetricWindow } from "../admin/metric-window";
import {
  buildPageViewSeries,
  buildPageViewSeriesFromBuckets,
  queryPageViewSeriesBuckets,
  queryUiUsageOverview,
  UI_PAGE_VIEW_UNKNOWN
} from "../admin/ui-usage";
import { queryDailyQuestionKpi } from "../admin/daily-question-kpi";
import {
  clearLiveTablesCache,
  createSqlLiveTableProvider,
  readLiveTables,
  TABLE_LIST_MAX_ROWS,
  TABLE_LIST_PAGE_DEFAULT_LIMIT,
  TABLE_LIST_PAGE_MAX_LIMIT
} from "../live-tables";
import {
  escapeLikePattern,
  normalizeTableListPagination,
  TableListPaginationError
} from "../table-list-pagination";
import { liveTableProbeScheduler } from "../live-table-queue";
import {
  previewSchemaStructurePage,
  readSchemaColumns
} from "../schema-structure";
import { buildServer } from "../index";

const runSqlMock = vi.fn();

vi.mock("../ktx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../ktx")>();
  return { ...actual, runSql: (...args: unknown[]) => runSqlMock(...args) };
});

// ─── shared helpers ──────────────────────────────────────────────────────────

function sqlOk(rows: unknown[][]): SqlResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    latencyMs: 2,
    command: "ktx sql",
    args: [],
    json: { rows }
  };
}

function sqlLiteralValue(raw: string, escapeBackslash: boolean): string {
  let out = "";
  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index]!;
    if (ch === "'" && raw[index + 1] === "'") {
      out += "'";
      index += 1;
      continue;
    }
    if (escapeBackslash && ch === "\\" && index + 1 < raw.length) {
      out += raw[index + 1]!;
      index += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Decode our escaped LIKE pattern (`prefix%`, backslash-escaped wildcards). */
function likePatternPrefix(pattern: string): string {
  let prefix = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const ch = pattern[index]!;
    if (ch === "\\" && index + 1 < pattern.length) {
      prefix += pattern[index + 1]!;
      index += 1;
      continue;
    }
    if (ch === "%") return prefix;
    if (ch === "_") return prefix;
    prefix += ch;
  }
  return prefix;
}

type Dialect = "mysql" | "postgres" | "sqlserver" | "clickhouse" | "duckdb";

/**
 * Simulate a database table-name query: unpaged queries return every name;
 * keyset queries honour `LIMIT n` / `TOP (n)`, `> 'cursor'` and the prefix.
 */
function createTableListRunSql(dialect: Dialect, names: readonly string[]) {
  const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const escapeBackslash = dialect === "mysql" || dialect === "clickhouse";
  const row = (name: string) => [name, "BASE TABLE", "", 0];
  return vi.fn(async (_root: string, _conn: string, sql: string) => {
    const limitMatch = /\bLIMIT\s+(\d+)\b/i.exec(sql) ?? /SELECT\s+TOP\s*\((\d+)\)/i.exec(sql);
    if (!limitMatch) return sqlOk(sorted.map(row));
    const limit = Number(limitMatch[1]);
    const cursorMatch = /(?:\btable_name|\bTABLE_NAME|\bname|\bc\.relname)\s*>\s*'((?:[^']|'')*)'/.exec(sql);
    const cursor = cursorMatch
      ? sqlLiteralValue(cursorMatch[1]!, escapeBackslash)
      : null;
    const likeMatch = /(?:\btable_name|\bTABLE_NAME|\bc\.relname)\s+LIKE\s+'((?:[^']|'')*)'/i.exec(sql);
    const startsMatch = /startsWith\(\s*name\s*,\s*'((?:[^']|'')*)'\s*\)/i.exec(sql);
    let prefix: string | null = null;
    if (likeMatch) prefix = likePatternPrefix(sqlLiteralValue(likeMatch[1]!, escapeBackslash));
    else if (startsMatch) prefix = sqlLiteralValue(startsMatch[1]!, escapeBackslash);
    const filtered = sorted.filter((name) => {
      if (cursor !== null && !(name > cursor)) return false;
      if (prefix !== null && !name.startsWith(prefix)) return false;
      return true;
    });
    return sqlOk(filtered.slice(0, limit).map(row));
  });
}

const MYSQL_CONN: ConnectionInfo = {
  id: "warehouse",
  driver: "mysql",
  engine: "mysql",
  wireProtocol: "mysql",
  database: "fin_db",
  schemas: ["fin"],
  enabledTables: []
};

// ─── 1. daily-question-kpi reportedSessions ──────────────────────────────────

const KPI_NOW = new Date("2026-10-30T04:00:00.000Z");

function openKpiDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY,
      ts TEXT,
      user_id TEXT,
      tool TEXT,
      lucy_session_id TEXT,
      lucy_turn_id TEXT,
      effective_turn_id TEXT,
      eval_mark INTEGER,
      args_summary TEXT
    );
    CREATE TABLE conversation_turns (
      turn_id TEXT,
      session_id TEXT,
      user_id TEXT,
      question_source TEXT,
      created_at TEXT
    );
    CREATE INDEX idx_ct_session ON conversation_turns(session_id);
    CREATE INDEX idx_ct_created ON conversation_turns(created_at);
  `);
  return db;
}

function kpiTurn(
  db: Database.Database,
  row: { id: string; at: string; session?: string | null; source?: string; user?: string }
): void {
  db.prepare(
    "INSERT INTO conversation_turns (turn_id, session_id, user_id, question_source, created_at) VALUES (?,?,?,?,?)"
  ).run(row.id, row.session ?? null, row.user ?? "analyst", row.source ?? "reported_tool", row.at);
}

function kpiCall(
  db: Database.Database,
  row: { ts: string; tool: string; session?: string | null; turn?: string | null; user?: string; evalMark?: number }
): void {
  db.prepare(
    "INSERT INTO access_log (ts, user_id, tool, lucy_session_id, lucy_turn_id, effective_turn_id, eval_mark, args_summary) VALUES (?,?,?,?,?,?,?,?)"
  ).run(
    row.ts,
    row.user ?? "analyst",
    row.tool,
    row.session ?? null,
    row.turn ?? null,
    null,
    row.evalMark ?? 0,
    null
  );
}

function seedKpiWindow(db: Database.Database): void {
  // Reported sessions: two questions in s-reported, plus a prior-window turn.
  kpiTurn(db, { id: "t-1", at: "2026-10-30T01:00:00.000Z", session: "s-reported", user: "u-a" });
  kpiTurn(db, { id: "t-2", at: "2026-10-30T02:00:00.000Z", session: "s-reported", user: "u-a", source: "reported" });
  kpiTurn(db, { id: "t-prior", at: "2026-10-28T00:00:00.000Z", session: "s-prior", user: "u-b" });
  kpiTurn(db, { id: "t-inferred", at: "2026-10-30T01:30:00.000Z", session: "s-inferred", user: "u-c", source: "inferred" });
  kpiCall(db, { ts: "2026-10-30T01:00:00.000Z", tool: "lucy_begin_question", session: "s-reported", turn: "t-1" });
  kpiCall(db, { ts: "2026-10-30T02:00:00.000Z", tool: "lucy_query", session: "s-reported", turn: "t-2" });
  kpiCall(db, { ts: "2026-10-30T01:05:00.000Z", tool: "lucy_query", session: "s-prior", turn: "t-prior" });
  kpiCall(db, { ts: "2026-10-30T01:10:00.000Z", tool: "lucy_query", session: "s-unreported" });
  kpiCall(db, { ts: "2026-10-30T01:11:00.000Z", tool: "lucy_catalog", session: "s-browse" });
  kpiCall(db, { ts: "2026-10-30T01:12:00.000Z", tool: "initialize", session: "s-connect" });
  kpiCall(db, { ts: "2026-10-30T01:13:00.000Z", tool: "initialize", session: "s-excluded" });
  kpiCall(db, { ts: "2026-10-30T01:14:00.000Z", tool: "lucy_ops_source_import", session: "s-excluded" });
  kpiCall(db, { ts: "2026-10-30T01:15:00.000Z", tool: "lucy_query", session: null });
}

describe("T10 daily-question-kpi bounded reportedSessions", () => {
  it("EQUIV: thousands of historical turns outside the window do not change any KPI", () => {
    const baseline = openKpiDb();
    const withHistory = openKpiDb();
    for (const db of [baseline, withHistory]) {
      seedKpiWindow(db);
      // >400 active sessions exercises the json_each chunk boundary.
      for (let index = 0; index < 450; index += 1) {
        const session = `bulk-${index}`;
        kpiCall(db, {
          ts: new Date(KPI_NOW.getTime() - 60 * 60 * 1000 - index * 1000).toISOString(),
          tool: "lucy_query",
          session
        });
        if (index < 200) {
          kpiTurn(db, {
            id: `bulk-turn-${index}`,
            at: new Date(KPI_NOW.getTime() - 30 * 60 * 1000 - index * 1000).toISOString(),
            session,
            user: `bulk-user-${index % 5}`
          });
        }
      }
    }
    withHistory.transaction(() => {
      for (let index = 0; index < 3000; index += 1) {
        const stamp = new Date(Date.UTC(2026, 8, 1, 0, index)).toISOString();
        kpiTurn(withHistory, {
          id: `old-turn-${index}`,
          at: stamp,
          session: `old-session-${index}`,
          user: `old-user-${index % 50}`
        });
      }
    })();

    const before = queryDailyQuestionKpi(baseline, 24, KPI_NOW);
    const after = queryDailyQuestionKpi(withHistory, 24, KPI_NOW);
    expect(after).toEqual(before);
    expect(before.realQuestions).toMatchObject({ state: "ok", value: 202 });
    expect(before.unreportedQuerySessions.value).toBe(251);
    expect(before.connectOnlySessions.value).toBe(1);
    expect(before.browseWithoutAskSessions.value).toBe(1);
    expect(before.excludedSessions.value).toBe(1);
    expect(before.unassignedQueryCalls.value).toBe(1);
    baseline.close();
    withHistory.close();
  });

  it("SC-12: a turn from before the window still marks its session as reported", () => {
    const db = openKpiDb();
    kpiTurn(db, { id: "old", at: "2026-10-28T00:00:00.000Z", session: "s1" });
    kpiCall(db, { ts: "2026-10-30T01:00:00.000Z", tool: "lucy_query", session: "s1", turn: "old" });
    const result = queryDailyQuestionKpi(db, 24, KPI_NOW);
    expect(result.unreportedQuerySessions.value).toBe(0);
    expect(result.realQuestions.value).toBe(0);
    expect(result.queryCalls.value).toBe(1);
    db.close();
  });

  it("EXPLAIN: bounded reportedSessions lookup uses idx_ct_session, not a full table scan", () => {
    const db = openKpiDb();
    seedKpiWindow(db);
    const prepared: string[] = [];
    const wrapped = {
      prepare(sql: string) {
        prepared.push(sql);
        const stmt = db.prepare(sql);
        return stmt as unknown as {
          get(...params: unknown[]): unknown;
          all(...params: unknown[]): unknown[];
        };
      }
    };
    const result = queryDailyQuestionKpi(wrapped, 24, KPI_NOW);
    expect(result.realQuestions.state).toBe("ok");
    const reportedSql = prepared.find(
      (sql) => sql.includes("DISTINCT session_id") && sql.includes("json_each")
    );
    expect(reportedSql).toBeTruthy();
    expect(prepared.filter((sql) => sql.includes("DISTINCT session_id"))).toHaveLength(1);
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${reportedSql}`)
      .all(JSON.stringify(["s-reported", "s-prior", "s-unreported"])) as Array<{ detail: string }>;
    const details = plan.map((row) => row.detail).join(" | ");
    expect(details).toMatch(/USING INDEX idx_ct_session/);
    expect(details).not.toMatch(/SCAN conversation_turns/);
    db.close();
  });

  it("zero window sessions skips the reportedSessions query entirely", () => {
    const db = openKpiDb();
    const prepared: string[] = [];
    const wrapped = {
      prepare(sql: string) {
        prepared.push(sql);
        const stmt = db.prepare(sql);
        return stmt as unknown as {
          get(...params: unknown[]): unknown;
          all(...params: unknown[]): unknown[];
        };
      }
    };
    const result = queryDailyQuestionKpi(wrapped, 24, KPI_NOW);
    expect(result.realQuestions.state).toBe("ok");
    expect(result.unreportedQuerySessions.value).toBe(0);
    expect(
      prepared.some((sql) => sql.includes("DISTINCT session_id") && sql.includes("json_each"))
    ).toBe(false);
    db.close();
  });
});

// ─── 2. ui-usage SQL strftime buckets ────────────────────────────────────────

function openUiDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE ui_page_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      admin_id TEXT NOT NULL,
      page_key TEXT NOT NULL,
      menu_id TEXT,
      group_id TEXT
    );
    CREATE INDEX idx_ui_page_views_ts ON ui_page_views(ts);
    CREATE INDEX idx_ui_page_views_ts_cover ON ui_page_views(ts, page_key, menu_id, admin_id);
  `);
  return db;
}

function seedUiTimestamp(db: Database.Database, ts: string, admin = "owner"): void {
  db.prepare(
    "INSERT INTO ui_page_views (ts, admin_id, page_key, menu_id, group_id) VALUES (?, ?, ?, ?, ?)"
  ).run(ts, admin, "overview", "overview", "runtime-status");
}

function uiTimestampFixture(hours: 24 | 168, now: Date): { window: ReturnType<typeof buildMetricWindow>; timestamps: string[] } {
  const window = buildMetricWindow(hours, now);
  const startMs = Date.parse(window.startIso);
  const stepMs = hours === 24 ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const count = hours === 24 ? 24 : 7;
  const timestamps: string[] = [
    window.startIso,
    new Date(startMs + 1).toISOString(),
    new Date(startMs + stepMs - 1).toISOString(),
    new Date(startMs + stepMs).toISOString(),
    new Date(startMs + stepMs + 1).toISOString(),
    new Date(startMs + count * stepMs - 1).toISOString(),
    window.endIso,
    new Date(Date.parse(window.endIso) + 1).toISOString(),
    new Date(startMs - 1).toISOString(),
    "2026-11-15T00:00:00.000Z",
    "2026-11-14T23:59:59.999Z",
    "not-a-timestamp",
    "2026-13-45T99:99:99.000Z",
    ""
  ];
  for (let index = 0; index < count; index += 1) {
    const boundary = startMs + index * stepMs;
    timestamps.push(new Date(boundary).toISOString());
    if (index > 0) timestamps.push(new Date(boundary - 1).toISOString());
  }
  for (let index = 0; index < 240; index += 1) {
    timestamps.push(new Date(startMs + ((index * 7919) % (count * stepMs))).toISOString());
  }
  return { window, timestamps };
}

describe("T10 ui-usage SQL strftime bucket aggregation", () => {
  for (const hours of [24, 168] as const) {
    it(`EQUIV: ${hours}h SQL buckets equal buildPageViewSeries bit-for-bit`, () => {
      const now = new Date("2026-11-15T12:34:56.789Z");
      const db = openUiDb();
      const { window, timestamps } = uiTimestampFixture(hours, now);
      for (const ts of timestamps) seedUiTimestamp(db, ts);

      const capturedSql: string[] = [];
      const wrapped = {
        prepare(sql: string) {
          capturedSql.push(sql);
          const stmt = db.prepare(sql);
          return {
            all: (...params: unknown[]) =>
              (stmt.all as (...args: unknown[]) => unknown[])(...params)
          };
        }
      };
      const buckets = queryPageViewSeriesBuckets(wrapped, hours, window);
      const fromSql = buildPageViewSeriesFromBuckets(hours, window, buckets);
      const reference = buildPageViewSeries(hours, window, timestamps);
      expect(fromSql).toEqual(reference);

      const count = hours === 24 ? 24 : 7;
      expect(buckets.length).toBeLessThanOrEqual(count);
      expect(buckets.length).toBeLessThan(timestamps.length);
      expect(capturedSql[0]).toMatch(/strftime\('%s', ts\)/);
      expect(capturedSql[0]).toMatch(/GROUP BY bucket/);

      const plan = (db
        .prepare(`EXPLAIN QUERY PLAN ${capturedSql[0]}`)
        .all(
          Date.parse(window.startIso),
          Date.parse(window.startIso),
          hours === 24 ? 3_600_000 : 86_400_000,
          window.startIso,
          window.endIso,
          count
        ) as Array<{ detail: string }>).map((row) => row.detail).join(" | ");
      expect(plan).toMatch(/USING COVERING INDEX/);
      db.close();
    });
  }

  it("handles .000/.999 boundaries and exact endIso exclusion", () => {
    const now = new Date("2026-11-15T12:00:00.000Z");
    const window = buildMetricWindow(24, now);
    const startMs = Date.parse(window.startIso);
    // One row exactly on the boundary, one millisecond before, one at endIso.
    const timestamps = [
      window.startIso,
      new Date(startMs + 3_600_000 - 1).toISOString(),
      new Date(startMs + 3_600_000).toISOString(),
      window.endIso
    ];
    const db = openUiDb();
    for (const ts of timestamps) seedUiTimestamp(db, ts);
    const buckets = queryPageViewSeriesBuckets(db, 24, window);
    const series = buildPageViewSeriesFromBuckets(24, window, buckets);
    expect(series).toEqual(buildPageViewSeries(24, window, timestamps));
    // startIso and the millisecond before the next boundary both fall in bucket 0;
    // the exact next boundary opens bucket 1; endIso is exclusive.
    expect(series.points[0]?.pageViews).toBe(2);
    expect(series.points[1]?.pageViews).toBe(1);
    expect(series.points[2]?.pageViews).toBe(0);
    db.close();
  });
});

describe("T10 ui-usage overview uses SQL-series buckets", () => {
  let dir: string;
  let previousAuditDb: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "lucy-pr3-ui-"));
    previousAuditDb = process.env.LUCY_AUDIT_DB;
    process.env.LUCY_AUDIT_DB = path.join(dir, "audit.sqlite");
  });
  afterEach(async () => {
    if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
    else process.env.LUCY_AUDIT_DB = previousAuditDb;
    (await import("../admin/audit")).resetAuditDbForTests();
    await rm(dir, { recursive: true, force: true });
  });

  it("queryUiUsageOverview series matches buildPageViewSeries without reading raw ts rows", async () => {
    const now = new Date("2026-11-15T12:34:56.789Z");
    await queryUiUsageOverview(24, now); // creates ui_page_views
    const db = await (await import("../admin/audit")).getAuditDb();
    const { window, timestamps } = uiTimestampFixture(24, now);
    const insert = db.prepare(
      "INSERT INTO ui_page_views (ts, admin_id, page_key, menu_id, group_id) VALUES (?, ?, ?, ?, ?)"
    );
    db.transaction(() => {
      timestamps.forEach((ts, index) => {
        insert.run(
          ts,
          `admin-${index % 4}`,
          index % 7 === 0 ? UI_PAGE_VIEW_UNKNOWN : "overview",
          index % 7 === 0 ? null : "overview",
          index % 7 === 0 ? null : "runtime-status"
        );
      });
    })();

    type MutablePrepare = { prepare: (sql: string) => ReturnType<Database.Database["prepare"]> };
    const mutableDb = db as unknown as MutablePrepare;
    const originalPrepare = mutableDb.prepare;
    const prepared: string[] = [];
    mutableDb.prepare = (sql: string) => {
      prepared.push(sql);
      return originalPrepare.call(db, sql);
    };
    let result: Awaited<ReturnType<typeof queryUiUsageOverview>>;
    try {
      result = await queryUiUsageOverview(24, now);
    } finally {
      mutableDb.prepare = originalPrepare;
    }

    expect(result.pageViewSeries).toEqual(buildPageViewSeries(24, window, timestamps));
    const inWindow = timestamps.filter((ts) => ts >= window.startIso && ts < window.endIso);
    expect(result.pageViews).toBe(inWindow.length);
    expect(result.pageViewSeries.points.reduce((sum, point) => sum + point.pageViews, 0)).toBe(
      inWindow.length
    );
    expect(prepared.some((sql) => /SELECT\s+ts\s+FROM\s+ui_page_views/i.test(sql))).toBe(false);
    expect(prepared.some((sql) => sql.includes("strftime") && sql.includes("GROUP BY bucket"))).toBe(true);
  });
});

// ─── 3. live-tables / schema-structure / live-discovery pagination ───────────

describe("T10 live-tables keyset pagination", () => {
  const names = Array.from({ length: 12_000 }, (_unused, index) => `t_${String(index).padStart(5, "0")}`);

  it("pages a 12,000-table Schema with limit=500 without TABLE_LIST_TOO_LARGE", async () => {
    const runSqlImpl = createTableListRunSql("mysql", names);
    const provider = createSqlLiveTableProvider({
      readConnectionsImpl: async () => [MYSQL_CONN],
      runSqlImpl,
      now: () => 1_700_000_000_000
    });
    let cursor: string | undefined;
    const collected: string[] = [];
    let pages = 0;
    for (;;) {
      const res = await readLiveTables(
        "/project",
        "warehouse",
        "fin",
        { pagination: { limit: 500, ...(cursor !== undefined ? { afterTable: cursor } : {}) } },
        {
          readConnectionsImpl: async () => [MYSQL_CONN],
          provider,
          now: () => 1_700_000_000_000
        }
      );
      expect(res.status).toBe("ok");
      expect(res.tables.length).toBeLessThanOrEqual(500);
      expect(res.pageLimit).toBe(500);
      expect(res.totalKnown).toBe(false);
      expect(res.pagination).toMatchObject({
        limit: 500,
        cursor: cursor ?? null,
        prefix: null
      });
      expect(res.pagination?.hasMore).toBe(res.hasMore);
      expect(res.pagination?.nextCursor).toBe(res.nextCursor);
      collected.push(...res.tables.map((entry) => entry.table));
      pages += 1;
      if (!res.hasMore) {
        expect(res.nextCursor).toBeNull();
        break;
      }
      expect(res.tables).toHaveLength(500);
      expect(res.nextCursor).toBe(res.tables[res.tables.length - 1]?.table);
      cursor = res.nextCursor!;
    }
    expect(pages).toBe(24);
    expect(collected).toHaveLength(12_000);
    expect(new Set(collected).size).toBe(12_000);
    expect(collected).toEqual(names);
    const firstSql = String(runSqlImpl.mock.calls[0]?.[2] ?? "");
    expect(firstSql).toContain("ORDER BY table_name");
    expect(firstSql).toContain("LIMIT 501");
    const secondSql = String(runSqlImpl.mock.calls[1]?.[2] ?? "");
    expect(secondSql).toContain(`table_name > 't_00499'`);
  });

  it("supports prefix filtering and the afterTable alias with no gaps or duplicates", async () => {
    const dataset = ["alpha_1", "alpha_2", "alpha_3", "alpha_4", "alpha_5", "beta_1", "beta_2"];
    const runSqlImpl = createTableListRunSql("mysql", dataset);
    const provider = createSqlLiveTableProvider({
      readConnectionsImpl: async () => [MYSQL_CONN],
      runSqlImpl
    });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await provider.listTables({
        projectRoot: "/project",
        connectionId: "warehouse",
        schema: "fin",
        generation: 0,
        pagination: normalizeTableListPagination({
          limit: 2,
          prefix: "alpha_",
          ...(cursor !== undefined ? { afterTable: cursor } : {})
        })
      });
      expect(page.status).toBe("ok");
      if (page.status !== "ok") break;
      expect(page.hasMore).toBeDefined();
      seen.push(...page.tables.map((entry) => entry.table));
      if (!page.hasMore) {
        expect(page.nextCursor).toBeNull();
        break;
      }
      expect(page.nextCursor).toBe(page.tables[page.tables.length - 1]?.table);
      cursor = page.nextCursor ?? undefined;
    }
    expect(seen).toEqual(["alpha_1", "alpha_2", "alpha_3", "alpha_4", "alpha_5"]);
    const sql = String(runSqlImpl.mock.calls[0]?.[2] ?? "");
    expect(sql).toContain("table_name LIKE 'alpha\\\\_%'");
    expect(sql).toContain("LIMIT 3");
  });

  it.each<Dialect>(["mysql", "postgres", "sqlserver", "clickhouse", "duckdb"])(
    "emits deterministic ORDER BY + keyset/fetch limit for %s",
    async (dialect) => {
      const conn: ConnectionInfo = {
        ...MYSQL_CONN,
        id: `conn-${dialect}`,
        driver: dialect,
        engine: dialect,
        wireProtocol: dialect
      };
      const runSqlImpl = createTableListRunSql(dialect, ["a", "b", "c", "d"]);
      const provider = createSqlLiveTableProvider({
        readConnectionsImpl: async () => [conn],
        runSqlImpl
      });
      const result = await provider.listTables({
        projectRoot: "/project",
        connectionId: conn.id,
        schema: "fin",
        generation: 0,
        pagination: normalizeTableListPagination({ limit: 2, prefix: "a" })
      });
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.tables.map((entry) => entry.table)).toEqual(["a"]);
      expect(result.hasMore).toBe(false);
      expect(result.nextCursor).toBeNull();
      expect(result.pageLimit).toBe(2);
      expect(result.totalKnown).toBe(false);
      const sql = String(runSqlImpl.mock.calls[0]?.[2] ?? "");
      if (dialect === "sqlserver") {
        expect(sql).toMatch(/^SELECT TOP \(3\)/i);
        expect(sql).toContain("ORDER BY TABLE_NAME");
      } else if (dialect === "clickhouse") {
        expect(sql).toContain("ORDER BY name");
        expect(sql).toContain("LIMIT 3");
        expect(sql).toContain("startsWith(name, 'a')");
      } else if (dialect === "postgres") {
        expect(sql).toContain("ORDER BY c.relname");
        expect(sql).toContain("LIMIT 3");
      } else {
        expect(sql).toContain("ORDER BY");
        expect(sql).toContain("LIMIT 3");
      }
    }
  );

  it("escapes malicious cursor/prefix tokens (no SQL injection breakout)", async () => {
    const runSqlImpl = createTableListRunSql("mysql", ["a", "b"]);
    const provider = createSqlLiveTableProvider({
      readConnectionsImpl: async () => [MYSQL_CONN],
      runSqlImpl
    });
    const cursor = "x'; DROP TABLE t; --";
    const prefix = "a%_' OR 1=1 --\\";
    const result = await provider.listTables({
      projectRoot: "/project",
      connectionId: "warehouse",
      schema: "fin",
      generation: 0,
      pagination: normalizeTableListPagination({ afterTable: cursor, prefix, limit: 5 })
    });
    expect(result.status).toBe("ok");
    const sql = String(runSqlImpl.mock.calls[0]?.[2] ?? "");
    expect(sql).toContain("LIMIT 6");
    const cursorMatch = /table_name > '((?:[^']|'')*)'/.exec(sql);
    expect(cursorMatch).toBeTruthy();
    expect(sqlLiteralValue(cursorMatch![1]!, true)).toBe(cursor);
    expect(sql).toContain("''; DROP TABLE t; --'");
    const likeMatch = /table_name LIKE '((?:[^']|'')*)'/.exec(sql);
    expect(likeMatch).toBeTruthy();
    expect(sqlLiteralValue(likeMatch![1]!, true)).toBe(`${escapeLikePattern(prefix)}%`);
    // The injected statement terminator remains inside a single string literal.
    expect(sql.slice(sql.indexOf("; DROP TABLE")).startsWith("; DROP TABLE t; --'")).toBe(true);
  });

  it("rejects invalid pagination bounds/tokens", () => {
    expect(TABLE_LIST_PAGE_DEFAULT_LIMIT).toBe(500);
    expect(TABLE_LIST_PAGE_MAX_LIMIT).toBe(2000);
    expect(() => normalizeTableListPagination({ limit: 0 })).toThrow(TableListPaginationError);
    expect(() => normalizeTableListPagination({ limit: 2001 })).toThrow(TableListPaginationError);
    expect(() => normalizeTableListPagination({ limit: 1.5 })).toThrow(TableListPaginationError);
    expect(() => normalizeTableListPagination({ afterTable: "bad\ncursor" })).toThrow(TableListPaginationError);
    expect(() => normalizeTableListPagination({ prefix: "x".repeat(257) })).toThrow(TableListPaginationError);
  });

  it("default unpaged read still fails closed at TABLE_LIST_MAX_ROWS = 10,000", async () => {
    const tenThousand = Array.from({ length: TABLE_LIST_MAX_ROWS }, (_unused, index) => `t${index}`);
    const runSqlImpl = createTableListRunSql("mysql", tenThousand);
    const provider = createSqlLiveTableProvider({
      readConnectionsImpl: async () => [MYSQL_CONN],
      runSqlImpl
    });
    const result = await provider.listTables({
      projectRoot: "/project",
      connectionId: "warehouse",
      schema: "fin",
      generation: 0
    });
    expect(result.status).toBe("error");
    expect(result.reason).toBe("TABLE_LIST_TOO_LARGE");
    expect(result.tables).toEqual([]);
    const sql = String(runSqlImpl.mock.calls[0]?.[2] ?? "");
    expect(sql).not.toContain("LIMIT");
  });
});

describe("T10 schema-structure lazy table-name pages", () => {
  const schemaConn: ConnectionInfo = {
    id: "demo",
    driver: "mysql",
    engine: "mysql",
    wireProtocol: "mysql",
    schemas: ["dataforai"],
    enabledTables: []
  };

  it("pages a 12,005-table Schema through previewSchemaStructurePage without too_large", async () => {
    const names = Array.from({ length: 12_005 }, (_unused, index) => `t_${String(index).padStart(5, "0")}`);
    const runSqlImpl = createTableListRunSql("mysql", names);
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const preview = await previewSchemaStructurePage(
        "/project",
        "demo",
        "dataforai",
        { limit: 2000, ...(cursor !== undefined ? { afterTable: cursor } : {}) },
        {
          readConnectionsImpl: async () => [schemaConn],
          runSqlImpl,
          sourceNameRegistry: { connectionId: "demo", manifests: [] }
        }
      );
      expect(preview.namesOnly).toBe(true);
      expect(preview.tableCount).toBeLessThanOrEqual(2000);
      expect(preview.pageLimit).toBe(2000);
      expect(preview.totalKnown).toBe(false);
      expect(preview.pagination.limit).toBe(2000);
      expect(preview.pagination.cursor).toBe(cursor ?? null);
      expect(preview.pagination.hasMore).toBe(preview.hasMore);
      expect(preview.pagination.nextCursor).toBe(preview.nextCursor);
      const parsed = await import("yaml").then((mod) =>
        mod.parse(preview.yaml) as { tables?: Record<string, unknown> }
      );
      seen.push(...Object.keys(parsed.tables ?? {}));
      pages += 1;
      if (!preview.hasMore) {
        expect(preview.nextCursor).toBeNull();
        expect(preview.pagination.nextCursor).toBeNull();
        break;
      }
      expect(preview.nextCursor).toBe(seen[seen.length - 1]);
      cursor = preview.nextCursor ?? undefined;
    }
    expect(pages).toBe(7);
    expect(seen).toHaveLength(12_005);
    expect(new Set(seen).size).toBe(12_005);
    expect(seen).toEqual(names);
    const firstSql = String(runSqlImpl.mock.calls[0]?.[2] ?? "");
    expect(firstSql).toContain("ORDER BY table_name LIMIT 2001");
  });

  it("readSchemaColumns paged read filters by prefix", async () => {
    const runSqlImpl = createTableListRunSql("mysql", [
      "alpha_1",
      "alpha_2",
      "alpha_3",
      "beta_1"
    ]);
    const read = await readSchemaColumns("/project", "demo", "dataforai", {
      readConnectionsImpl: async () => [schemaConn],
      runSqlImpl,
      pagination: { limit: 2, prefix: "alpha_" }
    });
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.tables).toEqual(["alpha_1", "alpha_2"]);
    expect(read.hasMore).toBe(true);
    expect(read.nextCursor).toBe("alpha_2");
    expect(read.pageLimit).toBe(2);
    expect(read.totalKnown).toBe(false);
  });

  it("previewSchemaStructurePage can read columns for a bounded requested subset", async () => {
    const names = ["alpha", "beta", "gamma"];
    const runSqlImpl = vi.fn(async (_root: string, _conn: string, sql: string) => {
      if (sql.includes("LOWER(table_name)")) return sqlOk([["alpha"]]);
      if (sql.includes("information_schema.columns")) {
        return sqlOk([["id", "int", "NO", "PRI", "主键"]]);
      }
      return createTableListRunSql("mysql", names)(_root, _conn, sql);
    });
    const preview = await previewSchemaStructurePage(
      "/project",
      "demo",
      "dataforai",
      { limit: 2 },
      {
        readConnectionsImpl: async () => [schemaConn],
        runSqlImpl,
        tables: ["alpha"],
        sourceNameRegistry: { connectionId: "demo", manifests: [] }
      }
    );
    expect(preview.namesOnly).toBe(false);
    expect(preview.tableCount).toBe(2);
    expect(preview.columnCount).toBe(1);
    expect(preview.yaml).toContain("alpha:");
    expect(preview.yaml).toContain("beta:");
    expect(preview.hasMore).toBe(true);
    expect(preview.nextCursor).toBe("beta");
    expect(preview.pagination).toMatchObject({ limit: 2, cursor: null, nextCursor: "beta", hasMore: true, prefix: null });
  });

  it("default unpaged preview still fails closed at 10,000 names", async () => {
    const names = Array.from({ length: 10_000 }, (_unused, index) => `t${index}`);
    const runSqlImpl = createTableListRunSql("mysql", names);
    const read = await readSchemaColumns("/project", "demo", "dataforai", {
      readConnectionsImpl: async () => [schemaConn],
      runSqlImpl
    });
    expect(read).toEqual({ status: "too_large" });
  });
});

describe("T10 live-discovery route pagination", () => {
  const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    engine: mysql
    wire_protocol: mysql
    schemas:
      - fin
    enabled_tables:
      - fin.alpha_1
`;
  let projectRoot: string;
  const previousEnv: Record<string, string | undefined> = {
    KTX_PROJECT_ROOT: process.env.KTX_PROJECT_ROOT,
    LUCY_CONTENT_ROOT: process.env.LUCY_CONTENT_ROOT
  };

  beforeEach(async () => {
    runSqlMock.mockReset();
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-req0314-pr3-"));
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    clearLiveTablesCache();
    liveTableProbeScheduler.resetForTests();
  });

  afterEach(async () => {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    clearLiveTablesCache();
    liveTableProbeScheduler.resetForTests();
    if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
    projectRoot = "";
  });

  it("pages through GET /api/connections/:connId/live-tables?limit=&cursor=&prefix=", async () => {
    const names = ["alpha_1", "alpha_2", "alpha_3", "alpha_4", "alpha_5", "beta_1"];
    const mockRunSql = createTableListRunSql("mysql", names);
    runSqlMock.mockImplementation(mockRunSql);
    const app = buildServer();
    await app.ready();

    const first = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .query({ schema: "fin", limit: "2", prefix: "alpha_" })
      .expect(200);
    expect(first.body.ok).toBe(true);
    expect(first.body.data.status).toBe("ok");
    expect(first.body.data.tables.map((t: { table: string }) => t.table)).toEqual(["alpha_1", "alpha_2"]);
    expect(first.body.data.hasMore).toBe(true);
    expect(first.body.data.nextCursor).toBe("alpha_2");
    expect(first.body.data.pageLimit).toBe(2);
    expect(first.body.data.totalKnown).toBe(false);
    expect(first.body.data.pagination).toEqual({
      limit: 2,
      cursor: null,
      nextCursor: "alpha_2",
      hasMore: true,
      prefix: "alpha_"
    });
    const firstSql = String(mockRunSql.mock.calls[0]?.[2] ?? "");
    expect(firstSql).toContain("ORDER BY table_name");
    expect(firstSql).toContain("LIMIT 3");
    expect(firstSql).toContain("table_name LIKE 'alpha\\\\_%'");

    const second = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .query({ schema: "fin", limit: "2", prefix: "alpha_", cursor: "alpha_2" })
      .expect(200);
    expect(second.body.data.tables.map((t: { table: string }) => t.table)).toEqual(["alpha_3", "alpha_4"]);
    expect(second.body.data.pagination).toEqual({
      limit: 2,
      cursor: "alpha_2",
      nextCursor: "alpha_4",
      hasMore: true,
      prefix: "alpha_"
    });

    const third = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .query({ schema: "fin", limit: "2", prefix: "alpha_", afterTable: "alpha_4" })
      .expect(200);
    expect(third.body.data.tables.map((t: { table: string }) => t.table)).toEqual(["alpha_5"]);
    expect(third.body.data.hasMore).toBe(false);
    expect(third.body.data.nextCursor).toBeNull();
    expect(third.body.data.pagination).toEqual({
      limit: 2,
      cursor: "alpha_4",
      nextCursor: null,
      hasMore: false,
      prefix: "alpha_"
    });
    await app.close();
  });

  it("rejects invalid limit/cursor parameters with 400 before touching the database", async () => {
    runSqlMock.mockResolvedValue(sqlOk([]));
    const app = buildServer();
    await app.ready();
    for (const query of [
      { schema: "fin", limit: "0" },
      { schema: "fin", limit: "2001" },
      { schema: "fin", limit: "abc" },
      { schema: "fin", limit: "1.5" },
      { schema: "fin", cursor: "bad\ncursor" },
      { schema: "fin", cursor: "a", afterTable: "b" },
      { schema: "fin", prefix: "x".repeat(257) }
    ]) {
      const res = await request(app.server)
        .get("/api/connections/warehouse/live-tables")
        .query(query)
        .expect(400);
      expect(res.body.error.code).toBe("BAD_REQUEST");
    }
    expect(runSqlMock).not.toHaveBeenCalled();
    await app.close();
  });

  it("default unpaged route response shape is unchanged (no pagination block)", async () => {
    const mockRunSql = createTableListRunSql("mysql", ["alpha_1", "alpha_2"]);
    runSqlMock.mockImplementation(mockRunSql);
    const app = buildServer();
    await app.ready();
    const res = await request(app.server)
      .get("/api/connections/warehouse/live-tables")
      .query({ schema: "fin" })
      .expect(200);
    expect(res.body.data.status).toBe("ok");
    expect(res.body.data.tables.map((t: { table: string }) => t.table)).toEqual(["alpha_1", "alpha_2"]);
    expect(res.body.data.pagination).toBeUndefined();
    expect(res.body.data.hasMore).toBeUndefined();
    expect(res.body.data.nextCursor).toBeUndefined();
    expect(res.body.data.pageLimit).toBeUndefined();
    expect(res.body.data.totalKnown).toBeUndefined();
    const sql = String(mockRunSql.mock.calls[0]?.[2] ?? "");
    expect(sql).not.toContain("LIMIT");
    await app.close();
  });
});
