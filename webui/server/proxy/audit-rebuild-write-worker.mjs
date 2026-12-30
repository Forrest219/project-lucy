/**
 * P1-47 W1: run inferred-turn write_slice + wal_checkpoint(PASSIVE) off the
 * Fastify request event loop. Opens a dedicated better-sqlite3 connection.
 */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { statSync } from "node:fs";

/** @type {import("better-sqlite3").Database | null} */
let db = null;
let projectAccess = null;
/** @type {string | null} */
let openPath = null;
let openIdentity = null;
/** @type {import("better-sqlite3").Statement | null} */
let insertTurn = null;
/** @type {import("better-sqlite3").Statement | null} */
let insertLink = null;
/** @type {import("better-sqlite3").Statement | null} */
let deleteLinks = null;
/** @type {import("better-sqlite3").Statement | null} */
let deleteTurn = null;

// A matching pathname is insufficient if a restore replaced the file.
// All per-job filesystem checks are on this worker thread.
function fileIdentity(dbPath) {
  const { dev, ino } = statSync(dbPath, { bigint: true });
  return `${dev}:${ino}`;
}

function openDb(dbPath, expected) {
  const current = fileIdentity(dbPath);
  if (expected && expected !== current) throw new Error("audit database replaced before write");
  if (db && openPath === dbPath && openIdentity === current) return;
  closeDb();
  db = new Database(dbPath, { fileMustExist: true });
  if (fileIdentity(dbPath) !== current) {
    closeDb();
    throw new Error("audit database replaced during open");
  }
  db.pragma("foreign_keys = ON");
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("wal_autocheckpoint = 25");
  insertTurn = db.prepare(`
    INSERT INTO inferred_turns
      (inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count, tool_summary, source_summary, question_summary, confidence, evidence_json, client, session_id, created_at, updated_at, inquiry_no)
    VALUES
      (@id, @userId, @startedAt, @endedAt, @callCount, @businessCallCount, @toolSummary, @sourceSummary, @questionSummary, @confidence, @evidenceJson, @client, @sessionId, @createdAt, @updatedAt, @inquiryNo)
  `);
  insertLink = db.prepare(
    `INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)`
  );
  deleteLinks = db.prepare(`DELETE FROM inferred_turn_access_logs WHERE inferred_turn_id = ?`);
  deleteTurn = db.prepare(`DELETE FROM inferred_turns WHERE inferred_turn_id = ?`);
  openPath = dbPath;
  openIdentity = current;
}

// Row, trace spans and inquiry classification are one transaction (P1-36 D4,
// REQ-0218 D15). No acknowledgement is sent until COMMIT succeeds.
function prepareProjection(database) {
  const insert = database.prepare(workerData.insert);
  const existing = database.prepare("SELECT id FROM access_log WHERE operation_id = ?");
  const span = database.prepare(workerData.span);
  const inquiry = database.prepare(workerData.inquiry);
  const snapshot = database.prepare("SELECT 1 FROM permission_snapshots WHERE hash = ?");
  return database.transaction(({ row, spans, inquiryTurnId, abortBeforeCommit, reusedSnapshotHash }, attempt) => {
    attempt.entered = true;
    // A retention run can remove an unreferenced snapshot after the owner reads it.
    // Only this path, before any mutation and inside BEGIN IMMEDIATE, can request a refill.
    if (reusedSnapshotHash && !snapshot.get(reusedSnapshotHash)) return null;
    const result = insert.run(row);
    if (result.changes === 0) {
      // A replay may have raced the owner-side lookup. Do not duplicate spans.
      const previous = existing.get(row.operationId);
      if (!previous) throw new Error("missing audit row on replay");
      return Number(previous.id);
    }
    const accessLogId = Number(result.lastInsertRowid);
    for (const item of spans) span.run({ ...item, accessLogId });
    if (inquiryTurnId) inquiry.run({ accessClass: row.callAccessClass, turnId: inquiryTurnId });
    if (abortBeforeCommit) {
      throw Object.assign(new Error("audit_tx_abort_failure"), { code: "audit_tx_abort_failure" });
    }
    return accessLogId;
  });
}

// Only the worker may use SQLite's native busy handler. Multiple jobs
// queued behind one lock share elapsed wall time, not 5s per queued job.
// Never retry a transaction whose body ran, even if COMMIT reported BUSY.
function projectWithinBudget(msg) {
  const attempt = { entered: false };
  const saved = db.pragma("busy_timeout", { simple: true });
  try {
    for (;;) {
      const remaining = Number((msg.deadline - process.hrtime.bigint()) / 1_000_000n);
      if (remaining <= 0) {
        throw Object.assign(new Error("audit projection reservation unavailable"), { code: "SQLITE_BUSY" });
      }
      if (remaining < saved) db.pragma(`busy_timeout = ${remaining}`);
      try {
        return projectAccess.immediate(msg.projection, attempt);
      } catch (error) {
        if (attempt.entered || db.inTransaction || error?.code !== "SQLITE_BUSY") throw error;
        if (fileIdentity(msg.dbPath) !== openIdentity) throw new Error("audit database replaced before write");
      }
    }
  } finally {
    db.pragma(`busy_timeout = ${saved}`);
  }
}

function bumpMembership(target) {
  const exists = target
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'inquiry_serial_meta'")
    .get();
  if (!exists) return;
  target
    .prepare(
      `INSERT INTO inquiry_serial_meta (key, value) VALUES ('trace_read_membership_generation_v1', '1')
       ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)`
    )
    .run();
}

function closeDb() {
  if (!db) return;
  try {
    db.close();
  } catch {
    /* ignore */
  }
  db = null;
  projectAccess = null;
  openPath = null;
  openIdentity = null;
  insertTurn = null;
  insertLink = null;
  deleteLinks = null;
  deleteTurn = null;
}

parentPort.on("message", (msg) => {
  const id = msg?.id;
  try {
    if (msg?.type === "access_log") {
      openDb(msg.dbPath, msg.identity);
      projectAccess ??= prepareProjection(db);
      const accessLogId = projectWithinBudget(msg);
      // Check again after a possibly contended transaction. Never acknowledge
      // a commit to a detached file as a row in the replacement database.
      let current;
      try { current = fileIdentity(msg.dbPath); } catch { current = null; }
      if (current !== openIdentity) {
        parentPort.postMessage({ id, ok: false, code: "AUDIT_PROJECTION_OUTCOME_UNKNOWN" });
        return;
      }
      if (accessLogId === null) {
        parentPort.postMessage({ id, ok: false, code: "AUDIT_SNAPSHOT_MISSING" });
        return;
      }
      parentPort.postMessage({ id, ok: true, accessLogId });
      return;
    }
    if (msg?.type === "delete_window") {
      openDb(msg.dbPath, msg.identity);
      const turnIds = Array.isArray(msg.turnIds) ? msg.turnIds : [];
      const started = performance.now();
      db.transaction(() => {
        let changed = 0;
        for (const turnId of turnIds) {
          changed += deleteLinks.run(turnId).changes;
          changed += deleteTurn.run(turnId).changes;
        }
        // REQ-0220 DTO-3: membership rebuild bumps inside the same transaction.
        if (changed > 0) bumpMembership(db);
      })();
      parentPort.postMessage({
        id,
        ok: true,
        written: turnIds.length,
        writeMs: performance.now() - started,
        checkpointMs: 0,
        busy: 0,
        log: -1,
        checkpointed: -1
      });
      return;
    }
    if (msg?.type === "write_slice") {
      openDb(msg.dbPath, msg.identity);
      const turns = Array.isArray(msg.turns) ? msg.turns : [];
      const writeStarted = performance.now();
      let written = 0;
      db.transaction(() => {
        for (const turn of turns) {
          insertTurn.run({
            id: turn.id,
            inquiryNo: turn.inquiryNo,
            userId: turn.userId,
            startedAt: turn.startedAt,
            endedAt: turn.endedAt,
            callCount: turn.callCount,
            businessCallCount: turn.businessCallCount,
            toolSummary: turn.toolSummary,
            sourceSummary: turn.sourceSummary,
            questionSummary: turn.questionSummary,
            confidence: turn.confidence,
            evidenceJson: turn.evidenceJson,
            client: turn.client,
            sessionId: turn.sessionId,
            createdAt: turn.createdAt,
            updatedAt: turn.updatedAt
          });
          for (const accessLogId of turn.accessLogIds ?? []) {
            insertLink.run(turn.id, accessLogId);
          }
          written += 1;
        }
        // REQ-0220 DTO-3: rebuilt inferred membership bumps in the same transaction.
        if (written > 0) bumpMembership(db);
      })();
      const writeMs = performance.now() - writeStarted;
      const ckptStarted = performance.now();
      const ckpt = db.pragma("wal_checkpoint(PASSIVE)");
      const checkpointMs = performance.now() - ckptStarted;
      const row = Array.isArray(ckpt) ? ckpt[0] : ckpt;
      parentPort.postMessage({
        id,
        ok: true,
        written,
        writeMs,
        checkpointMs,
        busy: row?.busy ?? 0,
        log: row?.log ?? -1,
        checkpointed: row?.checkpointed ?? -1
      });
      return;
    }
    if (msg?.type === "close") {
      closeDb();
      parentPort.postMessage({ id, ok: true });
      return;
    }
    parentPort.postMessage({ id, ok: false, error: `unknown message type: ${msg?.type}` });
  } catch (error) {
    parentPort.postMessage({
      id,
      ok: false,
      code: error?.code,
      error: error instanceof Error ? error.stack ?? error.message : String(error)
    });
  }
});
