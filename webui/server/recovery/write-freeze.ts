/**
 * REQ-0174. The online barrier is opt-in. Each ingress owns a separate
 * acknowledgement. SQLite locks fence writes to enumerated databases only.
 * They do not attest to unregistered background processes or file writers.
 * The task database is never part of the captured state.
 */
import Database from "better-sqlite3";
import path from "node:path";
import { mkdir, chmod } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { isLucySplitRuntimeEnabled } from "../runtime/split-runtime-gate.js";

export const FREEZE_DATABASE = ".ktx-ui/recovery-coordinator.sqlite";
export type Ingress = "control" | "proxy";

async function coordinator(root: string) {
  const filename = path.join(root, FREEZE_DATABASE);
  await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  const db = new Database(filename, { timeout: 1000 });
  try {
    await chmod(filename, 0o600);
    // Disposable, expiring coordination only. Avoid fsync contention between
    // two independent polling processes and a task waiting for their ACKs.
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.exec(`
      CREATE TABLE IF NOT EXISTS freeze (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1), owner TEXT NOT NULL, deadline INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY, ingress TEXT NOT NULL, heartbeat INTEGER NOT NULL, ack TEXT
      );
    `);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// A capture can exit after publishing its manifest and never enter its
// release handler. An expired row is already inert. Remove only that owner’s
// acknowledgement set, even if another task has since obtained the lease.
function expireAbandonedLease(db: Database.Database, now: number) {
  const expired = db.prepare("SELECT owner FROM freeze WHERE deadline<=?").get(now) as { owner: string } | undefined;
  if (!expired) return;
  db.transaction(() => {
    db.prepare("DELETE FROM freeze WHERE owner=? AND deadline<=?").run(expired.owner, now);
    db.prepare("UPDATE participants SET ack=NULL WHERE ack=?").run(expired.owner);
  }).immediate();
}

export async function retireExpiredFreeze(root: string) {
  const db = await coordinator(root);
  try { expireAbandonedLease(db, Date.now()); }
  finally { db.close(); }
}

export async function participateInFreeze(root: string, ingress: Ingress) {
  const db = await coordinator(root);
  const id = randomUUID();
  // Carry the unsupported profile from the running server, not the separate
  // CLI environment. The split plane also schedules independent workers.
  const registration = isLucySplitRuntimeEnabled() ? "split-" + ingress : ingress;
  const current = db.prepare("SELECT owner FROM freeze WHERE deadline > ?");
  // If a participant wakes up after timeout/release, it cannot ACK the old
  // owner. Only one conditional statement publishes heartbeat + ownership.
  const heartbeat = db.prepare(`INSERT OR REPLACE INTO participants(id, ingress, heartbeat, ack)
    VALUES (?, ?, ?, (SELECT owner FROM freeze WHERE owner=? AND deadline>?))`);
  let active = 0;
  let frozen = true;
  let previousAck: string | null | undefined;
  let lastBeat = 0;
  function sync() {
    try {
      const now = Date.now();
      const row = current.get(now) as { owner: string } | undefined;
      if (!row && frozen && lastBeat > 0) expireAbandonedLease(db, now);
      frozen = Boolean(row);
      const ack = !active && row ? row.owner : null;
      if (ack !== previousAck || now - lastBeat >= 500) {
        heartbeat.run(id, registration, now, ack, Date.now());
        previousAck = ack;
        lastBeat = now;
      }
    } catch {
      frozen = true;
    }
  }
  sync();
  const timer = setInterval(sync, 50);
  timer.unref();
  return {
    enter(): (() => void) | null {
      if (!db.open) return null;
      if (Date.now() - lastBeat >= 500) sync();
      if (frozen) return null;
      active++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active--;
      };
    },
    close() {
      if (!db.open) return;
      clearInterval(timer);
      try { db.prepare("DELETE FROM participants WHERE id=?").run(id); }
      finally { db.close(); }
    }
  };
}

/**
 * BEGIN IMMEDIATE excludes new writes but allows older snapshots to remain.
 * SQLite returns busy=0 even when a passive checkpoint stops at such a reader.
 * Probe through a separate connection while the original write locks remain
 * held. Never truncate the WAL, force-close a reader or wait beyond the lease.
 */
async function drainWal(file: string, deadline: number, check: () => void) {
  const probe = new Database(file, { fileMustExist: true, timeout: 0 });
  try {
    if (probe.pragma("journal_mode", { simple: true }) !== "wal") return;
    for (;;) {
      if (Date.now() >= deadline) throw new Error("recovery_wal_reader_pending");
      check();
      try {
        const [row] = probe.pragma("wal_checkpoint(PASSIVE)") as {
          busy: number; log: number; checkpointed: number;
        }[];
        if (row?.busy === 0 && Number.isSafeInteger(row.log) &&
            row.log >= 0 && row.checkpointed === row.log) return;
      } catch (error) {
        if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error("recovery_wal_reader_pending");
      await delay(Math.min(remaining, 20));
    }
  } finally { probe.close(); }
}

export async function acquireRecoveryFreeze(root: string, deadline: number, online: boolean) {
  const db = await coordinator(root);
  const owner = randomUUID();
  const locks: Database.Database[] = [];
  const participants = db.prepare("SELECT id, ingress, heartbeat, ack FROM participants");
  const seen = new Map<string, string>();
  let held = false;
  const release = () => {
    if (!db.open) return;
    // A failed acquisition may own only a prefix of the database locks.
    // Attempt every rollback and only clear acknowledgements for this owner.
    try {
      let failure: unknown;
      for (const lock of locks.reverse()) {
        try { if (lock.open) lock.close(); } catch (error) { failure ??= error; }
      }
      if (held) {
        db.prepare("DELETE FROM freeze WHERE owner=?").run(owner);
        db.prepare("UPDATE participants SET ack=NULL WHERE ack=?").run(owner);
      }
      if (failure) throw failure;
    } finally { db.close(); }
  };
  const checkDeadline = () => {
    if (Date.now() >= deadline) throw new Error("recovery_freeze_deadline");
  };
  function acknowledged() {
    const cutoff = Date.now() - 2500;
    const rows = participants.all() as { id: string; ingress: string; heartbeat: number; ack: string | null }[];
    if (!online) {
      // Offline callers must have stopped all writers. A live member is
      // contrary evidence. Preserve the existing stopped-source path after a crash.
      if (rows.some(row => row.heartbeat >= cutoff)) throw new Error("recovery_writer_online");
      return "";
    }
    const names = new Set<string>();
    for (const row of rows) {
      if (!row.id || !Number.isSafeInteger(row.heartbeat) ||
          (row.ingress !== "control" && row.ingress !== "proxy") || names.has(row.ingress)) {
        throw new Error("recovery_writer_unregistered");
      }
      names.add(row.ingress);
      if (seen.has(row.ingress) && seen.get(row.ingress) !== row.id) throw new Error("recovery_writer_changed");
      seen.set(row.ingress, row.id);
    }
    if (seen.size !== names.size) throw new Error("recovery_writer_changed");
    if (names.size !== 2 || rows.some(row => row.heartbeat < cutoff || row.ack !== owner)) return null;
    return rows.map(row => row.id).sort().join(",");
  }
  try {
    checkDeadline();
    const result = db.prepare(`INSERT INTO freeze VALUES (1, ?, ?)
      ON CONFLICT(singleton) DO UPDATE SET owner=excluded.owner, deadline=excluded.deadline
      WHERE freeze.deadline <= ?`).run(owner, deadline, Date.now());
    if (!result.changes) throw new Error("recovery_another_writer");
    held = true;
    let confirmed = acknowledged();
    // Only the explicit stopped-source path can retire a crashed roster.
    // A live heartbeat above already aborts this operation.
    if (!online) db.prepare("DELETE FROM participants WHERE heartbeat < ?").run(Date.now() - 2500);
    while (confirmed === null) {
      checkDeadline();
      await delay(15);
      confirmed = acknowledged();
    }
    checkDeadline();
    const check = () => {
      checkDeadline();
      if (!db.prepare("SELECT 1 FROM freeze WHERE owner=?").get(owner) || acknowledged() !== confirmed) {
        throw new Error("recovery_writer_changed");
      }
    };
    return {
      release, check,
      async publish(commit: () => Promise<void>) {
        // Serialize only the final rename with enrollment and lease replacement.
        // All writes and fsyncs of the private temp file precede this check.
        db.exec("BEGIN IMMEDIATE");
        try {
          check();
          await commit();
        } finally {
          // This connection owns only a reservation. It never mutates rows here.
          db.exec("ROLLBACK");
        }
      },
      async lockDatabases(files: string[]) {
        const ordered = [...files].sort();
        for (const file of ordered) {
          const lock = new Database(file, { fileMustExist: true, timeout: 0 });
          locks.push(lock);
          for (;;) {
            checkDeadline();
            try {
              lock.exec("BEGIN IMMEDIATE");
              break;
            } catch (error) {
              if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error;
              await delay(10);
            }
          }
        }
        // No writer can append frames between the drain and the backup.
        if (online) for (const file of ordered) await drainWal(file, deadline, check);
        check();
      }
    };
  } catch (error) {
    release();
    throw error;
  }
}
