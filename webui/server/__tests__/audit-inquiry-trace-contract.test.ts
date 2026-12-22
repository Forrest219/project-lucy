import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

type AppLike = Awaited<ReturnType<typeof import("../index").buildServer>>;

function request(app: AppLike) {
  return {
    get(url: string) {
      return {
        async expect(statusCode: number) {
          const res = await app.inject({ method: "GET", url });
          expect(res.statusCode).toBe(statusCode);
          let body: any = undefined;
          const contentType = String(res.headers["content-type"] ?? "");
          if (contentType.includes("application/json")) {
            try {
              body = res.json();
            } catch {
              body = undefined;
            }
          }
          return {
            status: res.statusCode,
            headers: res.headers,
            text: res.body,
            body
          };
        }
      };
    }
  };
}

async function seedBaseAccessClass(at: (offsetMs: number) => string): Promise<void> {
  const db = new Database(auditDbPath);
  try {
    for (const table of ["conversation_turns", "inferred_turns"]) {
      const exists = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      if (!exists) continue;
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (!cols.some((col) => col.name === "inquiry_base_access_class")) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN inquiry_base_access_class TEXT`);
      }
    }
  } finally {
    db.close();
  }
  void at;
}

async function seedTurnsAndCalls() {
  const { writeLog, writeConversationTurn } = await import("../proxy/audit");
  const now = Date.now();
  const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();

  await writeConversationTurn({
    turnId: "lucy_trace_a",
    userId: "trace-user",
    client: "claude-code",
    questionSummary: "华东销售额是多少",
    questionSource: "reported_tool",
    questionText: "华东销售额是多少？",
    questionOriginalLength: 8,
    questionTruncated: false,
    capturePath: "begin"
  });
  await writeConversationTurn({
    turnId: "lucy_trace_b",
    userId: "trace-user",
    client: "claude-code",
    questionSummary: "华北利润是多少",
    questionSource: "reported_tool",
    questionText: "华北利润是多少？",
    questionOriginalLength: 8,
    questionTruncated: false,
    capturePath: "begin"
  });
  await writeConversationTurn({
    turnId: "lucy_trace_probe",
    userId: "trace-user",
    client: "codex",
    questionSummary: "probe smoke question",
    questionSource: "reported_tool"
  });

  await writeLog({
    ts: at(-60_000),
    userId: "trace-user",
    tool: "lucy_query",
    tables: ["dataforai.superstore_orders"],
    outcome: "ok",
    durationMs: 40,
    requestId: "trace-req-1",
    lucyTurnId: "lucy_trace_a",
    client: "claude-code",
    argsSummary: { connection: "superstore", question: "华东销售额是多少" },
    argsExec: JSON.stringify({ connection: "superstore", measures: ["sales"] }),
    generatedSql: "SELECT SUM(sales) AS total FROM superstore.orders WHERE region = 'east'",
    sqlText: "SELECT SUM(sales) AS total FROM superstore.orders WHERE region = 'east'",
    sqlSent: "yes",
    sqlExec: "ok",
    responseRowCount: 1,
    responseColumnCount: 1,
    responseColumnsJson: JSON.stringify([{ name: "total", type: "DECIMAL" }]),
    responseTruncated: false,
    workloadClass: "interactive",
    attempts: [
      {
        target: "KTX",
        via: "direct",
        sent_at: at(-60_000),
        args: { connection: "superstore" },
        result: "sent"
      }
    ]
  });
  await writeLog({
    ts: at(-50_000),
    userId: "trace-user",
    tool: "lucy_query",
    tables: ["dataforai.superstore_orders"],
    outcome: "error",
    durationMs: 30,
    requestId: "trace-req-2",
    lucyTurnId: "lucy_trace_a",
    client: "claude-code",
    argsSummary: { connection: "superstore", question: "华东销售额是多少" },
    workloadClass: "interactive"
  });
  await writeLog({
    ts: at(-40_000),
    userId: "trace-user",
    tool: "lucy_query",
    tables: ["dataforai.superstore_orders"],
    outcome: "ok",
    durationMs: 45,
    requestId: "trace-req-3",
    lucyTurnId: "lucy_trace_a",
    client: "claude-code",
    argsSummary: { connection: "superstore", question: "华东销售额是多少" },
    workloadClass: "interactive"
  });
  await writeLog({
    ts: at(-30_000),
    userId: "trace-user",
    tool: "lucy_query",
    tables: ["dataforai.superstore_orders"],
    outcome: "ok",
    durationMs: 25,
    requestId: "trace-req-4",
    lucyTurnId: "lucy_trace_b",
    client: "claude-code",
    argsSummary: { connection: "superstore", question: "华北利润是多少" },
    workloadClass: "interactive"
  });
  await writeLog({
    ts: at(-20_000),
    userId: "trace-user",
    tool: "lucy_query",
    outcome: "ok",
    durationMs: 12,
    requestId: "trace-req-5",
    lucyTurnId: "lucy_trace_probe",
    client: "codex",
    evalMark: true,
    accessClassificationArgs: { connection: "probe-orders" },
    workloadClass: "interactive"
  });

  await seedBaseAccessClass(at);
  const db = new Database(auditDbPath);
  try {
    db.prepare("UPDATE conversation_turns SET inquiry_base_access_class = ? WHERE turn_id = ?").run(
      "interactive",
      "lucy_trace_a"
    );
    db.prepare("UPDATE conversation_turns SET inquiry_base_access_class = ? WHERE turn_id = ?").run(
      "interactive",
      "lucy_trace_b"
    );
    db.prepare("UPDATE conversation_turns SET inquiry_base_access_class = ? WHERE turn_id = ?").run(
      "integration",
      "lucy_trace_probe"
    );
  } finally {
    db.close();
  }
  return { now, at };
}

async function startApp(options: { attachAdapter?: boolean } = {}): Promise<AppLike> {
  const audit = await import("../proxy/audit");
  audit.resetLiveIngressForTests();
  if (options.attachAdapter !== false) audit.attachTraceReadOwnerAdapter();
  const { buildServer } = await import("../index");
  const app = buildServer();
  await app.ready();
  return app;
}

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "kxx-audit-trace-contract-"));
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
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  const audit = await import("../proxy/audit");
  audit.resetLiveIngressForTests();
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0220 Appendix A — trace read contract", () => {
  it("keeps the legacy list contract when traceSchema is absent", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    try {
      const res = await request(app)
        .get("/api/admin/audit/turns?user=trace-user&source=reported")
        .expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.total).toBe(3);
      expect(res.body.data.traceRead).toBeUndefined();
      expect(res.body.data.entries[0].trace).toBeUndefined();
      expect(res.body.data.entries[0]).toMatchObject({
        id: "lucy_trace_probe",
        source: "reported"
      });
    } finally {
      await app.close();
    }
  });

  it("returns traceRead watermark, hiddenCounts and entries[].trace in trace mode", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    try {
      const res = await request(app)
        .get("/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=2")
        .expect(200);
      const data = res.body.data;
      expect(data.total).toBe(2);
      expect(data.entries).toHaveLength(2);
      const entry = data.entries.find((item: { id: string }) => item.id === "lucy_trace_a");
      expect(entry.trace).toMatchObject({
        schema_version: 1,
        accessClass: "interactive",
        questionState: "reported"
      });
      expect(entry.trace.resultShapes).toContain("fail_then_ok");

      const traceRead = data.traceRead;
      expect(traceRead.schema_version).toBe(1);
      expect(typeof traceRead.readToken).toBe("string");
      expect(Buffer.byteLength(traceRead.readToken, "utf8")).toBeLessThanOrEqual(2048);
      expect(traceRead.filters).toMatchObject({ accessClass: "interactive", source: "reported" });
      expect(traceRead.filters.since).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
      expect(traceRead.filters.until).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
      expect(traceRead.watermark).toMatchObject({
        membershipGeneration: expect.any(Number),
        maxCallId: expect.any(Number),
        maxInquiryNo: expect.any(Number),
        maxAuthFailureId: expect.any(Number),
        maxLedgerSeq: expect.any(Number),
        sopCursor: expect.any(Number),
        liveReadSeq: expect.any(Number)
      });
      expect(traceRead.watermark.bootId).toEqual(expect.any(String));
      expect(traceRead.watermark.issuedAt).toBe(traceRead.filters.until);
      expect(Date.parse(traceRead.watermark.expiresAt) - Date.parse(traceRead.watermark.issuedAt)).toBe(120_000);
      // hiddenCounts removes only accessClass and keeps the four classes.
      expect(traceRead.hiddenCounts).toEqual({
        interactive: 2,
        integration: 0,
        probe: 1,
        unclassified: 0
      });
      expect(traceRead.completeness.currentWriteHealth).toMatchObject({ windowMinutes: 15 });
      expect(traceRead.completeness.historical).toMatchObject({
        since: traceRead.filters.since,
        until: traceRead.filters.until,
        pendingWindows: []
      });
      expect(traceRead.completeness.evictions.ranges).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("keeps list/page/total/hidden consistent with the same readToken and rejects a changed filter", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    try {
      const first = await request(app)
        .get("/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=1")
        .expect(200);
      const token = first.body.data.traceRead.readToken as string;
      const echo = new URLSearchParams({
        traceSchema: "1",
        user: "trace-user",
        source: "reported",
        limit: "1",
        offset: "1",
        accessClass: "interactive",
        since: first.body.data.traceRead.filters.since,
        until: first.body.data.traceRead.filters.until,
        readToken: token
      });
      const second = await request(app)
        .get(`/api/admin/audit/turns?${echo.toString()}`)
        .expect(200);
      expect(second.body.data.total).toBe(first.body.data.total);
      expect(second.body.data.traceRead.readToken).toBe(token);
      expect(second.body.data.traceRead.watermark).toEqual(first.body.data.traceRead.watermark);
      expect(second.body.data.entries[0].id).not.toBe(first.body.data.entries[0].id);

      // Normal append does not invalidate the captured view.
      const { writeConversationTurn, writeLog } = await import("../proxy/audit");
      await writeConversationTurn({
        turnId: "lucy_trace_late",
        userId: "trace-user",
        questionSummary: "late appended question",
        questionSource: "reported_tool"
      });
      await writeLog({
        ts: new Date().toISOString(),
        userId: "trace-user",
        tool: "lucy_query",
        tables: ["dataforai.superstore_orders"],
        outcome: "ok",
        durationMs: 10,
        requestId: "trace-req-late",
        lucyTurnId: "lucy_trace_late"
      });
      const afterAppend = await request(app)
        .get(`/api/admin/audit/turns?${echo.toString()}`)
        .expect(200);
      expect(afterAppend.body.data.total).toBe(first.body.data.total);

      // Changing the filter with the old token is a token mismatch, not a new view.
      const changed = new URLSearchParams({
        traceSchema: "1",
        user: "trace-user",
        source: "reported",
        limit: "1",
        offset: "0",
        accessClass: "all",
        since: first.body.data.traceRead.filters.since,
        until: first.body.data.traceRead.filters.until,
        readToken: token
      });
      const mismatch = await request(app)
        .get(`/api/admin/audit/turns?${changed.toString()}`)
        .expect(400);
      expect(mismatch.body.error.code).toBe("AUDIT_READ_TOKEN_INVALID");
    } finally {
      await app.close();
    }
  });

  it("invalidates a token when the membership generation is bumped and on boot change", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    try {
      const first = await request(app)
        .get("/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=1")
        .expect(200);
      const token = first.body.data.traceRead.readToken as string;
      const qs = new URLSearchParams({
        traceSchema: "1",
        user: "trace-user",
        source: "reported",
        limit: "1",
        offset: "0",
        accessClass: "interactive",
        since: first.body.data.traceRead.filters.since,
        until: first.body.data.traceRead.filters.until,
        readToken: token
      });

      const serial = await import("../admin/audit-inquiry-serial");
      const db = new Database(auditDbPath);
      try {
        serial.bumpMembershipGeneration(db);
      } finally {
        db.close();
      }
      const invalidated = await request(app)
        .get(`/api/admin/audit/turns?${qs.toString()}`)
        .expect(409);
      expect(invalidated.body.error.code).toBe("AUDIT_READ_VIEW_INVALIDATED");

      // A fresh read after the bump is valid again.
      const freshRes = await request(app)
        .get("/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=1")
        .expect(200);
      const freshToken = freshRes.body.data.traceRead.readToken as string;
      const freshQs = new URLSearchParams({
        traceSchema: "1",
        user: "trace-user",
        source: "reported",
        limit: "1",
        offset: "0",
        accessClass: "interactive",
        since: freshRes.body.data.traceRead.filters.since,
        until: freshRes.body.data.traceRead.filters.until,
        readToken: freshToken
      });
      // Boot changes (process restart) make the old token expire.
      const audit = await import("../proxy/audit");
      audit.resetLiveIngressForTests();
      audit.attachTraceReadOwnerAdapter();
      const expired = await request(app)
        .get(`/api/admin/audit/turns?${freshQs.toString()}`)
        .expect(409);
      expect(expired.body.error.code).toBe("AUDIT_READ_VIEW_EXPIRED");
    } finally {
      await app.close();
    }
  });

  it("returns 503 in trace mode when the same-owner adapter is not attached, keeping legacy readable", async () => {
    await seedTurnsAndCalls();
    const app = await startApp({ attachAdapter: false });
    try {
      const unavailable = await request(app)
        .get("/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported")
        .expect(503);
      expect(unavailable.body.error.code).toBe("AUDIT_TRACE_READ_UNAVAILABLE");

      const legacy = await request(app)
        .get("/api/admin/audit/turns?user=trace-user&source=reported")
        .expect(200);
      expect(legacy.body.data.total).toBe(3);
    } finally {
      await app.close();
    }
  });

  it("rejects unsupported traceSchema and invalid enum values", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    try {
      const unsupported = await request(app)
        .get("/api/admin/audit/turns?traceSchema=2")
        .expect(400);
      expect(unsupported.body.error.code).toBe("AUDIT_TRACE_SCHEMA_UNSUPPORTED");

      const badEnum = await request(app)
        .get("/api/admin/audit/turns?traceSchema=1&accessClass=bogus")
        .expect(400);
      expect(badEnum.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");

      const badShapeOnCalls = await request(app)
        .get("/api/admin/audit?traceSchema=1&shape=fail_then_ok")
        .expect(400);
      expect(badShapeOnCalls.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");
    } finally {
      await app.close();
    }
  });

  it("serves bounded facets from the list token and removes only the requested facet", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    try {
      const list = await request(app)
        .get("/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=1")
        .expect(200);
      const traceRead = list.body.data.traceRead;
      const base = {
        traceSchema: "1",
        view: "turns",
        user: "trace-user",
        source: "reported",
        since: traceRead.filters.since,
        until: traceRead.filters.until,
        readToken: traceRead.readToken
      };

      const facets = await request(app)
        .get(`/api/admin/audit/facets?${new URLSearchParams({ ...base, facet: "accessClass", accessClass: "interactive" })}`)
        .expect(200);
      expect(facets.body.data).toMatchObject({
        schema_version: 1,
        view: "turns",
        facet: "accessClass",
        status: "ready",
        reason: null,
        readToken: traceRead.readToken
      });
      // accessClass facet removes only its own dimension, so integration stays visible.
      const values = Object.fromEntries(
        (facets.body.data.values as Array<{ value: string; count: number }>).map((v) => [v.value, v.count])
      );
      expect(values.interactive).toBe(2);
      expect(values.integration).toBe(0);
      expect(values.probe).toBe(1);
      expect(values.unclassified).toBe(0);

      const missingToken = await request(app)
        .get("/api/admin/audit/facets?traceSchema=1&view=turns&facet=accessClass")
        .expect(400);
      expect(missingToken.body.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

      const shapeFacet = await request(app)
        .get(`/api/admin/audit/facets?${new URLSearchParams({ ...base, facet: "shape" })}`)
        .expect(400);
      expect(shapeFacet.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");
    } finally {
      await app.close();
    }
  });

  it("serves the calls list with trace blocks and exact step detail", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    try {
      const calls = await request(app)
        .get("/api/admin/audit?traceSchema=1&user=trace-user&includeAuthFailures=0&limit=50")
        .expect(200);
      expect(calls.body.data.traceRead.schema_version).toBe(1);
      expect(calls.body.data.traceRead.hiddenCounts).toBeNull();
      const callEntries = calls.body.data.entries.filter((entry: { eventType: string }) => entry.eventType === "call");
      const callEntry = callEntries.find((entry: { requestId: string }) => entry.requestId === "trace-req-1");
      expect(callEntry).toBeTruthy();
      expect(callEntry.trace).toMatchObject({
        schema_version: 1,
        accessClass: "interactive",
        questionState: "reported"
      });
      expect(callEntry.trace.step).toBeUndefined();

      const eventId = callEntry.id as number;
      const step = await request(app)
        .get(`/api/admin/audit?eventId=${eventId}&includeAuthFailures=0&limit=1&traceSchema=1&traceDetail=step`)
        .expect(200);
      expect(step.body.data.total).toBe(1);
      const stepEntry = step.body.data.entries[0];
      expect(stepEntry.trace.step).toMatchObject({
        schema_version: 1,
        accessLogId: eventId,
        upstreamStatus: expect.any(String)
      });
      const stepDto = stepEntry.trace.step;
      expect(stepDto.argsExec).toMatchObject({ truncated: false });
      expect(stepDto.argsExec.json).toMatchObject({ connection: "superstore" });
      expect(stepDto.sql).toMatchObject({
        text: "SELECT SUM(sales) AS total FROM superstore.orders WHERE region = 'east'",
        sent: "yes",
        execution: "ok"
      });
      expect(stepDto.outputSummary).toMatchObject({
        columns: [{ name: "total", type: "DECIMAL", missingReason: null }],
        columnCount: 1,
        rowCount: 1
      });
      expect(Array.isArray(stepDto.attempts)).toBe(true);
      expect(stepDto.deliveryOutcome.state).toBe("unknown");

      // traceDetail=step only allows exact single-row reads.
      const badStep = await request(app)
        .get(`/api/admin/audit?eventId=${eventId}&includeAuthFailures=0&limit=2&traceSchema=1&traceDetail=step`)
        .expect(400);
      expect(badStep.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");
    } finally {
      await app.close();
    }
  });

  it("refuses trace windows above the row cap but keeps exact event lookups", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    process.env.LUCY_AUDIT_TRACE_MAX_ROWS = "1";
    try {
      const calls = await request(app)
        .get("/api/admin/audit?traceSchema=1&user=trace-user&includeAuthFailures=0&limit=50")
        .expect(400);
      expect(calls.body.error.code).toBe("AUDIT_TRACE_WINDOW_TOO_LARGE");
      expect(calls.body.error.detail).toMatchObject({ maxRows: 1 });
      expect(calls.body.error.detail.rows).toBeGreaterThan(1);

      const turns = await request(app)
        .get("/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=1")
        .expect(400);
      expect(turns.body.error.code).toBe("AUDIT_TRACE_WINDOW_TOO_LARGE");

      delete process.env.LUCY_AUDIT_TRACE_MAX_ROWS;
      const listed = await request(app)
        .get("/api/admin/audit?traceSchema=1&user=trace-user&includeAuthFailures=0&limit=50")
        .expect(200);
      const eventId = listed.body.data.entries.find((entry: { eventType: string }) => entry.eventType === "call").id as number;
      process.env.LUCY_AUDIT_TRACE_MAX_ROWS = "1";
      await request(app)
        .get(`/api/admin/audit?eventId=${eventId}&includeAuthFailures=0&limit=1&traceSchema=1&traceDetail=step`)
        .expect(200);
    } finally {
      delete process.env.LUCY_AUDIT_TRACE_MAX_ROWS;
      await app.close();
    }
  });

  it("serves the paginated turn detail with question, chain references and step summaries", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    try {
      const detail = await request(app)
        .get("/api/admin/audit/turns/lucy_trace_a?traceSchema=1&stepLimit=2&stepOffset=0&nextLimit=1")
        .expect(200);
      const data = detail.body.data;
      expect(data.id).toBe("lucy_trace_a");
      expect(data.source).toBe("reported");
      expect(data.questionSummary).toBeTruthy();
      expect(Array.isArray(data.accessLogs)).toBe(true);
      expect(data.accessLogs).toHaveLength(2);
      expect(data.accessLogs[0].trace).toMatchObject({ schema_version: 1 });
      expect(data.trace).toMatchObject({
        schema_version: 1,
        accessClass: "interactive",
        stepsPage: { total: 3, limit: 2, offset: 0, hasMore: true }
      });
      expect(data.trace.question).toMatchObject({
        state: "reported",
        text: "华东销售额是多少？",
        capturePath: "begin",
        truncated: false,
        originalCodePointLength: 8
      });
      expect(data.trace.nextPage).toMatchObject({ limit: 1, offset: 0 });
      expect(Array.isArray(data.trace.next)).toBe(true);
      expect(data.trace.observedAt).toMatch(/Z$/);

      // The detail route does not accept the list read token.
      const list = await request(app)
        .get("/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=1")
        .expect(200);
      const token = list.body.data.traceRead.readToken as string;
      const rejected = await request(app)
        .get(`/api/admin/audit/turns/lucy_trace_a?traceSchema=1&readToken=${encodeURIComponent(token)}`)
        .expect(400);
      expect(rejected.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");

      const missing = await request(app)
        .get("/api/admin/audit/turns/lucy_missing_turn?traceSchema=1")
        .expect(404);
      expect(missing.body.error.code).toBe("AUDIT_RECORD_NOT_FOUND");
    } finally {
      await app.close();
    }
  });

  it("bounds CSV export with maxId and reports X-Export-Max-Id without changing bytes", async () => {
    await seedTurnsAndCalls();
    const app = await startApp();
    try {
      const plain = await request(app)
        .get("/api/admin/audit/export?user=trace-user")
        .expect(200);
      expect(plain.headers["x-export-max-id"]).toMatch(/^\d+$/);
      const maxId = Number(plain.headers["x-export-max-id"]);
      expect(maxId).toBeGreaterThan(0);

      const bounded = await request(app)
        .get(`/api/admin/audit/export?user=trace-user&maxId=${maxId}`)
        .expect(200);
      expect(bounded.headers["x-export-max-id"]).toBe(String(maxId));
      expect(bounded.text).toBe(plain.text);

      const invalid = await request(app)
        .get("/api/admin/audit/export?user=trace-user&maxId=abc")
        .expect(400);
      expect(invalid.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");
    } finally {
      await app.close();
    }
  });
});
