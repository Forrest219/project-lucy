/**
 * REQ-0378 Batch C — audit/trace search modes, facets, exports and call monitor.
 *
 * Covers SC-01..05, SC-12, SC-13 and legacy-schema compatibility for the shared
 * `admin/audit-tool-filter-sql.ts` predicate.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TraceReadWatermark } from "../../src/lib/audit-inquiry-trace-contract.js";
import { MCP_TOOL_MAPPING_VERSION } from "../mcp/tool-name-projection.js";
import {
  buildToolFilterSql,
  detectAccessLogToolColumns,
  parseToolModeQuery
} from "../admin/audit-tool-filter-sql.js";
import {
  runTraceCallsQueryCore,
  runTraceFacetsQueryCore,
  type CanonicalFilters,
  type TraceCallsQueryInput
} from "../admin/audit-inquiry-trace-query-core.js";
import { collectUsageRows } from "../admin/reconciliation-execution-core.js";
import { performExportV2 } from "../admin/audit-export-v2.js";
import { readMembershipGeneration } from "../admin/audit-inquiry-serial.js";
import { aggregateCalls } from "../ops/call-monitor-aggregate.js";
import type { ReconciliationContext } from "../admin/reconciliation-context.js";

const WINDOW_SINCE = "2026-12-31T00:00:00.000Z";
const WINDOW_UNTIL = "2027-01-01T00:00:00.000Z";
const BASE_TS = "2026-12-31T12:00:00.000Z";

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

function insertRow(
  db: Database.Database,
  table: string,
  row: Record<string, unknown>
): void {
  const available = tableColumns(db, table);
  const cols = Object.keys(row).filter((col) => available.has(col));
  const sql = `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((c) => `@${c}`).join(", ")})`;
  db.prepare(sql).run(row as Record<string, unknown>);
}

function insertAccess(db: Database.Database, overrides: Record<string, unknown> = {}): void {
  requestSequence += 1;
  insertRow(db, "access_log", {
    ts: BASE_TS,
    user_id: "sim_monitor",
    tool: "lucy_query",
    tables: null,
    outcome: "ok",
    duration_ms: 5,
    request_id: `req-378-${requestSequence}`,
    endpoint_id: null,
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

function makeWatermark(overrides: Partial<TraceReadWatermark> = {}): TraceReadWatermark {
  const now = new Date().toISOString();
  return {
    maxCallId: 1_000_000,
    maxInquiryNo: 1_000_000,
    maxAuthFailureId: 1_000_000,
    maxLedgerSeq: 0,
    sopCursor: 0,
    asOfNow: now,
    liveReadSeq: 0,
    membershipGeneration: 0,
    bootId: "boot-req0378-c",
    issuedAt: now,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    ...overrides
  };
}

function runCallsCore(
  database: Database.Database,
  tool: string | undefined,
  toolMode: string | undefined,
  extra: Partial<CanonicalFilters> = {}
) {
  const filters: CanonicalFilters = {
    since: WINDOW_SINCE,
    until: WINDOW_UNTIL,
    accessClass: "all",
    includeAuthFailures: "0",
    ...(tool !== undefined ? { tool } : {}),
    ...(toolMode !== undefined ? { toolMode } : {}),
    ...extra
  };
  const outcome = runTraceCallsQueryCore({
    database,
    reader: null,
    filters,
    watermark: makeWatermark({
      membershipGeneration: readMembershipGeneration(database)
    }),
    fresh: false,
    liveOperationIds: new Set<string>(),
    asOfMs: Date.now(),
    asOfIso: new Date().toISOString(),
    writeHealthFailures: null,
    inferredRebuild: null,
    limit: 500,
    offset: 0,
    token: "",
    wantsStep: false,
    stepEventId: null
  } satisfies TraceCallsQueryInput);
  if (outcome.kind !== "ok") {
    throw new Error(`unexpected trace core outcome: ${outcome.kind}`);
  }
  return outcome.data as Record<string, any>;
}

function idsOf(data: Record<string, any>): number[] {
  return (data.entries as Array<{ id: number; eventType?: string }>)
    .filter((entry) => entry.eventType !== "auth_failure")
    .map((entry) => Number(entry.id))
    .sort((a, b) => a - b);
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

async function injectJson(
  app: Awaited<ReturnType<typeof startApp>>,
  url: string
): Promise<{ status: number; headers: Record<string, unknown>; body: any }> {
  const res = await app.inject({ method: "GET", url });
  let body: any;
  try {
    body = res.json();
  } catch {
    body = undefined;
  }
  return { status: res.statusCode, headers: res.headers as Record<string, unknown>, body };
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

beforeEach(async () => {
  vi.resetModules();
  requestSequence = 0;
  savedEnv = {};
  for (const key of TRACKED_ENV) savedEnv[key] = process.env[key];
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0378-c-"));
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

describe("REQ-0378 Batch C — SC-01 fixed-window replica", () => {
  it("matches canonical and legacy capability searches on legacy API and trace core", async () => {
    const db = await openProxyDb();
    let expectedId = 0;
    const insertMany = (count: number, user: string, tool: string, ts = BASE_TS) => {
      for (let i = 0; i < count; i += 1) {
        expectedId += 1;
        insertAccess(db, { id: expectedId, user_id: user, tool, ts });
      }
    };
    insertMany(181, "sim_monitor", "lucy_query");
    insertMany(43, "sim_monitor", "lucy_catalog");
    insertMany(45, "sim_monitor", "lucy_read_source");
    // Out-of-window and other-agent rows must never leak into the result.
    insertMany(3, "sim_monitor", "lucy_query", "2026-12-30T12:00:00.000Z");
    insertMany(5, "other_agent", "lucy_query");
    const totalRows = expectedId;

    const pairs = [
      { canonical: "data_query_run", legacy: "lucy_query", expected: 181 },
      { canonical: "data_catalog_list", legacy: "lucy_catalog", expected: 43 },
      { canonical: "data_schema_get", legacy: "lucy_read_source", expected: 45 }
    ] as const;

    const app = await startApp();
    try {
      const union = new Set<number>();
      for (const pair of pairs) {
        const coreCanonical = runCallsCore(db, pair.canonical, "capability", { user: "sim_monitor" });
        const coreLegacy = runCallsCore(db, pair.legacy, "capability", { user: "sim_monitor" });
        const coreLegacyRecord = runCallsCore(db, pair.legacy, undefined, { user: "sim_monitor" });
        expect(idsOf(coreCanonical)).toHaveLength(pair.expected);
        expect(idsOf(coreLegacy)).toEqual(idsOf(coreCanonical));
        expect(idsOf(coreLegacyRecord)).toEqual(idsOf(coreCanonical));
        expect(coreCanonical.toolQueryMeta).toMatchObject({
          mode: "capability",
          mapped: true,
          canonicalName: pair.canonical,
          mappingVersion: MCP_TOOL_MAPPING_VERSION,
          channelScope: "mcp"
        });
        expect(coreCanonical.supportedToolModes).toEqual(["capability", "request", "record"]);
        expect(coreCanonical.mappingVersion).toBe(MCP_TOOL_MAPPING_VERSION);

        for (const [queryName, expectedCore] of [
          [pair.canonical, coreCanonical],
          [pair.legacy, coreLegacy]
        ] as const) {
          const apiUrl = `/api/admin/audit?since=${encodeURIComponent(WINDOW_SINCE)}&until=${encodeURIComponent(WINDOW_UNTIL)}&user=sim_monitor&tool=${queryName}&toolMode=capability&includeAuthFailures=0&limit=500`;
          const res = await injectJson(app, apiUrl);
          expect(res.status).toBe(200);
          const entries = res.body.data.entries as Array<Record<string, any>>;
          const ids = entries
            .map((entry) => Number(entry.id))
            .sort((a, b) => a - b);
          expect(ids).toEqual(idsOf(expectedCore));
          expect(ids).toHaveLength(pair.expected);
          expect(res.body.data.toolQueryMeta).toMatchObject({
            mode: "capability",
            canonicalName: pair.canonical,
            mappingVersion: MCP_TOOL_MAPPING_VERSION
          });
          expect(res.body.data.supportedToolModes).toEqual(["capability", "request", "record"]);
          expect(res.body.data.mappingVersion).toBe(MCP_TOOL_MAPPING_VERSION);
          const first = entries[0]!;
          expect(first.tool).toBe(pair.legacy);
          expect(first.toolDisplay).toMatchObject({
            displayName: pair.canonical,
            canonicalName: pair.canonical,
            recordedTool: pair.legacy,
            evidenceState: "legacy_mapped",
            requestedNameKnown: false
          });
          for (const id of ids) union.add(id);
        }
      }
      expect(union.size).toBe(269);
      // Out-of-window / other-agent rows are not part of the union.
      const outOfScope = (
        db
          .prepare(
            `SELECT id FROM access_log WHERE user_id = 'other_agent' OR ts < ?`
          )
          .all(WINDOW_SINCE) as Array<{ id: number }>
      ).map((row) => Number(row.id));
      expect(outOfScope).toHaveLength(8);
      expect(outOfScope.some((id) => union.has(id))).toBe(false);
      expect(totalRows).toBe(277);
    } finally {
      await app.close();
    }
  }, 30_000);
});

describe("REQ-0378 Batch C — SC-02/SC-03 search modes", () => {
  it("separates verified request names, recorded tool values, unmapped and protocol rows", async () => {
    const db = await openProxyDb();
    insertAccess(db, {
      id: 1,
      user_id: "mix_user",
      tool: "lucy_query",
      mcp_requested_name: "data_query_run",
      mcp_capability_id: "cap.data.query.run",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: "lucy_query",
      endpoint_id: "mcp-http"
    });
    insertAccess(db, {
      id: 2,
      user_id: "mix_user",
      tool: "lucy_query",
      mcp_requested_name: "lucy_query",
      mcp_capability_id: "cap.data.query.run",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      endpoint_id: "mcp-http"
    });
    insertAccess(db, { id: 3, user_id: "mix_user", tool: "lucy_query", endpoint_id: "mcp-http" });
    insertAccess(db, {
      id: 4,
      user_id: "mix_user",
      tool: "custom_tool",
      mcp_requested_name: "custom_tool",
      endpoint_id: "mcp-http"
    });
    insertAccess(db, {
      id: 5,
      user_id: "mix_user",
      tool: "tools/list",
      endpoint_id: "mcp-http"
    });
    insertAccess(db, {
      id: 6,
      user_id: "mix_user",
      tool: "data_detail_fetch",
      mcp_requested_name: "data_detail_fetch",
      endpoint_id: "mcp-http"
    });

    // capability maps canonical and legacy input to one bounded historical set.
    expect(idsOf(runCallsCore(db, "data_query_run", "capability"))).toEqual([1, 2, 3]);
    expect(idsOf(runCallsCore(db, "lucy_query", "capability"))).toEqual([1, 2, 3]);
    // data_detail_fetch must not absorb lucy_query (grant name is not an alias).
    expect(idsOf(runCallsCore(db, "data_detail_fetch", "capability"))).toEqual([6]);
    expect(idsOf(runCallsCore(db, "data_detail_fetch", "capability"))).not.toContain(1);

    // request mode only matches verified non-null mcp_requested_name rows.
    expect(idsOf(runCallsCore(db, "data_query_run", "request"))).toEqual([1]);
    expect(idsOf(runCallsCore(db, "lucy_query", "request"))).toEqual([2]);
    expect(idsOf(runCallsCore(db, "custom_tool", "request"))).toEqual([4]);
    expect(idsOf(runCallsCore(db, "data_query_run", "request"))).not.toContain(3);

    // record mode matches only the recorded tool column (legacy omitted toolMode identical).
    expect(idsOf(runCallsCore(db, "lucy_query", "record"))).toEqual([1, 2, 3]);
    expect(idsOf(runCallsCore(db, "lucy_query", undefined))).toEqual([1, 2, 3]);
    expect(idsOf(runCallsCore(db, "data_query_run", "record"))).toEqual([]);
    expect(idsOf(runCallsCore(db, "custom_tool", "record"))).toEqual([4]);
    expect(idsOf(runCallsCore(db, "custom_tool", undefined))).toEqual([4]);

    // Unmapped capability input is an MCP-scoped exact record-value search.
    expect(idsOf(runCallsCore(db, "custom_tool", "capability"))).toEqual([4]);
    expect(runCallsCore(db, "custom_tool", "capability").toolQueryMeta).toMatchObject({
      mode: "capability",
      mapped: false,
      fallbackToRecordWithinMcp: true,
      channelScope: "mcp"
    });

    // toolDisplay distinguishes evidence states; recorded `tool` stays verbatim.
    const rows = runCallsCore(db, "lucy_query", "record").entries as Array<Record<string, any>>;
    const byId = new Map(rows.map((row) => [Number(row.id), row]));
    expect(byId.get(1)!.tool).toBe("lucy_query");
    expect(byId.get(1)!.toolDisplay).toMatchObject({
      displayName: "data_query_run",
      evidenceState: "verified",
      requestedName: "data_query_run",
      requestedNameKnown: true,
      executionName: "lucy_query"
    });
    expect(byId.get(2)!.toolDisplay).toMatchObject({
      displayName: "data_query_run",
      evidenceState: "verified",
      requestedName: "lucy_query"
    });
    expect(byId.get(3)!.toolDisplay).toMatchObject({
      displayName: "data_query_run",
      evidenceState: "legacy_mapped",
      requestedNameKnown: false,
      requestedName: null,
      recordedTool: "lucy_query"
    });
    expect(byId.get(3)!.mcpRequestedName).toBeNull();
  });
});

describe("REQ-0378 Batch C — SC-04 / SC-13 tool modes, facets and 401 boundary", () => {
  it("validates toolMode parameters and enforces the auth-failure conflict", () => {
    expect(parseToolModeQuery(["a", "b"], "capability")).toEqual({
      ok: false,
      reason: "duplicate_tool"
    });
    expect(parseToolModeQuery("a", ["capability", "record"])).toEqual({
      ok: false,
      reason: "duplicate_tool_mode"
    });
    expect(parseToolModeQuery("", "capability")).toEqual({
      ok: false,
      reason: "tool_mode_without_tool"
    });
    expect(parseToolModeQuery("lucy_query", "bogus")).toEqual({
      ok: false,
      reason: "invalid_tool_mode"
    });
    expect(parseToolModeQuery("lucy_query", "capability", "1")).toEqual({
      ok: false,
      reason: "tool_mode_auth_failures_conflict"
    });
    expect(parseToolModeQuery("lucy_query", undefined)).toMatchObject({
      ok: true,
      active: true,
      explicitMode: false,
      mode: "record"
    });
  });

  it("counts a multi-alias turn once per capability bucket and excludes standalone 401 rows", async () => {
    const db = await openProxyDb();
    insertRow(db, "conversation_turns", {
      turn_id: "lucy_turn_multi",
      user_id: "trace_user",
      client: "claude-code",
      session_id: "sess-378",
      question_summary: "multi alias turn",
      question_preview: "multi alias turn",
      question_source: "reported_tool",
      created_at: BASE_TS
    });
    insertAccess(db, {
      id: 1,
      user_id: "trace_user",
      tool: "lucy_query",
      mcp_requested_name: "lucy_query",
      mcp_capability_id: "cap.data.query.run",
      endpoint_id: "mcp-http",
      lucy_turn_id: "lucy_turn_multi"
    });
    insertAccess(db, {
      id: 2,
      user_id: "trace_user",
      tool: "lucy_read_source",
      mcp_requested_name: "data_schema_get",
      mcp_capability_id: "cap.data.schema.get",
      endpoint_id: "mcp-http",
      lucy_turn_id: "lucy_turn_multi"
    });
    insertAccess(db, {
      id: 3,
      user_id: "trace_user",
      tool: "lucy_freshness",
      endpoint_id: "mcp-http",
      lucy_turn_id: "lucy_turn_multi"
    });
    // Same numeric id in auth_failure_log — must never mix into explicit tool modes.
    insertRow(db, "auth_failure_log", {
      id: 1,
      ts: BASE_TS,
      reason: "bad_token",
      user_id: "trace_user",
      request_id: "auth-1"
    });

    for (const [tool, toolMode] of [
      ["lucy_query", "capability"],
      ["lucy_query", "request"],
      ["lucy_query", "record"]
    ] as const) {
      const data = runCallsCore(db, tool, toolMode);
      expect(idsOf(data)).toEqual([1]);
      expect(data.entries.every((entry: any) => entry.eventType === "call")).toBe(true);
      expect(data.authFailureCount).toBe(0);
    }
    // Explicit toolMode overrides includeAuthFailures=1 inside the core merge.
    const forced = runCallsCore(db, "lucy_query", "capability", { includeAuthFailures: "1" });
    expect(forced.authFailureCount).toBe(0);
    expect(idsOf(forced)).toEqual([1]);

    const membershipGeneration = readMembershipGeneration(db);
    const facets = runTraceFacetsQueryCore({
      database: db,
      reader: null,
      view: "turns",
      facet: "tool",
      filters: {
        since: WINDOW_SINCE,
        until: WINDOW_UNTIL,
        accessClass: "all",
        tool: "lucy_query",
        toolMode: "capability",
        includeAuthFailures: "0"
      },
      watermark: makeWatermark({ membershipGeneration }),
      liveOperationIds: new Set<string>(),
      asOfMs: Date.now(),
      asOfIso: new Date().toISOString()
    });
    expect(facets.kind).toBe("ok");
    const values = (facets as { kind: "ok"; data: { status: string; values: Array<{ value: string; count: number }> } }).data.values;
    expect(values).toEqual(
      expect.arrayContaining([
        { value: "data_schema_get", count: 1 },
        { value: "data_query_run", count: 1 }
      ])
    );
    // Self-exclusion: the tool facet removes the tool filter dimension.
    expect(values.find((entry) => entry.value === "data_schema_get")?.count).toBe(1);

    // HTTP handlers: 400 on invalid / conflicting params and metadata echo.
    const app = await startApp();
    try {
      const base = `traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}&until=${encodeURIComponent(WINDOW_UNTIL)}`;
      const invalid = await injectJson(
        app,
        `/api/admin/audit?${base}&tool=lucy_query&toolMode=bogus`
      );
      expect(invalid.status).toBe(400);
      expect(invalid.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");

      const missingTool = await injectJson(
        app,
        `/api/admin/audit?${base}&toolMode=capability`
      );
      expect(missingTool.status).toBe(400);
      expect(missingTool.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");

      const conflict = await injectJson(
        app,
        `/api/admin/audit?${base}&tool=lucy_query&toolMode=capability&includeAuthFailures=1`
      );
      expect(conflict.status).toBe(400);
      expect(conflict.body.error.code).toBe("AUDIT_TRACE_QUERY_INVALID");

      const legacyInvalid = await injectJson(
        app,
        `/api/admin/audit?since=${encodeURIComponent(WINDOW_SINCE)}&until=${encodeURIComponent(WINDOW_UNTIL)}&tool=lucy_query&toolMode=bogus`
      );
      expect(legacyInvalid.status).toBe(400);
      expect(legacyInvalid.body.error.code).toBe("AUDIT_QUERY_INVALID");

      const legacyRecord = await injectJson(
        app,
        `/api/admin/audit?since=${encodeURIComponent(WINDOW_SINCE)}&until=${encodeURIComponent(WINDOW_UNTIL)}&user=trace_user&tool=lucy_query&toolMode=record&limit=50`
      );
      expect(legacyRecord.status).toBe(200);
      expect(legacyRecord.body.data.toolQueryMeta).toMatchObject({
        mode: "record",
        explicitMode: true,
        input: "lucy_query",
        channelScope: "all",
        mappingVersion: MCP_TOOL_MAPPING_VERSION
      });
      expect(legacyRecord.body.data.supportedToolModes).toEqual(["capability", "request", "record"]);
      expect(legacyRecord.body.data.entries[0].toolDisplay).toBeDefined();

      // Trace calls list echoes metadata and excludes the same-id 401 row.
      const traceCalls = await injectJson(
        app,
        `/api/admin/audit?${base}&limit=50&tool=lucy_query&toolMode=capability`
      );
      expect(traceCalls.status).toBe(200);
      expect(traceCalls.body.data.toolQueryMeta).toMatchObject({
        mode: "capability",
        canonicalName: "data_query_run",
        channelScope: "mcp"
      });
      expect(traceCalls.body.data.supportedToolModes).toEqual(["capability", "request", "record"]);
      expect(traceCalls.body.data.authFailureCount).toBe(0);
      expect(idsOf(traceCalls.body.data)).toEqual([1]);
      expect(
        traceCalls.body.data.entries.some((entry: any) => entry.eventType === "auth_failure")
      ).toBe(false);

      // Trace turns list + tool facet via readToken.
      const turnsList = await injectJson(
        app,
        `/api/admin/audit/turns?${base}&limit=50&tool=lucy_query&toolMode=capability&accessClass=all`
      );
      expect(turnsList.status).toBe(200);
      expect(turnsList.body.data.toolQueryMeta).toMatchObject({
        mode: "capability",
        canonicalName: "data_query_run"
      });
      expect((turnsList.body.data.entries as any[]).map((entry) => entry.id)).toEqual([
        "lucy_turn_multi"
      ]);
      const readToken = String(turnsList.body.data.traceRead.readToken);
      const facetParams = filtersQueryParams(turnsList.body.data.traceRead.filters);
      facetParams.set("traceSchema", "1");
      facetParams.set("view", "turns");
      facetParams.set("facet", "tool");
      facetParams.set("readToken", readToken);
      const facetsHttp = await injectJson(app, `/api/admin/audit/facets?${facetParams.toString()}`);
      expect(facetsHttp.status).toBe(200);
      expect(facetsHttp.body.data.toolQueryMeta).toMatchObject({ mode: "capability" });
      expect(facetsHttp.body.data.supportedToolModes).toEqual(["capability", "request", "record"]);
      expect(facetsHttp.body.data.values).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ value: "data_schema_get", count: 1 }),
          expect.objectContaining({ value: "data_query_run", count: 1 })
        ])
      );
      // Changing toolMode invalidates the old token.
      const tampered = filtersQueryParams(turnsList.body.data.traceRead.filters);
      tampered.set("traceSchema", "1");
      tampered.set("view", "turns");
      tampered.set("facet", "tool");
      tampered.set("toolMode", "record");
      tampered.set("readToken", readToken);
      const tamperedRes = await injectJson(app, `/api/admin/audit/facets?${tampered.toString()}`);
      expect(tamperedRes.status).toBe(400);
      expect(tamperedRes.body.error.code).toBe("AUDIT_READ_TOKEN_INVALID");

      // Filtered list exports preserve columns and echo the mode headers.
      const exportRes = await app.inject({
        method: "GET",
        url: `/api/admin/audit/export?since=${encodeURIComponent(WINDOW_SINCE)}&until=${encodeURIComponent(WINDOW_UNTIL)}&user=trace_user&tool=lucy_query&toolMode=capability&limit=100`
      });
      expect(exportRes.statusCode).toBe(200);
      expect(exportRes.headers["x-lucy-tool-mode"]).toBe("capability");
      expect(exportRes.headers["x-lucy-tool-mapping-version"]).toBe(MCP_TOOL_MAPPING_VERSION);
      expect(exportRes.body).toContain("lucy_query");
      expect(exportRes.body.split("\n").filter((line) => line.trim().length > 0)).toHaveLength(2);

      const turnsExport = await app.inject({
        method: "GET",
        url: `/api/admin/audit/turns/export?since=${encodeURIComponent(WINDOW_SINCE)}&until=${encodeURIComponent(WINDOW_UNTIL)}&user=trace_user&tool=lucy_query&toolMode=capability`
      });
      expect(turnsExport.statusCode).toBe(200);
      expect(turnsExport.headers["x-lucy-tool-mode"]).toBe("capability");
      expect(turnsExport.headers["x-lucy-tool-mapping-version"]).toBe(MCP_TOOL_MAPPING_VERSION);
      expect(turnsExport.body).toContain("lucy_turn_multi");
    } finally {
      await app.close();
    }
  }, 30_000);
});

describe("REQ-0378 Batch C — SC-05 call monitor capability grouping", () => {
  it("merges split aliases into one capability bucket before top-10 truncation", () => {
    const db = new Database(":memory:");
    try {
      db.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL,
          user_id TEXT NOT NULL,
          tool TEXT NOT NULL,
          outcome TEXT NOT NULL,
          duration_ms INTEGER NOT NULL,
          request_id TEXT NOT NULL,
          trace_id TEXT,
          decision_reason TEXT,
          eval_mark INTEGER,
          args_summary TEXT,
          ingress_kind TEXT,
          error_detail TEXT,
          endpoint_id TEXT,
          channel TEXT,
          mcp_requested_name TEXT,
          mcp_capability_id TEXT,
          mcp_mapping_version TEXT,
          mcp_execution_name TEXT
        )
      `);
      const now = new Date("2027-01-01T12:00:00.000Z");
      const ts = now.toISOString();
      let seq = 0;
      const add = (tool: string, count: number, overrides: Record<string, unknown> = {}) => {
        for (let i = 0; i < count; i += 1) {
          seq += 1;
          insertAccess(db, {
            ts,
            user_id: "ops_agent",
            tool,
            outcome: "ok",
            duration_ms: 20,
            request_id: `cm-${seq}`,
            endpoint_id: "mcp-http",
            ...overrides
          });
        }
      };
      for (let i = 0; i < 10; i += 1) add(`other_tool_${i}`, 5);
      add("lucy_read_source", 3);
      add("lucy_freshness", 4);
      add("lucy_read_source", 1, {
        outcome: "error",
        decision_reason: "upstream_error",
        mcp_requested_name: "data_schema_get",
        mcp_capability_id: "cap.data.schema.get",
        mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
        mcp_execution_name: "lucy_read_source"
      });

      const snapshot = aggregateCalls(
        db,
        {
          dbPath: ":memory:",
          range: "24h",
          now,
          thresholds: { p95LatencyMs: 1000, maxErrorRate: 1, maxDeniedRate: 1 }
        },
        process.pid
      );
      expect(snapshot.traffic.businessCalls).toBe(58);
      expect(snapshot.traffic.errorCalls).toBe(1);
      expect(snapshot.topTools).toHaveLength(10);
      expect(snapshot.topTools[0]).toMatchObject({
        tool: "data_schema_get",
        calls: 8,
        errors: 1,
        denied: 0,
        canonicalName: "data_schema_get",
        capabilityId: "cap.data.schema.get",
        recordedTools: ["lucy_freshness", "lucy_read_source"]
      });
      expect(snapshot.topTools.slice(1).every((item) => item.calls === 5)).toBe(true);
      expect(snapshot.topTools.some((item) => item.tool === "lucy_read_source")).toBe(false);
      expect(snapshot.recentFailures).toHaveLength(1);
      expect(snapshot.recentFailures[0]).toMatchObject({
        tool: "lucy_read_source",
        displayName: "data_schema_get",
        canonicalName: "data_schema_get",
        capabilityId: "cap.data.schema.get",
        requestedName: "data_schema_get",
        requestedNameKnown: true,
        recordedTool: "lucy_read_source",
        evidenceState: "verified"
      });
    } finally {
      db.close();
    }
  });
});

describe("REQ-0378 Batch C — SC-12 channel isolation and reconciliation", () => {
  it("excludes non-MCP endpoint rows from capability/request search and CallMonitor", async () => {
    const db = await openProxyDb();
    insertAccess(db, {
      id: 1,
      user_id: "mix_channel",
      tool: "lucy_query",
      mcp_requested_name: "data_query_run",
      mcp_capability_id: "cap.data.query.run",
      endpoint_id: "mcp-http",
      ledger_seq: 1
    });
    insertAccess(db, {
      id: 2,
      user_id: "mix_channel",
      tool: "lucy_query",
      mcp_requested_name: "lucy_query",
      mcp_capability_id: "cap.data.query.run",
      endpoint_id: null,
      ledger_seq: 2
    });
    insertAccess(db, {
      id: 3,
      user_id: "mix_channel",
      tool: "lucy_query",
      mcp_requested_name: "data_query_run",
      mcp_capability_id: "cap.data.query.run",
      endpoint_id: "data-api-http",
      ledger_seq: 3
    });

    expect(idsOf(runCallsCore(db, "data_query_run", "capability"))).toEqual([1, 2]);
    expect(idsOf(runCallsCore(db, "data_query_run", "request"))).toEqual([1]);
    // record mode preserves the original channel scope.
    expect(idsOf(runCallsCore(db, "lucy_query", "record"))).toEqual([1, 2, 3]);

    const snapshot = aggregateCalls(
      db,
      {
        dbPath: auditDbPath,
        range: "24h",
        now: new Date(BASE_TS),
        thresholds: { p95LatencyMs: 1000, maxErrorRate: 1, maxDeniedRate: 1 }
      },
      process.pid
    );
    expect(snapshot.traffic.businessCalls).toBe(2);
    expect(snapshot.topTools).toEqual([
      expect.objectContaining({
        tool: "data_query_run",
        calls: 2,
        canonicalName: "data_query_run",
        capabilityId: "cap.data.query.run"
      })
    ]);

    const context = {
      filter: {
        user: null,
        tokenHashPrefix: null,
        tool: "data_query_run",
        toolMode: "capability",
        outcome: null,
        sessionId: null,
        turnId: null,
        platform: null,
        since: null,
        until: null,
        includeProtocol: false
      },
      timeRange: { from: WINDOW_SINCE, to: WINDOW_UNTIL, timezone: "Asia/Shanghai" },
      watermarkSeq: 10,
      rowBoundAccessLogId: 9999
    } as unknown as ReconciliationContext;
    const usage = collectUsageRows(db, context);
    expect(usage.rows.map((row) => row.unitId)).toEqual(["1", "2"]);
    expect(usage.rows[0]!.toolDisplay).toMatchObject({
      displayName: "data_query_run",
      evidenceState: "verified"
    });
    expect(usage.rows[1]!.toolDisplay).toMatchObject({
      displayName: "data_query_run",
      evidenceState: "verified",
      requestedName: "lucy_query"
    });

    const invalidContext = {
      ...context,
      filter: { ...context.filter, toolMode: "bogus" }
    } as unknown as ReconciliationContext;
    expect(() => collectUsageRows(db, invalidContext)).toThrowError(/invalid_tool_mode/);
  });

  it("applies the same tool filter to the v2 filtered export without changing CSV columns", async () => {
    const db = await openProxyDb();
    insertRow(db, "permission_snapshots", {
      hash: "snap-378",
      created_at: BASE_TS,
      roles_json: "[]",
      resolved_json: "[]"
    });
    for (let id = 1; id <= 3; id += 1) {
      insertAccess(db, {
        id,
        user_id: "mix_channel",
        tool: "lucy_query",
        mcp_requested_name: id === 2 ? "lucy_query" : "data_query_run",
        mcp_capability_id: "cap.data.query.run",
        endpoint_id: id === 3 ? "data-api-http" : "mcp-http",
        ledger_seq: id,
        permission_snapshot_hash: "snap-378"
      });
      insertRow(db, "access_log_sources", {
        access_log_id: id,
        ts: BASE_TS,
        user_id: "mix_channel",
        tool: "lucy_query",
        physical_table: "dataforai.orders",
        extraction_method: "sql",
        confidence: "high",
        created_at: BASE_TS,
        ledger_seq: id
      });
    }
    const result = await performExportV2({
      mode: "diagnostic",
      confirmDiagnostic: true,
      fixedFilter: { from: WINDOW_SINCE, until: WINDOW_UNTIL, tool: "data_query_run", toolMode: "capability" },
      fixedZone: "UTC",
      auditStoreAvailable: true,
      securityStoreAvailable: true,
      backupOk: true,
      snapshotDb: db,
      sourceDb: db,
      classificationVersion: "v2p5-1",
      digestVersion: "v1",
      ledgerUpperSeq: 10
    });
    expect(result.rowCount).toBe(2);
    expect(result.manifest.filter).toMatchObject({ tool: "data_query_run", toolMode: "capability" });
    expect(result.selectedAccessLogIds).toEqual([1, 2]);
    const lines = result.csv.trim().split("\n");
    expect(lines[0]).toContain("id,ts,user_id,tool,outcome");
    expect(lines).toHaveLength(3);
    expect(result.csv).not.toContain("data-api-http");
  });

  it("legacy DB without the four MCP columns works for capability/record and request returns zero", () => {
    const db = new Database(":memory:");
    try {
      db.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL,
          user_id TEXT NOT NULL,
          tool TEXT NOT NULL,
          tables TEXT,
          outcome TEXT NOT NULL,
          duration_ms INTEGER NOT NULL,
          request_id TEXT NOT NULL,
          primary_status TEXT,
          endpoint_id TEXT,
          trace_id TEXT,
          decision_reason TEXT
        )
      `);
      insertAccess(db, { id: 1, user_id: "legacy_user", tool: "lucy_query", endpoint_id: null });
      insertAccess(db, {
        id: 2,
        user_id: "legacy_user",
        tool: "lucy_query",
        endpoint_id: "data-api-http"
      });
      insertAccess(db, { id: 3, user_id: "legacy_user", tool: "tools/list" });

      const cols = detectAccessLogToolColumns(db);
      expect(cols).toEqual({
        hasMcpRequested: false,
        hasMcpCapability: false,
        hasEndpoint: true,
        hasChannel: false
      });
      const requestSql = buildToolFilterSql({
        resolved: {
          mode: "request",
          input: "data_query_run",
          mapped: true,
          capabilityId: "cap.data.query.run",
          canonicalName: "data_query_run",
          matchToolValues: ["data_query_run"],
          fallbackToRecordWithinMcp: false,
          mappingVersion: MCP_TOOL_MAPPING_VERSION
        },
        cols,
        paramPrefix: "legacy"
      });
      expect(requestSql.conditions).toContain("1 = 0");
      expect(requestSql.conditions.join(" AND ")).not.toContain("mcp_requested_name");

      expect(idsOf(runCallsCore(db, "data_query_run", "capability"))).toEqual([1]);
      expect(idsOf(runCallsCore(db, "lucy_query", "capability"))).toEqual([1]);
      expect(idsOf(runCallsCore(db, "lucy_query", "record"))).toEqual([1, 2]);
      expect(idsOf(runCallsCore(db, "lucy_query", undefined))).toEqual([1, 2]);
      // Request mode returns 0 rows on a legacy schema without crashing.
      const requestResult = runCallsCore(db, "data_query_run", "request");
      expect(idsOf(requestResult)).toEqual([]);
      expect(requestResult.total).toBe(0);
      expect(idsOf(runCallsCore(db, "data_query_run", "request", { includeAuthFailures: "0" }))).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("builds the channel predicate from channel/endpoint fallbacks", async () => {
    const db = await openProxyDb();
    try {
      const cols = detectAccessLogToolColumns(db);
      expect(cols.hasEndpoint).toBe(true);
      expect(cols.hasMcpRequested).toBe(true);
      expect(cols.hasMcpCapability).toBe(true);
      const capability = buildToolFilterSql({
        resolved: {
          mode: "capability",
          input: "data_query_run",
          mapped: true,
          capabilityId: "cap.data.query.run",
          canonicalName: "data_query_run",
          matchToolValues: ["data_query_run", "lucy_query"],
          fallbackToRecordWithinMcp: false,
          mappingVersion: MCP_TOOL_MAPPING_VERSION
        },
        cols,
        paramPrefix: "p"
      });
      expect(capability.conditions.join(" AND ")).toContain("endpoint_id");
      expect(capability.conditions.join(" AND ")).toContain("mcp_capability_id");
      expect(capability.params.pTool0).toBe("data_query_run");
      expect(capability.params.pTool1).toBe("lucy_query");
      expect(capability.params.pCapId).toBe("cap.data.query.run");
    } finally {
      // proxy db is closed by afterEach
    }
  });
});
