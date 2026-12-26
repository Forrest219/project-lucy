/**
 * REQ-0174. The online barrier is opt-in. Each ingress owns a separate
 * acknowledgement. Worker threads/forks that open a database are fenced by
 * SQLite itself. The task database is never part of the captured state.
 */
import Database from "better-sqlite3";
import path from "node:path";
import { mkdir, chmod } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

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

export async function participateInFreeze(root: string, ingress: Ingress) {
  const db = await coordinator(root);
  const id = randomUUID();
  const current = db.prepare("SELECT owner FROM freeze WHERE deadline > ?");
  const heartbeat = db.prepare("INSERT OR REPLACE INTO participants VALUES (?, ?, ?, ?)");
  let active = 0;
  let frozen = true;
  let previousAck: string | null | undefined;
  let lastBeat = 0;
  function sync() {
    try {
      const now = Date.now();
      const row = current.get(now) as { owner: string } | undefined;
      frozen = Boolean(row);
      const ack = !active && row ? row.owner : null;
      if (ack !== previousAck || now - lastBeat >= 500) {
        heartbeat.run(id, ingress, now, ack);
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
      clearInterval(timer);
      try { db.prepare("DELETE FROM participants WHERE id=?").run(id); }
      finally { db.close(); }
    }
  };
}

export async function acquireRecoveryFreeze(root: string, deadline: number, online: boolean) {
  const db = await coordinator(root);
  const owner = randomUUID();
  const locks: Database.Database[] = [];
  const participants = db.prepare("SELECT id, ingress, ack FROM participants WHERE heartbeat >= ?");
  let held = false;
  const release = () => {
    for (const lock of locks.reverse()) lock.close(); // implicit ROLLBACK also on process loss
    try { if (held) db.prepare("DELETE FROM freeze WHERE owner=?").run(owner); }
    finally { db.close(); }
  };
  const checkDeadline = () => {
    if (Date.now() >= deadline) throw new Error("recovery_freeze_deadline");
  };
  function acknowledged() {
    const rows = participants.all(Date.now() - 2500) as { id: string; ingress: Ingress; ack: string | null }[];
    if (rows.length === 0 && !online) return "";
    if (rows.length !== 2 || new Set(rows.map(row => row.ingress)).size !== 2 ||
        rows.some(row => row.ack !== owner)) return null;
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
    while (confirmed === null) {
      checkDeadline();
      await delay(15);
      confirmed = acknowledged();
    }
    checkDeadline();
    return {
      release,
      check() {
        checkDeadline();
        if (!db.prepare("SELECT 1 FROM freeze WHERE owner=?").get(owner) || acknowledged() !== confirmed) {
          throw new Error("recovery_writer_changed");
        }
      },
      async lockDatabases(files: string[]) {
        for (const file of files.sort()) {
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
      }
    };
  } catch (error) {
    release();
    throw error;
  }
}
