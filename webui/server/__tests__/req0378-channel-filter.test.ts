/**
 * REQ-0378 S5 — optional `channel=mcp` narrowing (SC-05 / SC-12 / SC-13).
 *
 * Covers the cross-end contract the frontend already sends (`channel=mcp`):
 * - works with no tool, record, capability and request modes;
 * - applies to calls/turns lists, facets, filtered CSV exports and the
 *   readToken snapshot binding;
 * - echoes the effective `channelScope` on lists/facets and
 *   `X-MCP-Tool-Channel` on filtered exports;
 * - legacy `record` without `channel` stays `all`;
 * - duplicate, invalid and conflicting channel values are rejected instead of
 *   silently widening the query.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MCP_TOOL_MAPPING_VERSION } from "../mcp/tool-name-projection.js";
import {
  buildToolQueryMeta,
  buildToolFilterSql,
  parseToolModeQuery
} from "../admin/audit-tool-filter-sql.js";
import {
  runTraceCallsQueryCore,
  runTraceFacetsQueryCore,
  type CanonicalFilters,
  type TraceCallsQueryInput
} from "../admin/audit-inquiry-trace-query-core.js";
import { readMembershipGeneration } from "../admin/audit-inquiry-serial.js";

const WINDOW_SINCE = "2026-12-31T12:00:00.000Z";
const WINDOW_UNTIL = "2027-01-01T12:00:00.000Z";
const T1 = "2027-01-01T10:00:00.000Z";
const T2 = "2027-01-01T10:01:00.000Z";
const T3 = "2027-01-01T10:02:00.000Z";
const T4 = "2027-01-01T10:03:00.000Z";
const T5 = "2027-01-01T10:04:00.000Z";
const T6 = "2027-01-01T10:05:00.000Z";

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
    user_id: "ch_user",
    tool: "lucy_query",
    tables: null,
    outcome: "ok",
    duration_ms: 5,
    request_id: `req-378-ch-${requestSequence}`,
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

async function startApp() {
  const audit = await import("../proxy/audit");
  audit.resetLiveIngressForTests();
  audit.attachTraceReadOwnerAdapter();
  const { buildServer } = await import("../index");
  const app = buildServer();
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

function callIds(data: { entries: Array<{ id: number | string; eventType?: string }> }): number[] {
  return data.entries
    .filter((entry) => entry.eventType !== "auth_failure")
    .map((entry) => Number(entry.id))
    .sort((a, b) => a - b);
}

function makeWatermark(database: Database.Database) {
  const now = new Date().toISOString();
  return {
    maxCallId: 1_000_000,
    maxInquiryNo: 1_000_000,
    maxAuthFailureId: 1_000_000,
    maxLedgerSeq: 0,
    sopCursor: 0,
    asOfNow: now,
    liveReadSeq: 0,
    membershipGeneration: readMembershipGeneration(database),
    bootId: "boot-req0378-channel",
    issuedAt: now,
    expiresAt: new Date(Date.now() + 600_000).toISOString()
  };
}

beforeEach(async () => {
  vi.resetModules();
  requestSequence = 0;
  savedEnv = {};
  for (const key of TRACKED_ENV) savedEnv[key] = process.env[key];
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0378-channel-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
});

afterEach(async () => {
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

async function seedMixedChannels(): Promise<void> {
  const db = await openProxyDb();
  // 1: MCP call with verified evidence, linked to an MCP turn.
  insertAccess(db, {
    id: 1,
    ts: T1,
    user_id: "ch_user",
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
    mcp_execution_name: "lucy_query",
    endpoint_id: "mcp-http",
    lucy_turn_id: "lucy_turn_mcp",
    ledger_seq: 1
  });
  // 2: MCP call via legacy NULL endpoint fallback, no capability identity.
  insertAccess(db, {
    id: 2,
    ts: T2,
    user_id: "ch_user",
    tool: "lucy_query",
    mcp_requested_name: "lucy_query",
    mcp_capability_id: null,
    endpoint_id: null,
    ledger_seq: 2
  });
  // 3: REST row with the same recorded tool value and forged MCP evidence; linked to a REST turn.
  insertAccess(db, {
    id: 3,
    ts: T3,
    user_id: "ch_user",
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    endpoint_id: "data-api-http",
    lucy_turn_id: "lucy_turn_rest",
    ledger_seq: 3
  });
  // 4: MCP protocol row (never part of MCP tool narrowing).
  insertAccess(db, {
    id: 4,
    ts: T3,
    user_id: "ch_user",
    tool: "tools/list",
    endpoint_id: "mcp-http",
    ledger_seq: 4
  });
  // 5: MCP business call under another capability.
  insertAccess(db, {
    id: 5,
    ts: T4,
    user_id: "ch_user",
    tool: "lucy_read_source",
    mcp_requested_name: "data_schema_get",
    mcp_capability_id: "cap.data.schema.get",
    mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
    endpoint_id: "mcp-http",
    ledger_seq: 5
  });
  // 6: REST-only tool that must disappear under channel=mcp.
  insertAccess(db, {
    id: 6,
    ts: T5,
    user_id: "ch_user",
    tool: "rest_only_tool",
    endpoint_id: "data-api-http",
    ledger_seq: 6
  });

  insertRow(db, "conversation_turns", {
    turn_id: "lucy_turn_mcp",
    user_id: "ch_user",
    client: "claude-code",
    session_id: "sess-ch",
    question_summary: "mcp turn",
    question_preview: "mcp turn",
    question_source: "reported_tool",
    created_at: T1
  });
  insertRow(db, "conversation_turns", {
    turn_id: "lucy_turn_rest",
    user_id: "ch_user",
    client: "claude-code",
    session_id: "sess-ch",
    question_summary: "rest turn",
    question_preview: "rest turn",
    question_source: "reported_tool",
    created_at: T2
  });

  // Standalone 401 sharing the same numeric id and window as call 1.
  insertRow(db, "auth_failure_log", {
    id: 1,
    ts: T1,
    reason: "bad_token",
    user_id: "ch_user",
    request_id: "auth-ch-1"
  });
}

describe("REQ-0378 S5 — channel query parsing and metadata echo", () => {
  it("parses, validates and echoes optional channel narrowing", () => {
    expect(parseToolModeQuery("", undefined, undefined, "mcp")).toMatchObject({
      ok: true,
      active: false,
      channel: "mcp",
      channelScope: "mcp"
    });
    expect(parseToolModeQuery("", undefined, undefined, "all")).toMatchObject({
      ok: true,
      active: false,
      channel: "all",
      channelScope: "all"
    });
    expect(parseToolModeQuery("", undefined, undefined, undefined)).toMatchObject({
      ok: true,
      active: false,
      channel: null,
      channelScope: null
    });
    expect(parseToolModeQuery("lucy_query", undefined, undefined, undefined)).toMatchObject({
      ok: true,
      active: true,
      explicitMode: false,
      mode: "record",
      channel: null,
      channelScope: "all"
    });
    expect(parseToolModeQuery("lucy_query", undefined, undefined, "mcp")).toMatchObject({
      ok: true,
      active: true,
      explicitMode: false,
      mode: "record",
      channel: "mcp",
      channelScope: "mcp"
    });
    expect(parseToolModeQuery("lucy_query", "record", undefined, "all")).toMatchObject({
      ok: true,
      active: true,
      mode: "record",
      channelScope: "all"
    });
    expect(parseToolModeQuery("data_query_run", "capability", undefined, "mcp")).toMatchObject({
      ok: true,
      active: true,
      mode: "capability",
      channel: "mcp",
      channelScope: "mcp"
    });
    expect(parseToolModeQuery("data_query_run", "request", undefined, "mcp")).toMatchObject({
      ok: true,
      active: true,
      mode: "request",
      channel: "mcp",
      channelScope: "mcp"
    });

    expect(parseToolModeQuery("lucy_query", "capability", undefined, "all")).toEqual({
      ok: false,
      reason: "channel_conflict"
    });
    expect(parseToolModeQuery("lucy_query", "request", undefined, "all")).toEqual({
      ok: false,
      reason: "channel_conflict"
    });
    expect(parseToolModeQuery("lucy_query", undefined, undefined, "rest")).toEqual({
      ok: false,
      reason: "invalid_channel"
    });
    expect(parseToolModeQuery("", undefined, undefined, "rest")).toEqual({
      ok: false,
      reason: "invalid_channel"
    });
    expect(parseToolModeQuery("a", undefined, undefined, ["mcp", "all"])).toEqual({
      ok: false,
      reason: "duplicate_channel"
    });
    expect(parseToolModeQuery("", undefined, undefined, ["mcp", "mcp"])).toEqual({
      ok: false,
      reason: "duplicate_channel"
    });

    const recordResolved = parseToolModeQuery("lucy_query", "record");
    expect(recordResolved.ok).toBe(true);
    if (!recordResolved.ok || !recordResolved.active) throw new Error("expected active record");
    expect(buildToolQueryMeta(recordResolved.resolved, true, "mcp").channelScope).toBe("mcp");
    expect(buildToolQueryMeta(recordResolved.resolved, true, null).channelScope).toBe("all");
    expect(buildToolQueryMeta(null, false, "mcp").channelScope).toBe("mcp");
    expect(buildToolQueryMeta(null, false, null).channelScope).toBeNull();
  });

  it("adds the MCP channel predicate only for channel=mcp narrowing", () => {
    const cols = { hasMcpRequested: true, hasMcpCapability: true, hasEndpoint: true, hasChannel: true };
    const record = buildToolFilterSql({
      alias: "access_log",
      resolved: {
        mode: "record",
        input: "lucy_query",
        mapped: false,
        capabilityId: null,
        canonicalName: null,
        matchToolValues: ["lucy_query"],
        fallbackToRecordWithinMcp: false,
        mappingVersion: MCP_TOOL_MAPPING_VERSION
      },
      cols
    });
    // Record mode itself stays channel-agnostic; channel is an optional outer narrowing.
    expect(record.conditions).toEqual(["access_log.tool = @toolFRecTool"]);
  });
});

describe("REQ-0378 S5 — trace list/facets/export channel narrowing", () => {
  it("narrows trace calls and turns without a tool and across all three modes, with echo", async () => {
    await seedMixedChannels();
    const app = await startApp();
    try {
      const base =
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&accessClass=all&limit=50`;

      const unfiltered = await inject(app, base);
      expect(unfiltered.status).toBe(200);
      expect(callIds(unfiltered.json.data)).toEqual([1, 2, 3, 5, 6]);

      // No tool + channel=mcp: only MCP tool rows, protocol and standalone 401 excluded.
      const channelOnly = await inject(app, `${base}&channel=mcp`);
      expect(channelOnly.status).toBe(200);
      expect(callIds(channelOnly.json.data)).toEqual([1, 2, 5]);
      expect(channelOnly.json.data.authFailureCount).toBe(0);
      expect(
        (channelOnly.json.data.entries as Array<{ eventType?: string }>).some(
          (entry) => entry.eventType === "auth_failure"
        )
      ).toBe(false);
      expect(channelOnly.json.data.toolQueryMeta).toMatchObject({ channelScope: "mcp" });
      expect(channelOnly.json.data.traceRead.filters).toMatchObject({ channel: "mcp" });

      // Legacy record default remains `all` (REST row included), explicit channel=mcp narrows.
      const recordAll = await inject(app, `${base}&tool=lucy_query&toolMode=record`);
      expect(recordAll.status).toBe(200);
      expect(callIds(recordAll.json.data)).toEqual([1, 2, 3]);
      expect(recordAll.json.data.toolQueryMeta).toMatchObject({
        mode: "record",
        channelScope: "all"
      });

      const recordMcp = await inject(app, `${base}&tool=lucy_query&toolMode=record&channel=mcp`);
      expect(recordMcp.status).toBe(200);
      expect(callIds(recordMcp.json.data)).toEqual([1, 2]);
      expect(recordMcp.json.data.toolQueryMeta).toMatchObject({
        mode: "record",
        channelScope: "mcp"
      });

      const capabilityMcp = await inject(
        app,
        `${base}&tool=data_query_run&toolMode=capability&channel=mcp`
      );
      expect(capabilityMcp.status).toBe(200);
      expect(callIds(capabilityMcp.json.data)).toEqual([1, 2]);
      expect(capabilityMcp.json.data.toolQueryMeta).toMatchObject({
        mode: "capability",
        channelScope: "mcp"
      });

      const requestMcp = await inject(
        app,
        `${base}&tool=data_query_run&toolMode=request&channel=mcp`
      );
      expect(requestMcp.status).toBe(200);
      expect(callIds(requestMcp.json.data)).toEqual([1]);
      expect(requestMcp.json.data.toolQueryMeta).toMatchObject({
        mode: "request",
        channelScope: "mcp"
      });

      // Trace turns inherit the same channel narrowing.
      const turnsBase =
        `/api/admin/audit/turns?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&accessClass=all&limit=50`;
      const turnsAll = await inject(app, turnsBase);
      expect(turnsAll.status).toBe(200);
      const allTurnIds = (turnsAll.json.data.entries as Array<{ id: string }>).map((e) => e.id);
      expect(allTurnIds).toEqual(expect.arrayContaining(["lucy_turn_mcp", "lucy_turn_rest"]));
      const turnsMcp = await inject(app, `${turnsBase}&channel=mcp`);
      expect(turnsMcp.status).toBe(200);
      const mcpTurnIds = (turnsMcp.json.data.entries as Array<{ id: string }>).map((e) => e.id);
      expect(mcpTurnIds).toContain("lucy_turn_mcp");
      expect(mcpTurnIds).not.toContain("lucy_turn_rest");
      expect(turnsMcp.json.data.toolQueryMeta).toMatchObject({ channelScope: "mcp" });
    } finally {
      await app.close();
    }
  }, 30_000);

  it("rejects duplicate, invalid and conflicting channel values on trace paths", async () => {
    await seedMixedChannels();
    const app = await startApp();
    try {
      const base =
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&limit=50`;
      const cases = [
        "channel=rest",
        "tool=lucy_query&toolMode=capability&channel=all",
        "tool=lucy_query&toolMode=request&channel=all",
        "tool=lucy_query&toolMode=capability&channel=mcp&channel=all",
        "channel=mcp&channel=all"
      ];
      for (const extra of cases) {
        const res = await inject(app, `${base}&${extra}`);
        expect(res.status).toBe(400);
        expect(res.json.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");
      }
    } finally {
      await app.close();
    }
  }, 30_000);

  it("applies channel=mcp to facets, keeps tool self-exclusion, and binds the token to channel", async () => {
    await seedMixedChannels();
    const app = await startApp();
    try {
      const list = await inject(
        app,
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&accessClass=all&channel=mcp&limit=50`
      );
      expect(list.status).toBe(200);
      expect(callIds(list.json.data)).toEqual([1, 2, 5]);
      const token = String(list.json.data.traceRead.readToken);
      const filters = filtersQueryParams(list.json.data.traceRead.filters);
      filters.set("traceSchema", "1");
      filters.set("view", "calls");
      filters.set("facet", "tool");
      filters.set("readToken", token);
      const facets = await inject(app, `/api/admin/audit/facets?${filters.toString()}`);
      expect(facets.status).toBe(200);
      expect(facets.json.data.toolQueryMeta).toMatchObject({ channelScope: "mcp" });
      expect(facets.json.data.values).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ value: "data_query_run", count: 2 }),
          expect.objectContaining({ value: "data_schema_get", count: 1 })
        ])
      );
      expect(
        (facets.json.data.values as Array<{ value: string }>).some(
          (entry) => entry.value === "rest_only_tool"
        )
      ).toBe(false);

      // Changing channel under the old token is rejected (not silently widened).
      const changed = new URLSearchParams(list.json.data.traceRead.filters as Record<string, string>);
      changed.set("traceSchema", "1");
      changed.set("view", "calls");
      changed.set("facet", "tool");
      changed.set("channel", "all");
      changed.set("readToken", token);
      const conflict = await inject(app, `/api/admin/audit/facets?${changed.toString()}`);
      expect(conflict.status).toBe(400);
      expect(conflict.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

      // Record + channel=mcp tool facet keeps channel narrowing after omitting tool itself.
      const recordList = await inject(
        app,
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&accessClass=all` +
          `&tool=lucy_query&toolMode=record&channel=mcp&limit=50`
      );
      expect(recordList.status).toBe(200);
      const recordFilters = filtersQueryParams(recordList.json.data.traceRead.filters);
      recordFilters.set("traceSchema", "1");
      recordFilters.set("view", "calls");
      recordFilters.set("facet", "tool");
      recordFilters.set("readToken", String(recordList.json.data.traceRead.readToken));
      const recordFacet = await inject(app, `/api/admin/audit/facets?${recordFilters.toString()}`);
      expect(recordFacet.status).toBe(200);
      expect(recordFacet.json.data.values).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ value: "data_query_run", count: 2 }),
          expect.objectContaining({ value: "data_schema_get", count: 1 })
        ])
      );
      expect(
        (recordFacet.json.data.values as Array<{ value: string }>).some(
          (entry) => entry.value === "rest_only_tool"
        )
      ).toBe(false);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("reuses the channel-bound snapshot token for filtered CSV exports and echoes headers", async () => {
    await seedMixedChannels();
    const app = await startApp();
    try {
      // Trace export with record + channel=mcp.
      const recordList = await inject(
        app,
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&accessClass=all` +
          `&tool=lucy_query&toolMode=record&channel=mcp&limit=50`
      );
      expect(recordList.status).toBe(200);
      const recordParams = filtersQueryParams(recordList.json.data.traceRead.filters);
      recordParams.set("traceSchema", "1");
      recordParams.set("readToken", String(recordList.json.data.traceRead.readToken));
      recordParams.set("limit", "50");
      const recordExport = await inject(app, `/api/admin/audit/export?${recordParams.toString()}`);
      expect(recordExport.status).toBe(200);
      expect(recordExport.headers["x-mcp-tool-mode"]).toBe("record");
      expect(recordExport.headers["x-mcp-tool-channel"]).toBe("mcp");
      expect(recordExport.headers["x-mcp-tool-mapping-version"]).toBe(MCP_TOOL_MAPPING_VERSION);
      expect(recordExport.headers["x-mcp-tool-input"]).toBe(encodeURIComponent("lucy_query"));
      expect(csvIds(recordExport.body)).toEqual([1, 2]);

      // Trace export with no tool + channel=mcp narrows and still echoes channel.
      const channelList = await inject(
        app,
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&accessClass=all&channel=mcp&limit=50`
      );
      expect(channelList.status).toBe(200);
      const channelParams = filtersQueryParams(channelList.json.data.traceRead.filters);
      channelParams.set("traceSchema", "1");
      channelParams.set("readToken", String(channelList.json.data.traceRead.readToken));
      channelParams.set("limit", "50");
      const channelExport = await inject(app, `/api/admin/audit/export?${channelParams.toString()}`);
      expect(channelExport.status).toBe(200);
      expect(channelExport.headers["x-mcp-tool-channel"]).toBe("mcp");
      expect(csvIds(channelExport.body)).toEqual([1, 2, 5]);

      // Channel change under the old token fails before export.
      const tampered = new URLSearchParams(channelParams);
      tampered.set("channel", "all");
      const tamperedExport = await inject(app, `/api/admin/audit/export?${tampered.toString()}`);
      expect(tamperedExport.status).toBe(400);
      expect(tamperedExport.json.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

      // Trace turns export with no tool + channel=mcp excludes the REST-only turn.
      const turnsList = await inject(
        app,
        `/api/admin/audit/turns?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&accessClass=all&channel=mcp&limit=50`
      );
      expect(turnsList.status).toBe(200);
      const turnsParams = filtersQueryParams(turnsList.json.data.traceRead.filters);
      turnsParams.set("traceSchema", "1");
      turnsParams.set("readToken", String(turnsList.json.data.traceRead.readToken));
      const turnsExport = await inject(app, `/api/admin/audit/turns/export?${turnsParams.toString()}`);
      expect(turnsExport.status).toBe(200);
      expect(turnsExport.headers["x-mcp-tool-channel"]).toBe("mcp");
      expect(turnsExport.body).toContain("lucy_turn_mcp");
      expect(turnsExport.body).not.toContain("lucy_turn_rest");
    } finally {
      await app.close();
    }
  }, 30_000);
});

describe("REQ-0378 S5 — legacy list/export channel narrowing", () => {
  it("narrows legacy calls/turns/export and keeps old record default all", async () => {
    await seedMixedChannels();
    const app = await startApp();
    try {
      const base =
        `/api/admin/audit?since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&limit=50`;

      const channelOnly = await inject(app, `${base}&channel=mcp`);
      expect(channelOnly.status).toBe(200);
      expect(callIds(channelOnly.json.data)).toEqual([1, 2, 5]);
      expect(channelOnly.json.data.toolQueryMeta).toMatchObject({ channelScope: "mcp" });
      expect(channelOnly.json.data.authFailureCount).toBe(0);

      const legacyBookmark = await inject(app, `${base}&tool=lucy_query`);
      expect(legacyBookmark.status).toBe(200);
      expect(callIds(legacyBookmark.json.data)).toEqual([1, 2, 3]);
      expect(legacyBookmark.json.data.toolQueryMeta).toMatchObject({
        mode: "record",
        explicitMode: false,
        channelScope: "all"
      });

      const legacyBookmarkChannel = await inject(app, `${base}&tool=lucy_query&channel=mcp`);
      expect(legacyBookmarkChannel.status).toBe(200);
      expect(callIds(legacyBookmarkChannel.json.data)).toEqual([1, 2]);
      expect(legacyBookmarkChannel.json.data.toolQueryMeta).toMatchObject({
        mode: "record",
        explicitMode: false,
        channelScope: "mcp"
      });

      const capabilityMcp = await inject(
        app,
        `${base}&tool=data_query_run&toolMode=capability&channel=mcp`
      );
      expect(capabilityMcp.status).toBe(200);
      expect(callIds(capabilityMcp.json.data)).toEqual([1, 2]);

      // Legacy legacy turns list honors channel even without user/tool filters.
      const turns = await inject(
        app,
        `/api/admin/audit/turns?since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&channel=mcp&limit=50`
      );
      expect(turns.status).toBe(200);
      const legacyTurnIds = (turns.json.data.entries as Array<{ id: string }>).map((e) => e.id);
      expect(legacyTurnIds).toContain("lucy_turn_mcp");
      expect(legacyTurnIds).not.toContain("lucy_turn_rest");
      expect(turns.json.data.toolQueryMeta).toMatchObject({ channelScope: "mcp" });

      // Legacy filtered calls export narrows and echoes the channel header.
      const exportRes = await inject(
        app,
        `/api/admin/audit/export?since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user` +
          `&tool=lucy_query&toolMode=record&channel=mcp`
      );
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers["x-mcp-tool-mode"]).toBe("record");
      expect(exportRes.headers["x-mcp-tool-channel"]).toBe("mcp");
      expect(csvIds(exportRes.body)).toEqual([1, 2]);

      const exportChannelOnly = await inject(
        app,
        `/api/admin/audit/export?since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&channel=mcp`
      );
      expect(exportChannelOnly.status).toBe(200);
      expect(exportChannelOnly.headers["x-mcp-tool-channel"]).toBe("mcp");
      expect(csvIds(exportChannelOnly.body)).toEqual([1, 2, 5]);

      // Legacy turns export with channel=mcp excludes the REST-only turn.
      const turnsExport = await inject(
        app,
        `/api/admin/audit/turns/export?since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&channel=mcp`
      );
      expect(turnsExport.status).toBe(200);
      expect(turnsExport.headers["x-mcp-tool-channel"]).toBe("mcp");
      expect(turnsExport.body).toContain("lucy_turn_mcp");
      expect(turnsExport.body).not.toContain("lucy_turn_rest");
    } finally {
      await app.close();
    }
  }, 30_000);

  it("rejects duplicate, invalid and conflicting channel values on legacy paths", async () => {
    await seedMixedChannels();
    const app = await startApp();
    try {
      const base =
        `/api/admin/audit?since=${encodeURIComponent(WINDOW_SINCE)}` +
        `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=ch_user&limit=50`;
      const cases: Array<[string, string]> = [
        ["channel=rest", "invalid_channel"],
        ["tool=lucy_query&toolMode=capability&channel=all", "channel_conflict"],
        ["tool=lucy_query&toolMode=request&channel=all", "channel_conflict"],
        ["tool=lucy_query&toolMode=capability&channel=mcp&channel=all", "duplicate_channel"],
        ["channel=mcp&channel=all", "duplicate_channel"]
      ];
      for (const [extra, reason] of cases) {
        const res = await inject(app, `${base}&${extra}`);
        expect(res.status).toBe(400);
        expect(res.json.error.code).toBe("AUDIT_QUERY_INVALID");
        expect(res.json.error.detail.reason).toBe(reason);
      }
      const exportInvalid = await inject(
        app,
        `/api/admin/audit/export?since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&channel=rest`
      );
      expect(exportInvalid.status).toBe(400);
      expect(exportInvalid.json.error.code).toBe("AUDIT_QUERY_INVALID");
    } finally {
      await app.close();
    }
  }, 30_000);
});

describe("REQ-0378 S5 — trace query core channel narrowing", () => {
  it("matches the same channel set on calls and facets in-process", async () => {
    await seedMixedChannels();
    const db = await openProxyDb();
    const filters: CanonicalFilters = {
      since: WINDOW_SINCE,
      until: WINDOW_UNTIL,
      accessClass: "all",
      user: "ch_user",
      channel: "mcp"
    };
    const outcome = runTraceCallsQueryCore({
      database: db,
      reader: null,
      filters,
      watermark: makeWatermark(db),
      fresh: false,
      liveOperationIds: new Set<string>(),
      asOfMs: Date.now(),
      asOfIso: new Date().toISOString(),
      writeHealthFailures: null,
      inferredRebuild: null,
      limit: 50,
      offset: 0,
      token: "",
      wantsStep: false,
      stepEventId: null
    } satisfies TraceCallsQueryInput);
    expect(outcome.kind).toBe("ok");
    const data = outcome.kind === "ok" ? (outcome.data as Record<string, any>) : null;
    expect(data?.toolQueryMeta).toMatchObject({ channelScope: "mcp" });
    expect(
      (data!.entries as Array<{ id: number; eventType?: string }>)
        .filter((entry) => entry.eventType !== "auth_failure")
        .map((entry) => Number(entry.id))
        .sort((a, b) => a - b)
    ).toEqual([1, 2, 5]);

    const facets = runTraceFacetsQueryCore({
      database: db,
      reader: null,
      view: "calls",
      facet: "tool",
      filters,
      watermark: makeWatermark(db),
      liveOperationIds: new Set<string>(),
      asOfMs: Date.now(),
      asOfIso: new Date().toISOString()
    });
    expect(facets.kind).toBe("ok");
    const facetData = facets.kind === "ok" ? (facets.data as { status: string; values: Array<{ value: string; count: number }> }) : null;
    expect(facetData?.status).toBe("ready");
    expect(facetData?.values).toEqual(
      expect.arrayContaining([
        { value: "data_query_run", count: 2 },
        { value: "data_schema_get", count: 1 }
      ])
    );
    expect(facetData?.values.some((entry) => entry.value === "rest_only_tool")).toBe(false);
  });
});
