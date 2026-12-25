/**
 * REQ-0321 — 30d admin audit summary (includeSummary=1) timeout degradation,
 * main-thread fallback cut-off, covering index + single-pass SQL, resident
 * worker, bucket/coalesce/cooldown.
 *
 * Covers SC-01, SC-02, SC-04, SC-05, SC-06, SC-08, SC-09.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countPrimaryStatusesFromAggregates } from "../proxy/audit-reconcile.js";
import { protocolConditionSql } from "../proxy/usage-classification.js";
import type {
  AuditSummaryGroupRow,
  AuditSummaryWorkerResult
} from "../admin/audit-summary-worker-client.js";

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousTimeout: string | undefined;
let previousTtl: string | undefined;
let previousBucket: string | undefined;
let previousDegraded: string | undefined;

const SUMMARY_ENV_KEYS = [
  "LUCY_AUDIT_SUMMARY_TIMEOUT_MS",
  "LUCY_AUDIT_SUMMARY_CACHE_TTL_MS",
  "LUCY_AUDIT_SUMMARY_CACHE_BUCKET_MS",
  "LUCY_AUDIT_SUMMARY_DEGRADED_TTL_MS"
] as const;

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(condition: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await delay(10);
  }
  expect(condition()).toBe(true);
}

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0321-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousTimeout = process.env.LUCY_AUDIT_SUMMARY_TIMEOUT_MS;
  previousTtl = process.env.LUCY_AUDIT_SUMMARY_CACHE_TTL_MS;
  previousBucket = process.env.LUCY_AUDIT_SUMMARY_CACHE_BUCKET_MS;
  previousDegraded = process.env.LUCY_AUDIT_SUMMARY_DEGRADED_TTL_MS;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  for (const key of SUMMARY_ENV_KEYS) delete process.env[key];
});

afterEach(async () => {
  try {
    const client = await import("../admin/audit-summary-worker-client");
    await client.closeAuditSummaryWorker();
  } catch {
    /* module may not have been loaded */
  }
  vi.doUnmock("../admin/audit-summary-worker-client");
  vi.restoreAllMocks();
  restoreEnv("KTX_PROJECT_ROOT", previousRoot);
  restoreEnv("LUCY_CONTENT_ROOT", previousContentRoot);
  restoreEnv("LUCY_AUDIT_DB", previousAuditDb);
  restoreEnv("LUCY_AUDIT_SUMMARY_TIMEOUT_MS", previousTimeout);
  restoreEnv("LUCY_AUDIT_SUMMARY_CACHE_TTL_MS", previousTtl);
  restoreEnv("LUCY_AUDIT_SUMMARY_CACHE_BUCKET_MS", previousBucket);
  restoreEnv("LUCY_AUDIT_SUMMARY_DEGRADED_TTL_MS", previousDegraded);
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

// ─── SC-01: covering index + query plan ──────────────────────────────────────

describe("SC-01: idx_al_ts_summary_cover idempotent warmup + EXPLAIN QUERY PLAN", () => {
  it("creates the covering index idempotently and both summary/count SQL hit COVERING INDEX", async () => {
    const audit = await import("../admin/audit");
    const db = await audit.getAuditDb();
    const indexRows = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_al_ts_summary_cover'"
      )
      .all() as Array<{ name: string }>;
    expect(indexRows).toHaveLength(1);

    // Idempotent warmup: rerun initialization on the same DB.
    audit.resetAuditDbForTests();
    const db2 = await audit.getAuditDb();
    const indexRows2 = db2
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_al_ts_summary_cover'"
      )
      .all() as Array<{ name: string }>;
    expect(indexRows2).toHaveLength(1);

    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const until = new Date().toISOString();
    const { conditions, baseConditions, listExtraConditions, params } =
      audit.buildAccessLogFilter({ since, until });
    const baseWhere = baseConditions.length > 0 ? `WHERE ${baseConditions.join(" AND ")}` : "";
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const singlePassSql = audit.buildAuditSummarySinglePassSql(baseWhere, listExtraConditions);
    const singlePlan = db2
      .prepare(`EXPLAIN QUERY PLAN ${singlePassSql}`)
      .all(params) as Array<{ detail: string }>;
    const singleDetails = singlePlan.map((row) => row.detail).join(" | ");
    expect(singleDetails).toContain("COVERING INDEX idx_al_ts_summary_cover");
    expect(singleDetails).not.toMatch(/\bSCAN access_log\b/i);

    // includeSummary=0 countSql also benefits from the covering index.
    const countSql = `SELECT COUNT(*) AS cnt FROM access_log ${where}`;
    const countPlan = db2
      .prepare(`EXPLAIN QUERY PLAN ${countSql}`)
      .all(params) as Array<{ detail: string }>;
    const countDetails = countPlan.map((row) => row.detail).join(" | ");
    expect(countDetails).toContain("COVERING INDEX idx_al_ts_summary_cover");
    expect(countDetails).not.toMatch(/\bSCAN access_log\b/i);
  });
});

// ─── SC-02: single-pass SQL equivalence with legacy three-query path ─────────

type LegacySummary = {
  protocolCalls: number;
  businessCalls: number;
  deniedCalls: number;
  dataBearingCalls: number;
  groups: Array<{ primary_status: string | null; outcome: string | null; cnt: number }>;
  total: number;
};

function sortGroups(
  groups: ReadonlyArray<{ primary_status: string | null; outcome: string | null; cnt: number }>
): Array<{ primary_status: string | null; outcome: string | null; cnt: number }> {
  return [...groups]
    .map((group) => ({
      primary_status: group.primary_status ?? null,
      outcome: group.outcome ?? null,
      cnt: Number(group.cnt) || 0
    }))
    .sort((a, b) => {
      const ka = `${a.primary_status ?? "∅"}|${a.outcome ?? "∅"}`;
      const kb = `${b.primary_status ?? "∅"}|${b.outcome ?? "∅"}`;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
}

describe("SC-02: single-pass aggregate is field-for-field equivalent to legacy three queries", () => {
  it("matches summaryRow/primaryStatusGroups/total across filter combinations and 0-row windows", async () => {
    const audit = await import("../admin/audit");
    const db = await audit.getAuditDb();
    const insert = db.prepare(
      `INSERT INTO access_log
        (ts, user_id, tool, outcome, duration_ms, primary_status, tables, request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const rows: Array<[
      string,
      string,
      string,
      string,
      number,
      string | null,
      string | null,
      string
    ]> = [
      ["2026-06-20T00:10:00.000Z", "u1", "lucy_query", "ok", 5, "succeeded", '["t1"]', "r1"],
      ["2026-06-20T00:20:00.000Z", "u1", "tools/list", "ok", 2, "succeeded", null, "r2"],
      ["2026-06-20T00:30:00.000Z", "u2", "lucy_query", "denied", 1, "denied", null, "r3"],
      ["2026-06-20T00:40:00.000Z", "u2", "server/resource", "error", 9, null, '["t2"]', "r4"],
      ["2026-06-20T00:50:00.000Z", "u3", "wiki_search", "ok", 3, "failed", null, "r5"],
      // Outside the target window.
      ["2026-06-19T23:59:00.000Z", "u1", "lucy_query", "ok", 4, "succeeded", '["t3"]', "r6"]
    ];
    for (const row of rows) insert.run(...row);

    const since = "2026-06-20T00:00:00.000Z";
    const until = "2026-06-21T00:00:00.000Z";
    const protocolCond = protocolConditionSql().sql;

    const combos: Array<Record<string, string | undefined>> = [
      { since, until },
      { since, until, includeProtocol: "true" },
      { since, until, includeProtocol: "true", accessGrade: "all" },
      { since, until, accessGrade: "all" },
      { since, until, accessGrade: "query" },
      { since, until, accessGrade: "connect" },
      { since, until, user: "u1" },
      { since, until, tool: "lucy_query" },
      { since, until, outcome: "denied" },
      { since, until, primaryStatus: "unknown" },
      { since, until, primaryStatus: "succeeded" },
      {
        since,
        until,
        user: "u1",
        tool: "lucy_query",
        outcome: "ok",
        primaryStatus: "succeeded"
      },
      { since: "2020-01-01T00:00:00.000Z", until: "2020-01-02T00:00:00.000Z" },
      {
        since,
        until,
        includeProtocol: "true",
        accessGrade: "all",
        user: "u2",
        outcome: "denied"
      }
    ];

    for (const combo of combos) {
      const { conditions, baseConditions, listExtraConditions, params } =
        audit.buildAccessLogFilter(combo);
      const baseWhere = baseConditions.length > 0 ? `WHERE ${baseConditions.join(" AND ")}` : "";
      const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      // Legacy three-query implementation.
      const sumSql = `SELECT
        SUM(CASE WHEN ${protocolCond} THEN 1 ELSE 0 END) AS protocol_calls,
        SUM(CASE WHEN NOT ${protocolCond} THEN 1 ELSE 0 END) AS business_calls,
        SUM(CASE WHEN outcome = 'denied' THEN 1 ELSE 0 END) AS denied_calls,
        SUM(CASE WHEN NOT ${protocolCond} AND tables IS NOT NULL THEN 1 ELSE 0 END) AS data_bearing_calls
        FROM access_log ${baseWhere}`;
      const groupBySql = `SELECT primary_status, outcome, COUNT(*) AS cnt
        FROM access_log ${baseWhere}
        GROUP BY primary_status, outcome`;
      const countSql = `SELECT COUNT(*) AS cnt FROM access_log ${where}`;

      const sumRow = db.prepare(sumSql).get(params) as {
        protocol_calls: number | null;
        business_calls: number | null;
        denied_calls: number | null;
        data_bearing_calls: number | null;
      };
      const legacyGroups = db.prepare(groupBySql).all(params) as Array<{
        primary_status: string | null;
        outcome: string | null;
        cnt: number;
      }>;
      const countRow = db.prepare(countSql).get(params) as { cnt: number };

      const legacy: LegacySummary = {
        protocolCalls: Number(sumRow.protocol_calls ?? 0),
        businessCalls: Number(sumRow.business_calls ?? 0),
        deniedCalls: Number(sumRow.denied_calls ?? 0),
        dataBearingCalls: Number(sumRow.data_bearing_calls ?? 0),
        groups: sortGroups(legacyGroups),
        total: Number(countRow.cnt ?? 0)
      };

      // Single-pass implementation + in-memory aggregation.
      const singleSql = audit.buildAuditSummarySinglePassSql(baseWhere, listExtraConditions);
      const rawGroups = db.prepare(singleSql).all(params) as AuditSummaryGroupRow[];
      const client = await import("../admin/audit-summary-worker-client");
      const aggregated: AuditSummaryWorkerResult =
        client.aggregateAuditSummaryGroups(rawGroups);

      expect({
        protocolCalls: aggregated.summaryRow.protocol_calls ?? 0,
        businessCalls: aggregated.summaryRow.business_calls ?? 0,
        deniedCalls: aggregated.summaryRow.denied_calls ?? 0,
        dataBearingCalls: aggregated.summaryRow.data_bearing_calls ?? 0,
        groups: sortGroups(aggregated.primaryStatusGroups),
        total: aggregated.total
      }).toEqual(legacy);

      // Primary status buckets / closure / legacy outcome must match exactly.
      const legacyPc = countPrimaryStatusesFromAggregates(legacy.groups);
      const singlePc = countPrimaryStatusesFromAggregates(aggregated.primaryStatusGroups);
      expect(singlePc.counts).toEqual(legacyPc.counts);
      expect(singlePc.legacyOutcomeCounts).toEqual(legacyPc.legacyOutcomeCounts);
      expect(singlePc.closed).toBe(true);
      expect(singlePc.closed).toBe(legacyPc.closed);
      expect(singlePc.total).toBe(legacyPc.total);
    }

    // Explicit 0-row empty window: all-zero stats, no groups, total 0, closed true.
    const empty = audit.buildAccessLogFilter({
      since: "2020-01-01T00:00:00.000Z",
      until: "2020-01-02T00:00:00.000Z"
    });
    const emptyBaseWhere =
      empty.baseConditions.length > 0 ? `WHERE ${empty.baseConditions.join(" AND ")}` : "";
    const emptySql = audit.buildAuditSummarySinglePassSql(
      emptyBaseWhere,
      empty.listExtraConditions
    );
    const emptyRows = db.prepare(emptySql).all(empty.params) as AuditSummaryGroupRow[];
    expect(emptyRows).toHaveLength(0);
    const client = await import("../admin/audit-summary-worker-client");
    const emptyAgg = client.aggregateAuditSummaryGroups(emptyRows);
    expect(emptyAgg.summaryRow).toEqual({
      protocol_calls: 0,
      business_calls: 0,
      denied_calls: 0,
      data_bearing_calls: 0
    });
    expect(emptyAgg.primaryStatusGroups).toEqual([]);
    expect(emptyAgg.total).toBe(0);
    const emptyPc = countPrimaryStatusesFromAggregates(emptyAgg.primaryStatusGroups);
    expect(emptyPc.total).toBe(0);
    expect(emptyPc.closed).toBe(true);
  });
});

// ─── SC-04: timeout negative control, no main-thread countSql, rebuild ───────

describe("SC-04: timeout degrades honestly, skips main-thread countSql, and rebuilds worker", () => {
  it("returns total null + degraded flags without countSql, then succeeds after worker rebuild", async () => {
    process.env.LUCY_AUDIT_SUMMARY_TIMEOUT_MS = "1";
    process.env.LUCY_AUDIT_SUMMARY_DEGRADED_TTL_MS = "0";

    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date(Date.now() - 60_000).toISOString(),
      userId: "req0321-timeout-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "req0321-timeout-req"
    });

    const { buildServer } = await import("../index");
    const { getAuditDb } = await import("../admin/audit");
    const client = await import("../admin/audit-summary-worker-client");
    const app = buildServer();
    await app.ready();
    const db = await getAuditDb();
    const originalPrepare = db.prepare.bind(db);
    const mainThreadCountSql: string[] = [];
    const prepareSpy = vi.spyOn(db, "prepare").mockImplementation(((sql: string) => {
      if (/SELECT COUNT\(\*\) AS cnt FROM access_log/i.test(sql)) mainThreadCountSql.push(sql);
      return originalPrepare(sql);
    }) as unknown as typeof db.prepare);

    const now = Date.now();
    const until = new Date(now - 500).toISOString();
    const since = new Date(now - 3 * 3600_000).toISOString();
    const url = `/api/admin/audit?includeSummary=1&since=${encodeURIComponent(
      since
    )}&until=${encodeURIComponent(until)}&limit=5`;

    try {
      const degraded = await request(app.server).get(url).expect(200);
      expect(degraded.body.ok).toBe(true);
      expect(degraded.body.data.summaryDegraded).toBe(true);
      expect(degraded.body.data.summary).toBeNull();
      expect(degraded.body.data.total).toBeNull();
      expect(degraded.body.data.totalDegraded).toBe(true);
      expect(degraded.body.data.entries).toBeInstanceOf(Array);
      expect(mainThreadCountSql).toHaveLength(0);

      // Timed-out worker is detached and terminated; next normal request rebuilds.
      await waitUntil(() => client.getAuditSummaryWorkerStatsForTest().live === 0, 4000);
      const statsAfterTimeout = client.getAuditSummaryWorkerStatsForTest();
      expect(statsAfterTimeout.terminated).toBeGreaterThanOrEqual(1);

      process.env.LUCY_AUDIT_SUMMARY_TIMEOUT_MS = "5000";
      const recovered = await request(app.server).get(url).expect(200);
      expect(recovered.body.data.summaryDegraded).toBe(false);
      expect(recovered.body.data.summary).not.toBeNull();
      expect(recovered.body.data.totalDegraded).toBe(false);
      expect(typeof recovered.body.data.total).toBe("number");
      expect(recovered.body.data.total).toBeGreaterThanOrEqual(1);
      expect(mainThreadCountSql).toHaveLength(0);
      const statsAfterRecovery = client.getAuditSummaryWorkerStatsForTest();
      expect(statsAfterRecovery.created).toBeGreaterThan(statsAfterTimeout.created);
      expect(statsAfterRecovery.live).toBe(1);
    } finally {
      prepareSpy.mockRestore();
      await app.close();
    }
  }, 20_000);
});

// ─── SC-05: bucket window, recent rows, coalescing, follower abort ───────────

describe("SC-05: ceil bucketing includes freshly written rows", () => {
  it("unit: open right edge, near-31d clamp, rolling large window, fixed/short untouched", async () => {
    const { bucketAuditSummaryWindow } = await import("../admin/audit");
    const bucketMs = 10_000;
    const base = 1_700_000_000_000; // divisible by 10_000

    // Open until, defaulted since → ceil until, since = bucketedUntil - 24h.
    const now = base + 1234;
    const open = bucketAuditSummaryWindow(
      {
        since: new Date(now - 24 * 3600_000).toISOString(),
        until: new Date(now).toISOString(),
        defaulted: true
      },
      undefined,
      undefined,
      { bucketMs, nowMs: now }
    );
    expect(Date.parse(open.until)).toBe(base + 10_000);
    expect(Date.parse(open.until) - Date.parse(open.since)).toBe(24 * 3600_000);

    // Explicit near-31d since with open until → clamp to since + 31d.
    const near31dNow = base + 6000;
    const near31dSince = near31dNow - 31 * 86_400_000 + 3000;
    const clamped = bucketAuditSummaryWindow(
      {
        since: new Date(near31dSince).toISOString(),
        until: new Date(near31dNow).toISOString(),
        defaulted: false
      },
      new Date(near31dSince).toISOString(),
      undefined,
      { bucketMs, nowMs: near31dNow }
    );
    expect(Date.parse(clamped.until)).toBe(near31dSince + 31 * 86_400_000);
    expect(clamped.since).toBe(new Date(near31dSince).toISOString());

    // Rolling near-realtime large window: ceil until + shift since preserving span.
    const rollingUntil = base + 5000 - 500;
    const rollingSince = rollingUntil - 2 * 3600_000;
    const rolling = bucketAuditSummaryWindow(
      {
        since: new Date(rollingSince).toISOString(),
        until: new Date(rollingUntil).toISOString(),
        defaulted: false
      },
      new Date(rollingSince).toISOString(),
      new Date(rollingUntil).toISOString(),
      { bucketMs, nowMs: base + 5000 }
    );
    expect(Date.parse(rolling.until)).toBe(base + 10_000);
    expect(Date.parse(rolling.until) - Date.parse(rolling.since)).toBe(rollingUntil - rollingSince);

    // Historical fixed window → exact values.
    const fixedUntil = base - 3_600_000;
    const fixedSince = fixedUntil - 2 * 3600_000;
    const fixed = bucketAuditSummaryWindow(
      {
        since: new Date(fixedSince).toISOString(),
        until: new Date(fixedUntil).toISOString(),
        defaulted: false
      },
      new Date(fixedSince).toISOString(),
      new Date(fixedUntil).toISOString(),
      { bucketMs, nowMs: base }
    );
    expect(fixed.since).toBe(new Date(fixedSince).toISOString());
    expect(fixed.until).toBe(new Date(fixedUntil).toISOString());

    // Short rolling window (< 1h) → exact values.
    const shortUntil = base - 100;
    const shortSince = shortUntil - 600_000;
    const short = bucketAuditSummaryWindow(
      {
        since: new Date(shortSince).toISOString(),
        until: new Date(shortUntil).toISOString(),
        defaulted: false
      },
      new Date(shortSince).toISOString(),
      new Date(shortUntil).toISOString(),
      { bucketMs, nowMs: base }
    );
    expect(short.since).toBe(new Date(shortSince).toISOString());
    expect(short.until).toBe(new Date(shortUntil).toISOString());
  });

  it("route: write-then-read recent 0–10s rows are 100% counted and rolling bucket hits cache", async () => {
    process.env.LUCY_AUDIT_SUMMARY_CACHE_BUCKET_MS = "10000";
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date().toISOString(),
      userId: "req0321-recent-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "req0321-recent-req"
    });
    const { buildServer } = await import("../index");
    const client = await import("../admin/audit-summary-worker-client");
    const app = buildServer();
    await app.ready();
    try {
      // Open right edge (no until): freshly written row must be included.
      const res = await request(app.server)
        .get("/api/admin/audit?includeSummary=1&limit=5")
        .expect(200);
      expect(res.body.data.summaryDegraded).toBe(false);
      expect(res.body.data.totalDegraded).toBe(false);
      expect(typeof res.body.data.total).toBe("number");
      expect(res.body.data.total).toBeGreaterThanOrEqual(1);
      expect(res.body.data.summary.businessCalls).toBeGreaterThanOrEqual(1);

      // Rolling near-realtime large window, two slightly different raw milliseconds
      // inside the same ceil bucket share one summary cache entry.
      const bucketMs = 10_000;
      const aligned = Math.ceil(Date.now() / bucketMs) * bucketMs;
      const until1 = new Date(aligned - 3000).toISOString();
      const since1 = new Date(Date.parse(until1) - 2 * 3600_000).toISOString();
      const until2 = new Date(aligned - 1000).toISOString();
      const since2 = new Date(Date.parse(until2) - 2 * 3600_000).toISOString();
      const dispatchedBefore = client.getAuditSummaryWorkerStatsForTest().dispatched;

      const roll1 = await request(app.server)
        .get(
          `/api/admin/audit?includeSummary=1&since=${encodeURIComponent(
            since1
          )}&until=${encodeURIComponent(until1)}&limit=5`
        )
        .expect(200);
      expect(roll1.body.data.summaryDegraded).toBe(false);
      expect(roll1.body.data.summary).not.toBeNull();

      const roll2 = await request(app.server)
        .get(
          `/api/admin/audit?includeSummary=1&since=${encodeURIComponent(
            since2
          )}&until=${encodeURIComponent(until2)}&limit=5`
        )
        .expect(200);
      expect(roll2.body.data.summaryDegraded).toBe(false);
      expect(roll2.body.data.summary).not.toBeNull();
      expect(client.getAuditSummaryWorkerStatsForTest().dispatched - dispatchedBefore).toBe(1);
    } finally {
      await app.close();
    }
  }, 20_000);
});

describe("SC-05: single-flight coalescing and follower abort isolation", () => {
  it("4 concurrent same-bucket requests trigger 1 worker query; one follower abort does not disturb others", async () => {
    const state = {
      calls: 0,
      signals: [] as Array<AbortSignal | undefined>,
      release: [] as Array<() => void>
    };
    const startedWaiters: Array<() => void> = [];
    vi.doMock("../admin/audit-summary-worker-client", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../admin/audit-summary-worker-client")>();
      return {
        ...actual,
        runAuditSummaryInWorker: vi.fn(
          async (
            _input: unknown,
            _timeoutMs: number,
            options?: { signal?: AbortSignal }
          ) => {
            state.calls += 1;
            state.signals.push(options?.signal);
            for (const wake of startedWaiters.splice(0)) wake();
            await new Promise<void>((resolve, reject) => {
              let settled = false;
              const onAbort = () => {
                if (settled) return;
                settled = true;
                reject(
                  Object.assign(new Error("aborted"), {
                    code: "HEAVY_WORK_ABORTED",
                    statusCode: 499
                  })
                );
              };
              if (options?.signal?.aborted) {
                onAbort();
                return;
              }
              options?.signal?.addEventListener("abort", onAbort, { once: true });
              state.release.push(() => {
                if (settled) return;
                settled = true;
                options?.signal?.removeEventListener("abort", onAbort);
                resolve();
              });
            });
            return actual.aggregateAuditSummaryGroups([
              {
                primary_status: "succeeded",
                outcome: "ok",
                group_cnt: 1,
                protocol_calls: 0,
                business_calls: 1,
                denied_calls: 0,
                data_bearing_calls: 1,
                list_total_cnt: 1
              }
            ]);
          }
        )
      };
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const now = Date.now();
      const since = new Date(now - 2 * 3600_000).toISOString();
      const until = new Date(now - 1000).toISOString();
      const url = `/api/admin/audit?includeSummary=1&since=${encodeURIComponent(
        since
      )}&until=${encodeURIComponent(until)}&limit=1`;

      const started = new Promise<void>((resolve) => {
        startedWaiters.push(resolve);
      });
      const leader = request(app.server).get(url).then((res) => res);
      await started;
      expect(state.calls).toBe(1);

      const follower2 = request(app.server).get(url).then((res) => res);
      const follower3 = request(app.server).get(url).then((res) => res);
      const abortable = request(app.server).get(url);
      const follower4 = abortable.then(
        (res) => res,
        () => "aborted" as const
      );

      // Let all followers join the in-flight entry.
      await delay(150);
      expect(state.calls).toBe(1);
      expect(state.signals[0]?.aborted).toBe(false);

      (abortable as unknown as { abort: () => void }).abort();
      await delay(150);
      // A single follower abort must not abort the shared task.
      expect(state.signals[0]?.aborted).toBe(false);
      expect(state.calls).toBe(1);

      for (const release of state.release.splice(0)) release();
      const [r1, r2, r3, r4] = await Promise.all([leader, follower2, follower3, follower4]);
      if (r4 !== "aborted") {
        expect(r4.status).not.toBe(200);
      }
      for (const res of [r1, r2, r3]) {
        expect(res.status).toBe(200);
        expect(res.body.data.summaryDegraded).toBe(false);
        expect(res.body.data.totalDegraded).toBe(false);
        expect(res.body.data.total).toBe(1);
        expect(res.body.data.summary.businessCalls).toBe(1);
      }
      expect(state.calls).toBe(1);
    } finally {
      await app.close();
      vi.doUnmock("../admin/audit-summary-worker-client");
    }
  }, 20_000);

  it("aborts the shared task only when all waiters cancel and writes no degraded cooldown", async () => {
    const state = {
      calls: 0,
      aborted: 0,
      release: [] as Array<() => void>,
      abortWaiters: [] as Array<() => void>
    };
    const startedWaiters: Array<() => void> = [];
    vi.doMock("../admin/audit-summary-worker-client", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../admin/audit-summary-worker-client")>();
      return {
        ...actual,
        runAuditSummaryInWorker: vi.fn(
          async (
            _input: unknown,
            _timeoutMs: number,
            options?: { signal?: AbortSignal }
          ) => {
            state.calls += 1;
            for (const wake of startedWaiters.splice(0)) wake();
            await new Promise<void>((resolve, reject) => {
              let settled = false;
              const onAbort = () => {
                if (settled) return;
                settled = true;
                state.aborted += 1;
                for (const wake of state.abortWaiters.splice(0)) wake();
                reject(
                  Object.assign(new Error("aborted"), {
                    code: "HEAVY_WORK_ABORTED",
                    statusCode: 499
                  })
                );
              };
              if (options?.signal?.aborted) {
                onAbort();
                return;
              }
              options?.signal?.addEventListener("abort", onAbort, { once: true });
              state.release.push(() => {
                if (settled) return;
                settled = true;
                resolve();
              });
            });
            return actual.aggregateAuditSummaryGroups([
              {
                primary_status: "succeeded",
                outcome: "ok",
                group_cnt: 1,
                protocol_calls: 0,
                business_calls: 1,
                denied_calls: 0,
                data_bearing_calls: 1,
                list_total_cnt: 1
              }
            ]);
          }
        )
      };
    });

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const now = Date.now();
      const since = new Date(now - 2 * 3600_000).toISOString();
      const until = new Date(now - 1500).toISOString();
      const url = `/api/admin/audit?includeSummary=1&since=${encodeURIComponent(
        since
      )}&until=${encodeURIComponent(until)}&limit=1`;

      const started1 = new Promise<void>((resolve) => startedWaiters.push(resolve));
      const req1 = request(app.server).get(url);
      const p1 = req1.then(
        (res) => res,
        () => "aborted" as const
      );
      await started1;

      const req2 = request(app.server).get(url);
      const p2 = req2.then(
        (res) => res,
        () => "aborted" as const
      );
      await delay(150);
      expect(state.calls).toBe(1);

      (req1 as unknown as { abort: () => void }).abort();
      await delay(50);
      expect(state.aborted).toBe(0);
      (req2 as unknown as { abort: () => void }).abort();
      await waitUntil(() => state.aborted >= 1, 2000);
      await Promise.all([p1, p2]);
      expect(state.calls).toBe(1);

      // No degraded cooldown was written: a fresh request with the same key runs again.
      await delay(80);
      const started2 = new Promise<void>((resolve) => startedWaiters.push(resolve));
      const req3 = request(app.server).get(url).then((res) => res);
      await started2;
      expect(state.calls).toBe(2);
      for (const release of state.release.splice(0)) release();
      const res3 = await req3;
      expect(res3.status).toBe(200);
      expect(res3.body.data.summaryDegraded).toBe(false);
      expect(res3.body.data.summary).not.toBeNull();
    } finally {
      await app.close();
      vi.doUnmock("../admin/audit-summary-worker-client");
    }
  }, 20_000);
});

// ─── SC-06: timeout short cooldown ───────────────────────────────────────────

describe("SC-06: timeout short cooldown fast-degrades then recovers; =0 disables", () => {
  it("returns degraded in <50ms inside cooldown, recovers after expiry, and =0 disables cooldown", async () => {
    process.env.LUCY_AUDIT_SUMMARY_TIMEOUT_MS = "1";
    process.env.LUCY_AUDIT_SUMMARY_DEGRADED_TTL_MS = "250";
    process.env.LUCY_AUDIT_SUMMARY_CACHE_BUCKET_MS = "30000";

    const { buildServer } = await import("../index");
    const audit = await import("../admin/audit");
    const client = await import("../admin/audit-summary-worker-client");
    const app = buildServer();
    await app.ready();

    const now = Date.now();
    const until = new Date(now - 500).toISOString();
    const since = new Date(now - 3600_000).toISOString();
    const url = `/api/admin/audit?includeSummary=1&since=${encodeURIComponent(
      since
    )}&until=${encodeURIComponent(until)}&limit=1`;

    try {
      const first = await request(app.server).get(url).expect(200);
      expect(first.body.data.summaryDegraded).toBe(true);
      expect(first.body.data.total).toBeNull();
      expect(first.body.data.totalDegraded).toBe(true);

      // Inside the cooldown: fast honest degraded response without new worker dispatch.
      const dispatchedBefore = client.getAuditSummaryWorkerStatsForTest().dispatched;
      const startedAt = Date.now();
      const second = await request(app.server).get(url).expect(200);
      const elapsed = Date.now() - startedAt;
      expect(second.body.data.summaryDegraded).toBe(true);
      expect(second.body.data.total).toBeNull();
      expect(second.body.data.totalDegraded).toBe(true);
      expect(elapsed).toBeLessThan(50);
      expect(client.getAuditSummaryWorkerStatsForTest().dispatched).toBe(dispatchedBefore);

      // Cooldown expires → real query succeeds.
      await delay(320);
      process.env.LUCY_AUDIT_SUMMARY_TIMEOUT_MS = "5000";
      const third = await request(app.server).get(url).expect(200);
      expect(third.body.data.summaryDegraded).toBe(false);
      expect(third.body.data.totalDegraded).toBe(false);
      expect(third.body.data.summary).not.toBeNull();

      // =0 disables the cooldown entirely.
      audit.resetAuditSummaryCacheForTest();
      await client.closeAuditSummaryWorker();
      process.env.LUCY_AUDIT_SUMMARY_DEGRADED_TTL_MS = "0";
      process.env.LUCY_AUDIT_SUMMARY_TIMEOUT_MS = "1";
      const fourth = await request(app.server).get(url).expect(200);
      expect(fourth.body.data.summaryDegraded).toBe(true);
      expect(fourth.body.data.totalDegraded).toBe(true);

      process.env.LUCY_AUDIT_SUMMARY_TIMEOUT_MS = "5000";
      const fifth = await request(app.server).get(url).expect(200);
      expect(fifth.body.data.summaryDegraded).toBe(false);
      expect(fifth.body.data.total).not.toBeNull();
      expect(fifth.body.data.summary).not.toBeNull();
    } finally {
      await app.close();
    }
  }, 25_000);
});

// ─── SC-08: capacity guard still holds for distinct filters ──────────────────

describe("SC-08: distinct-filter overload still returns 503 AUDIT_QUERY_BUSY", () => {
  it("returns 503 with Retry-After: 3 and no-store when audit_summary permit queue is full", async () => {
    const { buildServer } = await import("../index");
    const heavy = await import("../runtime/heavy-work-capacity");
    const app = buildServer();
    await app.ready();

    let releaseOccupier!: () => void;
    const occupied = new Promise<void>((resolve) => {
      releaseOccupier = resolve;
    });
    const occupier = heavy.submitHeavyWork({
      class: "audit_summary",
      identity: "req0321-occupier",
      deadlineMs: 5000,
      run: async () => {
        await occupied;
        return "occupied";
      }
    });
    try {
      await waitUntil(
        () => heavy.heavyWorkTicketCounts().byClass.audit_summary.running === 1,
        2000
      );

      let sawBusy!: () => void;
      const busySeen = new Promise<void>((resolve) => {
        sawBusy = resolve;
      });
      const reqs = Array.from({ length: 5 }, (_, index) => {
        const url = `/api/admin/audit?includeSummary=1&since=${encodeURIComponent(
          "2026-01-01T00:00:00.000Z"
        )}&until=${encodeURIComponent("2026-01-02T00:00:00.000Z")}&limit=1&user=sc08-${index}`;
        return request(app.server)
          .get(url)
          .then((res) => {
            if (res.status === 503) sawBusy();
            return res;
          });
      });

      await busySeen;
      releaseOccupier();
      const responses = await Promise.all(reqs);
      const busyResponses = responses.filter((res) => res.status === 503);
      expect(busyResponses.length).toBeGreaterThanOrEqual(1);
      for (const res of busyResponses) {
        expect(res.body.ok).toBe(false);
        expect(res.body.error.code).toBe("AUDIT_QUERY_BUSY");
        expect(res.body.error.detail.retryAfterSeconds).toBe(3);
        expect(res.headers["retry-after"]).toBe("3");
        expect(res.headers["cache-control"]).toBe("private, no-store");
      }
      expect(responses.every((res) => res.status === 200 || res.status === 503)).toBe(true);
    } finally {
      releaseOccupier();
      await occupier.catch(() => undefined);
      await app.close();
    }
  }, 15_000);
});

// ─── SC-09: closeAuditSummaryWorker reclaims the resident worker ─────────────

describe("SC-09: closeAuditSummaryWorker reclaims resident worker handles", () => {
  it("terminates the resident worker and rebuilds cleanly on the next call", async () => {
    const client = await import("../admin/audit-summary-worker-client");
    const db = new Database(auditDbPath);
    db.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        tool TEXT NOT NULL,
        outcome TEXT NOT NULL,
        primary_status TEXT,
        tables TEXT
      );
    `);
    db.prepare(
      "INSERT INTO access_log (ts, tool, outcome, primary_status, tables) VALUES (?,?,?,?,?)"
    ).run(new Date().toISOString(), "lucy_query", "ok", "succeeded", null);
    db.close();

    const sql = `SELECT
      primary_status,
      outcome,
      COUNT(*) AS group_cnt,
      SUM(CASE WHEN 0 THEN 1 ELSE 0 END) AS protocol_calls,
      COUNT(*) AS business_calls,
      SUM(CASE WHEN outcome = 'denied' THEN 1 ELSE 0 END) AS denied_calls,
      SUM(CASE WHEN 0 THEN 1 ELSE 0 END) AS data_bearing_calls,
      COUNT(*) AS list_total_cnt
      FROM access_log
      GROUP BY primary_status, outcome`;

    try {
      const first = await client.runAuditSummaryInWorker(
        { dbPath: auditDbPath, sql, params: {} },
        5000
      );
      expect(first.total).toBe(1);
      const liveBefore = client.getAuditSummaryWorkerStatsForTest();
      expect(liveBefore.live).toBe(1);

      await client.closeAuditSummaryWorker();
      const closed = client.getAuditSummaryWorkerStatsForTest();
      expect(closed.live).toBe(0);
      expect(closed.terminated).toBeGreaterThanOrEqual(1);

      // Idempotent close.
      await client.closeAuditSummaryWorker();
      expect(client.getAuditSummaryWorkerStatsForTest().live).toBe(0);

      // Next call rebuilds a fresh worker.
      const second = await client.runAuditSummaryInWorker(
        { dbPath: auditDbPath, sql, params: {} },
        5000
      );
      expect(second.total).toBe(1);
      expect(client.getAuditSummaryWorkerStatsForTest().created).toBeGreaterThan(
        liveBefore.created
      );
      expect(client.getAuditSummaryWorkerStatsForTest().live).toBe(1);
    } finally {
      await client.closeAuditSummaryWorker();
    }
    expect(client.getAuditSummaryWorkerStatsForTest().live).toBe(0);
  }, 20_000);
});
