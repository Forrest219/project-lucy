import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit.js";
import { recordCatalogNavigationEvent, recordUiPageView } from "../admin/ui-usage.js";
import { withAuditWriter } from "../audit/write-admission.js";
import { closeAuditDb, getAuditDatabase, loadBudgetState, purgeExpiredConversationTurns, saveBudgetState, writeAuthFailureLog, writeLog } from "../proxy/audit.js";
import { closeRebuildWriteWorker } from "../proxy/audit-rebuild-write.js";
import { recordMcpToolsCall } from "../trace/evidence.js";

let root: string;
let db: Database.Database;
let holder: Database.Database;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-0310-admission-"));
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_AUDIT_DB", path.join(root, "audit.sqlite"));
  vi.stubEnv("LUCY_DAILY_WRITER_DIR", undefined);
  vi.stubEnv("LUCY_DAILY_GATEWAY_PEER", undefined);
  db = await getAuditDatabase();
  holder = new Database(db.name);
});

afterEach(async () => {
  holder.close();
  await closeRebuildWriteWorker();
  closeAuditDb();
  resetAuditDbForTests();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("keeps the loop live across an 11s WAL lock and commits budget, trace, snapshot and worker projections once", async () => {
  const ts = new Date().toISOString();
  const entry = { ts, userId: "test", tool: "lucy_query", outcome: "ok" as const, durationMs: 1, requestId: "req", ledgerSeq: 0 };
  await loadBudgetState("warm");
  await writeLog({ ...entry, operationId: "seed" });
  const saved = db.pragma("busy_timeout", { simple: true });
  holder.exec("BEGIN IMMEDIATE");
  let beats = 0;
  const timer = setInterval(() => { beats++; }, 100);
  const release = setTimeout(() => { holder.exec("ROLLBACK"); }, 11_000);
  try {
    const writes = Promise.all([
      saveBudgetState("scope", {
        calls: 1, attempts: 1, continuations: 0, startedAt: 0, originStartedAt: 0,
        currentConcurrency: 0, peakConcurrency: 1
      }, "once"),
      recordMcpToolsCall(db, {
        traceId: "trace", spanId: "call", actorId: "test", toolName: entry.tool, status: "ok",
        startedAt: ts, endedAt: ts, policyDecision: { allowed: true, toolName: entry.tool }
      }, "cooperative"),
      writeLog({ ...entry, operationId: "off-thread" }),
      writeLog({ ...entry, operationId: "new-snapshot",
        permissionSnapshot: { hash: "new", rolesJson: ["reader"], resolvedJson: {} } })
    ]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(db.inTransaction).toBe(false);
    expect(db.pragma("busy_timeout", { simple: true })).toBe(saved);
    expect(await loadBudgetState("scope")).toBeNull();
    const [budget, trace, first, second] = await writes;
    expect(beats).toBeGreaterThan(80);
    expect(budget.appliedKeys).toEqual(["once"]);
    expect(trace.policyEventId).toBeGreaterThan(trace.callEventId);
    expect(first).not.toBe(second);
    expect(holder.prepare("SELECT count(*) FROM access_log").pluck().get()).toBe(3);
    expect(holder.prepare("SELECT count(*) FROM permission_snapshots").pluck().get()).toBe(1);
    expect(holder.prepare("SELECT count(*) FROM trace_events").pluck().get()).toBe(2);
    expect(db.pragma("busy_timeout", { simple: true })).toBe(saved);
  } finally {
    clearTimeout(release);
    clearInterval(timer);
  }
}, 18_000);

it("yields for a shared WAL lock on auth failures, retention, navigation and page views", async () => {
  const admin = await getAuditDb();
  expect(admin).not.toBe(db);
  expect(admin.name).toBe(db.name);
  db.exec(`INSERT INTO conversation_turns(turn_id,user_id,question_source,question_summary,created_at)
           VALUES ('expired', 'test', 'reported', 'private', '2000-01-01')`);
  // A synchronous writer would block the release timer and time out before
  // the lock can clear. Both connections must keep their own busy handler.
  db.pragma("busy_timeout = 71");
  admin.pragma("busy_timeout = 83");
  holder.exec("BEGIN IMMEDIATE");
  let beats = 0;
  const timer = setInterval(() => { beats++; }, 10);
  const release = setTimeout(() => { holder.exec("ROLLBACK"); }, 220);
  try {
    const writes = await Promise.allSettled([
      writeAuthFailureLog({ ts: new Date().toISOString(), reason: "token_expired" }),
      purgeExpiredConversationTurns(),
      recordCatalogNavigationEvent({ visitId: "visit", eventType: "visit_start", contextLevel: null }),
      recordUiPageView({ pathname: "/admin/audit", adminId: "admin" })
    ]);
    expect(writes).toEqual([
      { status: "fulfilled", value: expect.any(Number) },
      { status: "fulfilled", value: { scanned: 1, purged: 1 } },
      { status: "fulfilled", value: { recorded: true } },
      { status: "fulfilled", value: { recorded: true } }
    ]);
    expect(beats).toBeGreaterThan(5);
    expect(holder.prepare("SELECT question_summary FROM conversation_turns WHERE turn_id='expired'").pluck().get()).toBeNull();
    for (const table of ["auth_failure_log", "ui_catalog_navigation_events", "ui_page_views"]) {
      expect(holder.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()).toBe(1);
    }
    expect(db.pragma("busy_timeout", { simple: true })).toBe(71);
    expect(admin.pragma("busy_timeout", { simple: true })).toBe(83);
  } finally {
    clearTimeout(release);
    clearInterval(timer);
  }
});

it("bounds admission and never executes expired or detached jobs after release", async () => {
  holder.exec("BEGIN IMMEDIATE");
  const write = vi.fn(() => 1);
  await expect(withAuditWriter(db, write, 40)).rejects.toMatchObject({ code: "SQLITE_BUSY" });
  const pending = withAuditWriter(db, write);
  closeAuditDb();
  holder.exec("ROLLBACK");
  await expect(pending).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
});

it.each(["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "SQLITE_LOCKED"])("never replays %s from the transaction body", async (code) => {
  db.pragma("busy_timeout = 73");
  const error = Object.assign(new Error("interrupted"), { code });
  const write = vi.fn(() => {
    db.exec("CREATE TABLE partial_write (id INTEGER)");
    throw error;
  });
  await expect(withAuditWriter(db, write)).rejects.toBe(error);
  expect(write).toHaveBeenCalledOnce();
  expect(db.inTransaction).toBe(false);
  expect(db.pragma("busy_timeout", { simple: true })).toBe(73);
  expect(holder.prepare("SELECT 1 FROM sqlite_master WHERE name='partial_write'").get()).toBeUndefined();
});

it("leaves an existing transaction in its owner's hands", async () => {
  db.exec("BEGIN IMMEDIATE");
  const write = vi.fn(() => 1);
  await expect(withAuditWriter(db, write)).rejects.toThrow("nested");
  expect(db.inTransaction).toBe(true);
  db.exec("ROLLBACK");
  expect(write).not.toHaveBeenCalled();
});
