/**
 * REQ-0391 — Trace calls auth-failure filter parity.
 *
 * Deterministic fixture C1–C10 (access_log) and AF1–AF4 (auth_failure_log):
 *   C1  T+10s lucy_query          query        interactive   u-alpha tok-a
 *   C2  T+09s lucy_query          query        interactive   u-alpha tok-a
 *   C3  T+08s lucy_query          query        interactive   u-alpha tok-a
 *   C4  T+07s data_query_run      query        integration   u-beta  tok-b (playground)
 *   C5  T+06s initialize          connect      probe         protocol handshake row
 *   C6  T+05s data_catalog_list   browse       probe         non-protocol business call
 *   C7  T+04s data_schema_get     prepare      interactive
 *   C8  T+03s data_session_begin  ask          interactive
 *   C9  T+02s gov_role_read       control      integration
 *   C10 T+01s custom_unknown_tool unclassified unclassified
 *   AF1 T+11s token_expired       sha256:tok-a u-alpha 10.0.0.1
 *   AF2 T+10s token_revoked       sha256:tok-b u-beta  10.0.0.2
 *   AF3 T+09s missing_bearer      NULL         NULL    10.0.0.3
 *   AF4 T+08s origin_not_allowed  NULL         NULL    10.0.0.1
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type AppLike = Awaited<ReturnType<typeof import("../index").buildServer>>;

const BASE_MS = Date.parse("2026-12-31T10:00:00.000Z");
const at = (offsetSeconds: number) => new Date(BASE_MS + offsetSeconds * 1000).toISOString();
const SINCE = "2026-12-31T00:00:00.000Z";
const UNTIL = "2027-01-01T00:00:00.000Z";

const C = {
  C1: 1,
  C2: 2,
  C3: 3,
  C4: 4,
  C5: 5,
  C6: 6,
  C7: 7,
  C8: 8,
  C9: 9,
  C10: 10
} as const;

const AF = { AF1: 1, AF2: 2, AF3: 3, AF4: 4 } as const;

const DEFAULT_CALLS = [C.C1, C.C2, C.C3, C.C4, C.C6, C.C7, C.C8, C.C9, C.C10];
const ALL_AUTH = [AF.AF1, AF.AF2, AF.AF3, AF.AF4];

let projectRoot: string;
let auditDbPath: string;
let app: AppLike | undefined;

const TRACKED_ENV = [
  "KTX_PROJECT_ROOT",
  "LUCY_CONTENT_ROOT",
  "LUCY_AUDIT_DB",
  "LUCY_WEBUI_AUTH",
  "LUCY_ADMINS_CONFIG_PATH",
  "LUCY_WEBUI_SESSION_SECRET",
  "LUCY_AUDIT_TRACE_MAX_ROWS",
  "LUCY_AUDIT_TRACE_STREAM_MAX_ROWS",
  "LUCY_AUDIT_TRACE_STREAM_MAX_MS",
  "LUCY_AUDIT_TRACE_FACET_MAX_ROWS",
  "LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB",
  "LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS"
] as const;

let savedEnv: Record<string, string | undefined> = {};

async function setupEnvironment() {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0391-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
}

async function startApp(): Promise<AppLike> {
  const audit = await import("../proxy/audit");
  audit.resetLiveIngressForTests();
  audit.attachTraceReadOwnerAdapter();
  const { buildServer } = await import("../index");
  const built = buildServer();
  await built.ready();
  app = built;
  return built;
}

async function injectJson(
  target: AppLike,
  url: string,
  headers?: Record<string, string>
): Promise<{ status: number; headers: Record<string, unknown>; body: any }> {
  const res = await target.inject({ method: "GET", url, headers });
  let body: any;
  try {
    body = res.json();
  } catch {
    body = undefined;
  }
  return { status: res.statusCode, headers: res.headers as Record<string, unknown>, body };
}

function query(params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    q.set(key, String(value));
  }
  return q.toString();
}

function traceUrl(
  params: Record<string, string | number | null | undefined> = {},
  opts: { limit?: number | null } = {}
): string {
  const base: Record<string, string | number | null | undefined> = {
    traceSchema: "1",
    since: SINCE,
    until: UNTIL,
    limit: opts.limit === null ? undefined : (opts.limit ?? 50)
  };
  return `/api/admin/audit?${query({ ...base, ...params })}`;
}

function legacyUrl(params: Record<string, string | number | null | undefined> = {}): string {
  const base: Record<string, string | number | null | undefined> = {
    since: SINCE,
    until: UNTIL,
    limit: 50
  };
  return `/api/admin/audit?${query({ ...base, ...params })}`;
}

function echoTraceFilters(
  traceRead: any,
  extra: Record<string, string | number | null | undefined> = {}
): string {
  const base: Record<string, string | number | null | undefined> = { traceSchema: "1" };
  for (const [key, value] of Object.entries(traceRead.filters ?? {})) {
    if (value === null || value === undefined || value === "") continue;
    base[key] = String(value);
  }
  base.readToken = String(traceRead.readToken);
  return `/api/admin/audit?${query({ ...base, ...extra })}`;
}

function callIds(body: any): number[] {
  return (body.data.entries as any[])
    .filter((entry) => entry.eventType === "call")
    .map((entry) => Number(entry.id));
}

function authIds(body: any): number[] {
  return (body.data.entries as any[])
    .filter((entry) => entry.eventType === "auth_failure")
    .map((entry) => Number(entry.id));
}

function assertNoAuthFailures(body: any, label: string): void {
  expect(body.data.authFailureCount, `${label}: authFailureCount`).toBe(0);
  expect(authIds(body), `${label}: auth_failure entries`).toEqual([]);
  expect(
    (body.data.entries as any[]).some((entry) => entry.eventType === "auth_failure"),
    `${label}: no leaked auth_failure event`
  ).toBe(false);
}

function parseStoredZipEntries(zip: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 30, offset + 30 + nameLength).toString("utf8");
    const dataStart = offset + 30 + nameLength + extraLength;
    entries.set(name, zip.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return entries;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index]!;
    if (quoted) {
      if (ch === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

async function withProxyDb<T>(fn: (database: Database.Database) => T): Promise<T> {
  const proxy = await import("../proxy/audit");
  const database = await proxy.getAuditDatabase();
  try {
    return fn(database);
  } finally {
    proxy.closeAuditDb();
  }
}

async function seedFixture(): Promise<void> {
  // Real security ledger terminal event for C1 (op_391_c1) -> deliveryState=delivered.
  const { openSecurityStore } = await import("../security/store");
  const opened = openSecurityStore(projectRoot, { now: () => Date.now() });
  expect(opened.ok).toBe(true);
  if (!opened.ok) return;
  const store = opened.value;
  const received = store.appendEvent({
    eventId: "ev-391-c1-received",
    operationId: "op_391_c1",
    phase: "received",
    actor: "u-alpha",
    actorType: "mcp"
  });
  const delivered = store.appendEvent({
    eventId: "ev-391-c1-delivered",
    operationId: "op_391_c1",
    phase: "response_delivered",
    actor: "u-alpha",
    actorType: "mcp"
  });
  expect(received.ok && delivered.ok).toBe(true);
  const maxSeqResult = store.maxEventSeq();
  expect(maxSeqResult.ok).toBe(true);
  const maxSeq = maxSeqResult.ok ? maxSeqResult.value : 0;
  store.close();

  const { ensureProjectionSchema } = await import("../security/projector");
  await withProxyDb((db) => {
    const tx = db.transaction(() => {
      ensureProjectionSchema(db);

      db.prepare(
        `INSERT INTO conversation_turns (
          turn_id, session_id, user_id, client, question_preview, question_summary, question_source,
          created_at, inquiry_no, capture_path, question_text, question_text_suppressed,
          question_truncated, question_original_length, inquiry_base_access_class
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        "lucy_turn_391",
        "session_391",
        "u-alpha",
        "claude-code",
        "fixture preview",
        "fixture question",
        "reported_tool",
        at(10),
        null,
        "begin",
        "fixture question?",
        0,
        0,
        17,
        "interactive"
      );

      const insertCall = db.prepare(
        `INSERT INTO access_log (
          id, ts, user_id, token_label, token_hash_prefix, lucy_session_id, lucy_turn_id,
          lucy_platform, client, client_ip, device_name, tool, tables, outcome, primary_status,
          duration_ms, request_id, call_access_class, sql_sent, sql_exec, response_truncated, operation_id
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );

      type Row = {
        id: number;
        ts: string;
        user: string;
        token: string;
        ip: string;
        device: string;
        platform: string;
        tool: string;
        tables: string | null;
        outcome: string;
        primaryStatus: string;
        session: string | null;
        turn: string | null;
        accessClass: string;
        sqlSent: string;
        sqlExec: string;
        truncated: number;
        operationId: string;
      };
      const base = {
        user: "u-beta",
        token: "sha256:tok-b",
        ip: "10.0.0.2",
        device: "dev-b",
        platform: "cursor",
        tables: null,
        outcome: "error",
        primaryStatus: "failed",
        session: null,
        turn: null,
        accessClass: "unclassified",
        sqlSent: "no",
        sqlExec: "not_executed",
        truncated: 0
      };
      const c1Overrides = {
        user: "u-alpha",
        token: "sha256:tok-a",
        ip: "10.0.0.1",
        device: "dev-a",
        platform: "claude-code",
        tool: "lucy_query",
        tables: '["orders"]',
        outcome: "ok",
        primaryStatus: "succeeded",
        session: "session_391",
        turn: "lucy_turn_391",
        accessClass: "interactive",
        sqlSent: "yes",
        sqlExec: "ok"
      };
      const rows: Row[] = [
        { ...base, ...c1Overrides, id: C.C1, ts: at(10), truncated: 1, operationId: "op_391_c1" },
        { ...base, ...c1Overrides, id: C.C2, ts: at(9), truncated: 0, operationId: "op_391_c2" },
        { ...base, ...c1Overrides, id: C.C3, ts: at(8), truncated: 0, operationId: "op_391_c3" },
        {
          ...base,
          id: C.C4,
          ts: at(7),
          platform: "mcp-playground",
          tool: "data_query_run",
          outcome: "denied",
          primaryStatus: "denied",
          accessClass: "integration",
          operationId: "op_391_c4"
        },
        {
          ...base,
          id: C.C5,
          ts: at(6),
          tool: "initialize",
          accessClass: "probe",
          operationId: "op_391_c5"
        },
        {
          ...base,
          id: C.C6,
          ts: at(5),
          tool: "data_catalog_list",
          accessClass: "probe",
          operationId: "op_391_c6"
        },
        {
          ...base,
          id: C.C7,
          ts: at(4),
          tool: "data_schema_get",
          accessClass: "interactive",
          operationId: "op_391_c7"
        },
        {
          ...base,
          id: C.C8,
          ts: at(3),
          tool: "data_session_begin",
          accessClass: "interactive",
          operationId: "op_391_c8"
        },
        {
          ...base,
          id: C.C9,
          ts: at(2),
          tool: "gov_role_read",
          accessClass: "integration",
          operationId: "op_391_c9"
        },
        {
          ...base,
          id: C.C10,
          ts: at(1),
          tool: "custom_unknown_tool_391",
          accessClass: "unclassified",
          operationId: "op_391_c10"
        }
      ];
      for (const row of rows) {
        insertCall.run(
          row.id,
          row.ts,
          row.user,
          row.token,
          row.token,
          row.session,
          row.turn,
          row.platform,
          null,
          row.ip,
          row.device,
          row.tool,
          row.tables,
          row.outcome,
          row.primaryStatus,
          10,
          `req_391_c${row.id}`,
          row.accessClass,
          row.sqlSent,
          row.sqlExec,
          row.truncated,
          row.operationId
        );
      }

      const insertAuth = db.prepare(
        `INSERT INTO auth_failure_log (id, ts, reason, client_ip, user_agent, token_hash_prefix, user_id, token_label, request_id)
         VALUES (?,?,?,?,?,?,?,?,?)`
      );
      insertAuth.run(AF.AF1, at(11), "token_expired", "10.0.0.1", "agent/1", "sha256:tok-a", "u-alpha", "tok-a", "auth-391-1");
      insertAuth.run(AF.AF2, at(10), "token_revoked", "10.0.0.2", "agent/1", "sha256:tok-b", "u-beta", "tok-b", "auth-391-2");
      insertAuth.run(AF.AF3, at(9), "missing_bearer", "10.0.0.3", "agent/1", null, null, null, "auth-391-3");
      insertAuth.run(AF.AF4, at(8), "origin_not_allowed", "10.0.0.1", "agent/1", null, null, null, "auth-391-4");

      db.prepare(
        "INSERT INTO security_projection_cursor (projector, last_seq, updated_at) VALUES (?,?,?)"
      ).run("audit.operations", maxSeq, at(10));
      const nowMs = Date.now();
      db.prepare(
        `INSERT INTO security_operation_projection (
          operation_id, kind, state, first_seq, last_seq, actor, actor_type, admitted_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?)`
      ).run("op_391_c1", "mcp_response", "delivered", 1, maxSeq, "u-alpha", "mcp", nowMs, nowMs);
    });
    tx();
  });
}

beforeEach(async () => {
  vi.resetModules();
  savedEnv = {};
  for (const key of TRACKED_ENV) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  await setupEnvironment();
});

afterEach(async () => {
  const client = await import("../admin/audit-trace-read-worker-client").catch(() => null);
  await client?.resetAuditTraceReadWorkerForTests();
  if (app) {
    await app.close().catch(() => undefined);
    app = undefined;
  }
  const admin = await import("../admin/audit").catch(() => null);
  admin?.resetAuditDbForTests();
  const proxy = await import("../proxy/audit").catch(() => null);
  proxy?.closeAuditDb();
  const security = await import("../security/instance").catch(() => null);
  security?.closeSecurityStore();
  const adminsStore = await import("../auth/admins-store").catch(() => null);
  adminsStore?.resetAdminsCache();
  for (const key of TRACKED_ENV) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0391 T1 — shouldIncludeAuthFailures pure decision matrix", () => {
  it("exposes exactly the 7 current AccessGrades as call-scoped grades", async () => {
    const { CALL_SCOPED_ACCESS_GRADES } = await import("../admin/audit-auth-failure-filter");
    expect([...CALL_SCOPED_ACCESS_GRADES].sort()).toEqual(
      ["ask", "browse", "connect", "control", "prepare", "query", "unclassified"].sort()
    );
    expect(CALL_SCOPED_ACCESS_GRADES.has("metadata")).toBe(false);
    expect(CALL_SCOPED_ACCESS_GRADES.has("governance")).toBe(false);
    expect(CALL_SCOPED_ACCESS_GRADES.has("protocol")).toBe(false);
  });

  it("explicit includeAuthFailures wins with trim + case-insensitive normalization", async () => {
    const { shouldIncludeAuthFailures } = await import("../admin/audit-auth-failure-filter");
    for (const flag of ["0", "false", "FALSE", " false ", " 0 "]) {
      expect(shouldIncludeAuthFailures({ includeAuthFailures: flag }), flag).toBe(false);
      expect(shouldIncludeAuthFailures({ includeAuthFailures: flag, since: SINCE }), flag).toBe(false);
    }
    for (const flag of ["1", "true", "TRUE", " true ", " 1 "]) {
      expect(shouldIncludeAuthFailures({ includeAuthFailures: flag, tool: "lucy_query" }), flag).toBe(true);
      expect(
        shouldIncludeAuthFailures(
          { includeAuthFailures: flag, accessClass: "interactive" },
          { mode: "trace" }
        ),
        `trace ${flag}`
      ).toBe(true);
    }
    // Unknown values fall through to the call-filter checks (no new 400).
    expect(shouldIncludeAuthFailures({ includeAuthFailures: "yes", tool: "lucy_query" })).toBe(false);
    expect(shouldIncludeAuthFailures({ includeAuthFailures: "yes" })).toBe(true);
    expect(shouldIncludeAuthFailures({ includeAuthFailures: "yes" }, { mode: "trace" })).toBe(true);
  });

  it("shared non-empty call-only fields (including whitespace) suppress auth failures in both modes", async () => {
    const { shouldIncludeAuthFailures } = await import("../admin/audit-auth-failure-filter");
    const sharedFields = [
      "tool",
      "outcome",
      "primaryStatus",
      "tableSearch",
      "sessionId",
      "key",
      "platform",
      "deviceName"
    ] as const;
    for (const field of sharedFields) {
      for (const mode of ["legacy", "trace"] as const) {
        expect(shouldIncludeAuthFailures({ [field]: "value" }, { mode }), `${field} ${mode}`).toBe(false);
        expect(shouldIncludeAuthFailures({ [field]: "  " }, { mode }), `${field} ws ${mode}`).toBe(false);
        expect(shouldIncludeAuthFailures({ [field]: "" }, { mode }), `${field} empty ${mode}`).toBe(true);
      }
    }
  });

  it("turnId / eventId / callSource follow each path's effective SQL condition", async () => {
    const { shouldIncludeAuthFailures } = await import("../admin/audit-auth-failure-filter");
    expect(shouldIncludeAuthFailures({ turnId: "lucy_turn_391" }, { mode: "legacy" })).toBe(false);
    expect(shouldIncludeAuthFailures({ turnId: "lucy_turn_391" }, { mode: "trace" })).toBe(false);
    expect(shouldIncludeAuthFailures({ turnId: "  " }, { mode: "legacy" })).toBe(false);
    expect(shouldIncludeAuthFailures({ turnId: "  " }, { mode: "trace" })).toBe(true);

    for (const mode of ["legacy", "trace"] as const) {
      expect(shouldIncludeAuthFailures({ eventId: "1" }, { mode }), mode).toBe(false);
      expect(shouldIncludeAuthFailures({ eventId: " 1 " }, { mode }), mode).toBe(false);
      expect(shouldIncludeAuthFailures({ eventId: "  " }, { mode }), mode).toBe(true);

      expect(shouldIncludeAuthFailures({ callSource: "agent" }, { mode }), mode).toBe(false);
      expect(shouldIncludeAuthFailures({ callSource: "playground" }, { mode }), mode).toBe(false);
      expect(shouldIncludeAuthFailures({ callSource: " agent " }, { mode }), mode).toBe(false);
      expect(shouldIncludeAuthFailures({ callSource: "AGENT" }, { mode }), mode).toBe(true);
      expect(shouldIncludeAuthFailures({ callSource: "other" }, { mode }), mode).toBe(true);
      expect(shouldIncludeAuthFailures({ callSource: "  " }, { mode }), mode).toBe(true);
    }
  });

  it("accessGrade aligns to each path's effective SQL set", async () => {
    const { shouldIncludeAuthFailures } = await import("../admin/audit-auth-failure-filter");
    const grades = ["connect", "browse", "prepare", "ask", "query", "control", "unclassified"];
    for (const grade of grades) {
      expect(shouldIncludeAuthFailures({ accessGrade: grade }, { mode: "legacy" }), `legacy ${grade}`).toBe(false);
      expect(shouldIncludeAuthFailures({ accessGrade: ` ${grade} ` }, { mode: "legacy" }), `legacy ws ${grade}`).toBe(false);
      expect(shouldIncludeAuthFailures({ accessGrade: grade }, { mode: "trace" }), `trace ${grade}`).toBe(false);
    }
    for (const value of ["all", "exclude_connect", "metadata", "governance", "protocol", "QUERY", ""]) {
      expect(shouldIncludeAuthFailures({ accessGrade: value }, { mode: "legacy" }), `legacy ${value}`).toBe(true);
    }
    for (const value of ["all", "exclude_connect", ""]) {
      expect(shouldIncludeAuthFailures({ accessGrade: value }, { mode: "trace" }), `trace ${value}`).toBe(true);
    }
    // Trace SQL writes any other non-empty literal into an exact comparison.
    for (const value of ["metadata", "QUERY", " all "]) {
      expect(shouldIncludeAuthFailures({ accessGrade: value }, { mode: "trace" }), `trace ${value}`).toBe(false);
    }
  });

  it("trace-only dimensions are ignored on legacy and effective on trace", async () => {
    const { shouldIncludeAuthFailures } = await import("../admin/audit-auth-failure-filter");
    const traceOnly: Array<Record<string, string>> = [
      { questionState: "reported" },
      { truncated: "true" },
      { sqlSent: "yes" },
      { sqlExec: "ok" },
      { deliveryState: "unknown" },
      { accessClass: "interactive" },
      { accessClass: "probe" }
    ];
    for (const filters of traceOnly) {
      const label = JSON.stringify(filters);
      expect(shouldIncludeAuthFailures(filters, { mode: "legacy" }), `legacy ${label}`).toBe(true);
      expect(shouldIncludeAuthFailures(filters, { mode: "trace" }), `trace ${label}`).toBe(false);
    }
    expect(shouldIncludeAuthFailures({ accessClass: "all" }, { mode: "trace" })).toBe(true);
    expect(shouldIncludeAuthFailures({ accessClass: "ALL" }, { mode: "trace" })).toBe(true);
    expect(shouldIncludeAuthFailures({ accessClass: "  " }, { mode: "trace" })).toBe(true);
    for (const field of ["questionState", "truncated", "sqlSent", "sqlExec", "deliveryState"]) {
      expect(shouldIncludeAuthFailures({ [field]: "  " }, { mode: "trace" }), `trace ws ${field}`).toBe(false);
    }
  });

  it("shared timeline/identity-only inputs and no filters default to include in both modes", async () => {
    const { shouldIncludeAuthFailures } = await import("../admin/audit-auth-failure-filter");
    const timelineInputs: Array<Record<string, string>> = [
      {},
      { since: SINCE, until: UNTIL },
      { hours: "24" },
      { lookbackHours: "12" },
      { user: "u-alpha" },
      { clientIp: "10.0.0.1" },
      { tokenHashPrefix: "sha256:tok-a" },
      { includeProtocol: "true" },
      { inquiryKind: "real" },
      { source: "reported" },
      { q: "sales" }
    ];
    for (const filters of timelineInputs) {
      const label = JSON.stringify(filters);
      expect(shouldIncludeAuthFailures(filters), `legacy ${label}`).toBe(true);
      expect(shouldIncludeAuthFailures(filters, { mode: "trace" }), `trace ${label}`).toBe(true);
    }
    // Default mode is legacy: a trace-only dimension must not hide failures.
    expect(shouldIncludeAuthFailures({ questionState: "reported" })).toBe(true);
    expect(shouldIncludeAuthFailures({ accessGrade: "browse" })).toBe(false);
  });
});

describe("REQ-0391 T2 — legacy countAuthFailures/queryAuthFailures tokenHashPrefix filtering", () => {
  it("filters exact token prefix, excludes NULL, and handles boundary strings", async () => {
    const database = new Database(":memory:");
    try {
      database.exec(`
        CREATE TABLE auth_failure_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL,
          reason TEXT NOT NULL,
          client_ip TEXT,
          user_agent TEXT,
          token_hash_prefix TEXT,
          user_id TEXT,
          token_label TEXT,
          request_id TEXT
        );
      `);
      const insert = database.prepare(
        `INSERT INTO auth_failure_log (id, ts, reason, client_ip, user_agent, token_hash_prefix, user_id, token_label, request_id)
         VALUES (?,?,?,?,?,?,?,?,?)`
      );
      insert.run(1, at(11), "token_expired", "10.0.0.1", "agent/1", "sha256:tok-a", "u-alpha", "tok-a", "auth-1");
      insert.run(2, at(10), "token_revoked", "10.0.0.2", "agent/1", "sha256:tok-b", "u-beta", "tok-b", "auth-2");
      insert.run(3, at(9), "missing_bearer", "10.0.0.3", "agent/1", null, null, null, "auth-3");
      insert.run(4, at(8), "origin_not_allowed", "10.0.0.1", "agent/1", null, null, null, "auth-4");

      const { countAuthFailures, queryAuthFailures } = await import("../admin/audit");
      const window = { since: SINCE, until: UNTIL };

      expect(countAuthFailures(database, window)).toBe(4);
      expect(countAuthFailures(database, { ...window, tokenHashPrefix: "sha256:tok-a" })).toBe(1);
      expect(
        queryAuthFailures(database, { ...window, tokenHashPrefix: "sha256:tok-a" }).map((row) => row.id)
      ).toEqual([1]);

      expect(countAuthFailures(database, { ...window, tokenHashPrefix: "sha256:tok-b" })).toBe(1);
      expect(
        queryAuthFailures(database, { ...window, tokenHashPrefix: "sha256:tok-b" }).map((row) => row.id)
      ).toEqual([2]);

      // NULL-token rows never match a supplied prefix; empty string means no filter.
      expect(countAuthFailures(database, { ...window, tokenHashPrefix: "sha256:none" })).toBe(0);
      expect(countAuthFailures(database, { ...window, tokenHashPrefix: "SHA256:TOK-A" })).toBe(0);
      expect(countAuthFailures(database, { ...window, tokenHashPrefix: " sha256:tok-a " })).toBe(0);
      expect(countAuthFailures(database, { ...window, tokenHashPrefix: "" })).toBe(4);
      expect(countAuthFailures(database, { ...window, tokenHashPrefix: null })).toBe(4);

      // Combined identity filters intersect with the token prefix.
      expect(
        countAuthFailures(database, {
          ...window,
          user: "u-alpha",
          clientIp: "10.0.0.1",
          tokenHashPrefix: "sha256:tok-a"
        })
      ).toBe(1);
      expect(
        countAuthFailures(database, {
          ...window,
          user: "u-beta",
          tokenHashPrefix: "sha256:tok-a"
        })
      ).toBe(0);
      expect(
        queryAuthFailures(database, { ...window, clientIp: "10.0.0.1" }).map((row) => row.id)
      ).toEqual([1, 4]);
    } finally {
      database.close();
    }
  });
});

describe("REQ-0391 SC-01 — call-dimension filters exclude leaked auth failures on Trace and legacy", () => {
  it("Trace: tool + all 7 access grades + call-only dimensions hit non-empty targets with zero auth_failure", async () => {
    await seedFixture();
    const built = await startApp();

    const cases: Array<{ params: Record<string, string | number>; expected: number[] }> = [
      { params: { tool: "lucy_query" }, expected: [C.C1, C.C2, C.C3] },
      { params: { tool: "data_query_run" }, expected: [C.C4] },
      { params: { outcome: "ok" }, expected: [C.C1, C.C2, C.C3] },
      { params: { primaryStatus: "succeeded" }, expected: [C.C1, C.C2, C.C3] },
      { params: { callSource: "agent" }, expected: [C.C1, C.C2, C.C3, C.C6, C.C7, C.C8, C.C9, C.C10] },
      { params: { callSource: "playground" }, expected: [C.C4] },
      { params: { tableSearch: "orders" }, expected: [C.C1, C.C2, C.C3] },
      { params: { sessionId: "session_391" }, expected: [C.C1, C.C2, C.C3] },
      { params: { turnId: "lucy_turn_391" }, expected: [C.C1, C.C2, C.C3] },
      { params: { eventId: C.C1 }, expected: [C.C1] },
      { params: { key: "lucy_turn_391" }, expected: [C.C1, C.C2, C.C3] },
      { params: { platform: "claude-code" }, expected: [C.C1, C.C2, C.C3] },
      { params: { deviceName: "dev-a" }, expected: [C.C1, C.C2, C.C3] },
      { params: { accessGrade: "browse" }, expected: [C.C6] },
      { params: { accessGrade: "prepare" }, expected: [C.C7] },
      { params: { accessGrade: "ask" }, expected: [C.C8] },
      { params: { accessGrade: "query" }, expected: [C.C1, C.C2, C.C3, C.C4] },
      { params: { accessGrade: "control" }, expected: [C.C9] },
      { params: { accessGrade: "unclassified" }, expected: [C.C10] },
      { params: { accessGrade: "connect", includeProtocol: "true" }, expected: [C.C5] }
    ];

    for (const testCase of cases) {
      const res = await injectJson(built, traceUrl(testCase.params));
      const label = JSON.stringify(testCase.params);
      expect(res.status, label).toBe(200);
      expect(callIds(res.body), label).toEqual(testCase.expected);
      expect(callIds(res.body).length, `${label}: non-empty target`).toBeGreaterThan(0);
      assertNoAuthFailures(res.body, label);
    }

    // Whitespace boundary: tool is non-empty raw string -> SQL narrows to zero.
    const whitespace = await injectJson(built, traceUrl({ tool: "  " }));
    expect(whitespace.status).toBe(200);
    expect(whitespace.body.data.total).toBe(0);
    expect(whitespace.body.data.entries).toEqual([]);
    expect(whitespace.body.data.authFailureCount).toBe(0);
  }, 60_000);

  it("Trace: tool=lucy_query&limit=2 pages with frozen traceRead.filters/readToken and rejects tampered tokens", async () => {
    await seedFixture();
    const built = await startApp();

    const first = await injectJson(built, traceUrl({ tool: "lucy_query" }, { limit: 2 }));
    expect(first.status).toBe(200);
    expect(callIds(first.body)).toEqual([C.C1, C.C2]);
    expect(first.body.data.total).toBe(3);
    expect(first.body.data.hasMore).toBe(true);
    assertNoAuthFailures(first.body, "page1");
    expect(first.body.data.traceRead.filters.tool).toBe("lucy_query");
    expect(first.body.data.traceRead.filters.since).toBe(SINCE);
    expect(first.body.data.traceRead.filters.until).toBe(UNTIL);
    expect(typeof first.body.data.traceRead.readToken).toBe("string");

    const second = await injectJson(
      built,
      echoTraceFilters(first.body.data.traceRead, { limit: 2, offset: 2 })
    );
    expect(second.status).toBe(200);
    expect(callIds(second.body)).toEqual([C.C3]);
    expect(second.body.data.hasMore).toBe(false);
    assertNoAuthFailures(second.body, "page2");

    // Tampered readToken: changed tool / tokenHashPrefix / includeAuthFailures -> 400.
    const tamperedTool = await injectJson(
      built,
      echoTraceFilters(first.body.data.traceRead, { tool: "data_query_run", limit: 2, offset: 2 })
    );
    expect(tamperedTool.status).toBe(400);
    expect(tamperedTool.body.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

    const tamperedTokenPrefix = await injectJson(
      built,
      echoTraceFilters(first.body.data.traceRead, {
        tokenHashPrefix: "sha256:tok-b",
        limit: 2,
        offset: 2
      })
    );
    expect(tamperedTokenPrefix.status).toBe(400);
    expect(tamperedTokenPrefix.body.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

    const tamperedIncludeAuth = await injectJson(
      built,
      echoTraceFilters(first.body.data.traceRead, {
        includeAuthFailures: "1",
        limit: 2,
        offset: 2
      })
    );
    expect(tamperedIncludeAuth.status).toBe(400);
    expect(tamperedIncludeAuth.body.error.code).toBe("AUDIT_READ_TOKEN_INVALID");
  }, 60_000);

  it("legacy: tool + 7 access grades + call-only dimensions match Trace results", async () => {
    await seedFixture();
    const built = await startApp();

    const cases: Array<{ params: Record<string, string | number>; expected: number[] }> = [
      { params: { tool: "lucy_query" }, expected: [C.C1, C.C2, C.C3] },
      { params: { tool: "data_query_run" }, expected: [C.C4] },
      { params: { outcome: "ok" }, expected: [C.C1, C.C2, C.C3] },
      { params: { primaryStatus: "succeeded" }, expected: [C.C1, C.C2, C.C3] },
      { params: { callSource: "agent" }, expected: [C.C1, C.C2, C.C3, C.C6, C.C7, C.C8, C.C9, C.C10] },
      { params: { callSource: "playground" }, expected: [C.C4] },
      { params: { tableSearch: "orders" }, expected: [C.C1, C.C2, C.C3] },
      { params: { sessionId: "session_391" }, expected: [C.C1, C.C2, C.C3] },
      { params: { turnId: "lucy_turn_391" }, expected: [C.C1, C.C2, C.C3] },
      { params: { eventId: C.C1 }, expected: [C.C1] },
      { params: { key: "lucy_turn_391" }, expected: [C.C1, C.C2, C.C3] },
      { params: { platform: "claude-code" }, expected: [C.C1, C.C2, C.C3] },
      { params: { deviceName: "dev-a" }, expected: [C.C1, C.C2, C.C3] },
      { params: { accessGrade: "browse" }, expected: [C.C6] },
      { params: { accessGrade: "prepare" }, expected: [C.C7] },
      { params: { accessGrade: "ask" }, expected: [C.C8] },
      { params: { accessGrade: "query" }, expected: [C.C1, C.C2, C.C3, C.C4] },
      { params: { accessGrade: "control" }, expected: [C.C9] },
      { params: { accessGrade: "unclassified" }, expected: [C.C10] },
      { params: { accessGrade: "connect", includeProtocol: "true" }, expected: [C.C5] }
    ];

    for (const testCase of cases) {
      const res = await injectJson(built, legacyUrl(testCase.params));
      const label = JSON.stringify(testCase.params);
      expect(res.status, label).toBe(200);
      expect(callIds(res.body), label).toEqual(testCase.expected);
      expect(callIds(res.body).length, `${label}: non-empty target`).toBeGreaterThan(0);
      assertNoAuthFailures(res.body, label);
    }

    const whitespace = await injectJson(built, legacyUrl({ tool: "  " }));
    expect(whitespace.status).toBe(200);
    expect(whitespace.body.data.total).toBe(0);
    expect(whitespace.body.data.entries).toEqual([]);
    expect(whitespace.body.data.authFailureCount).toBe(0);
  }, 60_000);
});

describe("REQ-0391 SC-02 — default timeline, explicit switch, legacy compatibility and v1 export pack", () => {
  it("Trace default timeline and identity-only dimensions preserve auth failures; explicit switches win", async () => {
    await seedFixture();
    const built = await startApp();

    const baseline = await injectJson(built, traceUrl());
    expect(baseline.status).toBe(200);
    expect(callIds(baseline.body)).toEqual(DEFAULT_CALLS);
    expect(authIds(baseline.body)).toEqual(ALL_AUTH);
    expect(baseline.body.data.authFailureCount).toBe(4);

    const byUser = await injectJson(built, traceUrl({ user: "u-alpha" }));
    expect(callIds(byUser.body)).toEqual([C.C1, C.C2, C.C3]);
    expect(authIds(byUser.body)).toEqual([AF.AF1]);
    expect(byUser.body.data.authFailureCount).toBe(1);

    const byIp = await injectJson(built, traceUrl({ clientIp: "10.0.0.1" }));
    expect(callIds(byIp.body)).toEqual([C.C1, C.C2, C.C3]);
    expect(authIds(byIp.body)).toEqual([AF.AF1, AF.AF4]);
    expect(byIp.body.data.authFailureCount).toBe(2);

    for (const params of [
      { includeProtocol: "true" },
      { accessGrade: "exclude_connect" },
      { accessGrade: "all" },
      { accessClass: "all" }
    ]) {
      const res = await injectJson(built, traceUrl(params));
      const label = JSON.stringify(params);
      expect(res.status, label).toBe(200);
      expect(authIds(res.body), label).toEqual(ALL_AUTH);
      expect(res.body.data.authFailureCount, label).toBe(4);
    }

    // Explicit includeAuthFailures=1/true/TRUE overrides tool=lucy_query (pages keep the override).
    for (const flag of ["1", "true", "TRUE"]) {
      const res = await injectJson(built, traceUrl({ tool: "lucy_query", includeAuthFailures: flag }));
      expect(res.status, `flag=${flag}`).toBe(200);
      expect(callIds(res.body), `flag=${flag}`).toEqual([C.C1, C.C2, C.C3]);
      expect(authIds(res.body), `flag=${flag}`).toEqual(ALL_AUTH);
      expect(res.body.data.authFailureCount, `flag=${flag}`).toBe(4);
    }
    const p1 = await injectJson(
      built,
      traceUrl({ tool: "lucy_query", includeAuthFailures: "1" }, { limit: 2 })
    );
    expect(p1.status).toBe(200);
    expect(callIds(p1.body)).toEqual([C.C1, C.C2]);
    expect(p1.body.data.authFailureCount).toBe(4);
    expect(authIds(p1.body)).toEqual([AF.AF1, AF.AF2]);
    const p2 = await injectJson(
      built,
      echoTraceFilters(p1.body.data.traceRead, { limit: 2, offset: 2 })
    );
    expect(p2.status).toBe(200);
    expect(callIds(p2.body)).toEqual([C.C3]);
    expect(p2.body.data.authFailureCount).toBe(4);
    expect(authIds(p2.body)).toEqual([AF.AF3, AF.AF4]);

    // Explicit exclude without call filter.
    for (const flag of ["0", "false"]) {
      const res = await injectJson(built, traceUrl({ includeAuthFailures: flag }));
      expect(res.status, `flag=${flag}`).toBe(200);
      expect(callIds(res.body)).toEqual(DEFAULT_CALLS);
      assertNoAuthFailures(res.body, `includeAuthFailures=${flag}`);
    }
  }, 60_000);

  it("legacy: default timeline, trace params ignored, non-effective callSource/accessGrade kept, tool still excludes", async () => {
    await seedFixture();
    const built = await startApp();

    const baseline = await injectJson(built, legacyUrl());
    expect(baseline.status, JSON.stringify(baseline.body)).toBe(200);
    expect(callIds(baseline.body)).toEqual(DEFAULT_CALLS);
    expect(authIds(baseline.body)).toEqual(ALL_AUTH);
    expect(baseline.body.data.authFailureCount).toBe(4);

    const compatCases: Array<Record<string, string | number>> = [
      { questionState: "reported" },
      { includeSummary: 1, questionState: "reported" },
      { accessClass: "interactive" },
      { callSource: "AGENT" },
      { accessGrade: "metadata" }
    ];
    for (const params of compatCases) {
      const res = await injectJson(built, legacyUrl(params));
      const label = JSON.stringify(params);
      expect(res.status, label).toBe(200);
      expect(callIds(res.body), `${label}: calls`).toEqual(DEFAULT_CALLS);
      expect(authIds(res.body), `${label}: auth failures`).toEqual(ALL_AUTH);
      expect(res.body.data.authFailureCount, `${label}: count`).toBe(4);
    }

    const withTool = await injectJson(
      built,
      legacyUrl({ includeSummary: 1, questionState: "reported", tool: "lucy_query" })
    );
    expect(withTool.status).toBe(200);
    expect(callIds(withTool.body)).toEqual([C.C1, C.C2, C.C3]);
    assertNoAuthFailures(withTool.body, "legacy includeSummary+questionState+tool");

    // Explicit switches still win on legacy path (including case/whitespace normalization).
    for (const flag of ["1", "true", "TRUE", " 1 "]) {
      const res = await injectJson(built, legacyUrl({ tool: "lucy_query", includeAuthFailures: flag }));
      expect(res.status, `legacy flag=${flag}`).toBe(200);
      expect(callIds(res.body), `legacy flag=${flag}`).toEqual([C.C1, C.C2, C.C3]);
      expect(authIds(res.body), `legacy flag=${flag}`).toEqual(ALL_AUTH);
      expect(res.body.data.authFailureCount, `legacy flag=${flag}`).toBe(4);
    }
    for (const flag of ["0", "false"]) {
      const res = await injectJson(built, legacyUrl({ includeAuthFailures: flag }));
      expect(res.status, `legacy flag=${flag}`).toBe(200);
      expect(callIds(res.body)).toEqual(DEFAULT_CALLS);
      assertNoAuthFailures(res.body, `legacy includeAuthFailures=${flag}`);
    }
  }, 60_000);

  it("v1 export-pack auth_failure_log.csv matches the raw auth_failure_log table", async () => {
    await seedFixture();
    const built = await startApp();

    const res = await built.inject({
      method: "GET",
      url: `/api/admin/audit/export-pack?${query({ since: SINCE, until: UNTIL })}`
    });
    expect(res.statusCode).toBe(200);
    const entries = parseStoredZipEntries(res.rawPayload as Buffer);
    expect(entries.has("auth_failure_log.csv")).toBe(true);
    const csv = (entries.get("auth_failure_log.csv") ?? Buffer.alloc(0)).toString("utf8");
    const lines = csv.replace(/^﻿/, "").trim().split("\n");
    const header = parseCsvLine(lines[0]!);
    expect(header.slice(0, 3)).toEqual(["id", "ts", "reason"]);
    const rows = lines.slice(1).map(parseCsvLine);
    expect(rows.map((row) => Number(row[0]))).toEqual([AF.AF1, AF.AF2, AF.AF3, AF.AF4]);
    expect(rows.map((row) => row[2])).toEqual([
      "token_expired",
      "token_revoked",
      "missing_bearer",
      "origin_not_allowed"
    ]);

    const raw = await withProxyDb((db) => {
      const table = db
        .prepare(
          "SELECT id, reason FROM auth_failure_log WHERE ts >= ? AND ts <= ? ORDER BY ts DESC"
        )
        .all(SINCE, UNTIL) as Array<{ id: number; reason: string }>;
      return table;
    });
    expect(rows.map((row) => Number(row[0]))).toEqual(raw.map((row) => Number(row.id)));
    expect(rows.map((row) => row[2])).toEqual(raw.map((row) => String(row.reason)));
  }, 60_000);
});

describe("REQ-0391 SC-03 — Trace-only dimensions exclude auth failures and validate enums", () => {
  it("Trace-only filters hit exact non-empty targets with zero auth_failure (incl. stream + frozen pagination)", async () => {
    await seedFixture();
    const built = await startApp();

    const cases: Array<{ params: Record<string, string | number>; expected: number[] }> = [
      { params: { accessClass: "interactive" }, expected: [C.C1, C.C2, C.C3, C.C7, C.C8] },
      { params: { accessClass: "integration" }, expected: [C.C4, C.C9] },
      { params: { accessClass: "probe" }, expected: [C.C6] },
      { params: { accessClass: "unclassified" }, expected: [C.C10] },
      { params: { questionState: "reported" }, expected: [C.C1, C.C2, C.C3] },
      { params: { truncated: "true" }, expected: [C.C1] },
      { params: { sqlSent: "yes" }, expected: [C.C1, C.C2, C.C3] },
      { params: { sqlExec: "ok" }, expected: [C.C1, C.C2, C.C3] },
      { params: { deliveryState: "delivered" }, expected: [C.C1] },
      { params: { deliveryState: "unknown" }, expected: [C.C2, C.C3, C.C4, C.C6, C.C7, C.C8, C.C9, C.C10] }
    ];

    for (const testCase of cases) {
      const res = await injectJson(built, traceUrl(testCase.params));
      const label = JSON.stringify(testCase.params);
      expect(res.status, label).toBe(200);
      expect(callIds(res.body), label).toEqual(testCase.expected);
      expect(callIds(res.body).length, `${label}: non-empty target`).toBeGreaterThan(0);
      assertNoAuthFailures(res.body, label);
    }

    // Stream path deliveryState=unknown with frozen filters across two pages.
    const p1 = await injectJson(built, traceUrl({ deliveryState: "unknown" }, { limit: 2 }));
    expect(p1.status).toBe(200);
    expect(callIds(p1.body)).toEqual([C.C2, C.C3]);
    expect(p1.body.data.total).toBe(8);
    expect(p1.body.data.traceRead.filters.deliveryState).toBe("unknown");
    assertNoAuthFailures(p1.body, "deliveryState=unknown p1");

    const p2 = await injectJson(
      built,
      echoTraceFilters(p1.body.data.traceRead, { limit: 2, offset: 2 })
    );
    expect(p2.status).toBe(200);
    expect(callIds(p2.body)).toEqual([C.C4, C.C6]);
    assertNoAuthFailures(p2.body, "deliveryState=unknown p2");

    // Explicit override still returns auth failures.
    const overridden = await injectJson(
      built,
      traceUrl({ accessClass: "interactive", includeAuthFailures: "1" })
    );
    expect(overridden.status).toBe(200);
    expect(callIds(overridden.body)).toEqual([C.C1, C.C2, C.C3, C.C7, C.C8]);
    expect(authIds(overridden.body)).toEqual(ALL_AUTH);
    expect(overridden.body.data.authFailureCount).toBe(4);
  }, 60_000);

  it("rejects invalid / wrong-case / whitespace-padded trace enums with 400 AUDIT_TRACE_QUERY_INVALID", async () => {
    await seedFixture();
    const built = await startApp();

    for (const params of [
      { sqlSent: "true" },
      { sqlExec: "succeeded" },
      { accessClass: "INTERACTIVE" },
      { sqlSent: " yes " }
    ]) {
      const res = await injectJson(built, traceUrl(params));
      const label = JSON.stringify(params);
      expect(res.status, label).toBe(400);
      expect(res.body.error.code, label).toBe("AUDIT_TRACE_QUERY_INVALID");
    }
  }, 60_000);
});

describe("REQ-0391 SC-04 — tokenHashPrefix precisely scopes auth failures on both paths", () => {
  it("Trace and legacy agree across token prefix combinations and boundaries", async () => {
    await seedFixture();
    const built = await startApp();

    const paths: Array<{ name: string; make: (params: Record<string, string | number>) => string }> = [
      { name: "trace", make: (params) => traceUrl(params) },
      { name: "legacy", make: (params) => legacyUrl(params) }
    ];

    for (const route of paths) {
      const onlyToken = await injectJson(built, route.make({ tokenHashPrefix: "sha256:tok-a" }));
      expect(onlyToken.status, `${route.name} token-only`).toBe(200);
      expect(callIds(onlyToken.body), `${route.name} token-only calls`).toEqual([C.C1, C.C2, C.C3]);
      expect(authIds(onlyToken.body), `${route.name} token-only auth`).toEqual([AF.AF1]);
      expect(onlyToken.body.data.authFailureCount, `${route.name} token-only count`).toBe(1);

      const withTool = await injectJson(
        built,
        route.make({ tokenHashPrefix: "sha256:tok-a", tool: "lucy_query" })
      );
      expect(withTool.status, `${route.name} token+tool`).toBe(200);
      expect(callIds(withTool.body), `${route.name} token+tool calls`).toEqual([C.C1, C.C2, C.C3]);
      assertNoAuthFailures(withTool.body, `${route.name} token+tool`);

      const withToolIncluded = await injectJson(
        built,
        route.make({ tokenHashPrefix: "sha256:tok-a", tool: "lucy_query", includeAuthFailures: "1" })
      );
      expect(withToolIncluded.status, `${route.name} token+tool+include`).toBe(200);
      expect(callIds(withToolIncluded.body), `${route.name} token+tool+include calls`).toEqual([
        C.C1,
        C.C2,
        C.C3
      ]);
      expect(authIds(withToolIncluded.body), `${route.name} token+tool+include auth`).toEqual([
        AF.AF1
      ]);
      expect(withToolIncluded.body.data.authFailureCount, `${route.name} token+tool+include count`).toBe(1);

      // Boundaries: nonexistent / case mismatch / padded / empty string.
      for (const prefix of ["sha256:none", "SHA256:TOK-A", " sha256:tok-a ", "  "]) {
        const boundary = await injectJson(built, route.make({ tokenHashPrefix: prefix }));
        expect(boundary.status, `${route.name} prefix=${JSON.stringify(prefix)}`).toBe(200);
        expect(callIds(boundary.body), `${route.name} prefix=${JSON.stringify(prefix)} calls`).toEqual([]);
        assertNoAuthFailures(boundary.body, `${route.name} prefix=${JSON.stringify(prefix)}`);
      }

      const empty = await injectJson(built, route.make({ tokenHashPrefix: "" }));
      expect(empty.status, `${route.name} empty prefix`).toBe(200);
      expect(callIds(empty.body), `${route.name} empty prefix calls`).toEqual(DEFAULT_CALLS);
      expect(authIds(empty.body), `${route.name} empty prefix auth`).toEqual(ALL_AUTH);
      expect(empty.body.data.authFailureCount, `${route.name} empty prefix count`).toBe(4);

      // NULL token_hash_prefix rows never leak when a prefix is supplied.
      const nullCheck = await injectJson(
        built,
        route.make({ tokenHashPrefix: "sha256:tok-b" })
      );
      expect(nullCheck.status, `${route.name} tok-b`).toBe(200);
      expect(callIds(nullCheck.body), `${route.name} tok-b calls`).toEqual([
        C.C4,
        C.C6,
        C.C7,
        C.C8,
        C.C9,
        C.C10
      ]);
      expect(authIds(nullCheck.body), `${route.name} tok-b auth`).toEqual([AF.AF2]);
      expect(nullCheck.body.data.authFailureCount, `${route.name} tok-b count`).toBe(1);

      const combinedUser = await injectJson(
        built,
        route.make({ tokenHashPrefix: "sha256:tok-a", user: "u-alpha" })
      );
      expect(callIds(combinedUser.body), `${route.name} token+user calls`).toEqual([
        C.C1,
        C.C2,
        C.C3
      ]);
      expect(authIds(combinedUser.body), `${route.name} token+user auth`).toEqual([AF.AF1]);
      expect(combinedUser.body.data.authFailureCount, `${route.name} token+user count`).toBe(1);

      const combinedIp = await injectJson(
        built,
        route.make({ tokenHashPrefix: "sha256:tok-a", clientIp: "10.0.0.1" })
      );
      expect(callIds(combinedIp.body), `${route.name} token+ip calls`).toEqual([
        C.C1,
        C.C2,
        C.C3
      ]);
      expect(authIds(combinedIp.body), `${route.name} token+ip auth`).toEqual([AF.AF1]);
      expect(combinedIp.body.data.authFailureCount, `${route.name} token+ip count`).toBe(1);
    }
  }, 60_000);
});

describe("REQ-0391 SC-05 — worker isolation, SQL skip observation, step controls and auth recovery", () => {
  it("SQL spy: call-scoped filter keeps MAX(id) watermark but skips auth_failure_log COUNT(*) and paged SELECT", async () => {
    await seedFixture();
    const core = await import("../admin/audit-inquiry-trace-query-core");
    const database = new Database(auditDbPath, { readonly: false });
    const iso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 120_000).toISOString();
    const freshSeed = {
      maxLedgerSeq: 0,
      bootId: "b",
      liveReadSeq: 0,
      asOfIso: iso,
      issuedAt: iso,
      expiresAt
    };
    const watermark = {
      maxCallId: 0,
      maxInquiryNo: 0,
      maxAuthFailureId: 0,
      maxLedgerSeq: 0,
      sopCursor: 0,
      asOfNow: iso,
      liveReadSeq: 0,
      membershipGeneration: 0,
      bootId: "b",
      issuedAt: iso,
      expiresAt
    };
    const originalPrepare = database.prepare.bind(database);
    const sqlLog: string[] = [];
    const spy = vi.spyOn(database, "prepare").mockImplementation(((sql: string) => {
      sqlLog.push(String(sql));
      return originalPrepare(sql);
    }) as never);

    const runCore = (filters: Record<string, unknown>) =>
      core.runTraceCallsQueryCore({
        database,
        reader: null,
        filters: filters as never,
        watermark,
        fresh: true,
        freshSeed,
        liveOperationIds: new Set<string>(),
        asOfMs: Date.parse(iso),
        asOfIso: iso,
        writeHealthFailures: null,
        inferredRebuild: null,
        limit: 50,
        offset: 0,
        token: "",
        wantsStep: false,
        stepEventId: null
      } as never);

    try {
      const watermarkSql = (log: string[]) =>
        log.filter((sql) => /MAX\(id\)[\s\S]*auth_failure_log/i.test(sql) || /MAX\(id\)[\s\S]*FROM\s+auth_failure_log/i.test(sql));
      const countSql = (log: string[]) =>
        log.filter((sql) => /SELECT COUNT\(\*\) AS cnt FROM auth_failure_log/i.test(sql));
      const pagedSql = (log: string[]) =>
        log.filter(
          (sql) =>
            /SELECT id, ts, reason, client_ip/i.test(sql) && /FROM auth_failure_log/i.test(sql)
        );

      // Call-scoped filter (tool=lucy_query): watermark kept, merge SQL skipped.
      sqlLog.length = 0;
      const filtered = runCore({
        since: SINCE,
        until: UNTIL,
        accessClass: "all",
        tool: "lucy_query"
      });
      expect(filtered.kind).toBe("ok");
      expect(watermarkSql(sqlLog).length).toBeGreaterThan(0);
      expect(countSql(sqlLog).length).toBe(0);
      expect(pagedSql(sqlLog).length).toBe(0);

      // Default timeline positive control: all three execute.
      sqlLog.length = 0;
      const timeline = runCore({ since: SINCE, until: UNTIL, accessClass: "all" });
      expect(timeline.kind).toBe("ok");
      expect(watermarkSql(sqlLog).length).toBeGreaterThan(0);
      expect(countSql(sqlLog).length).toBeGreaterThan(0);
      expect(pagedSql(sqlLog).length).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
      database.close();
    }
  }, 30_000);

  it("EXPLAIN QUERY PLAN uses idx_afl_ts for time-windowed tokenHashPrefix auth_failure query", () => {
    const db = new Database(":memory:");
    try {
      db.exec(`
        CREATE TABLE auth_failure_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL,
          reason TEXT NOT NULL,
          client_ip TEXT,
          user_agent TEXT,
          token_hash_prefix TEXT,
          user_id TEXT,
          token_label TEXT,
          request_id TEXT
        );
        CREATE INDEX idx_afl_ts ON auth_failure_log(ts);
        CREATE INDEX idx_afl_reason_ts ON auth_failure_log(reason, ts);
      `);
      const countPlan = db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT COUNT(*) AS cnt FROM auth_failure_log WHERE id <= ? AND ts >= ? AND ts <= ? AND token_hash_prefix = ?"
        )
        .all(100, "2026-12-31T00:00:00.000Z", "2027-01-01T00:00:00.000Z", "sha256:tok-a") as Array<{
        detail: string;
      }>;
      const pagePlan = db
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT id, ts, reason, client_ip, user_agent, token_hash_prefix, user_id, token_label, request_id
             FROM auth_failure_log
            WHERE id <= ? AND ts >= ? AND ts <= ? AND token_hash_prefix = ?
            ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`
        )
        .all(
          100,
          "2026-12-31T00:00:00.000Z",
          "2027-01-01T00:00:00.000Z",
          "sha256:tok-a",
          50,
          0
        ) as Array<{ detail: string }>;
      expect(countPlan.map((row) => row.detail).join(" ")).toContain("idx_afl_ts");
      expect(pagePlan.map((row) => row.detail).join(" ")).toContain("idx_afl_ts");
    } finally {
      db.close();
    }
  });

  it("traceDetail=step positive and negative controls are unchanged", async () => {
    await seedFixture();
    const built = await startApp();

    const missingInclude = await injectJson(
      built,
      `/api/admin/audit?${query({
        traceSchema: "1",
        traceDetail: "step",
        eventId: C.C1,
        limit: 1,
        offset: 0,
        since: SINCE,
        until: UNTIL
      })}`
    );
    expect(missingInclude.status).toBe(400);
    expect(missingInclude.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");

    const positive = await injectJson(
      built,
      `/api/admin/audit?${query({
        traceSchema: "1",
        traceDetail: "step",
        eventId: C.C1,
        limit: 1,
        offset: 0,
        includeAuthFailures: "0",
        since: SINCE,
        until: UNTIL
      })}`
    );
    expect(positive.status).toBe(200);
    expect(positive.body.data.authFailureCount).toBe(0);
    expect(callIds(positive.body)).toEqual([C.C1]);
    expect(authIds(positive.body)).toEqual([]);
  }, 60_000);

  it("file-DB worker runs tool=lucy_query and deliveryState=unknown off-main-thread cleanly", async () => {
    await seedFixture();
    const built = await startApp();

    // File DB path (LUCY_AUDIT_DB) always executes the trace core inside the worker thread.
    const byTool = await injectJson(built, traceUrl({ tool: "lucy_query" }));
    expect(byTool.status).toBe(200);
    expect(byTool.body.data.entries.length).toBeGreaterThan(0);
    expect(callIds(byTool.body)).toEqual([C.C1, C.C2, C.C3]);
    assertNoAuthFailures(byTool.body, "worker tool=lucy_query");

    const byDelivery = await injectJson(built, traceUrl({ deliveryState: "unknown" }));
    expect(byDelivery.status).toBe(200);
    expect(byDelivery.body.data.entries.length).toBeGreaterThan(0);
    expect(callIds(byDelivery.body)).toEqual([C.C2, C.C3, C.C4, C.C6, C.C7, C.C8, C.C9, C.C10]);
    assertNoAuthFailures(byDelivery.body, "worker deliveryState=unknown");
  }, 60_000);

  it("required-auth 401 AUTH_REQUIRED then legitimate admin login recovers with 200 and zero auth_failure", async () => {
    await writeFile(
      path.join(projectRoot, "webui", "config", "admins.yaml"),
      'version: "1"\nadmins: []\n',
      "utf8"
    );
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), "users: []\n", "utf8");
    process.env.LUCY_WEBUI_AUTH = "required";
    process.env.LUCY_ADMINS_CONFIG_PATH = path.join(projectRoot, "webui", "config", "admins.yaml");
    process.env.LUCY_WEBUI_SESSION_SECRET = [
      "fixture",
      "session",
      "secret",
      Date.now().toString(36),
      "pad12345"
    ].join("-");
    const adminsStore = await import("../auth/admins-store");
    adminsStore.resetAdminsCache();
    const session = await import("../auth/session");
    session.resetSessionSecretCache();

    await seedFixture();
    const built = await startApp();

    // Initialize the first owner so the deployment is in `required` mode (not bootstrap).
    const boot = await built.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      payload: { adminId: "xingchen", displayName: "星尘", password: "correct-horse" }
    });
    expect(boot.statusCode).toBe(200);

    const unauthenticated = await injectJson(built, traceUrl({ tool: "lucy_query" }));
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe("AUTH_REQUIRED");

    const login = await built.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { adminId: "xingchen", password: "correct-horse" }
    });
    expect(login.statusCode).toBe(200);
    const rawCookie = login.headers["set-cookie"];
    const cookieHeader = Array.isArray(rawCookie) ? rawCookie[0] : rawCookie;
    const sessionPair = String(cookieHeader).split(";")[0]!;

    const authenticated = await injectJson(
      built,
      traceUrl({ tool: "lucy_query" }),
      { cookie: sessionPair }
    );
    expect(authenticated.status).toBe(200);
    expect(callIds(authenticated.body)).toEqual([C.C1, C.C2, C.C3]);
    expect(callIds(authenticated.body).length).toBeGreaterThan(0);
    assertNoAuthFailures(authenticated.body, "authenticated recovery");
  }, 60_000);
});
