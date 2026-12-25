/**
 * F10 / REQ-0321 — Unmocked resident worker integration tests.
 *
 * Tests that the real audit-summary-worker.mjs opens a readonly SQLite, reuses
 * the resident worker connection, folds the single-pass grouped aggregate rows,
 * and that timeout detaches/terminates the worker + rejects with
 * AuditSummaryTimeoutError.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import Database from "better-sqlite3";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  runAuditSummaryInWorker,
  AuditSummaryTimeoutError,
  closeAuditSummaryWorker,
  getAuditSummaryWorkerStatsForTest
} from "../admin/audit-summary-worker-client.js";

let tmpDir: string;
let dbPath: string;
let db: Database.Database;

async function waitForLiveWorkers(expected: number): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (getAuditSummaryWorkerStatsForTest().live === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(getAuditSummaryWorkerStatsForTest().live).toBe(expected);
}

function singlePassSql(where: string): string {
  return `SELECT
    primary_status,
    outcome,
    COUNT(*) AS group_cnt,
    SUM(CASE WHEN (tool IN ('tools/list') OR substr(tool, 1, 7) = 'server/') THEN 1 ELSE 0 END) AS protocol_calls,
    SUM(CASE WHEN NOT (tool IN ('tools/list') OR substr(tool, 1, 7) = 'server/') THEN 1 ELSE 0 END) AS business_calls,
    SUM(CASE WHEN outcome = 'denied' THEN 1 ELSE 0 END) AS denied_calls,
    SUM(CASE WHEN NOT (tool IN ('tools/list') OR substr(tool, 1, 7) = 'server/') AND (tables IS NOT NULL) THEN 1 ELSE 0 END) AS data_bearing_calls,
    SUM(CASE WHEN 1 THEN 1 ELSE 0 END) AS list_total_cnt
  FROM access_log ${where}
  GROUP BY primary_status, outcome`;
}

beforeEach(async () => {
  tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-worker-real-"));
  await mkdir(tmpDir, { recursive: true });
  dbPath = path.join(tmpDir, "test.sqlite");
  db = new Database(dbPath);
  db.exec(`
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT 'u',
      tool TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT 'ok',
      duration_ms INTEGER,
      tables TEXT,
      primary_status TEXT,
      query_hash TEXT,
      request_id TEXT
    );
    CREATE INDEX idx_al_user_ts ON access_log(user_id, ts);
  `);
  const insert = db.prepare("INSERT INTO access_log (ts, tool, outcome) VALUES (?,?,?)");
  const now = new Date().toISOString();
  const past = new Date(Date.now() - 3600_000).toISOString();
  insert.run(now, "tools/list", "ok");
  insert.run(past, "lucy_query", "ok");
  insert.run(past, "lucy_query", "denied");
  db.close();
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
});

afterAll(async () => {
  await closeAuditSummaryWorker();
});

describe("F10: real resident worker reads readonly SQLite and folds grouped rows", () => {
  it("matches synchronous COUNT and GROUP BY results", async () => {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const until = new Date(Date.now() + 1000).toISOString();
    const params: Record<string, string | null> = { since, until };
    const where = "WHERE ts >= @since AND ts <= @until";

    const result = await runAuditSummaryInWorker(
      { dbPath, sql: singlePassSql(where), params, busyTimeoutMs: 5000 },
      8000
    );
    expect(result.summaryRow).toMatchObject({
      protocol_calls: 1,
      business_calls: 2,
      denied_calls: 1,
      data_bearing_calls: 0
    });
    expect(result.total).toBe(3);
    expect(result.primaryStatusGroups).toBeInstanceOf(Array);
    expect(result.primaryStatusGroups.reduce((sum, row) => sum + row.cnt, 0)).toBe(3);

    // Cross-check with synchronous queries on the same DB.
    const verifyDb = new Database(dbPath, { readonly: true });
    const syncCount = verifyDb
      .prepare("SELECT COUNT(*) AS cnt FROM access_log WHERE ts >= @since AND ts <= @until")
      .get(params) as { cnt: number };
    verifyDb.close();
    expect(result.total).toBe(syncCount.cnt);
  });

  it("reuses the resident worker across tasks", async () => {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const until = new Date(Date.now() + 1000).toISOString();
    const params: Record<string, string | null> = { since, until };
    const input = {
      dbPath,
      sql: singlePassSql("WHERE ts >= @since AND ts <= @until"),
      params,
      busyTimeoutMs: 5000
    };
    await runAuditSummaryInWorker(input, 8000);
    const mid = getAuditSummaryWorkerStatsForTest();
    expect(mid.live).toBe(1);
    await runAuditSummaryInWorker(input, 8000);
    const after = getAuditSummaryWorkerStatsForTest();
    expect(after.created).toBe(mid.created);
    expect(after.live).toBe(1);
  });
});

describe("F10: worker timeout fires terminate + AuditSummaryTimeoutError", () => {
  it("rejects with AuditSummaryTimeoutError when timeoutMs is exceeded and rebuilds later", async () => {
    // Force a cold spawn so a 1ms timeout reliably fires before the worker starts.
    await closeAuditSummaryWorker();
    await waitForLiveWorkers(0);

    const params: Record<string, string | null> = {};
    const sql = singlePassSql("");

    let caughtError: unknown;
    try {
      await runAuditSummaryInWorker(
        { dbPath, sql, params, busyTimeoutMs: 5000 },
        1 // 1ms timeout — fires before the worker finishes booting
      );
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError).toBeInstanceOf(AuditSummaryTimeoutError);
    expect((caughtError as AuditSummaryTimeoutError).code).toBe("AUDIT_SUMMARY_TIMEOUT");
    await waitForLiveWorkers(0);

    // Next normal request automatically rebuilds a worker and succeeds.
    const recovered = await runAuditSummaryInWorker(
      { dbPath, sql, params, busyTimeoutMs: 5000 },
      8000
    );
    expect(recovered.total).toBe(3);
    expect(getAuditSummaryWorkerStatsForTest().live).toBe(1);
  }, 15_000);
});
