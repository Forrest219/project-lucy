/**
 * REQ-0378 S5 — filtered CSV exports bound to the original list snapshot.
 *
 * Covers SC-04 / SC-08 / SC-13:
 * - filtered calls / turns CSV exports reuse the list `readToken` canonical
 *   filters, frozen time window and watermark bounds;
 * - continuation pages are bound to the viewer identity + permission version +
 *   mode / input / mapping / filters + snapshot; misuse is rejected;
 * - every filtered export echoes the four neutral `X-MCP-Tool-*` headers
 *   (mode / mapping version / channel / encoded input);
 * - legacy exports (no trace token) keep working, including legacy cursors on
 *   the original path.
 */
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MCP_TOOL_MAPPING_VERSION } from "../mcp/tool-name-projection.js";
import { encodeAuditExportCursor } from "../admin/audit.js";

const FROZEN_NOW = "2027-01-01T12:00:00.000Z";
const WINDOW_SINCE = "2026-12-31T12:00:00.000Z";
const WINDOW_UNTIL = "2027-01-01T12:00:00.000Z";
const T1 = "2027-01-01T10:00:00.000Z";
const T2 = "2027-01-01T10:01:00.000Z";
const T3 = "2027-01-01T10:02:00.000Z";
const T4 = "2027-01-01T10:03:00.000Z";
const T5 = "2027-01-01T10:04:00.000Z";

let projectRoot: string;
let auditDbPath: string;
let savedEnv: Record<string, string | undefined> = {};
const TRACKED_ENV = ["KTX_PROJECT_ROOT", "LUCY_CONTENT_ROOT", "LUCY_AUDIT_DB"] as const;
let requestSequence = 0;

const columnCache = new WeakMap<Database.Database, Map<string, Set<string>>>();

function tableColumns(db: Database.Database, table = "access_log"): Set<string> {
  let byTable = columnCache.get(db);
  if (!byTable) {
    byTable = new Map();
    columnCache.set(db, byTable);
  }
  const cached = byTable.get(table);
  if (cached) return cached;
  let names = new Set<string>();
  try {
    names = new Set(
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: unknown }>).map((row) =>
        String(row.name ?? "")
      )
    );
  } catch {
    names = new Set();
  }
  byTable.set(table, names);
  return names;
}

function insertRow(db: Database.Database, table: string, row: Record<string, unknown>): void {
  const available = tableColumns(db, table);
  const cols = Object.keys(row).filter((col) => available.has(col));
  const sql = `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((c) => `@${c}`).join(", ")})`;
  db.prepare(sql).run(row as Record<string, unknown>);
}

function insertAccess(db: Database.Database, overrides: Record<string, unknown> = {}): void {
  requestSequence += 1;
  insertRow(db, "access_log", {
    ts: T1,
    user_id: "exp_user",
    tool: "lucy_query",
    tables: null,
    outcome: "ok",
    duration_ms: 5,
    request_id: `req-378-exp-${requestSequence}`,
    endpoint_id: "mcp-http",
    mcp_requested_name: null,
    mcp_capability_id: null,
    mcp_mapping_version: null,
    mcp_execution_name: null,
    lucy_turn_id: null,
    primary_status: null,
    trace_id: null,
    decision_reason: null,
    ...overrides
  });
}

async function openProxyDb(): Promise<Database.Database> {
  const proxy = await import("../proxy/audit");
  return proxy.getAuditDatabase();
}

async function startApp(options: { attachAdapter?: boolean } = {}) {
  const audit = await import("../proxy/audit");
  audit.resetLiveIngressForTests();
  if (options.attachAdapter !== false) audit.attachTraceReadOwnerAdapter();
  const { buildServer } = await import("../index");
  const app = buildServer();
  // Test-only actor override: lets the test simulate a different logged-in
  // subject for continuation/token binding checks without real sessions.
  app.addHook("onRequest", async (request) => {
    const override = request.headers["x-test-actor"];
    if (typeof override === "string" && override.length > 0) {
      const roleHeader = request.headers["x-test-role"];
      const role = typeof roleHeader === "string" && roleHeader.length > 0 ? roleHeader : "owner";
      const accountHeader = request.headers["x-test-account"];
      const accountUid =
        typeof accountHeader === "string" && accountHeader.length > 0 ? accountHeader : override;
      (request as any).lucyAdmin = {
        admin: { id: override, account_uid: accountUid, role },
        authMode: "required",
        session: null,
        stateUnavailable: false
      };
    }
  });
  await app.ready();
  return app;
}

async function inject(
  app: Awaited<ReturnType<typeof startApp>>,
  url: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: Record<string, unknown>; body: string; json?: any }> {
  const res = await app.inject({ method: "GET", url, headers });
  let json: any;
  try {
    json = res.json();
  } catch {
    json = undefined;
  }
  return { status: res.statusCode, headers: res.headers as Record<string, unknown>, body: res.body, json };
}

function filtersQueryParams(filters: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === null || value === undefined || value === "") continue;
    if (key === "readToken") continue;
    params.set(key, String(value));
  }
  return params;
}

function csvDataRows(csv: string): string[] {
  return csv
    .replace(/^﻿/, "")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .slice(1);
}

function csvIds(csv: string): number[] {
  return csvDataRows(csv)
    .map((line) => Number(line.split(",")[0]))
    .sort((a, b) => a - b);
}

function listEntryIds(entries: Array<{ id: number | string; eventType?: string }>): number[] {
  return entries
    .filter((entry) => entry.eventType !== "auth_failure")
    .map((entry) => Number(entry.id))
    .sort((a, b) => a - b);
}

function expectToolHeaders(
  headers: Record<string, unknown>,
  expected: { mode: string; channel: string; input: string }
): void {
  expect(headers["x-mcp-tool-mode"]).toBe(expected.mode);
  expect(headers["x-mcp-tool-mapping-version"]).toBe(MCP_TOOL_MAPPING_VERSION);
  expect(headers["x-mcp-tool-channel"]).toBe(expected.channel);
  expect(headers["x-mcp-tool-input"]).toBe(expected.input);
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(FROZEN_NOW));
  requestSequence = 0;
  savedEnv = {};
  for (const key of TRACKED_ENV) savedEnv[key] = process.env[key];
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0378-export-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
});

afterEach(async () => {
  vi.useRealTimers();
  try {
    const admin = await import("../admin/audit");
    admin.resetAuditDbForTests();
  } catch {
    // module may not have been loaded
  }
  try {
    const proxy = await import("../proxy/audit");
    proxy.closeAuditDb();
  } catch {
    // module may not have been loaded
  }
  for (const key of TRACKED_ENV) {
    const previous = savedEnv[key];
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 3 });
});

async function seedMixedCalls(): Promise<void> {
  const db = await openProxyDb();
  // 1: verified MCP request under canonical data_query_run (recorded legacy alias)
  insertAccess(db, {
    id: 1,
    ts: T1,
    user_id: "exp_user",
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
    mcp_execution_name: "lucy_query",
    endpoint_id: "mcp-http",
    ledger_seq: 1
  });
  // 2: another capability
  insertAccess(db, {
    id: 2,
    ts: T2,
    user_id: "exp_user",
    tool: "lucy_read_source",
    mcp_requested_name: "data_schema_get",
    mcp_capability_id: "cap.data.schema.get",
    mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
    endpoint_id: "mcp-http",
    ledger_seq: 2
  });
  // 3: REST row with the same recorded tool value (must stay out of MCP modes)
  insertAccess(db, {
    id: 3,
    ts: T3,
    user_id: "exp_user",
    tool: "lucy_query",
    mcp_requested_name: "lucy_query",
    mcp_capability_id: "cap.data.query.run",
    endpoint_id: "data-api-http",
    ledger_seq: 3
  });
  // 4: old MCP row without the new evidence columns
  insertAccess(db, {
    id: 4,
    ts: T4,
    user_id: "exp_user",
    tool: "lucy_query",
    mcp_requested_name: "lucy_query",
    mcp_capability_id: null,
    endpoint_id: "mcp-http",
    ledger_seq: 4
  });
  // 5: a different agent (never in results)
  insertAccess(db, {
    id: 5,
    ts: T5,
    user_id: "other_agent",
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    endpoint_id: "mcp-http",
    ledger_seq: 5
  });
  // Same numeric id as access_log.id=1 in auth_failure_log: standalone 401 must
  // never mix into explicit tool-mode exports.
  insertRow(db, "auth_failure_log", {
    id: 1,
    ts: T1,
    reason: "bad_token",
    user_id: "exp_user",
    request_id: "auth-exp-1"
  });
}

describe("REQ-0378 S5 — filtered CSV exports bound to the list snapshot", () => {
  it("calls CSV export reuses the list readToken snapshot across writes and echoes four headers", async () => {
    await seedMixedCalls();
    const app = await startApp();
    try {
      const listUrl =
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=exp_user&tool=lucy_query` +
        `&toolMode=capability&includeAuthFailures=0&limit=50`;
      const list = await inject(app, listUrl);
      expect(list.status).toBe(200);
      const listIds = listEntryIds(list.json.data.entries);
      // capability mode covers MCP rows only: ids 1 and 4; REST id 3 and other agent 5 excluded.
      expect(listIds).toEqual([1, 4]);
      expect(list.json.data.entries.every((entry: any) => entry.eventType === "call")).toBe(true);
      const token = String(list.json.data.traceRead.readToken);

      // New write after the list read, inside the same wall-clock window but with
      // a larger id: the export bound to the token must not include it.
      const db = await openProxyDb();
      insertAccess(db, {
        id: 6,
        ts: "2027-01-01T11:00:00.000Z",
        user_id: "exp_user",
        tool: "lucy_query",
        mcp_requested_name: "data_query_run",
        mcp_capability_id: "cap.data.query.run",
        endpoint_id: "mcp-http",
        ledger_seq: 6
      });

      const exportParams = filtersQueryParams(list.json.data.traceRead.filters);
      exportParams.set("traceSchema", "1");
      exportParams.set("readToken", token);
      exportParams.set("limit", "50");
      const exported = await inject(app, `/api/admin/audit/export?${exportParams.toString()}`);
      expect(exported.status).toBe(200);
      expectToolHeaders(exported.headers, {
        mode: "capability",
        channel: "mcp",
        input: encodeURIComponent("lucy_query")
      });
      expect(csvIds(exported.body)).toEqual(listIds);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("turns CSV export reuses the list readToken snapshot and excludes writes after the watermark", async () => {
    const db = await openProxyDb();
    insertRow(db, "conversation_turns", {
      turn_id: "lucy_turn_export_1",
      user_id: "turn_user",
      client: "claude-code",
      session_id: "sess-exp",
      question_summary: "q1",
      question_preview: "q1",
      question_source: "reported_tool",
      created_at: T1
    });
    insertAccess(db, {
      id: 1,
      ts: T1,
      user_id: "turn_user",
      tool: "lucy_query",
      mcp_requested_name: "data_query_run",
      mcp_capability_id: "cap.data.query.run",
      endpoint_id: "mcp-http",
      lucy_turn_id: "lucy_turn_export_1",
      ledger_seq: 1
    });

    const app = await startApp();
    try {
      const listUrl =
        `/api/admin/audit/turns?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=turn_user&tool=data_query_run` +
        `&toolMode=capability&includeAuthFailures=0&accessClass=all&limit=50`;
      const list = await inject(app, listUrl);
      expect(list.status).toBe(200);
      expect(list.json.data.entries.map((entry: any) => entry.id)).toEqual(["lucy_turn_export_1"]);
      const token = String(list.json.data.traceRead.readToken);

      // Append a new turn and call after the list read, inside the same window.
      insertRow(db, "conversation_turns", {
        turn_id: "lucy_turn_export_late",
        user_id: "turn_user",
        client: "claude-code",
        session_id: "sess-exp",
        question_summary: "late",
        question_preview: "late",
        question_source: "reported_tool",
        created_at: "2027-01-01T11:30:00.000Z"
      });
      insertAccess(db, {
        id: 2,
        ts: "2027-01-01T11:30:00.000Z",
        user_id: "turn_user",
        tool: "lucy_query",
        mcp_requested_name: "data_query_run",
        mcp_capability_id: "cap.data.query.run",
        endpoint_id: "mcp-http",
        lucy_turn_id: "lucy_turn_export_late",
        ledger_seq: 2
      });

      const exportParams = filtersQueryParams(list.json.data.traceRead.filters);
      exportParams.set("traceSchema", "1");
      exportParams.set("readToken", token);
      const exported = await inject(app, `/api/admin/audit/turns/export?${exportParams.toString()}`);
      expect(exported.status).toBe(200);
      expectToolHeaders(exported.headers, {
        mode: "capability",
        channel: "mcp",
        input: encodeURIComponent("data_query_run")
      });
      const rows = csvDataRows(exported.body);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toContain("lucy_turn_export_1");
      expect(exported.body).not.toContain("lucy_turn_export_late");
    } finally {
      await app.close();
    }
  }, 30_000);

  it("all three tool modes export the same ID set as their list under the same token", async () => {
    await seedMixedCalls();
    const app = await startApp();
    try {
      const cases = [
        { input: "data_query_run", mode: "capability", expected: [1, 4], channel: "mcp" },
        { input: "data_query_run", mode: "request", expected: [1], channel: "mcp" },
        { input: "lucy_query", mode: "record", expected: [1, 3, 4], channel: "all" }
      ] as const;
      for (const item of cases) {
        const listUrl =
          `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=exp_user&tool=${encodeURIComponent(item.input)}` +
          `&toolMode=${item.mode}&includeAuthFailures=0&limit=50`;
        const list = await inject(app, listUrl);
        expect(list.status).toBe(200);
        expect(listEntryIds(list.json.data.entries)).toEqual([...item.expected]);
        const token = String(list.json.data.traceRead.readToken);

        const exportParams = filtersQueryParams(list.json.data.traceRead.filters);
        exportParams.set("traceSchema", "1");
        exportParams.set("readToken", token);
        const exported = await inject(app, `/api/admin/audit/export?${exportParams.toString()}`);
        expect(exported.status).toBe(200);
        expectToolHeaders(exported.headers, {
          mode: item.mode,
          channel: item.channel,
          input: encodeURIComponent(item.input)
        });
        expect(csvIds(exported.body)).toEqual([...item.expected]);
      }
    } finally {
      await app.close();
    }
  }, 30_000);

  it("legacy filtered export echoes all four headers with encodeURIComponent input", async () => {
    const db = await openProxyDb();
    insertAccess(db, {
      id: 1,
      ts: T1,
      user_id: "legacy_user",
      tool: "weird tool",
      endpoint_id: "data-api-http"
    });
    const app = await startApp();
    try {
      const res = await inject(
        app,
        `/api/admin/audit/export?since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=legacy_user` +
          `&tool=${encodeURIComponent("weird tool")}&toolMode=record`
      );
      expect(res.status).toBe(200);
      expectToolHeaders(res.headers, {
        mode: "record",
        channel: "all",
        input: encodeURIComponent("weird tool")
      });
      expect(csvIds(res.body)).toEqual([1]);
    } finally {
      await app.close();
    }
  }, 30_000);
});

describe("REQ-0378 S5 — export token and continuation misuse is rejected", () => {
  it("rejects missing, cross-view, changed-filter, subject-mismatched, expired and invalidated tokens", async () => {
    await seedMixedCalls();
    const app = await startApp();
    try {
      const callsList = await inject(
        app,
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=exp_user&tool=lucy_query&toolMode=capability&limit=50`
      );
      expect(callsList.status).toBe(200);
      const callsToken = String(callsList.json.data.traceRead.readToken);
      const callsFilters = filtersQueryParams(callsList.json.data.traceRead.filters);

      const turnsList = await inject(
        app,
        `/api/admin/audit/turns?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=exp_user&limit=50`
      );
      expect(turnsList.status).toBe(200);
      const turnsToken = String(turnsList.json.data.traceRead.readToken);

      // Missing token on trace export.
      const missing = await inject(
        app,
        `/api/admin/audit/export?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=exp_user&tool=lucy_query&toolMode=capability`
      );
      expect(missing.status).toBe(400);
      expect(missing.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

      // Cross-view token misuse.
      const wrongView = await inject(
        app,
        `/api/admin/audit/export?${callsFilters.toString()}&traceSchema=1&readToken=${encodeURIComponent(turnsToken)}`
      );
      expect(wrongView.status).toBe(400);
      expect(wrongView.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

      // Changed tool mode / input / other filter with the old token.
      for (const [key, value] of [
        ["toolMode", "record"],
        ["tool", "data_schema_get"],
        ["outcome", "error"]
      ] as const) {
        const params = new URLSearchParams(callsFilters);
        params.set("traceSchema", "1");
        params.set("readToken", callsToken);
        params.set(key, value);
        const changed = await inject(app, `/api/admin/audit/export?${params.toString()}`);
        expect(changed.status).toBe(400);
        expect(changed.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");
      }

      // Different viewer identity.
      const params = new URLSearchParams(callsFilters);
      params.set("traceSchema", "1");
      params.set("readToken", callsToken);
      const otherSubject = await inject(app, `/api/admin/audit/export?${params.toString()}`, {
        "x-test-actor": "someone-else"
      });
      expect(otherSubject.status).toBe(403);
      expect(otherSubject.json.error.code).toBe("AUDIT_READ_TOKEN_SUBJECT_MISMATCH");

      // Permission version change (membership generation bump).
      const serial = await import("../admin/audit-inquiry-serial");
      const db = await openProxyDb();
      serial.bumpMembershipGeneration(db);
      const invalidated = await inject(app, `/api/admin/audit/export?${params.toString()}`);
      expect(invalidated.status).toBe(409);
      expect(invalidated.json.error.code).toBe("AUDIT_READ_VIEW_INVALIDATED");

      // Fresh token after bump, then process boot change → expired view.
      const freshList = await inject(
        app,
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=exp_user&tool=lucy_query&toolMode=capability&limit=50`
      );
      expect(freshList.status).toBe(200);
      const freshParams = filtersQueryParams(freshList.json.data.traceRead.filters);
      freshParams.set("traceSchema", "1");
      freshParams.set("readToken", String(freshList.json.data.traceRead.readToken));
      const audit = await import("../proxy/audit");
      audit.resetLiveIngressForTests();
      audit.attachTraceReadOwnerAdapter();
      const expired = await inject(app, `/api/admin/audit/export?${freshParams.toString()}`);
      expect(expired.status).toBe(409);
      expect(expired.json.error.code).toBe("AUDIT_READ_VIEW_EXPIRED");
    } finally {
      await app.close();
    }
  }, 30_000);

  it("binds export continuation cursors to identity, permission version, mode/input/mapping and filters", async () => {
    await seedMixedCalls();
    const app = await startApp();
    try {
      const base =
        `/api/admin/audit/export?since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=exp_user&tool=lucy_query` +
        `&toolMode=capability&limit=1`;
      const page1 = await inject(app, base);
      expect(page1.status).toBe(200);
      expectToolHeaders(page1.headers, {
        mode: "capability",
        channel: "mcp",
        input: encodeURIComponent("lucy_query")
      });
      const cursor = String(page1.headers["x-audit-export-next-cursor"]);
      expect(cursor.length).toBeGreaterThan(0);
      expect(csvIds(page1.body)).toEqual([4]);

      // A row written between pages must not leak into the continuation.
      const db = await openProxyDb();
      insertAccess(db, {
        id: 7,
        ts: "2027-01-01T11:10:00.000Z",
        user_id: "exp_user",
        tool: "lucy_query",
        mcp_requested_name: "data_query_run",
        mcp_capability_id: "cap.data.query.run",
        endpoint_id: "mcp-http"
      });

      const page2 = await inject(app, `${base}&cursor=${encodeURIComponent(cursor)}`);
      expect(page2.status).toBe(200);
      expect(csvIds(page2.body)).toEqual([1]);

      // Tampered cursor.
      const tampered = `${cursor.slice(0, -2)}${cursor.slice(-2) === "AA" ? "BB" : "AA"}`;
      const badCursor = await inject(app, `${base}&cursor=${encodeURIComponent(tampered)}`);
      expect(badCursor.status).toBe(400);
      expect(badCursor.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

      // Changed mode / input / filter on the continuation.
      for (const patch of [
        "toolMode=record",
        "tool=data_query_run",
        "outcome=error"
      ]) {
        const changed = await inject(app, `${base.replace(/toolMode=capability/, patch.includes("toolMode=") ? patch : "toolMode=capability")}&cursor=${encodeURIComponent(cursor)}`);
        if (!patch.includes("toolMode=")) {
          // Rebuild query cleanly for non-mode patches.
          const params = new URLSearchParams(base.slice(base.indexOf("?") + 1));
          const [k, v] = patch.split("=");
          params.set(k!, v!);
          params.set("cursor", cursor);
          const res = await inject(app, `/api/admin/audit/export?${params.toString()}`);
          expect(res.status).toBe(400);
          expect(res.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");
          continue;
        }
        expect(changed.status).toBe(400);
        expect(changed.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");
      }

      // Same filter with a different viewer identity.
      const otherSubject = await inject(app, `${base}&cursor=${encodeURIComponent(cursor)}`, {
        "x-test-actor": "someone-else"
      });
      expect(otherSubject.status).toBe(403);
      expect(otherSubject.json.error.code).toBe("AUDIT_READ_TOKEN_SUBJECT_MISMATCH");

      // Permission version bump invalidates the continuation.
      const serial = await import("../admin/audit-inquiry-serial");
      serial.bumpMembershipGeneration(db);
      const invalidated = await inject(app, `${base}&cursor=${encodeURIComponent(cursor)}`);
      expect(invalidated.status).toBe(409);
      expect(invalidated.json.error.code).toBe("AUDIT_READ_VIEW_INVALIDATED");
    } finally {
      await app.close();
    }
  }, 30_000);

  it("accepts legacy position cursors only on the original legacy path", async () => {
    const db = await openProxyDb();
    insertAccess(db, { id: 1, ts: T1, user_id: "legacy_user", tool: "lucy_query" });
    insertAccess(db, { id: 2, ts: T2, user_id: "legacy_user", tool: "lucy_query" });
    const app = await startApp();
    try {
      const legacyCursor = encodeAuditExportCursor({ ts: T2, id: 2 });
      const base =
        `/api/admin/audit/export?since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=legacy_user`;
      const legacy = await inject(app, `${base}&cursor=${encodeURIComponent(legacyCursor)}`);
      expect(legacy.status).toBe(200);
      expect(csvIds(legacy.body)).toEqual([1]);

      const withMode = await inject(
        app,
        `${base}&tool=lucy_query&toolMode=record&cursor=${encodeURIComponent(legacyCursor)}`
      );
      expect(withMode.status).toBe(400);
      expect(withMode.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

      const withTrace = await inject(
        app,
        `${base}&traceSchema=1&cursor=${encodeURIComponent(legacyCursor)}`
      );
      expect(withTrace.status).toBe(400);
      expect(withTrace.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");
    } finally {
      await app.close();
    }
  }, 30_000);

  it("trace export continuation cursor stays bound to the same readToken snapshot", async () => {
    await seedMixedCalls();
    const app = await startApp();
    try {
      const list = await inject(
        app,
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=exp_user&tool=lucy_query&toolMode=capability&limit=50`
      );
      const token = String(list.json.data.traceRead.readToken);
      const params = filtersQueryParams(list.json.data.traceRead.filters);
      params.set("traceSchema", "1");
      params.set("readToken", token);
      params.set("limit", "1");
      const page1 = await inject(app, `/api/admin/audit/export?${params.toString()}`);
      expect(page1.status).toBe(200);
      expect(csvIds(page1.body)).toEqual([4]);
      const cursor = String(page1.headers["x-audit-export-next-cursor"]);

      const page2 = await inject(
        app,
        `/api/admin/audit/export?${params.toString()}&cursor=${encodeURIComponent(cursor)}`
      );
      expect(page2.status).toBe(200);
      expect(csvIds(page2.body)).toEqual([1]);

      // A cursor taken from a different filter cannot continue this one.
      const recordParams = filtersQueryParams(list.json.data.traceRead.filters);
      recordParams.set("traceSchema", "1");
      recordParams.set("readToken", token);
      recordParams.set("toolMode", "record");
      recordParams.set("cursor", cursor);
      const wrongCursor = await inject(app, `/api/admin/audit/export?${recordParams.toString()}`);
      expect(wrongCursor.status).toBe(400);
      expect(wrongCursor.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

      // Legacy plain cursor is not accepted on the trace export path.
      const legacyCursor = encodeAuditExportCursor({ ts: T4, id: 4 });
      const legacyOnTrace = await inject(
        app,
        `/api/admin/audit/export?${params.toString()}&cursor=${encodeURIComponent(legacyCursor)}`
      );
      expect(legacyOnTrace.status).toBe(400);
      expect(legacyOnTrace.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");
    } finally {
      await app.close();
    }
  }, 30_000);
});

function callsListUrl(user = "exp_user"): string {
  return (
    `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
    `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=${encodeURIComponent(user)}` +
    `&tool=lucy_query&toolMode=capability&includeAuthFailures=0&limit=50`
  );
}

describe("REQ-0378 S5 — SC-13 second review: export scope, maxId and observer binding", () => {
  it("rejects calls trace export when deliveryState (JS-only filter) cannot be expressed in SQL", async () => {
    await seedMixedCalls();
    const app = await startApp();
    try {
      const list = await inject(
        app,
        `${callsListUrl()}&deliveryState=unknown`
      );
      expect(list.status).toBe(200);
      // The list applies deliveryState in JS (rows have no operation_id → unknown).
      expect(listEntryIds(list.json.data.entries)).toEqual([1, 4]);
      const token = String(list.json.data.traceRead.readToken);

      const exportParams = filtersQueryParams(list.json.data.traceRead.filters);
      expect(exportParams.get("deliveryState")).toBe("unknown");
      exportParams.set("traceSchema", "1");
      exportParams.set("readToken", token);
      exportParams.set("limit", "50");
      const exported = await inject(app, `/api/admin/audit/export?${exportParams.toString()}`);
      // Must not silently drop the deliveryState predicate and widen the result.
      expect(exported.status).toBe(400);
      expect(exported.json?.error?.code).toBe("AUDIT_TRACE_QUERY_INVALID");
    } finally {
      await app.close();
    }
  }, 30_000);

  it("requires an explicit trace export maxId to equal the token watermark", async () => {
    await seedMixedCalls();
    const app = await startApp();
    try {
      const list = await inject(app, callsListUrl());
      expect(list.status).toBe(200);
      const watermarkMaxId = Number(list.json.data.traceRead.watermark.maxCallId);
      expect(watermarkMaxId).toBe(5);
      const token = String(list.json.data.traceRead.readToken);
      const base = filtersQueryParams(list.json.data.traceRead.filters);
      base.set("traceSchema", "1");
      base.set("readToken", token);
      base.set("limit", "50");

      const implicit = await inject(app, `/api/admin/audit/export?${base.toString()}`);
      expect(implicit.status).toBe(200);
      expect(implicit.headers["x-export-max-id"]).toBe(String(watermarkMaxId));
      expect(csvIds(implicit.body)).toEqual([1, 4]);

      const equal = new URLSearchParams(base);
      equal.set("maxId", String(watermarkMaxId));
      const equalRes = await inject(app, `/api/admin/audit/export?${equal.toString()}`);
      expect(equalRes.status).toBe(200);
      expect(csvIds(equalRes.body)).toEqual([1, 4]);

      for (const maxId of ["1", "4", String(watermarkMaxId + 1)]) {
        const params = new URLSearchParams(base);
        params.set("maxId", maxId);
        const res = await inject(app, `/api/admin/audit/export?${params.toString()}`);
        expect(res.status).toBe(400);
        expect(res.json?.error?.code).toBe("AUDIT_READ_TOKEN_INVALID");
      }
    } finally {
      await app.close();
    }
  }, 30_000);

  it("re-verifies the read scope after batching and before sending the CSV", async () => {
    await seedMixedCalls();
    const app = await startApp();
    try {
      const list = await inject(app, callsListUrl());
      expect(list.status).toBe(200);
      const token = String(list.json.data.traceRead.readToken);
      const params = filtersQueryParams(list.json.data.traceRead.filters);
      params.set("traceSchema", "1");
      params.set("readToken", token);
      params.set("limit", "50");

      const admin = await import("../admin/audit");
      const serial = await import("../admin/audit-inquiry-serial");
      const adminDb = await admin.getAuditDb();
      const proxyDb = await openProxyDb();
      const originalPrepare = adminDb.prepare.bind(adminDb);
      let bumped = false;
      (adminDb as unknown as { prepare: (sql: string) => unknown }).prepare = (sql: string) => {
        const stmt = originalPrepare(sql) as { all: (...args: unknown[]) => unknown };
        if (!bumped && typeof sql === "string" && sql.includes("LIMIT @batchLimit")) {
          const originalAll = stmt.all.bind(stmt);
          stmt.all = (...args: unknown[]) => {
            const result = originalAll(...args);
            if (!bumped) {
              bumped = true;
              serial.bumpMembershipGeneration(proxyDb);
            }
            return result;
          };
        }
        return stmt;
      };
      try {
        const exported = await inject(app, `/api/admin/audit/export?${params.toString()}`);
        expect(bumped).toBe(true);
        expect(exported.status).toBe(409);
        expect(exported.json?.error?.code).toBe("AUDIT_READ_VIEW_INVALIDATED");
        expect(exported.headers["content-type"]).not.toContain("text/csv");
      } finally {
        delete (adminDb as unknown as { prepare?: unknown }).prepare;
      }
    } finally {
      await app.close();
    }
  }, 30_000);

  it("binds observer identity to accountUid, role, authMode and actorId; role change rejects old tokens", async () => {
    await seedMixedCalls();
    const app = await startApp();
    try {
      const owner = { "x-test-actor": "alice", "x-test-account": "acct-1", "x-test-role": "owner" };
      const list = await inject(app, callsListUrl(), owner);
      expect(list.status).toBe(200);
      const token = String(list.json.data.traceRead.readToken);
      const params = filtersQueryParams(list.json.data.traceRead.filters);
      params.set("traceSchema", "1");
      params.set("readToken", token);
      params.set("limit", "50");

      const same = await inject(app, `/api/admin/audit/export?${params.toString()}`, owner);
      expect(same.status).toBe(200);
      expect(csvIds(same.body)).toEqual([1, 4]);

      // Same actorId / account, changed role → old token rejected.
      const roleChanged = await inject(app, `/api/admin/audit/export?${params.toString()}`, {
        ...owner,
        "x-test-role": "admin"
      });
      expect(roleChanged.status).toBe(403);
      expect(roleChanged.json?.error?.code).toBe("AUDIT_READ_TOKEN_SUBJECT_MISMATCH");

      // Same actorId / role, changed accountUid → old token rejected.
      const accountChanged = await inject(app, `/api/admin/audit/export?${params.toString()}`, {
        ...owner,
        "x-test-account": "acct-2"
      });
      expect(accountChanged.status).toBe(403);
      expect(accountChanged.json?.error?.code).toBe("AUDIT_READ_TOKEN_SUBJECT_MISMATCH");

      // List continuation token with old role is rejected too.
      const listChanged = await inject(
        app,
        `${callsListUrl()}&readToken=${encodeURIComponent(token)}`,
        { ...owner, "x-test-role": "admin" }
      );
      expect(listChanged.status).toBe(403);
      expect(listChanged.json?.error?.code).toBe("AUDIT_READ_TOKEN_SUBJECT_MISMATCH");

      // Export continuation cursor is bound to the same full observer identity.
      const page1Params = new URLSearchParams(params);
      page1Params.set("limit", "1");
      const page1 = await inject(app, `/api/admin/audit/export?${page1Params.toString()}`, owner);
      expect(page1.status).toBe(200);
      const cursor = String(page1.headers["x-audit-export-next-cursor"]);
      expect(cursor.length).toBeGreaterThan(0);
      const page2 = await inject(
        app,
        `/api/admin/audit/export?${page1Params.toString()}&cursor=${encodeURIComponent(cursor)}`,
        { ...owner, "x-test-role": "admin" }
      );
      expect(page2.status).toBe(403);
      expect(page2.json?.error?.code).toBe("AUDIT_READ_TOKEN_SUBJECT_MISMATCH");

      // Legacy path keeps the old actorId-only subject binding.
      const legacyBase =
        `/api/admin/audit/export?since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=exp_user&tool=lucy_query` +
        `&toolMode=capability&limit=1`;
      const legacy1 = await inject(app, legacyBase, owner);
      expect(legacy1.status).toBe(200);
      const legacyCursor = String(legacy1.headers["x-audit-export-next-cursor"]);
      expect(legacyCursor.length).toBeGreaterThan(0);
      const legacy2 = await inject(
        app,
        `${legacyBase}&cursor=${encodeURIComponent(legacyCursor)}`,
        { ...owner, "x-test-role": "admin" }
      );
      expect(legacy2.status).toBe(200);
      expect(csvIds(legacy2.body)).toEqual([1]);

      const { traceSubjectHashOf } = await import("../admin/audit-inquiry-trace-read");
      const legacyHash = createHash("sha256").update("trace-read-subject:alice").digest("hex").slice(0, 32);
      expect(traceSubjectHashOf("alice")).toBe(legacyHash);
      expect(
        traceSubjectHashOf({ accountUid: "acct-1", role: "owner", authMode: "required", actorId: "alice" })
      ).not.toBe(
        traceSubjectHashOf({ accountUid: "acct-1", role: "operator", authMode: "required", actorId: "alice" })
      );
    } finally {
      await app.close();
    }
  }, 30_000);
});
