/**
 * REQ-0219 D7／D10 — SQL 截断元数据与输出摘要列：写入与提取单测。
 */

import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observeSqlFields } from "../audit/query-artifact-capture.js";
import { AUDIT_OUTPUT_COLUMNS_MAX, extractOutputSummaryFields } from "../audit/output-summary.js";
import { AUDIT_SQL_MAX_BYTES } from "../proxy/audit-privacy.js";

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

const ktxOk = (structured: Record<string, unknown>) => ({
  jsonrpc: "2.0",
  id: 1,
  result: { isError: false, content: [{ type: "text", text: "{}" }], structuredContent: structured }
});

describe("extractOutputSummaryFields (D10)", () => {
  it("records column names with types when upstream supplies them", () => {
    const out = extractOutputSummaryFields(ktxOk({ headers: ["region", "n"], types: ["VARCHAR", "BIGINT"], rows: [] }));
    expect(JSON.parse(out.responseColumnsJson!)).toEqual([
      { name: "region", type: "VARCHAR" },
      { name: "n", type: "BIGINT" }
    ]);
  });

  it("records type null with a reason when types are missing", () => {
    const out = extractOutputSummaryFields(ktxOk({ headers: ["region"], rows: [] }));
    expect(JSON.parse(out.responseColumnsJson!)).toEqual([{ name: "region", type: null, reason: "type_not_provided" }]);
  });

  it("reads headers from the JSON content block when structuredContent is absent", () => {
    const out = extractOutputSummaryFields({ result: { content: [{ type: "text", text: JSON.stringify({ headers: ["a"], rows: [] }) }] } });
    expect(JSON.parse(out.responseColumnsJson!)[0].name).toBe("a");
  });

  it("marks columns_truncated with the total column count above 500 columns", () => {
    const headers = Array.from({ length: AUDIT_OUTPUT_COLUMNS_MAX + 7 }, (_, i) => `c${i}`);
    const parsed = JSON.parse(extractOutputSummaryFields(ktxOk({ headers })).responseColumnsJson!);
    expect(parsed.columns_truncated).toBe(true);
    expect(parsed.total_columns).toBe(AUDIT_OUTPUT_COLUMNS_MAX + 7);
    expect(parsed.columns).toHaveLength(AUDIT_OUTPUT_COLUMNS_MAX);
  });

  it("records next_step kind only for Lucy-generated next_step in _meta.lucy", () => {
    const lucy = { result: { _meta: { lucy: { next_step: { kind: "empty_result", summary: "x" } } }, structuredContent: { headers: [] } } };
    expect(extractOutputSummaryFields(lucy).nextStepKind).toBe("empty_result");
  });

  it("never stores the kind of an upstream-owned next_step", () => {
    const upstream = {
      result: {
        content: [{ type: "text", text: JSON.stringify({ next_step: { kind: "UPSTREAM_SENTINEL" } }) }],
        structuredContent: { next_step: { kind: "empty_result" }, headers: ["a"] }
      }
    };
    expect(extractOutputSummaryFields(upstream).nextStepKind).toBeUndefined();
    const forged = { result: { _meta: { lucy: { next_step: { kind: "UPSTREAM_SENTINEL" } } } } };
    expect(extractOutputSummaryFields(forged).nextStepKind).toBeUndefined();
  });
});

describe("access_log persistence (D7／D10)", () => {
  let dir: string;
  const saved: Record<string, string | undefined> = {};

  beforeEach(async () => {
    vi.resetModules();
    dir = await mkdtemp(path.join(os.tmpdir(), "lucy-io-meta-"));
    await writeFile(path.join(dir, "ktx.yaml"), "connections: {}\n", "utf8");
    for (const key of ["KTX_PROJECT_ROOT", "LUCY_CONTENT_ROOT", "LUCY_AUDIT_DB"]) saved[key] = process.env[key];
    process.env.KTX_PROJECT_ROOT = dir;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = path.join(dir, "audit.sqlite");
  });

  afterEach(async () => {
    const { closeAuditDb } = await import("../proxy/audit.js");
    closeAuditDb();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  });

  function readRow(requestId: string): Record<string, unknown> {
    const db = new Database(path.join(dir, "audit.sqlite"), { readonly: true });
    try {
      return db.prepare("SELECT sql_text, sql_original_bytes, sql_sha256, response_columns_json, next_step_kind FROM access_log WHERE request_id=?").get(requestId) as Record<string, unknown>;
    } finally {
      db.close();
    }
  }

  const base = { ts: new Date().toISOString(), userId: "u", tool: "lucy_query", outcome: "ok" as const, durationMs: 1 };

  it("truncated SQL writes original bytes and sha256 of the full SQL", async () => {
    const { writeLog } = await import("../proxy/audit.js");
    const fullSql = `SELECT '${"x".repeat(AUDIT_SQL_MAX_BYTES + 100)}'`;
    const fields = observeSqlFields({ toolName: "lucy_query", outcome: "ok", ktxVersion: "0.16.0", ktxResponse: ktxOk({ sql: fullSql }) });
    await writeLog({
      ...base,
      requestId: "r-trunc",
      sqlText: fields.sqlText?.text ?? null,
      sqlOriginalBytes: fields.sqlText?.originalBytes ?? null,
      sqlSha256: fields.sqlText?.sha256 ?? null
    });
    const row = readRow("r-trunc");
    expect(Buffer.byteLength(row.sql_text as string)).toBeLessThanOrEqual(AUDIT_SQL_MAX_BYTES);
    expect(row.sql_original_bytes).toBe(Buffer.byteLength(fullSql));
    expect(row.sql_sha256).toBe(sha(fullSql));
  });

  it("non-truncated SQL also records bytes and sha256; missing SQL leaves both null", async () => {
    const { writeLog } = await import("../proxy/audit.js");
    await writeLog({ ...base, requestId: "r-small", sqlText: "SELECT 1", sqlOriginalBytes: 8, sqlSha256: sha("SELECT 1") });
    await writeLog({ ...base, requestId: "r-none", sqlText: null, sqlOriginalBytes: 99, sqlSha256: "stale" });
    expect(readRow("r-small")).toMatchObject({ sql_original_bytes: 8, sql_sha256: sha("SELECT 1") });
    expect(readRow("r-none")).toMatchObject({ sql_text: null, sql_original_bytes: null, sql_sha256: null });
  });

  it("persists columns json and Lucy next_step kind", async () => {
    const { writeLog } = await import("../proxy/audit.js");
    const summary = extractOutputSummaryFields({
      result: { _meta: { lucy: { next_step: { kind: "scope_intersection_empty" } } }, structuredContent: { headers: ["region"], types: ["VARCHAR"] } }
    });
    await writeLog({ ...base, requestId: "r-out", ...summary });
    const row = readRow("r-out");
    expect(JSON.parse(row.response_columns_json as string)).toEqual([{ name: "region", type: "VARCHAR" }]);
    expect(row.next_step_kind).toBe("scope_intersection_empty");
  });
});
