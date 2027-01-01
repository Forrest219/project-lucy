/**
 * REQ-0397 — call monitor ranking drilldown snapshot and auth-failure scope.
 *
 * Covers SC-01 (existing 0391 filter regression) and SC-02 (exact snapshot set,
 * paging, comparable CSV export, invalidation, permission binding).
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MCP_TOOL_MAPPING_VERSION } from "../mcp/tool-name-projection.js";
import { callMonitorWindow } from "../../src/lib/callMonitorWindow";

type AppLike = Awaited<ReturnType<typeof import("../index").buildServer>>;

const FROZEN_NOW = "2027-01-01T12:00:00.000Z";
const FROZEN_MS = Date.parse(FROZEN_NOW);
const WINDOW = callMonitorWindow("24h", new Date(FROZEN_MS));
const SINCE = WINDOW.since;
const UNTIL = WINDOW.until;
const OUT_BEFORE = new Date(Date.parse(SINCE) - 1).toISOString();
const OUT_AFTER = new Date(Date.parse(UNTIL) + 1).toISOString();
const T_EARLY = SINCE;
const T_SAME = "2027-01-01T10:00:00.000Z";
const T_LATE = UNTIL;
const T_INSIDE_LATE = "2027-01-01T11:59:00.000Z";

let projectRoot: string;
let auditDbPath: string;
let app: AppLike | undefined;
let savedEnv: Record<string, string | undefined> = {};
const TRACKED_ENV = [
  "KTX_PROJECT_ROOT",
  "LUCY_CONTENT_ROOT",
  "LUCY_AUDIT_DB",
  "LUCY_WEBUI_AUTH",
  "LUCY_ADMINS_CONFIG_PATH",
  "LUCY_WEBUI_SESSION_SECRET",
  "LUCY_OBSERVABILITY_SLOW_MS"
] as const;
let sequence = 0;

const columnCache = new WeakMap<Database.Database, Map<string, Set<string>>>();

function tableColumns(db: Database.Database, table: string): Set<string> {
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
  sequence += 1;
  insertRow(db, "access_log", {
    ts: T_SAME,
    user_id: "fixture_user",
    tool: "lucy_query",
    tables: null,
    outcome: "ok",
    duration_ms: 5,
    request_id: `req-397-${sequence}`,
    endpoint_id: "mcp-http",
    channel: null,
    mcp_requested_name: null,
    mcp_capability_id: null,
    mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
    mcp_execution_name: null,
    lucy_turn_id: null,
    primary_status: null,
    trace_id: null,
    decision_reason: null,
    eval_mark: 0,
    args_summary: null,
    ingress_kind: null,
    error_detail: null,
    ...overrides
  });
}

function insertAuthFailure(db: Database.Database, overrides: Record<string, unknown> = {}): void {
  insertRow(db, "auth_failure_log", {
    ts: T_SAME,
    reason: "bad_token",
    user_id: "fixture_user",
    request_id: `auth-397-${sequence}`,
    ...overrides
  });
}

async function openProxyDb(): Promise<Database.Database> {
  const proxy = await import("../proxy/audit");
  return proxy.getAuditDatabase();
}

async function seedFixture(db: Database.Database): Promise<void> {
  // Ranking group data_query_run (capability alias through legacy recorded lucy_query).
  insertAccess(db, {
    id: 1,
    ts: T_EARLY,
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    endpoint_id: "mcp-http",
    outcome: "ok",
    request_id: "req-query-1"
  });
  // Same timestamp as id 2's cross-page companion? id 2 shares T_SAME with several rows.
  insertAccess(db, {
    id: 2,
    ts: T_SAME,
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    endpoint_id: "mcp-http",
    outcome: "error",
    request_id: "req-query-2"
  });
  insertAccess(db, {
    id: 3,
    ts: T_LATE,
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    endpoint_id: "mcp-http",
    outcome: "denied",
    request_id: "req-query-3"
  });
  // Unmapped record fallback group.
  insertAccess(db, {
    id: 4,
    ts: T_SAME,
    tool: "my_custom_tool",
    mcp_requested_name: "my_custom_tool",
    endpoint_id: "mcp-http",
    request_id: "req-custom-4"
  });
  // Another capability group.
  insertAccess(db, {
    id: 5,
    ts: T_SAME,
    tool: "lucy_read_source",
    mcp_requested_name: "data_schema_get",
    mcp_capability_id: "cap.data.schema.get",
    endpoint_id: "mcp-http",
    request_id: "req-schema-5"
  });
  // Third ranking group via legacy name resolution.
  insertAccess(db, {
    id: 6,
    ts: T_SAME,
    tool: "data_catalog_list",
    mcp_requested_name: "data_catalog_list",
    endpoint_id: "mcp-http",
    request_id: "req-catalog-6"
  });
  // Distractor rows (must be outside the ranking set).
  insertAccess(db, {
    id: 7,
    ts: OUT_BEFORE,
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    endpoint_id: "mcp-http",
    request_id: "req-out-before-7"
  });
  insertAccess(db, {
    id: 8,
    ts: T_SAME,
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    channel: "data_api",
    endpoint_id: "data-api-http",
    request_id: "req-data-api-8"
  });
  insertAccess(db, {
    id: 9,
    ts: T_SAME,
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    channel: null,
    endpoint_id: "data-api-http",
    request_id: "req-rest-9"
  });
  insertAccess(db, {
    id: 10,
    ts: T_SAME,
    tool: "tools/list",
    mcp_requested_name: null,
    endpoint_id: "mcp-http",
    request_id: "req-protocol-10"
  });
  insertAccess(db, {
    id: 11,
    ts: T_SAME,
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    endpoint_id: "mcp-http",
    eval_mark: 1,
    args_summary: JSON.stringify({ connection: "probe-demo" }),
    request_id: "req-eval-probe-11"
  });
  insertAccess(db, {
    id: 12,
    ts: OUT_AFTER,
    tool: "lucy_query",
    mcp_requested_name: "data_query_run",
    mcp_capability_id: "cap.data.query.run",
    endpoint_id: "mcp-http",
    request_id: "req-out-after-12"
  });
  insertAccess(db, {
    id: 13,
    ts: T_SAME,
    tool: "ping",
    endpoint_id: "mcp-http",
    request_id: "req-ping-13"
  });
  insertAccess(db, {
    id: 14,
    ts: T_SAME,
    tool: "other_system_tool",
    mcp_requested_name: "other_system_tool",
    endpoint_id: "mcp-http",
    request_id: "req-other-14"
  });
  // Standalone 401 with the same numeric id as access_log.id=1 (SC-01).
  insertAuthFailure(db, { id: 1, ts: T_EARLY, reason: "token_expired" });
  insertAuthFailure(db, { id: 2, ts: T_SAME, reason: "token_revoked" });
}

async function startApp(): Promise<AppLike> {
  const audit = await import("../proxy/audit");
  audit.resetLiveIngressForTests();
  audit.attachTraceReadOwnerAdapter();
  const { buildServer } = await import("../index");
  const built = buildServer();
  // Test-only actor override (same convention as req-0378 tests).
  built.addHook("onRequest", async (req) => {
    const override = req.headers["x-test-actor"];
    if (typeof override === "string" && override.length > 0) {
      const roleHeader = req.headers["x-test-role"];
      const role = typeof roleHeader === "string" && roleHeader.length > 0 ? roleHeader : "owner";
      const accountHeader = req.headers["x-test-account"];
      const accountUid =
        typeof accountHeader === "string" && accountHeader.length > 0 ? accountHeader : override;
      (req as any).lucyAdmin = {
        admin: { id: override, account_uid: accountUid, role },
        authMode: "required",
        session: null,
        stateUnavailable: false
      };
    }
  });
  await built.ready();
  app = built;
  return built;
}

async function fetchMonitor(
  target: AppLike,
  headers: Record<string, string> = {}
): Promise<any> {
  const res = await request(target.server)
    .get("/api/ops/call-monitor?range=24h")
    .set(headers)
    .expect(200);
  expect(res.body.ok).toBe(true);
  return res.body.data;
}

function findTool(snapshot: any, tool: string): any {
  const row = (snapshot.topTools as any[]).find((item) => item.tool === tool);
  expect(row, `topTools should contain ${tool}`).toBeTruthy();
  return row;
}

async function inject(
  target: AppLike,
  url: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: Record<string, unknown>; body: string; json?: any }> {
  const res = await target.inject({ method: "GET", url, headers });
  let json: any;
  try {
    json = res.json();
  } catch {
    json = undefined;
  }
  return { status: res.statusCode, headers: res.headers as Record<string, unknown>, body: res.body, json };
}

function queryString(params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    q.set(key, String(value));
  }
  return q.toString();
}

function snapshotListParams(input: {
  snapshotRef: string;
  tool: string;
  toolMode: "capability" | "record";
  since?: string;
  until?: string;
  channel?: string | null;
  limit?: number;
  offset?: number;
}): Record<string, string | number | null | undefined> {
  return {
    traceSchema: "1",
    view: "calls",
    since: input.since ?? SINCE,
    until: input.until ?? UNTIL,
    channel: input.channel === undefined ? "mcp" : input.channel,
    tool: input.tool,
    toolMode: input.toolMode,
    monitorSnapshot: input.snapshotRef,
    limit: input.limit ?? 50,
    offset: input.offset ?? 0
  };
}

function echoParams(traceRead: any): Record<string, string> {
  const params: Record<string, string> = { traceSchema: "1" };
  for (const [key, value] of Object.entries(traceRead.filters ?? {})) {
    if (value === null || value === undefined || value === "") continue;
    params[key] = String(value);
  }
  params.readToken = String(traceRead.readToken);
  return params;
}

function listIds(body: any): number[] {
  return (body.data.entries as any[])
    .filter((entry) => entry.eventType !== "auth_failure")
    .map((entry) => Number(entry.id));
}

function authEntries(body: any): any[] {
  return (body.data.entries as any[]).filter((entry) => entry.eventType === "auth_failure");
}

function csvIds(csv: string): number[] {
  return csv
    .replace(/^﻿/, "")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .slice(1)
    .map((line) => {
      const first = line.split(",")[0] ?? "";
      return Number(first.replace(/^"|"$/g, ""));
    })
    .sort((a, b) => a - b);
}

function expectSnapshotExpired(res: { status: number; json?: any }, label: string): void {
  expect(res.status, `${label}: status`).toBe(409);
  expect(res.json?.error?.code, `${label}: code`).toBe("MONITOR_SNAPSHOT_EXPIRED");
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(FROZEN_MS));
  sequence = 0;
  app = undefined;
  savedEnv = {};
  for (const key of TRACKED_ENV) savedEnv[key] = process.env[key];
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0397-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.LUCY_OBSERVABILITY_SLOW_MS = "30000";
  const db = await openProxyDb();
  await seedFixture(db);
});

afterEach(async () => {
  vi.useRealTimers();
  try {
    await app?.close();
  } catch {
    // ignore close errors in cleanup
  }
  try {
    const admin = await import("../admin/audit");
    admin.resetAuditDbForTests();
  } catch {
    // ignore
  }
  try {
    const proxy = await import("../proxy/audit");
    proxy.closeAuditDb();
  } catch {
    // ignore
  }
  for (const key of TRACKED_ENV) {
    const previous = savedEnv[key];
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 3 });
});

describe("REQ-0397 — call monitor ranking snapshot", () => {
  it("binds a verifiable snapshotRef per ranking item and excludes non-business rows", async () => {
    const target = await startApp();
    const snapshot = await fetchMonitor(target);
    const row = findTool(snapshot, "data_query_run");
    expect(row.calls).toBe(3);
    expect(typeof row.snapshotRef).toBe("string");
    expect(row.snapshotRef.length).toBeGreaterThan(10);
    expect(findTool(snapshot, "my_custom_tool")).toMatchObject({ calls: 1 });
    expect(findTool(snapshot, "my_custom_tool").snapshotRef).toEqual(expect.any(String));
    expect(findTool(snapshot, "data_schema_get")).toMatchObject({ calls: 1 });
    expect(findTool(snapshot, "data_catalog_list")).toMatchObject({ calls: 1 });
    expect(findTool(snapshot, "other_system_tool")).toMatchObject({ calls: 1 });
    expect(snapshot.topTools.map((item: any) => item.tool)).not.toContain("tools/list");
    expect(snapshot.topTools.map((item: any) => item.tool)).not.toContain("ping");
    expect(snapshot.topTools.map((item: any) => item.tool)).not.toContain("lucy_query");
  }, 30_000);
});

describe("REQ-0397 — SC-02 exact ranking drilldown across pages and CSV export", () => {
  it("returns the exact capability set across pages, ignores late writes, and requery picks them up", async () => {
    const target = await startApp();
    const snapshot = await fetchMonitor(target);
    const ref = String(findTool(snapshot, "data_query_run").snapshotRef);

    const page1 = await inject(
      target,
      `/api/admin/audit?${queryString({
        ...snapshotListParams({ snapshotRef: ref, tool: "data_query_run", toolMode: "capability", limit: 2 }),
        // Audit page echoes the calls-tab defaults; they must stay compatible.
        accessClass: "all",
        includeProtocol: "false"
      })}`
    );
    expect(page1.status).toBe(200);
    expect(page1.json.data.total).toBe(3);
    expect(page1.json.data.authFailureCount).toBe(0);
    expect(authEntries(page1.json)).toEqual([]);
    expect(listIds(page1.json)).toEqual([3, 2]);
    expect(page1.json.data.hasMore).toBe(true);

    // Late write inside the same window with a higher id must not change the frozen snapshot.
    const db = await openProxyDb();
    insertAccess(db, {
      id: 100,
      ts: T_INSIDE_LATE,
      tool: "lucy_query",
      mcp_requested_name: "data_query_run",
      mcp_capability_id: "cap.data.query_run",
      endpoint_id: "mcp-http",
      request_id: "req-late-100"
    });

    const page2Params = {
      ...echoParams(page1.json.data.traceRead),
      limit: "2",
      offset: "2"
    };
    const page2 = await inject(target, `/api/admin/audit?${queryString(page2Params)}`);
    expect(page2.status).toBe(200);
    expect(page2.json.data.total).toBe(3);
    expect(listIds(page2.json)).toEqual([1]);

    // Fresh first page under the same ref also excludes the late write.
    const freshAgain = await inject(
      target,
      `/api/admin/audit?${queryString(snapshotListParams({ snapshotRef: ref, tool: "data_query_run", toolMode: "capability", limit: 10 }))}`
    );
    expect(freshAgain.status).toBe(200);
    expect(listIds(freshAgain.json)).toEqual([3, 2, 1]);

    // Requery call-monitor obtains a new snapshot that includes the late write.
    const refreshed = await fetchMonitor(target);
    const nextRef = String(findTool(refreshed, "data_query_run").snapshotRef);
    expect(nextRef).not.toBe(ref);
    expect(findTool(refreshed, "data_query_run").calls).toBe(4);
    const nextList = await inject(
      target,
      `/api/admin/audit?${queryString(snapshotListParams({ snapshotRef: nextRef, tool: "data_query_run", toolMode: "capability", limit: 10 }))}`
    );
    expect(nextList.status).toBe(200);
    expect(nextList.json.data.total).toBe(4);
    expect(listIds(nextList.json)).toEqual([3, 100, 2, 1]);
  }, 30_000);

  it("exports the exact same ID set as the paged list and binds export cursors to the snapshot", async () => {
    const target = await startApp();
    const snapshot = await fetchMonitor(target);
    const ref = String(findTool(snapshot, "data_query_run").snapshotRef);
    const list = await inject(
      target,
      `/api/admin/audit?${queryString(snapshotListParams({ snapshotRef: ref, tool: "data_query_run", toolMode: "capability", limit: 50 }))}`
    );
    expect(list.status).toBe(200);
    expect(listIds(list.json)).toEqual([3, 2, 1]);
    const expected = listIds(list.json).sort((a, b) => a - b);

    const exportParams = echoParams(list.json.data.traceRead);
    const exported = await inject(target, `/api/admin/audit/export?${queryString({ ...exportParams, limit: 50 })}`);
    expect(exported.status).toBe(200);
    expect(csvIds(exported.body)).toEqual(expected);
    expect(exported.headers["x-export-max-id"]).toBeTruthy();

    // Export paging with late writes interleaved.
    const p1 = await inject(target, `/api/admin/audit/export?${queryString({ ...exportParams, limit: 1 })}`);
    expect(p1.status).toBe(200);
    expect(csvIds(p1.body)).toEqual([3]);
    const cursor = String(p1.headers["x-audit-export-next-cursor"]);
    expect(cursor.length).toBeGreaterThan(0);

    const db = await openProxyDb();
    insertAccess(db, {
      id: 101,
      ts: T_INSIDE_LATE,
      tool: "lucy_query",
      mcp_requested_name: "data_query_run",
      mcp_capability_id: "cap.data.query_run",
      endpoint_id: "mcp-http",
      request_id: "req-late-101"
    });

    const p2 = await inject(
      target,
      `/api/admin/audit/export?${queryString({ ...exportParams, limit: 1, cursor })}`
    );
    expect(p2.status).toBe(200);
    expect(csvIds(p2.body)).toEqual([2]);
    const cursor2 = String(p2.headers["x-audit-export-next-cursor"]);
    const p3 = await inject(
      target,
      `/api/admin/audit/export?${queryString({ ...exportParams, limit: 1, cursor: cursor2 })}`
    );
    expect(p3.status).toBe(200);
    expect(csvIds(p3.body)).toEqual([1]);

    // Wrong cursor (tool mismatch) is rejected, never widened.
    const wrongParams = { ...exportParams, tool: "my_custom_tool", limit: "50", cursor };
    const wrong = await inject(target, `/api/admin/audit/export?${queryString(wrongParams)}`);
    expect(wrong.status).toBe(409);
    expect(wrong.json?.error?.code).toBe("MONITOR_SNAPSHOT_EXPIRED");
  }, 30_000);

  it("replays record fallback groups and rejects mode/filter mismatch", async () => {
    const target = await startApp();
    const snapshot = await fetchMonitor(target);
    const custom = findTool(snapshot, "my_custom_tool");
    expect(custom.capabilityId).toBeNull();
    const ref = String(custom.snapshotRef);

    const list = await inject(
      target,
      `/api/admin/audit?${queryString(snapshotListParams({ snapshotRef: ref, tool: "my_custom_tool", toolMode: "record", limit: 50 }))}`
    );
    expect(list.status).toBe(200);
    expect(list.json.data.total).toBe(1);
    expect(listIds(list.json)).toEqual([4]);
    expect(list.json.data.authFailureCount).toBe(0);

    const wrongMode = await inject(
      target,
      `/api/admin/audit?${queryString(snapshotListParams({ snapshotRef: ref, tool: "my_custom_tool", toolMode: "capability", limit: 50 }))}`
    );
    expectSnapshotExpired(wrongMode, "wrong toolMode");

    const wrongTool = await inject(
      target,
      `/api/admin/audit?${queryString(snapshotListParams({ snapshotRef: ref, tool: "data_query_run", toolMode: "record", limit: 50 }))}`
    );
    expectSnapshotExpired(wrongTool, "wrong tool");
  }, 30_000);
});

describe("REQ-0397 — SC-02 snapshot invalidation", () => {
  it("rejects same-count different-row changes for list and export", async () => {
    const target = await startApp();
    const snapshot = await fetchMonitor(target);
    const ref = String(findTool(snapshot, "data_query_run").snapshotRef);
    const listParams = snapshotListParams({ snapshotRef: ref, tool: "data_query_run", toolMode: "capability", limit: 50 });
    const list = await inject(target, `/api/admin/audit?${queryString(listParams)}`);
    expect(list.status).toBe(200);
    expect(list.json.data.total).toBe(3);
    const exportParams = echoParams(list.json.data.traceRead);

    const db = await openProxyDb();
    // Same row count and same ids, different row content (changed request_id / timestamp).
    db.prepare("UPDATE access_log SET request_id = ? WHERE id = 2").run("req-query-2-changed");
    const countAfter = (
      db.prepare(
        `SELECT COUNT(*) AS c FROM access_log WHERE id <= 14 AND ts >= ? AND ts <= ? AND tool = 'lucy_query'`
      ).get(SINCE, UNTIL) as { c: number }
    ).c;
    expect(countAfter).toBeGreaterThan(0);

    const listAfter = await inject(target, `/api/admin/audit?${queryString(listParams)}`);
    expectSnapshotExpired(listAfter, "same-count changed row list");
    const exportAfter = await inject(target, `/api/admin/audit/export?${queryString({ ...exportParams, limit: 50 })}`);
    expectSnapshotExpired(exportAfter, "same-count changed row export");

    // Recover digest by restoring, then verify delete + different row with same count is also rejected.
    db.prepare("UPDATE access_log SET request_id = ? WHERE id = 2").run("req-query-2");
    db.prepare("DELETE FROM access_log WHERE id = 2").run();
    insertAccess(db, {
      id: 2,
      ts: T_SAME,
      tool: "lucy_query",
      mcp_requested_name: "lucy_query",
      mcp_capability_id: null,
      endpoint_id: "mcp-http",
      request_id: "req-rebuilt-2"
    });
    const listRebuilt = await inject(target, `/api/admin/audit?${queryString(listParams)}`);
    expectSnapshotExpired(listRebuilt, "same-count rebuilt row list");
  }, 30_000);

  it("rejects expired, tampered, empty and missing snapshots", async () => {
    const target = await startApp();
    const snapshot = await fetchMonitor(target);
    const ref = String(findTool(snapshot, "data_query_run").snapshotRef);
    const listParams = snapshotListParams({ snapshotRef: ref, tool: "data_query_run", toolMode: "capability", limit: 50 });
    const list = await inject(target, `/api/admin/audit?${queryString(listParams)}`);
    expect(list.status).toBe(200);
    const exportParams = echoParams(list.json.data.traceRead);

    // Tampered window (one millisecond wider).
    const widened = await inject(
      target,
      `/api/admin/audit?${queryString({
        ...listParams,
        since: new Date(Date.parse(SINCE) - 1).toISOString()
      })}`
    );
    expectSnapshotExpired(widened, "widened since");

    // Tampered ref signature.
    const tampered = `${ref.slice(0, -2)}${ref.slice(-2) === "AA" ? "BB" : "AA"}`;
    const badSig = await inject(
      target,
      `/api/admin/audit?${queryString({ ...listParams, monitorSnapshot: tampered })}`
    );
    expectSnapshotExpired(badSig, "tampered signature");

    // Empty refs at snapshot entries never degrade to a plain query.
    const empty = await inject(
      target,
      `/api/admin/audit?${queryString({ ...listParams, monitorSnapshot: undefined })}&monitorSnapshot=`
    );
    expectSnapshotExpired(empty, "empty ref");
    const legacyWithMonitor = await inject(
      target,
      `/api/admin/audit?${queryString({
        since: SINCE,
        until: UNTIL,
        channel: "mcp",
        tool: "data_query_run",
        toolMode: "capability",
        monitorSnapshot: "not-a-ref",
        limit: 50
      })}`
    );
    expectSnapshotExpired(legacyWithMonitor, "legacy path with monitorSnapshot");

    // Export with tampered window also rejects.
    const exportTampered = await inject(
      target,
      `/api/admin/audit/export?${queryString({
        ...exportParams,
        until: new Date(Date.parse(UNTIL) + 1).toISOString(),
        limit: "50"
      })}`
    );
    expectSnapshotExpired(exportTampered, "export widened window");

    // Expiry (TTL) rejects both list and export.
    vi.setSystemTime(new Date(FROZEN_MS + 125_000));
    const expiredList = await inject(target, `/api/admin/audit?${queryString(listParams)}`);
    expectSnapshotExpired(expiredList, "expired list");
    const expiredExport = await inject(
      target,
      `/api/admin/audit/export?${queryString({ ...exportParams, limit: "50" })}`
    );
    expectSnapshotExpired(expiredExport, "expired export");
  }, 30_000);

  it("binds original permission: subject mismatch 403 and membership generation bump 409", async () => {
    const target = await startApp();
    const snapshot = await fetchMonitor(target);
    const ref = String(findTool(snapshot, "data_query_run").snapshotRef);
    const listParams = snapshotListParams({ snapshotRef: ref, tool: "data_query_run", toolMode: "capability", limit: 50 });
    const list = await inject(target, `/api/admin/audit?${queryString(listParams)}`);
    expect(list.status).toBe(200);
    const exportParams = echoParams(list.json.data.traceRead);

    // Different viewer identity is rejected under the existing subject rule.
    const otherSubjectList = await inject(
      target,
      `/api/admin/audit?${queryString(listParams)}`,
      { "x-test-actor": "intruder" }
    );
    expect(otherSubjectList.status).toBe(403);
    expect(otherSubjectList.json?.error?.code).toBe("AUDIT_READ_TOKEN_SUBJECT_MISMATCH");
    const otherSubjectExport = await inject(
      target,
      `/api/admin/audit/export?${queryString({ ...exportParams, limit: "50" })}`,
      { "x-test-actor": "intruder" }
    );
    expect(otherSubjectExport.status).toBe(403);
    expect(otherSubjectExport.json?.error?.code).toBe("AUDIT_READ_TOKEN_SUBJECT_MISMATCH");

    // Permission membership generation bump invalidates the snapshot view.
    const serial = await import("../admin/audit-inquiry-serial");
    const db = await openProxyDb();
    serial.bumpMembershipGeneration(db);

    const afterBumpList = await inject(target, `/api/admin/audit?${queryString(listParams)}`);
    expect(afterBumpList.status).toBe(409);
    expect(afterBumpList.json?.error?.code).toBe("AUDIT_READ_VIEW_INVALIDATED");
    const afterBumpExport = await inject(
      target,
      `/api/admin/audit/export?${queryString({ ...exportParams, limit: "50" })}`
    );
    expect(afterBumpExport.status).toBe(409);
    expect(afterBumpExport.json?.error?.code).toBe("AUDIT_READ_VIEW_INVALIDATED");
  }, 30_000);
});

describe("REQ-0397 — SC-01 auth-failure scope regression", () => {
  it("keeps standalone 401 rows out of snapshot/tool drilldown while plain queries still show them", async () => {
    const target = await startApp();
    const snapshot = await fetchMonitor(target);
    const ref = String(findTool(snapshot, "data_query_run").snapshotRef);

    const snapshotList = await inject(
      target,
      `/api/admin/audit?${queryString(snapshotListParams({ snapshotRef: ref, tool: "data_query_run", toolMode: "capability", limit: 50 }))}`
    );
    expect(snapshotList.status).toBe(200);
    expect(snapshotList.json.data.authFailureCount).toBe(0);
    expect(authEntries(snapshotList.json)).toEqual([]);
    expect((snapshotList.json.data.entries as any[]).every((entry) => entry.eventType === "call")).toBe(true);
    expect(listIds(snapshotList.json).sort((a, b) => a - b)).toEqual([1, 2, 3]);

    // Regular explicit tool drilldown (no snapshot) also excludes standalone 401 rows.
    const plainTool = await inject(
      target,
      `/api/admin/audit?${queryString({
        traceSchema: "1",
        since: SINCE,
        until: UNTIL,
        channel: "mcp",
        tool: "data_query_run",
        toolMode: "capability",
        limit: 50
      })}`
    );
    expect(plainTool.status).toBe(200);
    expect(plainTool.json.data.authFailureCount).toBe(0);
    expect(authEntries(plainTool.json)).toEqual([]);

    // Plain unfiltered query still surfaces the standalone 401 events (SC-01).
    const plain = await inject(
      target,
      `/api/admin/audit?${queryString({
        traceSchema: "1",
        since: SINCE,
        until: UNTIL,
        limit: 50
      })}`
    );
    expect(plain.status).toBe(200);
    expect(plain.json.data.authFailureCount).toBeGreaterThan(0);
    expect(authEntries(plain.json).map((entry) => Number(entry.id)).sort((a, b) => a - b)).toEqual([1, 2]);
  }, 30_000);
});
