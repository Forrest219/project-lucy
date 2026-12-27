import type Database from "better-sqlite3";
import type { RebuildStep } from "../proxy/audit-rebuild-write.js";
import {
  allocateInquiryNos,
  bumpMembershipGeneration,
  ensureBackfillBeforeAllocate,
} from "../admin/audit-inquiry-serial.js";

// The caller still owns the user lock, read ceiling, slice sizes and yields.
// Each old atomic section runs on the audit connection. Never reopen by path.
export function executeRebuild(db: Database.Database, command: { dbPath: string; step: RebuildStep }) {
  if (db.name !== command.dbPath) throw new Error("rebuild_target_mismatch");
  const { step } = command;
  const started = performance.now();
  if (step.type === "progress") {
    db.prepare(
      `
      INSERT INTO inferred_rebuild_state (user_id, status, watermark, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        status = excluded.status, watermark = excluded.watermark, updated_at = excluded.updated_at
    `,
    ).run(step.userId, step.status, step.watermark, new Date().toISOString());
    return;
  }
  if (step.type === "backfill") {
    return db.transaction(() => ensureBackfillBeforeAllocate(db)).immediate();
  }
  if (step.type === "delete_window" || step.type === "allocate") {
    const links = db.prepare("DELETE FROM inferred_turn_access_logs WHERE inferred_turn_id = ?");
    const turns = db.prepare("DELETE FROM inferred_turns WHERE inferred_turn_id = ?");
    const assigned = db
      .transaction(() => {
        let changed = 0;
        const numbers: [string, number][] = [];
        for (const id of step.turnIds) {
          changed += links.run(id).changes;
          changed += turns.run(id).changes;
        }
        if (step.type === "allocate") {
          const serials = allocateInquiryNos(db, step.turnIds);
          step.turnIds.forEach((id, index) => numbers.push([id, serials[index]!]));
        }
        if (changed > 0) bumpMembershipGeneration(db);
        return numbers;
      })
      .immediate();
    if (step.type === "allocate") return assigned;
    return {
      written: step.turnIds.length,
      writeMs: performance.now() - started,
      checkpointMs: 0,
      busy: 0,
      log: -1,
      checkpointed: -1,
    };
  }
  if (step.type !== "write_slice") throw new Error("unknown_rebuild_step");
  const insertTurn = db.prepare(`
    INSERT INTO inferred_turns
      (inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count, tool_summary, source_summary, question_summary, confidence, evidence_json, client, session_id, created_at, updated_at, inquiry_no)
    VALUES
      (@id, @userId, @startedAt, @endedAt, @callCount, @businessCallCount, @toolSummary, @sourceSummary, @questionSummary, @confidence, @evidenceJson, @client, @sessionId, @createdAt, @updatedAt, @inquiryNo)
  `);
  const insertLink = db.prepare(
    `INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)`,
  );
  db.transaction(() => {
    for (const turn of step.turns) {
      insertTurn.run(turn);
      for (const id of turn.accessLogIds) insertLink.run(turn.id, id);
    }
    if (step.turns.length) bumpMembershipGeneration(db);
  }).immediate();
  const writeMs = performance.now() - started;
  const checkpointStart = performance.now();
  const [row] = db.pragma("wal_checkpoint(PASSIVE)") as Array<{ busy: number; log: number; checkpointed: number }>;
  return {
    written: step.turns.length,
    writeMs,
    checkpointMs: performance.now() - checkpointStart,
    busy: row?.busy ?? 0,
    log: row?.log ?? -1,
    checkpointed: row?.checkpointed ?? -1,
  };
}
