/**
 * REQ-0218 v1.4 开发交接差集 — `inquiry_base_access_class` 创建时快照、
 * 接入类别归属接线与管理端只读模型。
 */
import Database from "better-sqlite3";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let auditDbPath: string;
let previousAuditDb: string | undefined;
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;
let audit: typeof import("../proxy/audit.js");

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-inquiry-v043-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  audit = await import("../proxy/audit.js");
});

afterEach(async () => {
  try {
    audit.closeAuditDb();
  } catch {
    // ignore teardown failures
  }
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  vi.resetModules();
  await rm(projectRoot, { recursive: true, force: true });
});

type AccessClassRow = {
  inquiry_access_class: string | null;
  inquiry_base_access_class: string | null;
};

function readTurnClass(turnId: string): AccessClassRow {
  const db = new Database(auditDbPath, { readonly: true });
  try {
    return db
      .prepare(`SELECT inquiry_access_class, inquiry_base_access_class FROM conversation_turns WHERE turn_id = ?`)
      .get(turnId) as AccessClassRow;
  } finally {
    db.close();
  }
}

function logEntry(overrides: Record<string, unknown>) {
  return {
    ts: new Date().toISOString(),
    userId: "agent-v043",
    tool: "lucy_query",
    outcome: "ok" as const,
    durationMs: 1,
    requestId: `req-${Math.random().toString(36).slice(2)}`,
    ...overrides
  } as Parameters<typeof audit.writeLog>[0];
}

describe("REQ-0218 D15 / v1.4 — inquiry_base_access_class creation snapshot", () => {
  it("writes the base class once on active-begin turn creation; probe upgrades current class but never base", async () => {
    await audit.writeConversationTurn({
      turnId: "lucy_v043_base_1",
      sessionId: "mcp-session-v043",
      userId: "agent-v043",
      tokenHashPrefix: "tok-v043",
      questionSource: "reported_tool",
      capturePath: "begin",
      workloadClass: "integration"
    });
    expect(readTurnClass("lucy_v043_base_1")).toEqual({
      inquiry_access_class: null,
      inquiry_base_access_class: "integration"
    });

    await audit.writeLog(logEntry({
      requestId: "v043-base-normal",
      lucyTurnId: "lucy_v043_base_1",
      workloadClass: "interactive"
    }));
    expect(readTurnClass("lucy_v043_base_1")).toEqual({
      inquiry_access_class: "integration",
      inquiry_base_access_class: "integration"
    });

    await audit.writeLog(logEntry({
      requestId: "v043-base-probe",
      lucyTurnId: "lucy_v043_base_1",
      workloadClass: "interactive",
      evalMark: true,
      accessClassificationArgs: { connectionId: "probe-v043" }
    }));
    expect(readTurnClass("lucy_v043_base_1")).toEqual({
      inquiry_access_class: "probe",
      inquiry_base_access_class: "integration"
    });

    await audit.writeLog(logEntry({
      requestId: "v043-base-after",
      lucyTurnId: "lucy_v043_base_1",
      workloadClass: "interactive"
    }));
    expect(readTurnClass("lucy_v043_base_1")).toEqual({
      inquiry_access_class: "probe",
      inquiry_base_access_class: "integration"
    });
  });

  it("keeps legacy rows with NULL base and falls back to first call class without backfilling", async () => {
    // Ensure the audit schema (including conversation_turns) exists before seeding a legacy row.
    await audit.writeLog(logEntry({ requestId: "v043-legacy-schema-init" }));
    const db = new Database(auditDbPath);
    try {
      db.prepare(`
        INSERT INTO conversation_turns
          (turn_id, user_id, question_source, capture_path, created_at, inquiry_no)
        VALUES ('legacy_v043_row', 'legacy-user', 'reported_tool', 'begin', ?, 9001)
      `).run(new Date().toISOString());
    } finally {
      db.close();
    }

    await audit.writeLog(logEntry({
      requestId: "v043-legacy-call",
      userId: "legacy-user",
      lucyTurnId: "legacy_v043_row",
      workloadClass: "integration"
    }));

    expect(readTurnClass("legacy_v043_row")).toEqual({
      inquiry_access_class: "integration",
      inquiry_base_access_class: null
    });
  });

  it("registerInquiry merge and later identity class changes never overwrite the base snapshot", async () => {
    const first = await audit.registerInquiry({
      userId: "merge-user",
      tokenHashPrefix: "tok-merge",
      sessionId: "mcp-session-merge",
      intentSummary: "merge summary",
      capturePath: "param",
      tool: "lucy_query",
      text: "营业额\n  按区域",
      rpcRequestId: "merge-1",
      workloadClass: "integration"
    });
    expect(first.merged).toBe(false);
    expect(readTurnClass(first.inquiry.turnId)).toEqual({
      inquiry_access_class: null,
      inquiry_base_access_class: "integration"
    });

    const second = await audit.registerInquiry({
      userId: "merge-user",
      tokenHashPrefix: "tok-merge",
      sessionId: "mcp-session-merge",
      intentSummary: "merge summary",
      capturePath: "param",
      tool: "lucy_query",
      text: "营业额\n  按区域",
      rpcRequestId: "merge-2",
      workloadClass: "interactive"
    });
    expect(second.merged).toBe(true);
    expect(second.inquiry.turnId).toBe(first.inquiry.turnId);
    expect(readTurnClass(first.inquiry.turnId)).toEqual({
      inquiry_access_class: null,
      inquiry_base_access_class: "integration"
    });

    await audit.writeLog(logEntry({
      requestId: "v043-merge-call",
      userId: "merge-user",
      lucyTurnId: first.inquiry.turnId,
      workloadClass: "interactive"
    }));
    expect(readTurnClass(first.inquiry.turnId)).toEqual({
      inquiry_access_class: "integration",
      inquiry_base_access_class: "integration"
    });
  });

  it("attributeInquiryCall and writeRegisteredInquiryTurn propagate workloadClass into the creation snapshot", async () => {
    const attributed = await audit.attributeInquiryCall({
      userId: "attr-user",
      tokenHashPrefix: "tok-attr",
      sessionId: "mcp-session-attr",
      capture: { text: "另一个问询" },
      tool: "lucy_query",
      rpcRequestId: "attr-1",
      workloadClass: "integration"
    });
    expect(attributed.kind).toBe("registered");
    if (attributed.kind !== "registered") throw new Error("expected registered");
    expect(readTurnClass(attributed.inquiry.turnId)).toEqual({
      inquiry_access_class: null,
      inquiry_base_access_class: "integration"
    });

    await audit.writeRegisteredInquiryTurn({
      turnId: "lucy_rec_v043_registered",
      userId: "registered-user",
      tokenHashPrefix: "tok-reg",
      sessionId: "mcp-session-reg",
      intentSummary: "registered summary",
      capturePath: "begin",
      tool: "lucy_begin_question",
      captureText: "登记路径问询",
      rpcRequestId: "reg-1",
      workloadClass: "integration"
    });
    const rows = new Database(auditDbPath, { readonly: true });
    try {
      const row = rows
        .prepare(`SELECT inquiry_base_access_class FROM conversation_turns WHERE user_id = 'registered-user'`)
        .get() as { inquiry_base_access_class: string | null };
      expect(row.inquiry_base_access_class).toBe("integration");
    } finally {
      rows.close();
    }
  });
});

describe("REQ-0218 v1.4 — admin audit read model", () => {
  it("exposes capture metadata, follow-up keys and immutable base class in list and detail", async () => {
    await audit.writeConversationTurn({
      turnId: "lucy_v043_read_1",
      sessionId: "mcp-session-read",
      userId: "v043-read-user",
      tokenHashPrefix: "tok-read",
      questionSummary: "first",
      questionSource: "reported_tool",
      capturePath: "param",
      questionText: "第一个问题",
      questionOriginalLength: 5,
      questionTruncated: false,
      questionScrubHits: 0,
      compareKey: "key-first",
      workloadClass: "interactive"
    });
    await audit.writeConversationTurn({
      turnId: "lucy_v043_read_2",
      sessionId: "mcp-session-read",
      userId: "v043-read-user",
      tokenHashPrefix: "tok-read",
      questionSummary: "follow up",
      questionSource: "reported_tool",
      capturePath: "param",
      followUp: true,
      questionText: "营业额\n  按区域",
      questionOriginalLength: 9,
      questionTruncated: false,
      questionScrubHits: 0,
      compareKey: "key-second",
      workloadClass: "integration"
    });
    await audit.writeLog(logEntry({
      requestId: "v043-read-call",
      userId: "v043-read-user",
      lucyTurnId: "lucy_v043_read_2",
      workloadClass: "interactive",
      evalMark: true,
      accessClassificationArgs: { connectionId: "probe-read" }
    }));

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const listRes = await request(app.server)
        .get("/api/admin/audit/turns?user=v043-read-user&hours=168&source=reported")
        .expect(200);
      const listed = (listRes.body.data.entries as Array<Record<string, unknown>>)
        .find((entry) => entry.id === "lucy_v043_read_2");
      expect(listed).toMatchObject({
        id: "lucy_v043_read_2",
        source: "reported",
        capturePath: "param",
        questionOriginalLength: 9,
        questionTruncated: false,
        questionScrubHits: 0,
        prevInquiryId: "lucy_v043_read_1",
        relation: "follow_up",
        followUpOf: "lucy_v043_read_1",
        inquiryAccessClass: "probe",
        inquiryBaseAccessClass: "integration"
      });

      const detailRes = await request(app.server)
        .get("/api/admin/audit/turns/lucy_v043_read_2")
        .expect(200);
      expect(detailRes.body.data).toMatchObject({
        id: "lucy_v043_read_2",
        questionText: "营业额\n  按区域",
        capturePath: "param",
        questionOriginalLength: 9,
        questionTruncated: false,
        questionScrubHits: 0,
        questionTextSuppressed: null,
        compareKey: "key-second",
        prevInquiryId: "lucy_v043_read_1",
        relation: "follow_up",
        followUpOf: "lucy_v043_read_1",
        inquiryAccessClass: "probe",
        inquiryBaseAccessClass: "integration"
      });
    } finally {
      await app.close();
    }
  });
});
