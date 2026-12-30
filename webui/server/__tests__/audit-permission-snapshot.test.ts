import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeAuditDb, getAuditDatabase, writeLog, type AccessLogEntry } from "../proxy/audit.js";
import * as writer from "../proxy/audit-rebuild-write.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "lucy-snapshot-"));
  vi.stubEnv("LUCY_AUDIT_DB", path.join(root, "audit.sqlite"));
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_DAILY_WRITER_DIR", undefined);
  vi.stubEnv("LUCY_DAILY_GATEWAY_PEER", undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await writer.closeRebuildWriteWorker();
  closeAuditDb();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function entry(hash: string, serialize = vi.fn(() => ({ sources: ["orders"] }))): AccessLogEntry {
  return {
    ts: new Date().toISOString(), userId: "test", tool: "lucy_query", outcome: "ok",
    durationMs: 1, requestId: "req", ledgerSeq: 1,
    permissionSnapshot: { hash, rolesJson: ["reader"], resolvedJson: { toJSON: serialize } }
  };
}

describe("REQ-0310 permission snapshot on the MCP audit path", () => {
  it("skips serialization and the snapshot write only while the current database contains that hash", async () => {
    const db = await getAuditDatabase();
    const serialize = vi.fn(() => ({ sources: ["orders"] }));
    const repeated = entry("same", serialize);
    await writeLog(repeated);
    db.exec(`CREATE TRIGGER reject_repeat BEFORE INSERT ON permission_snapshots
      WHEN EXISTS (SELECT 1 FROM permission_snapshots WHERE hash = NEW.hash)
      BEGIN SELECT RAISE(ABORT, 'redundant snapshot write'); END`);
    await writeLog(repeated);
    expect(serialize).toHaveBeenCalledOnce();
    await writeLog(entry("changed"));
    expect(db.prepare("SELECT count(*) FROM permission_snapshots").pluck().get()).toBe(2);
    db.exec("DELETE FROM permission_snapshots WHERE hash='same'");
    await writeLog(repeated);
    expect(db.prepare(`SELECT count(*) FROM access_log a JOIN permission_snapshots p
      ON p.hash = a.permission_snapshot_hash`).pluck().get()).toBe(4);
  });

  it("leaves the main loop free to release a competing WAL writer and awaits a committed row", async () => {
    const repeated = entry("held");
    await writeLog(repeated);
    const observer = new Database(path.join(root, "audit.sqlite"));
    observer.exec("BEGIN IMMEDIATE");
    let released = false;
    const timer = setTimeout(() => {
      observer.exec("ROLLBACK");
      released = true;
    }, 100);
    try {
      const id = await writeLog(repeated);
      expect(released).toBe(true);
      expect(observer.prepare("SELECT permission_snapshot_hash FROM access_log WHERE id = ?").pluck().get(id))
        .toBe("held");
    } finally {
      clearTimeout(timer);
      if (observer.inTransaction) observer.exec("ROLLBACK");
      observer.close();
    }
  });

  it("restores a snapshot removed after lookup without projecting twice", async () => {
    const db = await getAuditDatabase();
    const repeated = entry("retained");
    await writeLog(repeated);
    db.exec("DELETE FROM access_log");
    const submit = writer.runAuditProjectionOffThread;
    const spy = vi.spyOn(writer, "runAuditProjectionOffThread").mockImplementationOnce((...args) => {
      db.exec("DELETE FROM permission_snapshots");
      return submit(...args);
    });
    const id = await writeLog(repeated);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(db.prepare("SELECT id FROM access_log").pluck().all()).toEqual([id]);
    expect(db.prepare("SELECT hash FROM permission_snapshots").pluck().get()).toBe("retained");
  });

  it("stops after one refill if the snapshot disappears twice", async () => {
    const db = await getAuditDatabase();
    const repeated = entry("twice");
    await writeLog(repeated);
    db.exec("DELETE FROM access_log");
    const submit = writer.runAuditProjectionOffThread;
    const spy = vi.spyOn(writer, "runAuditProjectionOffThread").mockImplementation((...args) => {
      db.exec("DELETE FROM permission_snapshots");
      return submit(...args);
    });
    await expect(writeLog(repeated)).rejects.toBeInstanceOf(writer.AuditSnapshotMissing);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(db.prepare("SELECT count(*) FROM access_log").pluck().get()).toBe(0);
  });

  it("does not refill into a replacement database after losing ownership", async () => {
    const repeated = entry("closed");
    await writeLog(repeated);
    const spy = vi.spyOn(writer, "runAuditProjectionOffThread").mockImplementationOnce(async () => {
      await writer.closeRebuildWriteWorker();
      closeAuditDb();
      vi.stubEnv("LUCY_AUDIT_DB", path.join(root, "other.sqlite"));
      await getAuditDatabase();
      throw new writer.AuditSnapshotMissing();
    });
    await expect(writeLog(repeated)).rejects.toThrow("changed before refill");
    expect(spy).toHaveBeenCalledOnce();
    expect((await getAuditDatabase()).prepare("SELECT count(*) FROM permission_snapshots").pluck().get()).toBe(0);
  });

  it("never replays an ambiguous commit", async () => {
    const repeated = entry("different");
    await writeLog(repeated);
    const error = new writer.AuditProjectionOutcomeUnknown(null, new Error("lost writer"));
    const spy = vi.spyOn(writer, "runAuditProjectionOffThread").mockRejectedValueOnce(error);
    await expect(writeLog(repeated)).rejects.toBe(error);
    expect(spy).toHaveBeenCalledOnce();
  });
});
