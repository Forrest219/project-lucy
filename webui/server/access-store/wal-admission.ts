import type Database from "better-sqlite3";
import { dailySqlite, type DailySqliteOperation } from "../runtime/daily-writer.js";

const openAdmissions = new WeakSet<Database.Database>();

/**
 * True only while an admitted WAL writer transaction body is executing on
 * this connection. The claim kernel's `db.inTransaction` refusal guards use
 * this to allow exactly the admission transaction that carries the write;
 * every other caller-owned transaction is still refused unchanged.
 */
export function isWalAdmissionOpen(db: Database.Database): boolean {
  return openAdmissions.has(db);
}

/**
 * Admit one synchronous WAL writer transaction (REQ-0327 batch 5). The body
 * keeps its own short `BEGIN IMMEDIATE` — a savepoint inside the admission
 * transaction — so claim/commit idempotency and refusal semantics are
 * unchanged. When the daily writer is disabled this is the unchanged direct
 * call.
 */
export function admitWalWrite<T>(
  db: Database.Database,
  operation: DailySqliteOperation,
  body: () => T & (T extends PromiseLike<unknown> ? never : unknown)
): Promise<T> {
  return dailySqlite(db, operation, () => {
    openAdmissions.add(db);
    try {
      return body();
    } finally {
      openAdmissions.delete(db);
    }
  });
}
