import Database from "better-sqlite3";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-proxy-audit-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
});

afterEach(async () => {
  await (await import("../proxy/audit.js")).closeAuditDb();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("proxy audit log", () => {
  it("migrates legacy access_log tables before adding new indexes", async () => {
    const legacyDb = new Database(auditDbPath);
    try {
      legacyDb.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL,
          user_id TEXT NOT NULL,
          client TEXT,
          tool TEXT NOT NULL,
          tables TEXT,
          args_summary TEXT,
          outcome TEXT NOT NULL,
          error_detail TEXT,
          duration_ms INTEGER NOT NULL,
          request_id TEXT NOT NULL
        );
        CREATE TABLE conversation_turns (
          turn_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash_prefix TEXT,
          platform TEXT,
          client TEXT,
          question_hash TEXT,
          question_preview TEXT,
          question_summary TEXT,
          question_source TEXT NOT NULL,
          redaction_version TEXT,
          created_at TEXT NOT NULL
        );
      `);
    } finally {
      legacyDb.close();
    }

    const { writeConversationTurn, writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date().toISOString(),
      userId: "legacy-test",
      tokenLabel: "legacy-token",
      tokenHashPrefix: "sha256:legacy",
      lucySessionId: "session-legacy",
      turnAttributionMode: "unassigned",
      turnAttributionConfidence: "none",
      turnAttributionReason: "turn_attribution_rejected",
      tool: "sl_query",
      outcome: "ok",
      durationMs: 1,
      responseBytes: 12,
      requestId: "legacy-migration"
    });
    await writeConversationTurn({
      turnId: "legacy-turn-migration",
      sessionId: "legacy-session-migration",
      userId: "legacy-test",
      questionSource: "reported_tool"
    });

    const migratedDb = new Database(auditDbPath, { readonly: true });
    try {
      const columns = migratedDb.prepare("PRAGMA table_info(access_log)").all() as Array<{ name: string }>;
      expect(columns.map((column) => column.name)).toContain("lucy_session_id");
      expect(columns.map((column) => column.name)).toContain("response_bytes");
      expect(columns.map((column) => column.name)).toContain("trace_id");
      expect(columns.map((column) => column.name)).toEqual(expect.arrayContaining([
        "turn_attribution_mode",
        "turn_attribution_confidence",
        "turn_attribution_reason",
        "skill_uri",
        "skill_version",
        "skill_file_version",
        "skill_action",
        "skill_roles_allowed",
        "matched_role_id",
        "args_exec",
        "attempts"
      ]));
      const turnColumns = migratedDb.prepare("PRAGMA table_info(conversation_turns)").all() as Array<{ name: string }>;
      expect(turnColumns.map((column) => column.name)).toContain("session_id");
      const row = migratedDb.prepare(`
        SELECT lucy_session_id, response_bytes, trace_id,
               turn_attribution_mode, turn_attribution_confidence, turn_attribution_reason
        FROM access_log WHERE request_id = ?
      `).get("legacy-migration") as {
        lucy_session_id: string;
        response_bytes: number;
        trace_id: string | null;
        turn_attribution_mode: string;
        turn_attribution_confidence: string;
        turn_attribution_reason: string;
      };
      expect(row.lucy_session_id).toBe("session-legacy");
      expect(row.response_bytes).toBe(12);
      expect(row.trace_id).toBeNull();
      expect(row.turn_attribution_mode).toBe("unassigned");
      expect(row.turn_attribution_confidence).toBe("none");
      expect(row.turn_attribution_reason).toBe("turn_attribution_rejected");
      const turn = migratedDb.prepare("SELECT session_id FROM conversation_turns WHERE turn_id = ?").get("legacy-turn-migration") as { session_id: string };
      expect(turn.session_id).toBe("legacy-session-migration");
    } finally {
      migratedDb.close();
    }
  });

  it("creates the REQ-0218 inquiry capture schema on a fresh audit db and is idempotent", async () => {
    const captureColumns = [
      "capture_path",
      "question_text",
      "question_truncated",
      "question_original_length",
      "question_scrub_hits",
      "question_text_suppressed",
      "compare_key",
      "prev_inquiry_id",
      "prev_inquiry_no",
      "relation",
      "follow_up_of",
      "inquiry_access_class"
    ];
    const registrationColumns = ["session_key", "request_id", "request_signature", "result_inquiry_id", "created_at"];
    const { writeLog, writeConversationTurn, closeAuditDb, openProxyAuditDb } = await import("../proxy/audit");

    await openProxyAuditDb();
    await writeLog({
      ts: new Date().toISOString(),
      userId: "req0218-fresh",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 1,
      requestId: "req0218-fresh-call"
    });
    await writeConversationTurn({
      turnId: "lucy_rec_schema_fresh",
      userId: "req0218-fresh",
      questionSource: "reported"
    });

    const inspect = () => {
      const database = new Database(auditDbPath, { readonly: true });
      try {
        const turnColumns = database.prepare("PRAGMA table_info(conversation_turns)").all() as Array<{ name: string }>;
        expect(turnColumns.map((column) => column.name)).toEqual(expect.arrayContaining(captureColumns));

        const callColumns = database.prepare("PRAGMA table_info(access_log)").all() as Array<{ name: string }>;
        expect(callColumns.map((column) => column.name)).toContain("call_access_class");

        const registrationTable = database
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inquiry_registration_requests'")
          .all();
        expect(registrationTable).toHaveLength(1);
        const registrationTableColumns = database.prepare("PRAGMA table_info(inquiry_registration_requests)").all() as Array<{ name: string }>;
        expect(registrationTableColumns.map((column) => column.name)).toEqual(registrationColumns);
        const registrationIndexes = database
          .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'inquiry_registration_requests'")
          .all() as Array<{ name: string }>;
        expect(registrationIndexes.map((index) => index.name)).toContain("idx_irr_created_at");
        expect(registrationIndexes.map((index) => index.name)).toContain("idx_irr_result_inquiry");

        const freshTurn = database.prepare(`
          SELECT capture_path, question_text, inquiry_access_class
          FROM conversation_turns WHERE turn_id = ?
        `).get("lucy_rec_schema_fresh");
        expect(freshTurn).toEqual({ capture_path: null, question_text: null, inquiry_access_class: null });

        const freshCall = database.prepare("SELECT call_access_class FROM access_log WHERE request_id = ?").get("req0218-fresh-call");
        // REQ-0218 D15 — new writes are classified; only legacy rows stay NULL.
        expect(freshCall).toEqual({ call_access_class: "interactive" });
      } finally {
        database.close();
      }
    };

    inspect();
    await closeAuditDb();
    vi.resetModules();

    const reopened = await import("../proxy/audit");
    await reopened.openProxyAuditDb();
    inspect();
  });

  it("upgrades a legacy audit db by only adding REQ-0218 columns and the registration table", async () => {
    const legacyDb = new Database(auditDbPath);
    try {
      legacyDb.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL,
          user_id TEXT NOT NULL,
          client TEXT,
          tool TEXT NOT NULL,
          outcome TEXT NOT NULL,
          error_detail TEXT,
          duration_ms INTEGER NOT NULL,
          request_id TEXT NOT NULL
        );
        CREATE TABLE conversation_turns (
          turn_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash_prefix TEXT,
          platform TEXT,
          client TEXT,
          question_hash TEXT,
          question_preview TEXT,
          question_summary TEXT,
          question_source TEXT NOT NULL,
          redaction_version TEXT,
          created_at TEXT NOT NULL
        );
        INSERT INTO conversation_turns (turn_id, user_id, question_source, created_at)
        VALUES ('legacy-turn-req0218', 'legacy-req0218', 'reported', '2026-01-01T00:00:00.000Z');
      `);
    } finally {
      legacyDb.close();
    }

    const { writeLog, writeConversationTurn, closeAuditDb, openProxyAuditDb } = await import("../proxy/audit");
    await openProxyAuditDb();
    await writeLog({
      ts: new Date().toISOString(),
      userId: "legacy-req0218",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 1,
      requestId: "legacy-req0218-call"
    });
    await writeConversationTurn({
      turnId: "lucy_rec_schema_legacy",
      userId: "legacy-req0218",
      questionSource: "reported"
    });

    const assertLegacyUpgrade = () => {
      const database = new Database(auditDbPath, { readonly: true });
      try {
        const turnColumns = database.prepare("PRAGMA table_info(conversation_turns)").all() as Array<{ name: string }>;
        expect(turnColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
          "capture_path",
          "question_text",
          "question_truncated",
          "question_original_length",
          "question_scrub_hits",
          "question_text_suppressed",
          "compare_key",
          "prev_inquiry_id",
          "prev_inquiry_no",
          "relation",
          "follow_up_of",
          "inquiry_access_class"
        ]));
        const callColumns = database.prepare("PRAGMA table_info(access_log)").all() as Array<{ name: string }>;
        expect(callColumns.map((column) => column.name)).toContain("call_access_class");
        expect(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inquiry_registration_requests'").all()).toHaveLength(1);

        const legacyRow = database.prepare(`
          SELECT capture_path, question_text, inquiry_access_class
          FROM conversation_turns WHERE turn_id = 'legacy-turn-req0218'
        `).get();
        expect(legacyRow).toEqual({ capture_path: null, question_text: null, inquiry_access_class: null });
        const rowCount = database.prepare("SELECT COUNT(*) AS n FROM conversation_turns").get() as { n: number };
        expect(rowCount.n).toBe(2);
        const newRow = database.prepare("SELECT question_source FROM conversation_turns WHERE turn_id = 'lucy_rec_schema_legacy'").get();
        expect(newRow).toEqual({ question_source: "reported" });
      } finally {
        database.close();
      }
    };

    assertLegacyUpgrade();
    await closeAuditDb();
    vi.resetModules();
    const reopened = await import("../proxy/audit");
    await reopened.openProxyAuditDb();
    assertLegacyUpgrade();
  });

  it("persists Skill authorization evidence", async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date().toISOString(),
      userId: "skill-audit-test",
      tool: "resources/read",
      outcome: "ok",
      durationMs: 2,
      requestId: "skill-audit-1",
      skillUri: "lucy-skill://finance/dupont",
      skillVersion: "1.2.0",
      skillFileVersion: "abc123",
      skillAction: "read",
      skillRolesAllowed: ["finance_reader"],
      matchedRoleId: "finance_reader",
      decisionReason: "allowed"
    });

    const database = new Database(auditDbPath, { readonly: true });
    try {
      const row = database.prepare(`
        SELECT skill_uri, skill_version, skill_file_version, skill_action,
               skill_roles_allowed, matched_role_id, decision_reason
        FROM access_log WHERE request_id = ?
      `).get("skill-audit-1") as Record<string, string>;
      expect(row).toMatchObject({
        skill_uri: "lucy-skill://finance/dupont",
        skill_version: "1.2.0",
        skill_file_version: "abc123",
        skill_action: "read",
        matched_role_id: "finance_reader",
        decision_reason: "allowed"
      });
      expect(JSON.parse(row.skill_roles_allowed)).toEqual(["finance_reader"]);
    } finally {
      database.close();
    }
  });

  it("REQ-0219 A3c: external text in errorDetail gets replaced by gatekeeper", async () => {
    // After REQ-0219 A3c, unknown/external errorDetail is replaced by sanitizeAuditDiagnosticText
    // before truncateErrorDetail runs. The test reflects the new behavior.
    const { writeLog } = await import("../proxy/audit");
    const longDetail = "x".repeat(800); // No registered Lucy prefix → gatekeeper replaces it

    await writeLog({
      ts: new Date().toISOString(),
      userId: "audit-test",
      tokenLabel: "hermes-laptop",
      tokenHashPrefix: "sha256:abc123def",
      tool: "sl_query",
      outcome: "denied",
      errorDetail: longDetail,
      durationMs: 1,
      requestId: "audit-long-error"
    });

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare("SELECT error_detail, error_detail_replaced, token_label, token_hash_prefix FROM access_log WHERE request_id = ?").get("audit-long-error") as { error_detail: string; error_detail_replaced: number | null; token_label: string; token_hash_prefix: string };
      // Gatekeeper replaces with [external_text bytes=N sha256=H]
      expect(row.error_detail).toMatch(/^\[external_text bytes=800 sha256=[0-9a-f]{64}\]$/);
      expect(row.error_detail_replaced).toBe(1);
      expect(row.token_label).toBe("hermes-laptop");
      expect(row.token_hash_prefix).toBe("sha256:abc123def");
      // Also test that a valid Lucy code longer than 500 chars still gets truncated
      // (this exercises the truncateErrorDetail path after gatekeeper passes it)
    } finally {
      db.close();
    }
  });

  it("replaces over-long diagnostic text even when every token is a registered code", async () => {
    // 闭集语法限制总长 ≤512 与词数 ≤12：超限整体替换，不再走截断路径。
    const { writeLog } = await import("../proxy/audit");
    const longDetail = "policy_scope_unverified;" + "allowed;".repeat(80);
    await writeLog({
      ts: new Date().toISOString(),
      userId: "audit-test",
      tool: "sl_query",
      outcome: "denied",
      errorDetail: longDetail,
      durationMs: 1,
      requestId: "audit-long-valid-error"
    });
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db
        .prepare("SELECT error_detail, error_detail_replaced FROM access_log WHERE request_id = ?")
        .get("audit-long-valid-error") as { error_detail: string; error_detail_replaced: number };
      expect(row.error_detail).toMatch(/^\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]$/);
      expect(row.error_detail_replaced).toBe(1);
    } finally {
      db.close();
    }
  });

  it("REQ-0219 A3d: error_detail 与 decision_reason 逐字相同才豁免；不同则外部文本仍被替换", async () => {
    const { writeLog } = await import("../proxy/audit");
    const external = "driver exploded: SENTINEL_EXEMPT_abc123";
    const base = { ts: new Date().toISOString(), userId: "u", tool: "lucy_query", outcome: "denied", durationMs: 1 } as const;
    await writeLog({ ...base, requestId: "exempt-same", decisionReason: external, errorDetail: external } as Parameters<typeof writeLog>[0]);
    await writeLog({ ...base, requestId: "exempt-diff", decisionReason: "agent_disabled", errorDetail: external } as Parameters<typeof writeLog>[0]);
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const same = db.prepare("SELECT error_detail, error_detail_replaced FROM access_log WHERE request_id = ?").get("exempt-same") as { error_detail: string; error_detail_replaced: number };
      const diff = db.prepare("SELECT error_detail, error_detail_replaced FROM access_log WHERE request_id = ?").get("exempt-diff") as { error_detail: string; error_detail_replaced: number };
      expect(same.error_detail).toBe(external);
      expect(same.error_detail_replaced ?? 0).toBe(0);
      expect(diff.error_detail).toMatch(/^\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]$/);
      expect(diff.error_detail_replaced).toBe(1);
    } finally {
      db.close();
    }
  });

  it("persists traceId separately from requestId", async () => {
    const { writeLog } = await import("../proxy/audit");

    await writeLog({
      ts: new Date().toISOString(),
      userId: "trace-link-test",
      tool: "sl_query",
      outcome: "ok",
      durationMs: 1,
      requestId: "json-rpc-1",
      traceId: "trace_platform_unique_1"
    });

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare("SELECT request_id, trace_id FROM access_log WHERE request_id = ?").get("json-rpc-1") as { request_id: string; trace_id: string };
      expect(row.request_id).toBe("json-rpc-1");
      expect(row.trace_id).toBe("trace_platform_unique_1");
    } finally {
      db.close();
    }
  });

  it("persists client_ip, user_agent, client_version, and device_name", async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date().toISOString(),
      userId: "device-ctx",
      tool: "sl_query",
      outcome: "ok",
      durationMs: 2,
      requestId: "device-ctx-1",
      client: "cursor",
      clientVersion: "1.2.3",
      clientIp: "203.0.113.10",
      userAgent: "Cursor/1.2.3",
      deviceName: "xingchen-mbp"
    });

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const columns = db.prepare("PRAGMA table_info(access_log)").all() as Array<{ name: string }>;
      const names = columns.map((c) => c.name);
      expect(names).toEqual(expect.arrayContaining(["client_ip", "user_agent", "client_version", "device_name"]));
      const row = db
        .prepare(
          "SELECT client, client_version, client_ip, user_agent, device_name FROM access_log WHERE request_id = ?"
        )
        .get("device-ctx-1") as {
        client: string;
        client_version: string;
        client_ip: string;
        user_agent: string;
        device_name: string;
      };
      expect(row.client).toBe("cursor");
      expect(row.client_version).toBe("1.2.3");
      expect(row.client_ip).toBe("203.0.113.10");
      expect(row.user_agent).toBe("Cursor/1.2.3");
      expect(row.device_name).toBe("xingchen-mbp");
    } finally {
      db.close();
    }
  });

  it("writes auth_failure_log rows", async () => {
    const { writeAuthFailureLog } = await import("../proxy/audit");
    await writeAuthFailureLog({
      ts: new Date().toISOString(),
      reason: "token_expired",
      clientIp: "198.51.100.7",
      userAgent: "Hermes/0.1",
      tokenHashPrefix: "sha256:deadbeef",
      userId: "zhangsan",
      tokenLabel: "old-laptop"
    });

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db
        .prepare("SELECT reason, client_ip, user_id, token_label FROM auth_failure_log ORDER BY id DESC LIMIT 1")
        .get() as { reason: string; client_ip: string; user_id: string; token_label: string };
      expect(row.reason).toBe("token_expired");
      expect(row.client_ip).toBe("198.51.100.7");
      expect(row.user_id).toBe("zhangsan");
      expect(row.token_label).toBe("old-laptop");
    } finally {
      db.close();
    }
  });

  it("writeLog returns the inserted row id, usable as a foreign key for writeAccessLogSources", async () => {
    const { writeLog, writeAccessLogSources } = await import("../proxy/audit");

    const accessLogId = await writeLog({
      ts: new Date().toISOString(),
      userId: "sources-test",
      tool: "sl_read_source",
      outcome: "ok",
      durationMs: 1,
      requestId: "sources-fk-test"
    });
    expect(Number.isInteger(accessLogId)).toBe(true);
    expect(accessLogId).toBeGreaterThan(0);

    await writeAccessLogSources(accessLogId, new Date().toISOString(), "sources-test", "sl_read_source", [{
      connectionId: "mysql-aliyun",
      schemaName: "dataforai",
      sourceName: "superstore_orders",
      physicalTable: "dataforai.superstore_orders",
      extractionMethod: "args_source_name",
      confidence: "high"
    }]);

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const rows = db.prepare("SELECT * FROM access_log_sources WHERE access_log_id = ?").all(accessLogId) as Array<Record<string, unknown>>;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        access_log_id: accessLogId,
        user_id: "sources-test",
        tool: "sl_read_source",
        connection_id: "mysql-aliyun",
        schema_name: "dataforai",
        source_name: "superstore_orders",
        physical_table: "dataforai.superstore_orders",
        extraction_method: "args_source_name",
        confidence: "high"
      });
    } finally {
      db.close();
    }
  });

  it("creates the access_log_sources table and indexes idempotently", async () => {
    const { writeLog } = await import("../proxy/audit");
    // getDb() runs its CREATE TABLE IF NOT EXISTS migration on every call; writing twice
    // exercises that path without error.
    await writeLog({ ts: new Date().toISOString(), userId: "idempotent-1", tool: "sl_query", outcome: "ok", durationMs: 1, requestId: "idempotent-1" });
    await writeLog({ ts: new Date().toISOString(), userId: "idempotent-2", tool: "sl_query", outcome: "ok", durationMs: 1, requestId: "idempotent-2" });

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'access_log_sources'").all();
      expect(tables).toHaveLength(1);
      const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'access_log_sources'").all() as Array<{ name: string }>;
      expect(indexes.map((idx) => idx.name)).toEqual(expect.arrayContaining(["idx_als_log", "idx_als_user_ts", "idx_als_source", "idx_als_table"]));
    } finally {
      db.close();
    }
  });

  it("writeConversationTurn writes a row, and purgeExpiredConversationTurns only clears expired sensitive fields", async () => {
    const { writeConversationTurn, purgeExpiredConversationTurns } = await import("../proxy/audit");

    await writeConversationTurn({
      turnId: "lucy_fresh_1",
      userId: "workhorse",
      tokenHashPrefix: "sha256:abc",
      questionHash: "hash-fresh",
      questionPreview: "fresh preview",
      questionSummary: "fresh summary",
      questionSource: "reported_tool"
    });

    // Backdate a second row directly (writeConversationTurn always stamps "now").
    const oldDb = new Database(auditDbPath);
    try {
      const oldCreatedAt = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
      oldDb.prepare(`
        INSERT INTO conversation_turns (turn_id, user_id, question_hash, question_preview, question_summary, question_source, created_at)
        VALUES ('lucy_old_1', 'workhorse', 'hash-old', 'old preview', 'old summary', 'reported_tool', ?)
      `).run(oldCreatedAt);
    } finally {
      oldDb.close();
    }

    const dryRun = await purgeExpiredConversationTurns({ retentionDays: 30, dryRun: true });
    expect(dryRun).toEqual({ scanned: 1, purged: 0 });

    const afterDryRun = new Database(auditDbPath, { readonly: true });
    try {
      const row = afterDryRun.prepare("SELECT question_preview FROM conversation_turns WHERE turn_id = 'lucy_old_1'").get() as { question_preview: string };
      expect(row.question_preview).toBe("old preview");
    } finally {
      afterDryRun.close();
    }

    const real = await purgeExpiredConversationTurns({ retentionDays: 30 });
    expect(real).toEqual({ scanned: 1, purged: 1 });

    const afterPurge = new Database(auditDbPath, { readonly: true });
    try {
      const oldRow = afterPurge.prepare("SELECT question_preview, question_summary, question_hash FROM conversation_turns WHERE turn_id = 'lucy_old_1'").get() as Record<string, unknown>;
      expect(oldRow).toEqual({ question_preview: null, question_summary: null, question_hash: null });
      const freshRow = afterPurge.prepare("SELECT question_preview FROM conversation_turns WHERE turn_id = 'lucy_fresh_1'").get() as { question_preview: string };
      expect(freshRow.question_preview).toBe("fresh preview");
    } finally {
      afterPurge.close();
    }
  });

  it("rebuildInferredTurns clusters business calls by gap and skips isolated kx_catalog preflight calls", async () => {
    const { writeLog, rebuildInferredTurns } = await import("../proxy/audit");
    const base = Date.now() - 60 * 60 * 1000; // 1 hour ago, well within default 24h lookback
    const at = (offsetMs: number) => new Date(base + offsetMs).toISOString();

    // Cluster 1: two calls 60s apart (within 120s gap), both data-bearing.
    await writeLog({ ts: at(0), userId: "cluster-user", tool: "sl_read_source", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 1, requestId: "c1-1" });
    await writeLog({ ts: at(60_000), userId: "cluster-user", tool: "sl_query", tables: ["dataforai.superstore_orders"], outcome: "ok", durationMs: 1, requestId: "c1-2" });

    // Cluster 2: a lone call 5 minutes after cluster 1's last call (> 120s gap).
    await writeLog({ ts: at(360_000), userId: "cluster-user", tool: "sl_query", tables: ["dataforai.superstore_returns"], outcome: "ok", durationMs: 1, requestId: "c2-1" });

    // Isolated kx_catalog call, far from anything else -> preflight_only, not written by default.
    await writeLog({ ts: at(900_000), userId: "cluster-user", tool: "kx_catalog", outcome: "ok", durationMs: 1, requestId: "catalog-only" });

    const result = await rebuildInferredTurns("cluster-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(result.turns).toBe(2);

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const turns = db.prepare("SELECT * FROM inferred_turns WHERE user_id = ? ORDER BY started_at ASC").all("cluster-user") as Array<{
        call_count: number;
        business_call_count: number;
        confidence: string;
      }>;
      expect(turns).toHaveLength(2);
      expect(turns[0]).toMatchObject({ call_count: 2, business_call_count: 2, confidence: "medium" });
      expect(turns[1]).toMatchObject({ call_count: 1, business_call_count: 1, confidence: "medium" });

      const links = db.prepare("SELECT COUNT(*) AS cnt FROM inferred_turn_access_logs").get() as { cnt: number };
      expect(links.cnt).toBe(3); // 2 + 1, the isolated kx_catalog call is excluded entirely
    } finally {
      db.close();
    }

    // includeCatalogOnly=true should additionally surface the isolated catalog call as a low-confidence turn.
    const withCatalog = await rebuildInferredTurns("cluster-user", { lookbackHours: 24, gapMs: 120_000, includeCatalogOnly: true });
    expect(withCatalog.turns).toBe(3);

    const dbBeforeRerun = new Database(auditDbPath, { readonly: true });
    let idsBeforeRerun: string[];
    try {
      idsBeforeRerun = (dbBeforeRerun.prepare("SELECT inferred_turn_id FROM inferred_turns WHERE user_id = ? ORDER BY inferred_turn_id ASC").all("cluster-user") as Array<{ inferred_turn_id: string }>).map((r) => r.inferred_turn_id);
    } finally {
      dbBeforeRerun.close();
    }

    // Rebuilding again over unchanged input must not duplicate rows AND must regenerate the
    // exact same inferred_turn_id set (rebuild is a pure function of the underlying access_log
    // rows: deterministic ORDER BY + no randomness in id generation).
    const rebuiltAgain = await rebuildInferredTurns("cluster-user", { lookbackHours: 24, gapMs: 120_000, includeCatalogOnly: true });
    expect(rebuiltAgain.turns).toBe(3);
    const dbAfter = new Database(auditDbPath, { readonly: true });
    try {
      const count = dbAfter.prepare("SELECT COUNT(*) AS cnt FROM inferred_turns WHERE user_id = ?").get("cluster-user") as { cnt: number };
      expect(count.cnt).toBe(3);
      const idsAfterRerun = (dbAfter.prepare("SELECT inferred_turn_id FROM inferred_turns WHERE user_id = ? ORDER BY inferred_turn_id ASC").all("cluster-user") as Array<{ inferred_turn_id: string }>).map((r) => r.inferred_turn_id);
      expect(idsAfterRerun).toEqual(idsBeforeRerun);
    } finally {
      dbAfter.close();
    }
  });

  it("rebuildInferredTurns yields between pages so a queued macrotask runs before the rebuild finishes", async () => {
    const { writeLog, rebuildInferredTurns, INFERRED_REBUILD_LOG_PAGE } = await import("../proxy/audit");
    const count = INFERRED_REBUILD_LOG_PAGE + 1;
    const base = Date.now() - 60 * 60 * 1000;
    await writeLog({
      ts: new Date(base).toISOString(),
      userId: "yield-user",
      lucySessionId: "yield-session",
      tool: "sl_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "yield-0"
    });
    const seed = new Database(auditDbPath);
    try {
      const insert = seed.prepare(
        `INSERT INTO access_log (ts, user_id, lucy_session_id, tool, tables, outcome, duration_ms, request_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      seed.transaction(() => {
        for (let i = 1; i < count; i += 1) {
          insert.run(
            new Date(base + i).toISOString(),
            "yield-user",
            "yield-session",
            "sl_query",
            JSON.stringify(["dataforai.superstore_orders"]),
            "ok",
            1,
            `yield-${i}`
          );
        }
      })();
    } finally {
      seed.close();
    }

    let finished = false;
    let ranBeforeFinish = false;
    setImmediate(() => {
      ranBeforeFinish = !finished;
    });
    const result = await rebuildInferredTurns("yield-user", { lookbackHours: 24, gapMs: 120_000 });
    finished = true;
    expect(ranBeforeFinish).toBe(true);
    expect(result.turns).toBe(1);

    const readIds = () => {
      const check = new Database(auditDbPath, { readonly: true });
      try {
        const links = check.prepare("SELECT COUNT(*) AS cnt FROM inferred_turn_access_logs").get() as { cnt: number };
        const ids = (check.prepare(
          "SELECT inferred_turn_id FROM inferred_turns WHERE user_id = ? ORDER BY inferred_turn_id"
        ).all("yield-user") as Array<{ inferred_turn_id: string }>).map((row) => row.inferred_turn_id);
        return { links: links.cnt, ids };
      } finally {
        check.close();
      }
    };
    const first = readIds();
    expect(first.links).toBe(count);
    const again = await rebuildInferredTurns("yield-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(again.turns).toBe(1);
    expect(readIds().ids).toEqual(first.ids);
  });

  it("rebuildInferredTurns ignores rows inserted after the id ceiling and keeps inquiry numbers across a slice yield", async () => {
    const { writeLog, rebuildInferredTurns, INFERRED_REBUILD_CLUSTER_SLICE } = await import("../proxy/audit");
    const { allocateInquiryNo } = await import("../admin/audit-inquiry-serial");
    const base = Date.now() - 60 * 60 * 1000;
    const clusters = INFERRED_REBUILD_CLUSTER_SLICE + 1;
    for (let i = 0; i < clusters; i += 1) {
      await writeLog({
        ts: new Date(base + i * 1000).toISOString(),
        userId: "ceiling-user",
        lucySessionId: `ceiling-session-${i}`,
        tool: "sl_query",
        tables: ["dataforai.superstore_orders"],
        outcome: "ok",
        durationMs: 1,
        requestId: `ceiling-${i}`
      });
    }

    let lateId = 0;
    let intruded = false;
    const watch = () => {
      const db = new Database(auditDbPath);
      try {
        const table = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inquiry_correlation_serial'`).get();
        if (table) {
          const assigned = db.prepare(`SELECT COUNT(*) AS cnt FROM inquiry_correlation_serial`).get() as { cnt: number };
          if (assigned.cnt >= clusters) {
            if (!intruded) {
              allocateInquiryNo(db, "reported-between-slices");
              intruded = true;
            }
            return;
          }
        }
        if (lateId === 0) {
          const inserted = db.prepare(
            `INSERT INTO access_log (ts, user_id, lucy_session_id, tool, tables, outcome, duration_ms, request_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            new Date(base + 500).toISOString(),
            "ceiling-user",
            "ceiling-session-0",
            "sl_query",
            JSON.stringify(["dataforai.superstore_orders"]),
            "ok",
            1,
            "ceiling-late"
          );
          lateId = Number(inserted.lastInsertRowid);
        }
      } finally {
        db.close();
      }
      setImmediate(watch);
    };
    setImmediate(watch);

    const result = await rebuildInferredTurns("ceiling-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(result.turns).toBe(clusters);
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const links = db.prepare(`SELECT COUNT(*) AS cnt FROM inferred_turn_access_logs`).get() as { cnt: number };
      expect(links.cnt).toBe(clusters);
      const late = db.prepare(`SELECT COUNT(*) AS cnt FROM inferred_turn_access_logs WHERE access_log_id = ?`).get(lateId) as { cnt: number };
      expect(late.cnt).toBe(0);
      const numbers = (db.prepare(
        `SELECT inquiry_no FROM inquiry_correlation_serial WHERE correlation_key LIKE 'inf_ceiling-user_%' ORDER BY inquiry_no`
      ).all() as Array<{ inquiry_no: number }>).map((row) => row.inquiry_no);
      expect(numbers).toEqual(Array.from({ length: clusters }, (_, index) => index + 1));
      const intruder = db.prepare(`SELECT inquiry_no FROM inquiry_correlation_serial WHERE correlation_key = ?`).get("reported-between-slices") as { inquiry_no: number };
      expect(intruder.inquiry_no).toBe(clusters + 1);
    } finally {
      db.close();
    }

    const second = await rebuildInferredTurns("ceiling-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(second.turns).toBe(clusters);
    const after = new Database(auditDbPath, { readonly: true });
    try {
      const links = after.prepare(`SELECT COUNT(*) AS cnt FROM inferred_turn_access_logs`).get() as { cnt: number };
      const late = after.prepare(`SELECT COUNT(*) AS cnt FROM inferred_turn_access_logs WHERE access_log_id = ?`).get(lateId) as { cnt: number };
      expect(links.cnt).toBe(clusters + 1);
      expect(late.cnt).toBe(1);
    } finally {
      after.close();
    }
  });

  it("rebuildInferredTurns replaces a turn whose started_at has left the lookback but whose id is still in it", async () => {
    const { writeLog, rebuildInferredTurns } = await import("../proxy/audit");
    const handshakeAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    const businessAt = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    await writeLog({
      ts: handshakeAt,
      userId: "window-user",
      lucySessionId: "window-session",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "window-handshake"
    });
    await writeLog({
      ts: businessAt,
      userId: "window-user",
      lucySessionId: "window-session",
      tool: "sl_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "window-business"
    });
    const wide = await rebuildInferredTurns("window-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(wide.turns).toBe(1);
    const narrow = await rebuildInferredTurns("window-user", { lookbackHours: 1, gapMs: 120_000 });
    expect(narrow.turns).toBe(1);
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const count = db.prepare(`SELECT COUNT(*) AS cnt FROM inferred_turns WHERE user_id = ?`).get("window-user") as { cnt: number };
      expect(count.cnt).toBe(1);
    } finally {
      db.close();
    }
  });

  it("rebuildInferredTurns keeps touched sources and uses a fixed summary when no question was reported", async () => {
    const { writeLog, writeAccessLogSources, rebuildInferredTurns } = await import("../proxy/audit");
    const base = Date.now() - 30 * 60 * 1000;
    const at = (offsetMs: number) => new Date(base + offsetMs).toISOString();

    const logId = await writeLog({
      ts: at(0), userId: "source-content-user", tool: "sl_read_source",
      tables: ["dataforai.kx_fact_financial_amount"], outcome: "ok", durationMs: 1, requestId: "source-content-1"
    });
    await writeAccessLogSources(logId, at(0), "source-content-user", "sl_read_source", [{
      connectionId: "mysql-aliyun",
      schemaName: "dataforai",
      sourceName: "kx_fact_financial_amount",
      physicalTable: "dataforai.kx_fact_financial_amount",
      extractionMethod: "args_source_name",
      confidence: "high"
    }]);

    const result = await rebuildInferredTurns("source-content-user", { lookbackHours: 24 });
    expect(result.turns).toBe(1);

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare("SELECT source_summary, question_summary FROM inferred_turns WHERE user_id = ?").get("source-content-user") as { source_summary: string; question_summary: string | null };
      const sources = JSON.parse(row.source_summary) as Array<{ sourceName?: string }>;
      expect(sources).toEqual(expect.arrayContaining([expect.objectContaining({ sourceName: "kx_fact_financial_amount" })]));
      expect(row.question_summary).toBe("未上报问询原文");
      expect(row.question_summary).not.toContain("kx_fact_financial_amount");
    } finally {
      db.close();
    }
  });

  it("rebuildInferredTurns splits clusters when policy_version or permission_snapshot_hash changes", async () => {
    const { writeLog, rebuildInferredTurns } = await import("../proxy/audit");
    const base = Date.now() - 60 * 60 * 1000;
    const at = (offsetMs: number) => new Date(base + offsetMs).toISOString();

    await writeLog({
      ts: at(0),
      userId: "policy-split-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "ps-1",
      policyVersion: "pol-a",
      permissionSnapshotHash: "snap-a"
    });
    // Within gap, but policy version changed → new cluster.
    await writeLog({
      ts: at(30_000),
      userId: "policy-split-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "ps-2",
      policyVersion: "pol-b",
      permissionSnapshotHash: "snap-a"
    });
    // Within gap, same policy, snapshot changed → new cluster.
    await writeLog({
      ts: at(60_000),
      userId: "policy-split-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_people"],
      outcome: "ok",
      durationMs: 1,
      requestId: "ps-3",
      policyVersion: "pol-b",
      permissionSnapshotHash: "snap-b"
    });

    const result = await rebuildInferredTurns("policy-split-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(result.turns).toBe(3);

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const turns = db
        .prepare("SELECT call_count FROM inferred_turns WHERE user_id = ? ORDER BY started_at ASC")
        .all("policy-split-user") as Array<{ call_count: number }>;
      expect(turns.map((row) => row.call_count)).toEqual([1, 1, 1]);
    } finally {
      db.close();
    }
  });

  it("splits two sessions inside the gap into two stable inferred turns", async () => {
    const { writeLog, rebuildInferredTurns, inferredTurnId } = await import("../proxy/audit");
    const base = Date.now() - 10 * 60 * 1000;
    const at = (offsetMs: number) => new Date(base + offsetMs).toISOString();
    const cursorId = await writeLog({
      ts: at(0),
      userId: "session-split-user",
      tool: "lucy_catalog",
      outcome: "ok",
      durationMs: 1,
      requestId: "split-cursor",
      lucySessionId: "266fc826",
      client: "cursor-vscode"
    });
    const workId = await writeLog({
      ts: at(30_000),
      userId: "session-split-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "split-work",
      lucySessionId: "5f67cf3d",
      client: "lucy"
    });
    await writeLog({
      ts: new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString(),
      userId: "session-split-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "split-old",
      lucySessionId: "old-session",
      client: "cursor-vscode"
    });

    const narrow = await rebuildInferredTurns("session-split-user", { lookbackHours: 1, gapMs: 120_000 });
    expect(narrow.turns).toBe(2);
    const wide = await rebuildInferredTurns("session-split-user", { lookbackHours: 24 * 30, gapMs: 120_000 });
    expect(wide.turns).toBe(3);

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const ids = (db.prepare("SELECT inferred_turn_id FROM inferred_turns WHERE user_id = ?").all("session-split-user") as Array<{ inferred_turn_id: string }>)
        .map((row) => row.inferred_turn_id);
      expect(ids).toEqual(expect.arrayContaining([
        inferredTurnId("session-split-user", cursorId),
        inferredTurnId("session-split-user", workId)
      ]));
      expect(ids).toHaveLength(3);
    } finally {
      db.close();
    }
  });

  it("[v0.3] does NOT backbind same-session calls before begin; only handshake is attached", async () => {
    const { writeLog, bindPriorSessionCalls } = await import("../proxy/audit");
    const beginMs = Date.now() - 30_000;
    const beginAt = new Date(beginMs).toISOString();
    const catalogId = await writeLog({
      ts: new Date(beginMs - 10_000).toISOString(),
      userId: "bind-window-user",
      tool: "lucy_catalog",
      outcome: "ok",
      durationMs: 1,
      requestId: "bind-window-catalog",
      lucySessionId: "sess-window",
      tokenHashPrefix: "sha256:aabbccddeeff",
      turnAttributionMode: "unassigned"
    });
    const initializeId = await writeLog({
      ts: new Date(beginMs - 12_000).toISOString(),
      userId: "bind-window-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "bind-window-init",
      lucySessionId: "sess-window",
      tokenHashPrefix: "sha256:aabbccddeeff",
      turnAttributionMode: "unassigned"
    });
    await bindPriorSessionCalls({
      turnId: "lucy_window",
      userId: "bind-window-user",
      tokenHashPrefix: "sha256:aabbccddeeff",
      sessionId: "sess-window",
      at: beginAt
    });
    const db = new Database(auditDbPath, { readonly: true });
    try {
      // Catalog 10s before begin: NOT backbound (v0.3 撤销 120 秒回绑)
      const catalog = db.prepare("SELECT lucy_turn_id, turn_attribution_mode, turn_attribution_confidence FROM access_log WHERE id = ?").get(catalogId) as {
        lucy_turn_id: string | null;
        turn_attribution_mode: string | null;
        turn_attribution_confidence: string | null;
      };
      expect(catalog.lucy_turn_id).toBeFalsy();
      expect(catalog.turn_attribution_mode).not.toBe("session_bound");
      // Handshake attached (initialize) but mode remains session_bound + low (v0.3 降级)
      const init = db.prepare("SELECT lucy_turn_id, turn_attribution_mode, turn_attribution_confidence FROM access_log WHERE id = ?").get(initializeId) as {
        lucy_turn_id: string | null;
        turn_attribution_mode: string | null;
        turn_attribution_confidence: string | null;
      };
      expect(init.lucy_turn_id).toBe("lucy_window");
      expect(init.turn_attribution_mode).toBe("session_bound");
      expect(init.turn_attribution_confidence).toBe("low");
    } finally {
      db.close();
    }
  });

  it("does not open a second inferred turn for calls already on a reported question", async () => {
    const { writeLog, writeConversationTurn, rebuildInferredTurns } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    await writeConversationTurn({
      turnId: "lucy_reported_only",
      userId: "reported-only-user",
      sessionId: "sess-reported",
      client: "cursor-vscode",
      questionSummary: "lucy mcp 有哪些上市公司的财务数据？",
      questionSource: "reported_tool"
    });
    await writeLog({
      ts: at(0),
      userId: "reported-only-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "reported-init",
      lucySessionId: "sess-reported",
      client: "cursor-vscode",
      lucyTurnId: "lucy_reported_only",
      turnAttributionMode: "session_bound"
    });
    await writeLog({
      ts: at(10_000),
      userId: "reported-only-user",
      tool: "lucy_catalog",
      outcome: "ok",
      durationMs: 1,
      requestId: "reported-catalog",
      lucySessionId: "sess-reported",
      client: "cursor-vscode",
      lucyTurnId: "lucy_reported_only",
      turnAttributionMode: "session_bound"
    });
    await writeLog({
      ts: at(10_250),
      userId: "reported-only-user",
      tool: "lucy_read_source",
      tables: ["invest.fact_company"],
      outcome: "ok",
      durationMs: 1,
      requestId: "reported-read",
      lucySessionId: "sess-reported",
      client: "cursor-vscode",
      lucyTurnId: "lucy_reported_only",
      turnAttributionMode: "session_bound"
    });
    const result = await rebuildInferredTurns("reported-only-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(result.turns).toBe(0);
  });

  it("skips a discover-only cluster and keeps a handshake session as one visit", async () => {
    const { writeLog, rebuildInferredTurns } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    await writeLog({
      ts: at(0),
      userId: "probe-user",
      tool: "server/discover",
      outcome: "error",
      errorDetail: "upstream_status=400",
      durationMs: 7,
      requestId: "probe-1",
      client: "claude-code"
    });
    await writeLog({
      ts: at(12),
      userId: "probe-user",
      tool: "server/discover",
      outcome: "error",
      errorDetail: "upstream_status=400",
      durationMs: 17,
      requestId: "probe-2",
      client: "claude-code"
    });
    await writeLog({
      ts: at(1_000),
      userId: "probe-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "probe-init",
      lucySessionId: "sess-handshake",
      client: "claude-code"
    });
    await writeLog({
      ts: at(1_010),
      userId: "probe-user",
      tool: "notifications/initialized",
      outcome: "ok",
      durationMs: 1,
      requestId: "probe-ready",
      lucySessionId: "sess-handshake",
      client: "claude-code"
    });
    await writeLog({
      ts: at(1_020),
      userId: "probe-user",
      tool: "tools/list",
      outcome: "ok",
      durationMs: 1,
      requestId: "probe-list",
      lucySessionId: "sess-handshake",
      client: "claude-code"
    });
    await writeLog({
      ts: at(1_030),
      userId: "probe-user",
      tool: "server/discover",
      outcome: "error",
      durationMs: 1,
      requestId: "probe-in-session",
      lucySessionId: "sess-handshake",
      client: "claude-code"
    });
    const result = await rebuildInferredTurns("probe-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(result.turns).toBe(1);
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const turns = db.prepare("SELECT question_summary FROM inferred_turns WHERE user_id = ?").all("probe-user") as Array<{ question_summary: string }>;
      expect(turns.map((row) => row.question_summary)).toEqual(["会话建立：claude-code"]);
    } finally {
      db.close();
    }
  });

  it("keeps inquiry_no when an inferred turn is deleted and rebuilt", async () => {
    const { writeLog, writeConversationTurn, rebuildInferredTurns, closeAuditDb } = await import("../proxy/audit");
    const base = Date.now() - 60 * 60 * 1000;
    const at = (offsetMs: number) => new Date(base + offsetMs).toISOString();
    await writeLog({
      ts: at(0),
      userId: "serial-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "serial-q",
      lucySessionId: "sess-serial",
      client: "cursor-vscode"
    });
    await rebuildInferredTurns("serial-user", { lookbackHours: 24, gapMs: 120_000 });

    const readTurn = () => {
      const db = new Database(auditDbPath, { readonly: true });
      try {
        return db.prepare(`
          SELECT inferred_turn_id, inquiry_no
          FROM inferred_turns
          WHERE user_id = ?
        `).get("serial-user") as { inferred_turn_id: string; inquiry_no: number };
      } finally {
        db.close();
      }
    };

    const first = readTurn();
    expect(first.inferred_turn_id.startsWith("inf_")).toBe(true);
    expect(first.inquiry_no).toBeGreaterThan(0);

    await rebuildInferredTurns("serial-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(readTurn()).toEqual(first);

    await writeConversationTurn({
      turnId: "lucy_serial_between",
      userId: "serial-other",
      questionSummary: "inserted between rebuilds",
      questionSource: "reported_tool"
    });
    await rebuildInferredTurns("serial-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(readTurn()).toEqual(first);

    const writable = new Database(auditDbPath);
    try {
      writable.prepare(`
        DELETE FROM inferred_turn_access_logs
        WHERE inferred_turn_id IN (SELECT inferred_turn_id FROM inferred_turns WHERE user_id = ?)
      `).run("serial-user");
      writable.prepare(`DELETE FROM inferred_turns WHERE user_id = ?`).run("serial-user");
      const mapRow = writable.prepare(`
        SELECT inquiry_no FROM inquiry_correlation_serial WHERE correlation_key = ?
      `).get(first.inferred_turn_id) as { inquiry_no: number };
      expect(mapRow.inquiry_no).toBe(first.inquiry_no);
    } finally {
      writable.close();
    }
    await rebuildInferredTurns("serial-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(readTurn()).toEqual(first);

    await closeAuditDb();
    vi.resetModules();
    const reopened = await import("../proxy/audit");
    await reopened.rebuildInferredTurns("serial-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(readTurn()).toEqual(first);
  });

  it("still builds inferred turns for a session visit, an unreported query, and a catalog-only session", async () => {
    const { writeLog, rebuildInferredTurns, UNREPORTED_QUESTION_SUMMARY } = await import("../proxy/audit");
    const { inquiryKindOfTurn } = await import("../admin/audit-inquiry-kind");
    const { accessGrade } = await import("../proxy/usage-classification");
    const base = Date.now() - 30 * 60 * 1000;
    const at = (offsetMs: number) => new Date(base + offsetMs).toISOString();
    await writeLog({
      ts: at(0),
      userId: "kind-cluster-user",
      tool: "lucy_catalog",
      outcome: "ok",
      durationMs: 1,
      requestId: "kind-catalog",
      lucySessionId: "sess-cat",
      client: "cursor-vscode"
    });
    await writeLog({
      ts: at(10_000),
      userId: "kind-cluster-user",
      tool: "wiki_read",
      outcome: "ok",
      durationMs: 1,
      requestId: "kind-prepare",
      lucySessionId: "sess-prep",
      client: "cursor-vscode"
    });
    await writeLog({
      ts: at(20_000),
      userId: "kind-cluster-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 1,
      requestId: "kind-query",
      lucySessionId: "sess-qry",
      client: "cursor-vscode"
    });
    await writeLog({
      ts: at(30_000),
      userId: "kind-cluster-user",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "kind-handshake",
      lucySessionId: "sess-hs",
      client: "cursor-vscode"
    });

    const result = await rebuildInferredTurns("kind-cluster-user", { lookbackHours: 24, gapMs: 120_000 });
    expect(result.turns).toBe(4);

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const turns = db.prepare(`
        SELECT session_id, question_summary, inquiry_no
        FROM inferred_turns
        WHERE user_id = ?
      `).all("kind-cluster-user") as Array<{ session_id: string; question_summary: string; inquiry_no: number }>;
      const bySession = new Map(turns.map((turn) => [turn.session_id, turn]));
      for (const sessionId of ["sess-cat", "sess-prep", "sess-qry"]) {
        const turn = bySession.get(sessionId);
        expect(turn?.question_summary).toBe(UNREPORTED_QUESTION_SUMMARY);
        expect(inquiryKindOfTurn({ source: "inferred", questionSummary: turn?.question_summary })).toBe("unreported_query");
        expect(turn?.inquiry_no).toBeGreaterThan(0);
      }
      const visit = bySession.get("sess-hs");
      expect(inquiryKindOfTurn({ source: "inferred", questionSummary: visit?.question_summary })).toBe("session_visit");
      expect(accessGrade("lucy_catalog")).toBe("browse");
      expect(accessGrade("wiki_read")).toBe("prepare");
      expect(accessGrade("lucy_query")).toBe("query");
    } finally {
      db.close();
    }
  });
});

describe("REQ-0219 A1 — ingress projection", () => {
  it("同一操作 ID 重复写入只保留一条投影行", async () => {
    const { writeLog } = await import("../proxy/audit");
    const first = await writeLog({
      ts: new Date().toISOString(),
      userId: "operation-id-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 1,
      requestId: "op-idempotent",
      operationId: "mcp_op_idempotent",
      ingressEventId: "mcp_op_idempotent:received",
      endpointId: "mcp-http",
      ingressKind: "tools_call"
    });
    const second = await writeLog({
      ts: new Date().toISOString(),
      userId: "operation-id-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 1,
      requestId: "op-idempotent",
      operationId: "mcp_op_idempotent",
      ingressEventId: "mcp_op_idempotent:received",
      endpointId: "mcp-http",
      ingressKind: "tools_call",
      directWrite: true
    });
    expect(second).toBe(first);

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare(
        "SELECT COUNT(*) AS n, MAX(direct_write) AS direct_write FROM access_log WHERE operation_id = ?"
      ).get("mcp_op_idempotent") as { n: number; direct_write: number | null };
      expect(row.n).toBe(1);
      expect(row.direct_write).toBeNull();
    } finally {
      db.close();
    }
  });

  it("进程内存活集合按操作 ID 加入与移出，不写库", async () => {
    const { isIngressLive, listLiveIngress, markIngressLive, markIngressSettled, resetLiveIngressForTests } =
      await import("../proxy/audit");
    resetLiveIngressForTests();
    markIngressLive("mcp_live_a", 1000);
    markIngressLive("mcp_live_b", 2000);
    expect(isIngressLive("mcp_live_a")).toBe(true);
    expect(listLiveIngress().map((item) => item.operationId)).toEqual(["mcp_live_a", "mcp_live_b"]);
    markIngressSettled("mcp_live_a");
    expect(isIngressLive("mcp_live_a")).toBe(false);
    expect(listLiveIngress().map((item) => item.operationId)).toEqual(["mcp_live_b"]);
    resetLiveIngressForTests();
  });
});
