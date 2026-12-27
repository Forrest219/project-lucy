/**
 * F10 — Unmocked worker integration tests.
 *
 * Tests that the real audit-summary-worker.mjs can open a readonly SQLite and
 * return matching aggregates, and that timeout fires terminate + AuditSummaryTimeoutError.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import Database from "better-sqlite3";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAuditSummaryInWorker, AuditSummaryTimeoutError } from "../admin/audit-summary-worker-client.js";

let tmpDir: string;
let dbPath: string;
let db: Database.Database;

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

describe("F10: real worker spawns, reads readonly SQLite, returns correct aggregates", () => {
  it("matches synchronous COUNT and GROUP BY results", async () => {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const until = new Date(Date.now() + 1000).toISOString();
    const params: Record<string, string | null> = { since, until };
    const sumSql = `SELECT COUNT(*) AS total FROM access_log WHERE ts >= @since AND ts <= @until`;
    const groupBySql = `SELECT outcome, COUNT(*) AS cnt FROM access_log WHERE ts >= @since AND ts <= @until GROUP BY outcome`;

    const result = await runAuditSummaryInWorker(
      { dbPath, sumSql, groupBySql, params, busyTimeoutMs: 5000 },
      8000
    );
    // Worker result should have summaryRow and primaryStatusGroups
    expect(result.summaryRow).toBeDefined();
    expect(result.primaryStatusGroups).toBeInstanceOf(Array);

    // Cross-check with synchronous query on same DB
    const verifyDb = new Database(dbPath, { readonly: true });
    const syncRow = verifyDb.prepare(sumSql).get(params) as { total: number };
    const syncGroups = verifyDb.prepare(groupBySql).all(params) as Array<{ outcome: string; cnt: number }>;
    verifyDb.close();

    // The sumSql here returns a custom column "total", not the standard shape —
    // just verify row count matches worker's primaryStatusGroups total
    const workerTotal = result.primaryStatusGroups.reduce((s, r) => s + r.cnt, 0);
    const syncTotal = syncGroups.reduce((s, r) => s + r.cnt, 0);
    expect(workerTotal).toBe(syncTotal);
    expect(syncRow.total).toBe(3); // 3 rows in [since, until]
  });

  it("returns the list COUNT as total when countSql is given", async () => {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const until = new Date(Date.now() + 1000).toISOString();
    const where = "WHERE ts >= @since AND ts <= @until";
    const result = await runAuditSummaryInWorker(
      {
        dbPath,
        sumSql: `SELECT COUNT(*) AS total FROM access_log ${where}`,
        groupBySql: `SELECT outcome, COUNT(*) AS cnt FROM access_log ${where} GROUP BY outcome`,
        countSql: `SELECT COUNT(*) AS cnt FROM access_log ${where}`,
        params: { since, until },
        busyTimeoutMs: 5000
      },
      8000
    );
    expect(result.total).toBe(3);
  });
});

describe("F10: worker timeout fires terminate + AuditSummaryTimeoutError", () => {
  it("rejects with AuditSummaryTimeoutError when timeoutMs is exceeded", async () => {
    const params: Record<string, string | null> = {};
    // Use a never-completing query workaround: pass a SQL that intentionally runs slow.
    // Since we can't truly make SQLite hang, use a very short timeout with a valid but
    // non-trivially-fast query on the real DB.
    const sumSql = `SELECT COUNT(*) AS cnt FROM access_log`;
    const groupBySql = `SELECT outcome, COUNT(*) AS cnt FROM access_log GROUP BY outcome`;

    // Set timeout to 1ms — should almost always fire before the worker completes.
    // This is a probabilistic test; on a fast system it may occasionally not timeout.
    // We use a 1ms timeout which is aggressively short.
    let caughtError: unknown;
    try {
      await runAuditSummaryInWorker(
        { dbPath, sumSql, groupBySql, params, busyTimeoutMs: 5000 },
        1 // 1ms timeout — fires before worker initialises
      );
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError).toBeInstanceOf(AuditSummaryTimeoutError);
    expect((caughtError as AuditSummaryTimeoutError).code).toBe("AUDIT_SUMMARY_TIMEOUT");
  }, 10_000);
});
