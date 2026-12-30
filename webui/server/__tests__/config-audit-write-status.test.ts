/**
 * REQ-0296 T3 — config-audit writeStatus filter, errorReason, and CSV parity
 *
 * Covers SC-05 and SC-08:
 *  - GET /api/admin/config-audit default = committed
 *  - writeStatus=failed returns only failed records with errorReason
 *  - writeStatus=all returns all statuses
 *  - invalid writeStatus → 400 INVALID_WRITE_STATUS
 *  - /export.csv matches JSON filter + includes writeStatus and errorReason columns
 *  - SC-08: no existing params break
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-config-audit-ws-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  const auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

/** Seed rows with different write_status values. */
async function seedConfigAudit() {
  const { getAuditDb } = await import("../admin/audit");
  const db = await getAuditDb();
  const insert = db.prepare(`
    INSERT INTO config_change_log
      (ts, actor, actor_type, file_path, change_type, asset_kind, write_status, error_reason)
    VALUES (@ts, 'admin', 'ui_admin', 'webui/config/access.yaml', 'role_patch', 'governance', @ws, @er)
  `);
  insert.run({ ts: new Date(Date.now() - 5000).toISOString(), ws: "committed", er: null });
  insert.run({ ts: new Date(Date.now() - 4000).toISOString(), ws: "failed", er: "compile error: unexpected token near 'password=hunter2'" });
  insert.run({ ts: new Date(Date.now() - 3000).toISOString(), ws: "pending", er: null });
  insert.run({ ts: new Date(Date.now() - 2000).toISOString(), ws: "rolled_back", er: "revert: prior state restored" });
  insert.run({ ts: new Date(Date.now() - 1000).toISOString(), ws: "committed", er: null });
}

describe("SC-05: writeStatus filtering", () => {
  it("default (no writeStatus) returns only committed records", async () => {
    await seedConfigAudit();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server).get("/api/admin/config-audit").expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.writeStatus).toBe("committed");
      const statuses = res.body.data.entries.map((e: { writeStatus: string }) => e.writeStatus);
      expect(statuses.every((s: string) => s === "committed")).toBe(true);
      expect(res.body.data.total).toBe(2);
    } finally {
      await app.close();
    }
  });

  it("writeStatus=failed returns only failed records with errorReason", async () => {
    await seedConfigAudit();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/config-audit?writeStatus=failed")
        .expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.writeStatus).toBe("failed");
      expect(res.body.data.total).toBe(1);
      const entry = res.body.data.entries[0];
      expect(entry.writeStatus).toBe("failed");
      // errorReason must be present and credentials must be redacted
      expect(entry.errorReason).toBeDefined();
      expect(entry.errorReason).not.toContain("hunter2");
      // The non-credential part of the error reason should still be visible
      expect(entry.errorReason).toContain("compile error");
    } finally {
      await app.close();
    }
  });

  it("writeStatus=all returns all statuses", async () => {
    await seedConfigAudit();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/config-audit?writeStatus=all")
        .expect(200);
      expect(res.body.data.total).toBe(5);
      const statuses = new Set(res.body.data.entries.map((e: { writeStatus: string }) => e.writeStatus));
      expect(statuses.has("committed")).toBe(true);
      expect(statuses.has("failed")).toBe(true);
      expect(statuses.has("pending")).toBe(true);
      expect(statuses.has("rolled_back")).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("writeStatus=pending returns only pending records", async () => {
    await seedConfigAudit();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/config-audit?writeStatus=pending")
        .expect(200);
      expect(res.body.data.total).toBe(1);
      expect(res.body.data.entries[0].writeStatus).toBe("pending");
    } finally {
      await app.close();
    }
  });

  it("writeStatus=rolled_back returns only rolled_back records", async () => {
    await seedConfigAudit();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/config-audit?writeStatus=rolled_back")
        .expect(200);
      expect(res.body.data.total).toBe(1);
      expect(res.body.data.entries[0].writeStatus).toBe("rolled_back");
    } finally {
      await app.close();
    }
  });

  it("invalid writeStatus → 400 INVALID_WRITE_STATUS with allowed values", async () => {
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/config-audit?writeStatus=invalid_status")
        .expect(400);
      expect(res.body.ok).toBe(false);
      expect(res.body.error.code).toBe("INVALID_WRITE_STATUS");
      expect(Array.isArray(res.body.error.detail.allowedValues)).toBe(true);
      expect(res.body.error.detail.allowedValues).toContain("committed");
      expect(res.body.error.detail.allowedValues).toContain("failed");
      expect(res.body.error.detail.allowedValues).toContain("all");
    } finally {
      await app.close();
    }
  });
});

describe("SC-05: CSV export writeStatus and errorReason consistency", () => {
  it("CSV default has 写入状态 and 失败原因 headers and matches committed filter", async () => {
    await seedConfigAudit();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const csvRes = await request(app.server)
        .get("/api/admin/config-audit/export.csv")
        .expect(200);
      const csvBody = csvRes.text.replace(/^\uFEFF/, "");
      const [headerLine, ...dataLines] = csvBody.split("\n");
      expect(headerLine).toContain("写入状态");
      expect(headerLine).toContain("失败原因");
      // All data rows should be committed (default)
      const dataRows = dataLines.filter((l) => l.trim());
      expect(dataRows.length).toBe(2);
      for (const row of dataRows) {
        expect(row).toContain("committed");
      }
    } finally {
      await app.close();
    }
  });

  it("CSV writeStatus=failed includes failed row with redacted errorReason", async () => {
    await seedConfigAudit();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const csvRes = await request(app.server)
        .get("/api/admin/config-audit/export.csv?writeStatus=failed")
        .expect(200);
      const csvBody = csvRes.text.replace(/^\uFEFF/, "");
      expect(csvBody).toContain("failed");
      expect(csvBody).not.toContain("hunter2");
    } finally {
      await app.close();
    }
  });

  it("CSV row count and errorReason match JSON for committed / failed / all", async () => {
    await seedConfigAudit();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      for (const ws of ["committed", "failed", "all"]) {
        const json = await request(app.server).get(`/api/admin/config-audit?writeStatus=${ws}&limit=100`).expect(200);
        const csv = await request(app.server).get(`/api/admin/config-audit/export.csv?writeStatus=${ws}`).expect(200);
        const rows = csv.text.replace(/^\uFEFF/, "").split("\n").slice(1).filter((l) => l.trim());
        expect(rows.length, ws).toBe(json.body.data.total);
        for (const entry of json.body.data.entries as Array<{ errorReason?: string | null }>) {
          if (entry.errorReason) expect(csv.text, ws).toContain(entry.errorReason);
        }
      }
    } finally {
      await app.close();
    }
  });

  it("CSV invalid writeStatus → 400", async () => {
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/config-audit/export.csv?writeStatus=bogus")
        .expect(400);
      expect(res.body.ok).toBe(false);
      expect(res.body.error.code).toBe("INVALID_WRITE_STATUS");
    } finally {
      await app.close();
    }
  });
});

describe("SC-08: backward-compat — existing config-audit usage unchanged", () => {
  it("existing targetId filter still works with no writeStatus param", async () => {
    await seedConfigAudit();
    // Also seed a row with a different targetId so we can filter
    const { getAuditDb } = await import("../admin/audit");
    const db = await getAuditDb();
    db.prepare(`
      INSERT INTO config_change_log
        (ts, actor, actor_type, file_path, change_type, asset_kind, target_id, write_status)
      VALUES (?, 'admin', 'ui_admin', 'access.yaml', 'agent_patch', 'governance', 'specific-agent', 'committed')
    `).run(new Date(Date.now() - 500).toISOString());

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/config-audit?targetId=specific-agent")
        .expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.total).toBe(1);
      expect(res.body.data.entries[0].targetId).toBe("specific-agent");
      expect(res.body.data.entries[0].writeStatus).toBe("committed");
    } finally {
      await app.close();
    }
  });

  it("queryConfigAuditSummary exported helper counts by write_status", async () => {
    await seedConfigAudit();
    const { getAuditDb, queryConfigAuditSummary } = await import("../admin/audit");
    const db = await getAuditDb();
    const summary = queryConfigAuditSummary(db, { writeStatus: "all" });
    const committed = summary.find((r) => r.write_status === "committed");
    const failed = summary.find((r) => r.write_status === "failed");
    expect(committed?.cnt).toBe(2);
    expect(failed?.cnt).toBe(1);
  });

  it("parseConfigAuditWriteStatus returns null for invalid values", async () => {
    const { parseConfigAuditWriteStatus } = await import("../admin/audit");
    expect(parseConfigAuditWriteStatus(undefined)).toBe("committed");
    expect(parseConfigAuditWriteStatus("committed")).toBe("committed");
    expect(parseConfigAuditWriteStatus("all")).toBe("all");
    expect(parseConfigAuditWriteStatus("unknown_bad")).toBeNull();
  });
});

it("keeps the event loop responsive and binds each queued audit receipt to its own intent", async () => {
  const { getAuditDb, recordConfigChange, updateConfigChangeStatus } = await import("../admin/audit");
  const db = await getAuditDb();
  const writer = new Database(db.name, { fileMustExist: true });
  const original = db.pragma("busy_timeout", { simple: true });
  db.pragma("busy_timeout = 200");
  const intent = { changeType: "role_patch", filePath: "access.yaml", writeStatus: "pending" as const };
  const first = { ...intent, idempotencyKey: "busy-first" };
  const second = { ...intent, idempotencyKey: "busy-second" };
  const release = () => { if (writer.inTransaction) writer.exec("ROLLBACK"); };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A blocking busy handler prevents even the independent lock-release timer from running.
    writer.exec("BEGIN IMMEDIATE");
    timer = setTimeout(release, 40);
    const [id, other, repeated] = await Promise.all([
      recordConfigChange(first), recordConfigChange(second), recordConfigChange(first)
    ]);
    expect(id).toBeTypeOf("number");
    expect(other).not.toEqual(id);
    expect(repeated).toEqual(id);
    writer.exec("BEGIN IMMEDIATE");
    timer = setTimeout(release, 40);
    await updateConfigChangeStatus({ id: repeated!, writeStatus: "committed", diff: "x".repeat(70_000) });
    expect(writer.prepare("SELECT idempotency_key, write_status FROM config_change_log ORDER BY id").all()).toEqual([
      { idempotency_key: "busy-first", write_status: "committed" },
      { idempotency_key: "busy-second", write_status: "pending" }
    ]);
    expect(db.pragma("busy_timeout", { simple: true })).toBe(200);
  } finally {
    clearTimeout(timer);
    release();
    writer.close();
    db.pragma(`busy_timeout = ${original}`);
  }
});

it("reports a missing intent when a competing writer removes it before the terminal write", async () => {
  const { getAuditDb, recordConfigChange, updateConfigChangeStatus } = await import("../admin/audit");
  const db = await getAuditDb();
  const id = await recordConfigChange({ filePath: "access.yaml", changeType: "role_patch", writeStatus: "pending" });
  expect(id).toBeTypeOf("number");
  const writer = new Database(db.name, { fileMustExist: true });
  try {
    writer.prepare("DELETE FROM config_change_log WHERE id = ?").run(id);
    await expect(updateConfigChangeStatus({ id: id!, writeStatus: "committed" })).rejects.toThrow("config_audit_intent_missing");
  } finally {
    writer.close();
  }
});
