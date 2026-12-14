/**
 * REQ-0270 · audit allowlist, authorized projection, public omission (EX-05).
 * Includes a real writeLog → sqlite round-trip (not mock-only).
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachDetailExecutionToArgsSummary,
  assertPublicBodyHasNoDetailExecution,
  detailExecutionContainsSensitive,
  serializeDetailExecutionForAudit,
  unknownDetailExecution
} from "./detail-execution-diagnostics.js";
import { recoveryForRawDetailExecution } from "./detail-recovery.js";
import { buildRawDetailUnavailableRpc } from "./raw-detail-unavailable-rpc.js";

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0270-audit-"));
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
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0270 audit detailExecution serialization", () => {
  it("keeps only allowlisted fields and rejects sensitive payloads", () => {
    const dirty = {
      stage: "read",
      cause: "deadline",
      elapsedMs: 12001.7,
      stageMs: 11990.2,
      dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" },
      expectedColumns: 5,
      actualColumns: 0,
      sql: "SELECT password FROM app.secret",
      stack: "Error: boom\n    at readDorisDetailRows",
      path: "/Users/forrest/.lucy/secrets/db.pw",
      host: "prod.internal",
      rows: [[1, "leak"]]
    };
    const audit = serializeDetailExecutionForAudit(dirty);
    expect(audit).toEqual({
      stage: "read",
      cause: "deadline",
      elapsedMs: 12001,
      stageMs: 11990,
      dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" },
      expectedColumns: 5,
      actualColumns: 0
    });
    expect(detailExecutionContainsSensitive(audit)).toBe(false);
    expect(Object.keys(audit).sort()).toEqual([
      "actualColumns",
      "cause",
      "dispatch",
      "elapsedMs",
      "expectedColumns",
      "stage",
      "stageMs"
    ]);
  });

  it("projects unknown for legacy rows without the extension", () => {
    expect(serializeDetailExecutionForAudit(null)).toEqual(unknownDetailExecution());
    expect(serializeDetailExecutionForAudit({ stage: "hack", cause: "drop table" })).toEqual({
      stage: "unknown",
      cause: "unknown",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
  });

  it("attaches detailExecution only on args_summary and omits it from the public RPC", () => {
    const diag = {
      stage: "config" as const,
      cause: "file_ref_missing" as const,
      dispatch: { upstreamRequest: "not_sent" as const, directRead: "not_sent" as const }
    };
    const summary = attachDetailExecutionToArgsSummary({ tool: "lucy_query" }, diag);
    expect(summary.detailExecution).toEqual({
      stage: "config",
      cause: "file_ref_missing",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });

    const { body, recovery } = buildRawDetailUnavailableRpc({
      requestId: "audit-public-1",
      traceId: "trace_audit_1",
      detailExecution: diag
    });
    expect(assertPublicBodyHasNoDetailExecution(body)).toBe(true);
    expect(body).toContain("trace_audit_1");
    expect(body).toContain("raw_detail_execution_unavailable");
    expect(body).not.toContain("file_ref_missing");
    expect(recovery?.traceId).toBe("trace_audit_1");
    expect(recovery?.executionStatus).toBe("not_executed");
  });

  it("does not grant audit detailExecution to an unauthorized public consumer shape", () => {
    const askerView = {
      reason: "raw_detail_execution_unavailable",
      recovery: recoveryForRawDetailExecution({
        detailExecution: {
          stage: "read",
          cause: "deadline",
          dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" }
        },
        traceId: "trace_no_audit"
      })
    };
    expect(askerView).not.toHaveProperty("detailExecution");
    expect(JSON.stringify(askerView)).not.toContain("detailExecution");
    expect(JSON.stringify(askerView)).not.toContain("\"deadline\"");
  });

  it("persists allowlisted detailExecution through the real writeLog path and reads it back", async () => {
    const { writeLog } = await import("./audit.js");
    const detailExecution = serializeDetailExecutionForAudit({
      stage: "read",
      cause: "deadline",
      elapsedMs: 12000,
      dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" },
      sql: "SELECT secret FROM t",
      rows: [[1]]
    });
    const argsSummary = attachDetailExecutionToArgsSummary(
      { tool: "lucy_query", limit: 5 },
      detailExecution as never
    );
    const accessLogId = await writeLog({
      ts: "2026-12-14T09:00:00.000Z",
      userId: "req0270-auditor",
      client: "vitest",
      tool: "lucy_query",
      argsSummary,
      outcome: "error",
      errorDetail: "raw_detail_execution_unavailable",
      durationMs: 12,
      requestId: "req0270-audit-write-1",
      traceId: "trace_req0270_audit_write"
    });
    expect(accessLogId).toBeGreaterThan(0);

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db
        .prepare("SELECT args_summary, trace_id, outcome FROM access_log WHERE id = ?")
        .get(accessLogId) as { args_summary: string; trace_id: string; outcome: string };
      expect(row.trace_id).toBe("trace_req0270_audit_write");
      expect(row.outcome).toBe("error");
      const stored = JSON.parse(row.args_summary) as {
        tool: string;
        limit: number;
        detailExecution: Record<string, unknown>;
      };
      expect(stored.tool).toBe("lucy_query");
      expect(stored.limit).toBe(5);
      expect(stored.detailExecution).toEqual({
        stage: "read",
        cause: "deadline",
        elapsedMs: 12000,
        dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" }
      });
      expect(Object.keys(stored.detailExecution).sort()).toEqual([
        "cause",
        "dispatch",
        "elapsedMs",
        "stage"
      ]);
      expect(row.args_summary).not.toContain("SELECT");
      expect(row.args_summary).not.toContain("secret");
      expect(detailExecutionContainsSensitive(stored.detailExecution)).toBe(false);
    } finally {
      db.close();
    }
  });
});
