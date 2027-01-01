/**
 * REQ-0378 S5 — filtered trace calls CSV keeps the legacy export columns.
 *
 * Spec v0.5 §5: a filtered list export reuses the original predicate and
 * "保留原列和值". The S5 trace export previously re-used the read projection,
 * which omitted six columns already carried by the legacy calls CSV
 * (`derivation_version`, `legacy_outcome`, `digest_kind`, `preview_version`,
 * `ledger_seq`, `error_category`) and silently blanked non-empty values.
 *
 * This suite compares the legacy export (SELECT *) against the S5 trace export
 * field-by-field on non-empty values, and covers old DBs that lack the six
 * columns while guarding the export-only whitelist (no SELECT * privacy leak).
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildTraceCallsExportQuery,
  type CanonicalFilters
} from "../admin/audit-inquiry-trace-query-core.js";
import type { TraceReadWatermark } from "../../src/lib/audit-inquiry-trace-contract.js";

const FROZEN_NOW = "2027-01-01T12:00:00.000Z";
const WINDOW_SINCE = "2026-12-31T12:00:00.000Z";
const WINDOW_UNTIL = "2027-01-01T12:00:00.000Z";
const T1 = "2027-01-01T10:00:00.000Z";
const T2 = "2027-01-01T10:01:00.000Z";

const LEGACY_EXPORT_COLUMNS = [
  "derivation_version",
  "legacy_outcome",
  "digest_kind",
  "preview_version",
  "ledger_seq",
  "error_category"
] as const;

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
    user_id: "parity_user",
    tool: "lucy_query",
    tables: null,
    outcome: "ok",
    duration_ms: 5,
    request_id: `req-378-parity-${requestSequence}`,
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

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (inQuotes) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

function parseCsv(csv: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const lines = csv
    .replace(/^﻿/, "")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  const headers = parseCsvLine(lines[0] ?? "");
  const rows = lines.slice(1).map((line) => {
    const cells = parseCsvLine(line);
    return Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""]));
  });
  return { headers, rows };
}

function legacyWatermark(): TraceReadWatermark {
  return {
    maxCallId: 1000,
    maxInquiryNo: 0,
    maxAuthFailureId: 0,
    maxLedgerSeq: 1000,
    sopCursor: 0,
    asOfNow: FROZEN_NOW,
    liveReadSeq: 0,
    membershipGeneration: 0,
    bootId: "boot-req0378-parity",
    issuedAt: FROZEN_NOW,
    expiresAt: "2027-01-01T12:05:00.000Z"
  };
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(FROZEN_NOW));
  requestSequence = 0;
  savedEnv = {};
  for (const key of TRACKED_ENV) savedEnv[key] = process.env[key];
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0378-export-legacy-cols-"));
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

describe("REQ-0378 S5 — trace export preserves legacy CSV columns and values", () => {
  it("matches the legacy export field-by-field on non-empty values", async () => {
    const db = await openProxyDb();
    insertAccess(db, {
      id: 1,
      ts: T1,
      user_id: "parity_user",
      tool: "lucy_query",
      endpoint_id: "mcp-http",
      primary_status: "succeeded",
      delivery_status: "acknowledged",
      null_reason: null,
      derivation_version: "v2p5-1",
      legacy_outcome: "ok",
      digest_kind: "search_text",
      preview_version: "v2p5-1",
      ledger_seq: 42,
      error_category: "client_schema_failure",
      ingress_event_id: "ingress-1"
    });
    // Second row leaves the six columns NULL so both non-empty and empty parity
    // are covered.
    insertAccess(db, {
      id: 2,
      ts: T2,
      user_id: "parity_user",
      tool: "lucy_query",
      endpoint_id: "mcp-http",
      primary_status: "unknown",
      outcome: "ok"
    });

    const app = await startApp();
    try {
      const list = await inject(
        app,
        `/api/admin/audit?traceSchema=1&since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=parity_user&limit=50`
      );
      expect(list.status).toBe(200);
      const token = String(list.json.data.traceRead.readToken);
      const exportParams = filtersQueryParams(list.json.data.traceRead.filters);
      exportParams.set("traceSchema", "1");
      exportParams.set("readToken", token);
      exportParams.set("limit", "50");

      const traceExport = await inject(app, `/api/admin/audit/export?${exportParams.toString()}`);
      expect(traceExport.status).toBe(200);

      const legacyExport = await inject(
        app,
        `/api/admin/audit/export?since=${encodeURIComponent(WINDOW_SINCE)}` +
          `&until=${encodeURIComponent(WINDOW_UNTIL)}&user=parity_user`
      );
      expect(legacyExport.status).toBe(200);

      const traceCsv = parseCsv(traceExport.body);
      const legacyCsv = parseCsv(legacyExport.body);
      expect(traceCsv.headers).toEqual(legacyCsv.headers);

      const traceById = new Map(traceCsv.rows.map((row) => [row["id"], row]));
      const legacyById = new Map(legacyCsv.rows.map((row) => [row["id"], row]));
      expect([...traceById.keys()].sort()).toEqual(["1", "2"]);
      expect([...legacyById.keys()].sort()).toEqual(["1", "2"]);

      const row1Legacy = legacyById.get("1")!;
      for (const field of LEGACY_EXPORT_COLUMNS) {
        expect(row1Legacy[field], `legacy fixture ${field} must be non-empty`).not.toBe("");
      }
      expect(row1Legacy["error_category"]).toBe("client_schema_failure");

      // Field-by-field comparison: every non-empty legacy value must survive the
      // S5 trace export unchanged (and empty cells stay empty). Collect all
      // mismatches so the red run reports every affected field at once.
      const mismatches: string[] = [];
      for (const id of ["1", "2"]) {
        const traceRow = traceById.get(id)!;
        const legacyRow = legacyById.get(id)!;
        for (const [field, legacyValue] of Object.entries(legacyRow)) {
          if (traceRow[field] !== legacyValue) {
            mismatches.push(
              `row ${id} field ${field}: trace=${JSON.stringify(traceRow[field])} legacy=${JSON.stringify(legacyValue)}`
            );
          }
        }
      }
      expect(mismatches).toEqual([]);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("projects the six legacy columns explicitly and reads old DBs without them as NULL", () => {
    const legacyDb = new Database(":memory:");
    try {
      legacyDb.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL,
          user_id TEXT NOT NULL,
          tool TEXT NOT NULL,
          outcome TEXT NOT NULL,
          duration_ms INTEGER NOT NULL,
          request_id TEXT NOT NULL,
          endpoint_id TEXT,
          primary_status TEXT,
          delivery_status TEXT,
          null_reason TEXT,
          ingress_event_id TEXT,
          client_forwarded_for TEXT,
          cost_capture_json TEXT
        );
      `);
      legacyDb
        .prepare(
          `INSERT INTO access_log
             (ts, user_id, tool, outcome, duration_ms, request_id, endpoint_id,
              primary_status, delivery_status, ingress_event_id,
              client_forwarded_for, cost_capture_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          T1,
          "legacy_export_user",
          "lucy_query",
          "ok",
          4,
          "legacy-export-row-1",
          "mcp-http",
          "succeeded",
          "acknowledged",
          "ingress-legacy-1",
          "198.51.100.9",
          "{\"secret\":true}"
        );

      const filters = {
        since: null,
        until: null,
        accessClass: "all",
        includeProtocol: "true",
        accessGrade: "all"
      } as unknown as CanonicalFilters;
      const query = buildTraceCallsExportQuery(legacyDb, filters, legacyWatermark());
      const where = query.conditions.length > 0 ? `WHERE ${query.conditions.join(" AND ")}` : "";
      const rows = legacyDb
        .prepare(`SELECT ${query.selectSql} FROM ${query.fromSql} ${where}`)
        .all(query.params) as Array<Record<string, unknown>>;

      expect(rows).toHaveLength(1);
      const row = rows[0]!;
      expect(row.tool).toBe("lucy_query");
      expect(row.primary_status).toBe("succeeded");
      // Old DBs lack the six columns: read them as NULL instead of throwing
      // "no such column".
      for (const field of LEGACY_EXPORT_COLUMNS) {
        expect(row).toHaveProperty(field);
        expect(row[field]).toBeNull();
      }
      // Export-only whitelist: non-whitelisted columns must not be selected
      // (guards against fixing this with `SELECT *`).
      expect(row).not.toHaveProperty("client_forwarded_for");
      expect(row).not.toHaveProperty("cost_capture_json");
    } finally {
      legacyDb.close();
    }
  });

  it("projects non-empty values for the six legacy columns on a current DB", () => {
    const currentDb = new Database(":memory:");
    try {
      currentDb.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL,
          user_id TEXT NOT NULL,
          tool TEXT NOT NULL,
          outcome TEXT NOT NULL,
          duration_ms INTEGER NOT NULL,
          request_id TEXT NOT NULL,
          endpoint_id TEXT,
          primary_status TEXT,
          derivation_version TEXT,
          delivery_status TEXT,
          null_reason TEXT,
          legacy_outcome TEXT,
          digest_kind TEXT,
          preview_version TEXT,
          ingress_event_id TEXT,
          ledger_seq INTEGER,
          error_category TEXT,
          client_forwarded_for TEXT,
          cost_capture_json TEXT
        );
      `);
      currentDb
        .prepare(
          `INSERT INTO access_log
             (ts, user_id, tool, outcome, duration_ms, request_id, endpoint_id,
              derivation_version, legacy_outcome, digest_kind, preview_version,
              ledger_seq, error_category, client_forwarded_for, cost_capture_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          T1,
          "current_export_user",
          "lucy_query",
          "ok",
          4,
          "current-export-row-1",
          "mcp-http",
          "v2p5-1",
          "ok",
          "search_text",
          "v2p5-1",
          42,
          "client_schema_failure",
          "198.51.100.9",
          "{\"secret\":true}"
        );

      const filters = {
        since: null,
        until: null,
        accessClass: "all",
        includeProtocol: "true",
        accessGrade: "all"
      } as unknown as CanonicalFilters;
      const query = buildTraceCallsExportQuery(currentDb, filters, legacyWatermark());
      const where = query.conditions.length > 0 ? `WHERE ${query.conditions.join(" AND ")}` : "";
      const rows = currentDb
        .prepare(`SELECT ${query.selectSql} FROM ${query.fromSql} ${where}`)
        .all(query.params) as Array<Record<string, unknown>>;

      expect(rows).toHaveLength(1);
      const row = rows[0]!;
      expect(row.derivation_version).toBe("v2p5-1");
      expect(row.legacy_outcome).toBe("ok");
      expect(row.digest_kind).toBe("search_text");
      expect(row.preview_version).toBe("v2p5-1");
      expect(row.ledger_seq).toBe(42);
      expect(row.error_category).toBe("client_schema_failure");
      expect(row).not.toHaveProperty("client_forwarded_for");
      expect(row).not.toHaveProperty("cost_capture_json");
    } finally {
      currentDb.close();
    }
  });
});
