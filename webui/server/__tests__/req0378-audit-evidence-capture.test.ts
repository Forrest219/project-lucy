/**
 * REQ-0378 Batch B — audit evidence capture (F04 / SC-02, SC-03, SC-10, SC-11).
 *
 * Covers:
 *  1. additive migration on a legacy access_log DB (4 nullable columns, legacy
 *     rows untouched);
 *  2. sync writer (`writeLog` via daily-writer relay) and off-thread worker
 *     (`auditProjectionSql.insert`) persist identical four columns;
 *  3. operation_id idempotency between normal writes and
 *     `insertReconstructedIngressRow` (first row always wins);
 *  4. legacy DB read through `audit-inquiry-trace-query-core` (NULL fallback);
 *  5. mcp-proxy raw-name capture before alias conversion + pre-dispatch denial
 *     (execution name NULL).
 */
import Database from "better-sqlite3";
import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer, type Server as NetServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MCP_TOOL_MAPPING_VERSION } from "../mcp/tool-name-projection.js";
import {
  ACCESS_LOG_COLUMNS,
  closeAuditDb,
  openProxyAuditDb,
  writeLog,
  type AccessLogEntry
} from "../proxy/audit.js";
import { closeRebuildWriteWorker } from "../proxy/audit-rebuild-write.js";
import { insertReconstructedIngressRow } from "../proxy/ingress-reconcile.js";
import {
  configureAuditTestFaultsForTests,
  resetAuditTestFaultsForTests
} from "../proxy/audit-test-faults.js";
import {
  loadCallRows,
  mapLegacyCallEntry,
  type CanonicalFilters
} from "../admin/audit-inquiry-trace-query-core.js";
import type { TraceReadWatermark } from "../../src/lib/audit-inquiry-trace-contract.js";

const MCP_COLUMNS = [
  "mcp_requested_name",
  "mcp_capability_id",
  "mcp_mapping_version",
  "mcp_execution_name"
] as const;

const MCP_EVIDENCE = {
  mcpRequestedName: "data_query_run",
  mcpCapabilityId: "cap.data.query.run",
  mcpMappingVersion: MCP_TOOL_MAPPING_VERSION,
  mcpExecutionName: "lucy_query"
} as const;

const METRIC_ALIAS_EVIDENCE = {
  mcpRequestedName: "lucy_metric_read",
  mcpCapabilityId: "cap.metric.get",
  mcpMappingVersion: MCP_TOOL_MAPPING_VERSION,
  mcpExecutionName: "metric_get"
} as const;

const CATALOG_DISPATCH_EVIDENCE = {
  mcpRequestedName: "data_catalog_list",
  mcpCapabilityId: "cap.data.catalog.list",
  mcpMappingVersion: MCP_TOOL_MAPPING_VERSION,
  mcpExecutionName: "lucy_catalog"
} as const;

const REPLAY_OVERWRITE_ATTEMPT = {
  mcpRequestedName: "lucy_query",
  mcpCapabilityId: "cap.data.query.run",
  mcpMappingVersion: "replay-must-not-overwrite",
  mcpExecutionName: "lucy_query"
} as const;

// Pre-REQ-0378 baseline access_log (mirrors CREATE TABLE in proxy/audit.ts).
const LEGACY_ACCESS_LOG_DDL = `
  CREATE TABLE access_log (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    ts           TEXT    NOT NULL,
    user_id      TEXT    NOT NULL,
    token_label  TEXT,
    token_hash_prefix TEXT,
    lucy_session_id TEXT,
    lucy_turn_id TEXT,
    lucy_platform TEXT,
    client       TEXT,
    tool         TEXT    NOT NULL,
    tables       TEXT,
    args_summary TEXT,
    query_hash   TEXT,
    query_length INTEGER,
    query_operation TEXT,
    query_preview TEXT,
    outcome      TEXT    NOT NULL,
    error_detail TEXT,
    duration_ms  INTEGER NOT NULL,
    response_bytes INTEGER,
    response_row_count INTEGER,
    response_column_count INTEGER,
    response_truncated INTEGER,
    request_id   TEXT    NOT NULL,
    trace_id     TEXT,
    role_ids     TEXT,
    permission_snapshot_hash TEXT,
    effective_tables_count INTEGER,
    decision_reason TEXT
  );
`;

const tempDirs: string[] = [];
const servers: Array<{ close: (cb?: (err?: Error) => void) => unknown }> = [];
const dailyRelays: NetServer[] = [];

async function makeTempDir(prefix: string, base?: string): Promise<string> {
  const root = await mkdtemp(path.join(base ?? os.tmpdir(), prefix));
  tempDirs.push(root);
  return root;
}

function baseEntry(operationId: string, overrides: Partial<AccessLogEntry> = {}): AccessLogEntry {
  return {
    operationId,
    ts: new Date().toISOString(),
    userId: "req0378_agent",
    tool: "lucy_query",
    outcome: "ok",
    durationMs: 3,
    requestId: operationId,
    ledgerSeq: 0,
    ...overrides
  };
}

async function columnNames(dbPath: string, table = "access_log"): Promise<string[]> {
  const db = new Database(dbPath, { readonly: true });
  try {
    return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
      (row) => row.name
    );
  } finally {
    db.close();
  }
}

function evidenceSpan(operationId: string): NonNullable<AccessLogEntry["spans"]>[number] {
  return {
    spanId: `span-${operationId}`,
    traceId: operationId,
    parentSpanId: null,
    seq: 1,
    stage: "admission",
    status: "ok",
    startedAtMs: 0,
    durationMs: 1,
    reasonCode: null,
    reasonParam: null,
    errorCategory: null,
    attrsJson: null,
    derivationVersion: "v2p5-2"
  };
}

function readEvidenceRow(dbPath: string, operationId: string): Record<string, unknown> | undefined {
  const db = new Database(dbPath, { readonly: true });
  try {
    return db
      .prepare(
        `SELECT id, tool, mcp_requested_name, mcp_capability_id, mcp_mapping_version, mcp_execution_name, reconstructed_from_ledger
         FROM access_log WHERE operation_id = ?`
      )
      .get(operationId) as Record<string, unknown> | undefined;
  } finally {
    db.close();
  }
}

function countRows(dbPath: string, table: "access_log" | "access_trace_span", column: string, value: string): number {
  const db = new Database(dbPath, { readonly: true });
  try {
    return (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(value) as { n: number }).n;
  } finally {
    db.close();
  }
}

async function startDailyRelay(root: string): Promise<Array<{ op?: string; state?: string; ticket?: string }>> {
  const ticket = randomBytes(32).toString("hex");
  const messages: Array<{ op?: string; state?: string; ticket?: string }> = [];
  const relay = createNetServer((socket) => {
    socket.once("data", (data) => {
      let reply = "";
      try {
        const message = JSON.parse(data.toString()) as { op?: string; state?: string; ticket?: string };
        messages.push(message);
        if (message.op === "begin") reply = `${JSON.stringify({ ticket })}\n`;
        else if (message.op === "finish") reply = '{"settled":true}\n';
        else reply = '{"open":true}\n';
      } catch {
        reply = "";
      }
      socket.end(reply);
    });
  });
  await new Promise<void>((resolve) => relay.listen(path.join(root, "background.sock"), resolve));
  dailyRelays.push(relay);
  await chmod(path.join(root, "background.sock"), 0o600);
  return messages;
}

function legacyWatermark(): TraceReadWatermark {
  const now = new Date().toISOString();
  return {
    maxCallId: 1000,
    maxInquiryNo: 0,
    maxAuthFailureId: 0,
    maxLedgerSeq: 0,
    sopCursor: 0,
    asOfNow: now,
    liveReadSeq: 0,
    membershipGeneration: 0,
    bootId: "boot-req0378",
    issuedAt: now,
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  };
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const relay of dailyRelays.splice(0)) {
    await new Promise<void>((resolve) => relay.close(() => resolve()));
  }
  await closeRebuildWriteWorker();
  closeAuditDb();
  resetAuditTestFaultsForTests();
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

describe("REQ-0378 Batch B — access_log schema and writers", () => {
  it("adds the four nullable columns to a legacy DB and preserves legacy rows", async () => {
    const root = await makeTempDir("req0378-migrate-");
    const dbPath = path.join(root, "audit.sqlite");
    const legacy = new Database(dbPath);
    legacy.exec(LEGACY_ACCESS_LOG_DDL);
    legacy
      .prepare(
        `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, decision_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run("2026-12-30T00:00:00.000Z", "legacy_agent", "lucy_query", "ok", 5, "legacy-req-1", "allowed");
    for (const column of MCP_COLUMNS) {
      expect(columnNames(dbPath)).not.toContain(column);
    }
    legacy.close();

    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_AUDIT_DB", dbPath);
    await openProxyAuditDb();

    const columns = await columnNames(dbPath);
    for (const column of MCP_COLUMNS) {
      expect(columns).toContain(column);
      expect(ACCESS_LOG_COLUMNS).toContainEqual([column, "TEXT"]);
    }

    const reader = new Database(dbPath, { readonly: true });
    try {
      const legacyRow = reader
        .prepare("SELECT tool, decision_reason, mcp_requested_name, mcp_capability_id, mcp_mapping_version, mcp_execution_name FROM access_log WHERE request_id = ?")
        .get("legacy-req-1") as Record<string, unknown>;
      expect(legacyRow).toEqual({
        tool: "lucy_query",
        decision_reason: "allowed",
        mcp_requested_name: null,
        mcp_capability_id: null,
        mcp_mapping_version: null,
        mcp_execution_name: null
      });
    } finally {
      reader.close();
    }

    // New writes on the migrated DB persist all four columns.
    await writeLog(baseEntry("op-migrated-1", MCP_EVIDENCE));

    const migrated = new Database(dbPath, { readonly: true });
    let row: Record<string, unknown>;
    try {
      row = migrated
        .prepare("SELECT tool, mcp_requested_name, mcp_capability_id, mcp_mapping_version, mcp_execution_name FROM access_log WHERE operation_id = ?")
        .get("op-migrated-1") as Record<string, unknown>;
    } finally {
      migrated.close();
    }
    expect(row).toEqual({
      tool: "lucy_query",
      mcp_requested_name: "data_query_run",
      mcp_capability_id: "cap.data.query.run",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: "lucy_query"
    });

    // The trace read projection also reads the new columns on the migrated DB.
    const traceDb = new Database(dbPath, { readonly: true });
    try {
      const filters = { since: null, until: null, accessClass: "all" } as CanonicalFilters;
      const rows = loadCallRows(traceDb, filters, legacyWatermark());
      const migratedRow = rows.find((entry) => entry.operation_id === "op-migrated-1");
      expect(migratedRow?.mcp_requested_name).toBe("data_query_run");
      expect(migratedRow?.mcp_execution_name).toBe("lucy_query");
    } finally {
      traceDb.close();
    }
  });

  it("worker SQL (auditProjectionSql.insert) persists the four columns", async () => {
    const root = await makeTempDir("req0378-worker-");
    const dbPath = path.join(root, "audit.sqlite");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_AUDIT_DB", dbPath);

    await writeLog(baseEntry("op-worker-1", MCP_EVIDENCE));

    const db = new Database(dbPath, { readonly: true });
    try {
      const row = db
        .prepare("SELECT tool, mcp_requested_name, mcp_capability_id, mcp_mapping_version, mcp_execution_name FROM access_log WHERE operation_id = ?")
        .get("op-worker-1") as Record<string, unknown>;
      expect(row).toEqual({
        tool: "lucy_query",
        mcp_requested_name: "data_query_run",
        mcp_capability_id: "cap.data.query.run",
        mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
        mcp_execution_name: "lucy_query"
      });
      // Tool column keeps its existing value; non-MCP fields are not invented.
      expect(row.tool).toBe("lucy_query");
    } finally {
      db.close();
    }
  });

  it("sync writer (daily-writer relay) persists identical four columns", async () => {
    const base = await realpath("/tmp");
    const root = await makeTempDir("req0378-sync-", base);
    const dbPath = path.join(root, "audit.sqlite");
    const ticket = randomBytes(32).toString("hex");
    const relay = createNetServer((socket) => {
      socket.once("data", (data) => {
        let reply = "";
        try {
          const message = JSON.parse(data.toString()) as { op?: string; state?: string };
          if (message.op === "begin") reply = `${JSON.stringify({ ticket })}\n`;
          else if (message.op === "finish") reply = '{"settled":true}\n';
          else reply = '{"open":true}\n';
        } catch {
          reply = "";
        }
        socket.end(reply);
      });
    });
    await new Promise<void>((resolve) => relay.listen(path.join(root, "background.sock"), resolve));
    dailyRelays.push(relay);
    await chmod(path.join(root, "background.sock"), 0o600);

    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_AUDIT_DB", dbPath);
    vi.stubEnv("LUCY_DAILY_WRITER_DIR", root);
    vi.stubEnv("LUCY_DAILY_GATEWAY_PEER", "192.0.2.14");

    await writeLog(baseEntry("op-sync-1", MCP_EVIDENCE));

    const db = new Database(dbPath, { readonly: true });
    try {
      const row = db
        .prepare("SELECT tool, mcp_requested_name, mcp_capability_id, mcp_mapping_version, mcp_execution_name FROM access_log WHERE operation_id = ?")
        .get("op-sync-1") as Record<string, unknown>;
      expect(row).toEqual({
        tool: "lucy_query",
        mcp_requested_name: "data_query_run",
        mcp_capability_id: "cap.data.query.run",
        mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
        mcp_execution_name: "lucy_query"
      });
    } finally {
      db.close();
    }
  });

  it("keeps the first row when a reconstructed or duplicate normal write reuses operation_id", async () => {
    const root = await makeTempDir("req0378-idem-");
    const dbPath = path.join(root, "audit.sqlite");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_AUDIT_DB", dbPath);

    // (a) normal write first → reconstructed insert must not overwrite it.
    const firstId = await writeLog(baseEntry("op-idem-a", MCP_EVIDENCE));
    const observer = new Database(dbPath);
    try {
      expect(
        insertReconstructedIngressRow(observer, {
          operationId: "op-idem-a",
          receivedAt: Date.now(),
          actor: "u1"
        })
      ).toBe(false);
      const row = observer
        .prepare("SELECT id, tool, mcp_requested_name, mcp_capability_id, mcp_mapping_version, mcp_execution_name, reconstructed_from_ledger FROM access_log WHERE operation_id = ?")
        .get("op-idem-a") as Record<string, unknown>;
      expect(Number(row.id)).toBe(firstId);
      expect(row).toMatchObject({
        tool: "lucy_query",
        mcp_requested_name: "data_query_run",
        mcp_capability_id: "cap.data.query.run",
        mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
        mcp_execution_name: "lucy_query"
      });
      expect(row.reconstructed_from_ledger).toBeNull();

      // (b) reconstructed insert first (only metadata) → later normal write
      // with the same operation_id must preserve the first row untouched.
      expect(
        insertReconstructedIngressRow(observer, {
          operationId: "op-idem-b",
          receivedAt: Date.now(),
          actor: "u1"
        })
      ).toBe(true);
      const reconstructed = observer
        .prepare("SELECT id, tool, mcp_requested_name, mcp_capability_id, mcp_mapping_version, mcp_execution_name, reconstructed_from_ledger FROM access_log WHERE operation_id = ?")
        .get("op-idem-b") as Record<string, unknown>;
      expect(reconstructed).toMatchObject({
        tool: "unknown",
        mcp_requested_name: null,
        mcp_capability_id: null,
        mcp_mapping_version: null,
        mcp_execution_name: null,
        reconstructed_from_ledger: 1
      });

      const duplicateId = await writeLog(
        baseEntry("op-idem-b", { tool: "lucy_query", ...MCP_EVIDENCE })
      );
      expect(duplicateId).toBe(Number(reconstructed.id));
      const afterDuplicate = observer
        .prepare("SELECT tool, mcp_requested_name, mcp_capability_id, mcp_mapping_version, mcp_execution_name, reconstructed_from_ledger FROM access_log WHERE operation_id = ?")
        .get("op-idem-b") as Record<string, unknown>;
      expect(afterDuplicate).toEqual({
        tool: "unknown",
        mcp_requested_name: null,
        mcp_capability_id: null,
        mcp_mapping_version: null,
        mcp_execution_name: null,
        reconstructed_from_ledger: 1
      });
      expect(observer.prepare("SELECT COUNT(*) AS n FROM access_log WHERE operation_id = ?").get("op-idem-b")).toEqual({ n: 1 });
    } finally {
      observer.close();
    }
  });

  it("replaying a normal write with the same operation_id preserves the first evidence", async () => {
    const root = await makeTempDir("req0378-replay-");
    const dbPath = path.join(root, "audit.sqlite");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_AUDIT_DB", dbPath);

    const firstId = await writeLog(baseEntry("op-replay-1", MCP_EVIDENCE));
    const secondId = await writeLog(
      baseEntry("op-replay-1", {
        mcpRequestedName: "lucy_query",
        mcpCapabilityId: "cap.data.query.run",
        mcpMappingVersion: MCP_TOOL_MAPPING_VERSION,
        mcpExecutionName: "lucy_query"
      })
    );
    expect(secondId).toBe(firstId);

    const db = new Database(dbPath, { readonly: true });
    try {
      expect(db.prepare("SELECT COUNT(*) AS n FROM access_log WHERE operation_id = ?").get("op-replay-1")).toEqual({ n: 1 });
      expect(
        db
          .prepare("SELECT mcp_requested_name, mcp_capability_id, mcp_mapping_version, mcp_execution_name FROM access_log WHERE operation_id = ?")
          .get("op-replay-1")
      ).toEqual({
        mcp_requested_name: "data_query_run",
        mcp_capability_id: "cap.data.query.run",
        mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
        mcp_execution_name: "lucy_query"
      });
    } finally {
      db.close();
    }
  });

  it("sync writer rolls back a pre-commit abort, recovers on same-key replay, and keeps the four original columns", async () => {
    const base = await realpath("/tmp");
    const root = await makeTempDir("req0378-sync-recovery-", base);
    const dbPath = path.join(root, "audit.sqlite");
    const relayMessages = await startDailyRelay(root);

    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_AUDIT_DB", dbPath);
    vi.stubEnv("LUCY_DAILY_WRITER_DIR", root);
    vi.stubEnv("LUCY_DAILY_GATEWAY_PEER", "192.0.2.14");
    vi.stubEnv("LUCY_AUDIT_TEST_FAULTS", "1");

    const operationId = "op-sync-abort-1";
    const entry = baseEntry(operationId, {
      tool: "lucy_catalog",
      ...CATALOG_DISPATCH_EVIDENCE,
      spans: [evidenceSpan(operationId)]
    });

    expect(configureAuditTestFaultsForTests({ auditTxAbortFailures: 1 })).toBe(true);
    await expect(writeLog(entry)).rejects.toThrow(/audit_tx_abort_failure/);

    // Pre-commit interruption rolls back the access_log row and its span atomically.
    expect(countRows(dbPath, "access_log", "operation_id", operationId)).toBe(0);
    expect(countRows(dbPath, "access_trace_span", "trace_id", operationId)).toBe(0);
    expect(relayMessages.filter((message) => message.op === "finish" && message.state === "aborted")).toHaveLength(1);
    expect(relayMessages.filter((message) => message.op === "finish" && message.state === "committed")).toHaveLength(0);

    // Recovery: replaying the same key after the fault commits the original event.
    const committedId = await writeLog(entry);
    expect(committedId).toBeGreaterThan(0);
    expect(relayMessages.filter((message) => message.op === "finish" && message.state === "committed")).toHaveLength(1);
    expect(readEvidenceRow(dbPath, operationId)).toEqual({
      id: committedId,
      tool: "lucy_catalog",
      mcp_requested_name: "data_catalog_list",
      mcp_capability_id: "cap.data.catalog.list",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: "lucy_catalog",
      reconstructed_from_ledger: null
    });
    const spanDb = new Database(dbPath, { readonly: true });
    try {
      expect(spanDb.prepare("SELECT access_log_id FROM access_trace_span WHERE trace_id = ?").all(operationId))
        .toEqual([{ access_log_id: committedId }]);
    } finally {
      spanDb.close();
    }

    // Same-key replay with different evidence returns the committed row and
    // preserves the four original column values untouched.
    const replayId = await writeLog(baseEntry(operationId, {
      tool: "lucy_query",
      ...REPLAY_OVERWRITE_ATTEMPT
    }));
    expect(replayId).toBe(committedId);
    expect(countRows(dbPath, "access_log", "operation_id", operationId)).toBe(1);
    expect(countRows(dbPath, "access_trace_span", "trace_id", operationId)).toBe(1);
    expect(readEvidenceRow(dbPath, operationId)).toEqual({
      id: committedId,
      tool: "lucy_catalog",
      mcp_requested_name: "data_catalog_list",
      mcp_capability_id: "cap.data.catalog.list",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: "lucy_catalog",
      reconstructed_from_ledger: null
    });
  });

  it("worker writer rolls back a pre-commit abort, recovers on same-key replay, and keeps the four original columns", async () => {
    const root = await makeTempDir("req0378-worker-recovery-");
    const dbPath = path.join(root, "audit.sqlite");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_AUDIT_DB", dbPath);
    vi.stubEnv("LUCY_AUDIT_TEST_FAULTS", "1");

    const operationId = "op-worker-abort-1";
    const entry = baseEntry(operationId, {
      tool: "metric_get",
      ...METRIC_ALIAS_EVIDENCE,
      spans: [evidenceSpan(operationId)]
    });

    expect(configureAuditTestFaultsForTests({ auditTxAbortFailures: 1 })).toBe(true);
    await expect(writeLog(entry)).rejects.toThrow(/audit_tx_abort_failure/);

    // Pre-commit interruption rolls back the access_log row and its span atomically.
    expect(countRows(dbPath, "access_log", "operation_id", operationId)).toBe(0);
    expect(countRows(dbPath, "access_trace_span", "trace_id", operationId)).toBe(0);

    // Recovery: replaying the same key after the fault commits the original event.
    const committedId = await writeLog(entry);
    expect(committedId).toBeGreaterThan(0);
    expect(readEvidenceRow(dbPath, operationId)).toEqual({
      id: committedId,
      tool: "metric_get",
      mcp_requested_name: "lucy_metric_read",
      mcp_capability_id: "cap.metric.get",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: "metric_get",
      reconstructed_from_ledger: null
    });
    const spanDb = new Database(dbPath, { readonly: true });
    try {
      expect(spanDb.prepare("SELECT access_log_id FROM access_trace_span WHERE trace_id = ?").all(operationId))
        .toEqual([{ access_log_id: committedId }]);
    } finally {
      spanDb.close();
    }

    // Same-key replay with different evidence returns the committed row and
    // preserves the four original column values untouched.
    const replayId = await writeLog(baseEntry(operationId, {
      tool: "lucy_query",
      ...REPLAY_OVERWRITE_ATTEMPT
    }));
    expect(replayId).toBe(committedId);
    expect(countRows(dbPath, "access_log", "operation_id", operationId)).toBe(1);
    expect(countRows(dbPath, "access_trace_span", "trace_id", operationId)).toBe(1);
    expect(readEvidenceRow(dbPath, operationId)).toEqual({
      id: committedId,
      tool: "metric_get",
      mcp_requested_name: "lucy_metric_read",
      mcp_capability_id: "cap.metric.get",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: "metric_get",
      reconstructed_from_ledger: null
    });
  });

  it("reads a legacy DB without the four columns through the trace query core as NULL", async () => {
    const root = await makeTempDir("req0378-legacy-read-");
    const migratedPath = path.join(root, "migrated.sqlite");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    vi.stubEnv("LUCY_AUDIT_DB", migratedPath);
    await openProxyAuditDb();
    closeAuditDb();

    // Build a legacy snapshot: identical schema minus the four MCP columns.
    const migrated = new Database(migratedPath, { readonly: true });
    const allColumns = migrated
      .prepare("PRAGMA table_info(access_log)")
      .all() as Array<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>;
    migrated.close();
    const legacyColumns = allColumns.filter((column) => !(MCP_COLUMNS as readonly string[]).includes(column.name));
    expect(legacyColumns).toHaveLength(allColumns.length - MCP_COLUMNS.length);

    const legacyPath = path.join(root, "legacy.sqlite");
    const legacy = new Database(legacyPath);
    try {
      const columnDdl = legacyColumns.map((column) => {
        const parts = [`"${column.name}" ${column.type}`];
        if (column.pk) parts.push("PRIMARY KEY");
        if (column.notnull) parts.push("NOT NULL");
        if (column.dflt_value !== null) parts.push(`DEFAULT ${column.dflt_value}`);
        return parts.join(" ");
      });
      legacy.exec(`CREATE TABLE access_log (${columnDdl.join(", ")});`);
      legacy
        .prepare(
          `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, endpoint_id, decision_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          new Date().toISOString(),
          "legacy_agent",
          "lucy_query",
          "ok",
          4,
          "legacy-read-1",
          "mcp-http",
          "allowed"
        );

      const filters = { since: null, until: null, accessClass: "all", includeProtocol: "true" } as CanonicalFilters;
      const rows = loadCallRows(legacy, filters, legacyWatermark());
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        tool: "lucy_query",
        mcp_requested_name: null,
        mcp_capability_id: null,
        mcp_mapping_version: null,
        mcp_execution_name: null
      });

      const mapped = mapLegacyCallEntry(legacy, rows[0]!);
      expect(mapped.mcpRequestedName).toBeNull();
      expect(mapped.mcpCapabilityId).toBeNull();
      expect(mapped.mcpMappingVersion).toBeNull();
      expect(mapped.mcpExecutionName).toBeNull();
    } finally {
      legacy.close();
    }
  });
});

// ─── mcp-proxy integration ──────────────────────────────────────────────────

const PROXY_TOKEN = "req0378-proxy-token";
const MYSQL_UPSTREAM_TOKEN = "req0378-internal-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `roles: {}
users:
  - id: analyst_agent
    name: Analyst Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(PROXY_TOKEN)}"
        label: analyst-token
        created: 2026-12-16
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_query
        - lucy_catalog
        - lucy_read_source
        - lucy_begin_question
        - lucy_continue_question
        - metric_search
        - metric_get
defaults:
  deny_tools: []
`;

describe("REQ-0378 Batch B — mcp-proxy raw-name capture", () => {
  let projectRoot = "";
  let auditDbPath = "";
  let upstreamServer: ReturnType<typeof createHttpServer> | undefined;
  let proxyServer: { close: (cb?: (err?: Error) => void) => unknown; closeAllConnections?: () => void } | undefined;
  let proxyPort = 0;

  beforeEach(async () => {
    vi.resetModules();
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "req0378-proxy-"));
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await mkdir(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
    await mkdir(path.join(projectRoot, "metrics"), { recursive: true });
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
      "tables:\n  superstore_orders:\n    table: dataforai.superstore_orders\n",
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "metrics", "finance.yaml"),
      stringifyYaml({
        schema_version: 1,
        domain: "finance",
        display_name: "财务",
        metrics: [{
          id: "finance.net_revenue",
          name: "net_revenue",
          display_name: "净收入",
          schema_version: 1,
          domain: "finance",
          synonyms: [],
          description: "净收入",
          governance: { status: "certified", owner: "ops" },
          binding: { status: "unbound" }
        }]
      }),
      "utf8"
    );
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");

    vi.stubEnv("KTX_PROJECT_ROOT", projectRoot);
    vi.stubEnv("LUCY_CONTENT_ROOT", projectRoot);
    vi.stubEnv("LUCY_AUDIT_DB", auditDbPath);
    vi.stubEnv("KTX_INTERNAL_TOKEN", MYSQL_UPSTREAM_TOKEN);
    vi.stubEnv("LUCY_METRICS_MCP_ENABLED", "1");

    upstreamServer = createHttpServer(async (req, res) => {
      const body = await new Promise<string>((resolve) => {
        let text = "";
        req.setEncoding("utf8");
        req.on("data", (chunk) => { text += chunk; });
        req.on("end", () => resolve(text));
      });
      let id: string | number = "upstream-ok";
      try {
        const parsed = JSON.parse(body) as { id?: string | number };
        if (parsed.id !== undefined) id = parsed.id;
      } catch { /* ignore */ }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify({ ok: true, rows: [], columns: [] }) }] }
      }));
    });
    await new Promise<void>((resolve) => upstreamServer!.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstreamServer.address() as { port: number }).port;
    vi.stubEnv("LUCY_PROXY_UPSTREAM_HOST", "127.0.0.1");
    vi.stubEnv("LUCY_PROXY_UPSTREAM_PORT", String(upstreamPort));

    const acl = await import("../proxy/acl.js");
    acl.resetEffectivePolicyForTests();
    const { buildProxy } = await import("../proxy/mcp-proxy.js");
    const built = buildProxy();
    proxyServer = built.server;
    await new Promise<void>((resolve) => built.server.listen(0, built.host, resolve));
    proxyPort = (built.server.address() as { port: number }).port;
  });

  afterEach(async () => {
    if (proxyServer) {
      proxyServer.closeAllConnections?.();
      await new Promise<void>((resolve) => proxyServer!.close(() => resolve()));
      proxyServer = undefined;
    }
    if (upstreamServer) {
      await new Promise<void>((resolve) => upstreamServer!.close(() => resolve()));
      upstreamServer = undefined;
    }
    try {
      const audit = await import("../proxy/audit.js");
      audit.closeAuditDb();
    } catch { /* module may not be loaded */ }
    try {
      const writer = await import("../proxy/audit-rebuild-write.js");
      await writer.closeRebuildWriteWorker();
    } catch { /* ignore */ }
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 3 });
    vi.unstubAllEnvs();
  });

  async function callTool(id: string, name: string, args: Record<string, unknown>): Promise<Response> {
    return fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${PROXY_TOKEN}`
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args }
      })
    });
  }

  async function waitForAuditRow(requestId: string, timeoutMs = 5000): Promise<Record<string, unknown>> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const db = new Database(auditDbPath, { readonly: true });
        try {
          const row = db
            .prepare("SELECT * FROM access_log WHERE request_id = ?")
            .get(requestId) as Record<string, unknown> | undefined;
          if (row) return row;
        } finally {
          db.close();
        }
      } catch { /* db may not be migrated yet */ }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`audit row not found for request_id=${requestId}`);
  }

  it("captures raw requested names before alias conversion for canonical/alias/catalog calls", async () => {
    // 1) canonical data_query_run → executed as lucy_query upstream.
    const queryRes = await callTool("req0378-data-query-run", "data_query_run", {
      connection_id: "mysql-aliyun",
      measures: ["superstore_orders.sales"],
      dimensions: [{ field: "superstore_orders.region" }],
      limit: 10
    });
    expect(queryRes.status).toBe(200);
    await queryRes.text();

    const queryRow = await waitForAuditRow("req0378-data-query-run");
    expect(queryRow).toMatchObject({
      tool: "lucy_query",
      mcp_requested_name: "data_query_run",
      mcp_capability_id: "cap.data.query.run",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: "lucy_query"
    });

    // 2) callOnly alias lucy_metric_read (previously rewritten to metric_get).
    const metricRes = await callTool("req0378-metric-read", "lucy_metric_read", {
      id: "finance.net_revenue"
    });
    expect(metricRes.status).toBe(200);
    await metricRes.text();

    const metricRow = await waitForAuditRow("req0378-metric-read");
    expect(metricRow).toMatchObject({
      tool: "metric_get",
      mcp_requested_name: "lucy_metric_read",
      mcp_capability_id: "cap.metric.get",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: "metric_get"
    });

    // 3) canonical data_catalog_list → catalog dispatch to lucy_catalog.
    const catalogRes = await callTool("req0378-catalog-list", "data_catalog_list", {});
    expect(catalogRes.status).toBe(200);
    await catalogRes.text();

    const catalogRow = await waitForAuditRow("req0378-catalog-list");
    expect(catalogRow).toMatchObject({
      tool: "lucy_catalog",
      mcp_requested_name: "data_catalog_list",
      mcp_capability_id: "cap.data.catalog.list",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: "lucy_catalog"
    });
  }, 30_000);

  it("keeps execution name NULL on pre-dispatch denials while capturing the requested name", async () => {
    // Invalid arguments for a known canonical tool → rejected before dispatch.
    const invalidRes = await callTool("req0378-invalid-args", "data_query_run", {
      connectionId: "mysql-aliyun"
    });
    expect(invalidRes.status).toBe(200);
    await invalidRes.text();

    const invalidRow = await waitForAuditRow("req0378-invalid-args");
    expect(invalidRow).toMatchObject({
      mcp_requested_name: "data_query_run",
      mcp_capability_id: "cap.data.query.run",
      mcp_mapping_version: MCP_TOOL_MAPPING_VERSION,
      mcp_execution_name: null
    });

    // Unknown/unclassified tool → ACL pre-dispatch denial.
    const unknownRes = await callTool("req0378-unknown-tool", "req0378_no_such_tool", {});
    expect(unknownRes.status).toBe(200);
    await unknownRes.text();

    const unknownRow = await waitForAuditRow("req0378-unknown-tool");
    expect(unknownRow).toMatchObject({
      tool: "req0378_no_such_tool",
      mcp_requested_name: "req0378_no_such_tool",
      mcp_capability_id: null,
      mcp_mapping_version: null,
      mcp_execution_name: null
    });
  }, 30_000);
});
