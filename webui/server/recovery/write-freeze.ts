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

export type RecoveryParticipant = Ingress | "ktx";
export type RecoveryParticipantOptions = {
  generation?: string;
  /** KTX must attest its real hold on every poll. null asks for normal operation. */
  canAcknowledge?: (owner: string | null, deadline?: number) => boolean;
};

const writerRoles = [
  "wal-role-commit", "trace-maintenance", "audit-rebuild", "notification", "discovery", "retention",
  "security-projector", "audit-index", "inferred-turn", "wal-activation", "audit-read", "control-tool", "audit-log"
] as const;
export type RecoveryWriterRole = (typeof writerRoles)[number];

const staleMs = 2500;
const profiles = ["monolith", "split", "split-wal-read", "split-wal-write", "split-wal-role"];

// Read the serving process profile, not the recovery CLI's environment.
function topology() {
  const env = process.env;
  const split = isLucySplitRuntimeEnabled();
  const walRead = env.LUCY_SPLIT_WAL_READONLY_TEST === "1";
  const walWrite = env.LUCY_SPLIT_WAL_WRITE_TEST === "1";
  const walRole = env.LUCY_SPLIT_WAL_ROLE_DESCRIPTION_WRITE_TEST === "1";
  if (!split && (env.LUCY_SPLIT_RUNTIME === "1" || env.LUCY_SPLIT_READONLY_TEST === "1" || walRead) ||
      !walRead && (walWrite || walRole) || walWrite && walRole) return "unsupported";
  return walWrite ? "split-wal-write" : walRole ? "split-wal-role" : walRead ? "split-wal-read" :
    split ? "split" : "monolith";
}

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
    if (db.pragma("user_version", { simple: true }) === 1) return db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS freeze (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1), owner TEXT NOT NULL, deadline INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY, ingress TEXT NOT NULL, heartbeat INTEGER NOT NULL, ack TEXT
      );
      CREATE TABLE IF NOT EXISTS freeze_members (
        id TEXT PRIMARY KEY, profile TEXT NOT NULL, generation TEXT NOT NULL, pid INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS recovery_writes (
        id TEXT PRIMARY KEY, role TEXT NOT NULL, heartbeat INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS roster_epoch (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), epoch INTEGER NOT NULL
      );
      INSERT OR IGNORE INTO roster_epoch VALUES (1, 0);
      CREATE TRIGGER IF NOT EXISTS registered AFTER INSERT ON participants BEGIN
        UPDATE roster_epoch SET epoch=epoch+1;
      END;
      CREATE TRIGGER IF NOT EXISTS departed AFTER DELETE ON participants BEGIN
        DELETE FROM freeze_members WHERE id=OLD.id;
        UPDATE roster_epoch SET epoch=epoch+1;
      END;
      CREATE TRIGGER IF NOT EXISTS replaced AFTER UPDATE ON freeze_members BEGIN
        UPDATE roster_epoch SET epoch=epoch+1;
      END;
      CREATE TRIGGER IF NOT EXISTS interrupted AFTER UPDATE ON participants
        WHEN OLD.id<>NEW.id OR OLD.ingress<>NEW.ingress OR NEW.heartbeat-OLD.heartbeat>${staleMs}
          OR (OLD.ack IS NOT NULL AND OLD.ack IS NOT NEW.ack AND EXISTS
            (SELECT 1 FROM freeze WHERE owner=OLD.ack)) BEGIN
        UPDATE roster_epoch SET epoch=epoch+1;
      END;
      PRAGMA user_version=1;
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

// Only terminal audit work for an already admitted proxy request can join
// an active drain. A different process, instance or generation has no proof.
const activeProxies = new Map<string, string>();
const takeTicket = `INSERT INTO recovery_writes(id,role,heartbeat)
  SELECT @id,@role,@now WHERE NOT EXISTS (SELECT 1 FROM freeze WHERE deadline>@now)
  OR (@role='audit-log' AND EXISTS (
    SELECT 1 FROM participants p JOIN participants k ON k.ingress='ktx'
      JOIN freeze_members m ON p.id=m.id
      WHERE p.id=@proxy AND m.pid=@pid AND p.ingress='proxy' AND p.ack IS NULL AND k.ack IS NULL
        AND p.heartbeat>=@cutoff AND k.heartbeat>=@cutoff
  ))`;

/** An actual job holds its own row through terminal completion, even when
 * its HTTP or IPC caller has gone away. Never infer completion from expiry. */
export async function beginRecoveryWrite(root: string, role: RecoveryWriterRole): Promise<null | (() => void)> {
  if (process.env.LUCY_RECOVERY_ONLINE !== "1") return () => {};
  if (!writerRoles.includes(role)) throw new Error("recovery_writer_unregistered");
  const db = await coordinator(root);
  const id = randomUUID();
  try {
    const now = Date.now();
    const result = db.prepare(takeTicket).run({
      id, role, now, pid: process.pid, proxy: activeProxies.get(path.resolve(root)) ?? null, cutoff: now - staleMs
    });
    if (!result.changes) { db.close(); return null; }
    const beat = db.prepare("UPDATE recovery_writes SET heartbeat=? WHERE id=?");
    const timer = setInterval(() => {
      // An unreadable or stale ticket prevents signing. Do not discard it.
      try { beat.run(Date.now(), id); } catch { /* retry on next heartbeat */ }
    }, 500);
    timer.unref();
    return () => {
      if (!db.open) return;
      clearInterval(timer);
      try { db.prepare("DELETE FROM recovery_writes WHERE id=?").run(id); }
      finally { db.close(); }
    };
  } catch (error) { db.close(); throw error; }
}

export async function participateInFreeze(
  root: string, ingress: RecoveryParticipant, options: RecoveryParticipantOptions = {}
) {
  const db = await coordinator(root);
  const id = randomUUID();
  const generation = options.generation ?? id;
  const profile = topology();
  const current = db.prepare("SELECT owner, deadline FROM freeze WHERE deadline > ?");
  const registered = db.prepare("SELECT 1 FROM participants WHERE id=? AND ingress=?");
  const drained = db.prepare(`SELECT 1 WHERE
    NOT EXISTS (SELECT 1 FROM recovery_writes)
    AND (SELECT COUNT(*) FROM participants)=3
    AND (SELECT COUNT(DISTINCT ingress) FROM participants JOIN freeze_members USING(id)
      WHERE ingress IN ('control','proxy') AND ack=? AND heartbeat>=? AND profile=?)=2`);
  const heartbeat = db.prepare(`UPDATE participants SET heartbeat=?,
    ack=(SELECT owner FROM freeze WHERE owner=? AND deadline>?) WHERE id=?`);
  let active = 0;
  let closing = false;
  let frozen = true;
  let lastBeat = 0;
  let previousAck: string | null = null;
  let held: { owner: string; deadline: number } | undefined;
  const attest = (owner: string | null) => {
    try { return options.canAcknowledge ? options.canAcknowledge(owner, owner ? held?.deadline : undefined) === true : ingress !== "ktx"; }
    catch { return false; }
  };
  try {
    db.transaction(() => {
      db.prepare("INSERT INTO freeze_members VALUES (?,?,?,?)").run(id, profile, generation, process.pid);
      db.prepare("INSERT INTO participants VALUES (?,?,?,NULL)").run(id, ingress, Date.now());
    }).immediate();
  } catch (error) { db.close(); throw error; }

  function sync() {
    try {
      const now = Date.now();
      const row = current.get(now) as typeof held;
      if (!row && frozen && lastBeat > 0) expireAbandonedLease(db, now);
      // An in-flight proxy request may itself need KTX. Suspend the upstream
      // only after both ingress queues AND all independent jobs have drained.
      const ready = !closing && !active && row &&
        (ingress !== "ktx" || drained.get(row.owner, now - staleMs, profile));
      if (held && row && held.owner !== row.owner) attest(null);
      held = ready ? row : undefined;
      const ok = attest(held?.owner ?? null);
      frozen = !!row || !ok;
      const ack = ok && held ? held.owner : null;
      if (ack !== previousAck || now - lastBeat >= 500) {
        if (!heartbeat.run(now, ack, Date.now(), id).changes) throw new Error("recovery_registration_lost");
        previousAck = ack;
        lastBeat = now;
      }
    } catch {
      frozen = true;
      if (held && Date.now() >= held.deadline) { held = undefined; attest(null); }
    }
  }
  sync();
  const timer = setInterval(sync, 50);
  timer.unref();
  function depart() {
    clearInterval(timer);
    try { db.prepare("DELETE FROM participants WHERE id=?").run(id); }
    finally { db.close(); }
    attest(null);
  }
  return {
    enter(): (() => void) | null {
      if (closing || !db.open) return null;
      // Never use the polling interval as an admission window. No ACK can
      // be issued by this event loop between the lease read and active++.
      try {
        if (frozen || current.get(Date.now()) || !registered.get(id, ingress)) return null;
      } catch { return null; }
      active++;
      if (ingress === "proxy") activeProxies.set(path.resolve(root), id);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active--;
        if (ingress === "proxy" && !active && activeProxies.get(path.resolve(root)) === id) {
          activeProxies.delete(path.resolve(root));
        }
        if (closing && !active) depart();
      };
    },
    // Only a confirmed live hold permits the caller to skip a heartbeat.
    // A lost registration, a closed handle or a coordinator error must not.
    enterSessionWrite(): (() => void) | "frozen" | null {
      if (closing || !db.open || ingress !== "control") return null;
      try {
        if (current.get(Date.now())) return registered.get(id, ingress) ? "frozen" : null;
        // Release can precede the next periodic poll.
        if (frozen) sync();
        return this.enter();
      } catch { return null; }
    },
    close() {
      if (closing) return;
      closing = true;
      if (!active) depart();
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
  const participants = db.prepare(`SELECT id,ingress,heartbeat,ack,profile,generation,pid
    FROM participants LEFT JOIN freeze_members USING(id)`);
  const tickets = db.prepare("SELECT role,heartbeat FROM recovery_writes");
  const epoch = db.prepare("SELECT epoch FROM roster_epoch WHERE singleton=1").pluck();
  let initialEpoch: unknown;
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
        db.transaction(() => {
          db.prepare("DELETE FROM freeze WHERE owner=?").run(owner);
          db.prepare("UPDATE participants SET ack=NULL WHERE ack=?").run(owner);
        }).immediate();
      }
      if (failure) throw failure;
    } finally { db.close(); }
  };
  const checkDeadline = () => {
    if (Date.now() >= deadline) throw new Error("recovery_freeze_deadline");
  };
  function acknowledged() {
    const now = Date.now();
    const cutoff = now - staleMs;
    const rows = participants.all() as {
      id: string; ingress: string; heartbeat: number; ack: string | null;
      profile: string | null; generation: string | null; pid: number | null;
    }[];
    const jobs = tickets.all() as { role: RecoveryWriterRole; heartbeat: number }[];
    if (epoch.get() !== initialEpoch) throw new Error("recovery_writer_changed");
    if (!online) {
      // Only an explicit stopped-source run can retire a crashed roster.
      if ([...rows, ...jobs].some(row => !Number.isSafeInteger(row.heartbeat) || row.heartbeat >= cutoff)) {
        throw new Error("recovery_writer_online");
      }
      return true;
    }
    const control = rows.find(row => row.ingress === "control");
    const proxy = rows.find(row => row.ingress === "proxy");
    if (!control || !proxy || rows.length !== 3 || !rows.some(row => row.ingress === "ktx") ||
        !profiles.includes(control.profile ?? "") ||
        (control.pid === proxy.pid) !== (control.profile === "monolith") ||
        rows.some(row => !row.id || !row.generation || row.profile !== control.profile ||
          !Number.isSafeInteger(row.pid) || !row.pid || row.pid < 1) ||
        jobs.some(job => !writerRoles.includes(job.role))) {
      throw new Error("recovery_writer_unregistered");
    }
    if ([...rows, ...jobs].some(row => !Number.isSafeInteger(row.heartbeat) ||
        row.heartbeat < cutoff || row.heartbeat > now + staleMs)) {
      throw new Error("recovery_writer_expired");
    }
    return jobs.length === 0 && rows.every(row => row.ack === owner);
  }
  try {
    db.transaction(() => {
      checkDeadline();
      const result = db.prepare(`INSERT INTO freeze VALUES (1, ?, ?)
        ON CONFLICT(singleton) DO UPDATE SET owner=excluded.owner, deadline=excluded.deadline
        WHERE freeze.deadline <= ?`).run(owner, deadline, Date.now());
      if (!result.changes) throw new Error("recovery_another_writer");
      initialEpoch = epoch.get();
      if (!online) {
        acknowledged();
        db.exec("DELETE FROM participants; DELETE FROM recovery_writes");
        initialEpoch = epoch.get();
      }
    }).immediate();
    held = true;
    const owns = db.prepare("SELECT 1 FROM freeze WHERE owner=? AND deadline=?");
    const ready = () => {
      checkDeadline();
      if (!owns.get(owner, deadline)) throw new Error("recovery_writer_changed");
      return acknowledged();
    };
    while (!ready()) await delay(15);
    const check = () => {
      if (!ready()) throw new Error("recovery_writer_changed");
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
            check();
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
