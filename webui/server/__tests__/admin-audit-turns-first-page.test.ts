import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "kxx-audit-turns-first-page-"));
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

/** Turn CSV column 2 = 关联键 (问询 ID is the serial number); turn ids contain no commas. */
function csvTurnIds(csvWithBom: string): string[] {
  return csvWithBom
    .replace(/^﻿/, "")
    .split("\n")
    .slice(1)
    .filter((line) => line.trim().length > 0)
    .map((line) => line.split(",")[1].replace(/^"|"$/g, ""));
}

describe("GET /api/admin/audit/turns — first-page pagination (REQ-0153)", () => {
  it("enriches only the requested page while totals cover the filtered full set", async () => {
    const { writeLog, writeConversationTurn } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    const TOTAL = 57;
    for (let i = 0; i < TOTAL; i += 1) {
      const turnId = `lucy_fp_${String(i).padStart(3, "0")}`;
      await writeConversationTurn({
        turnId,
        userId: "fp-user",
        questionSummary: i === TOTAL - 1 ? "needle-zz-last-page-question" : `fp question ${i}`,
        questionSource: "reported_tool"
      });
      await writeLog({
        ts: at(i * 1000),
        userId: "fp-user",
        tool: "sl_query",
        tables: ["dataforai.fp_orders"],
        outcome: "ok",
        durationMs: 10,
        requestId: `fp-${i}`,
        lucyTurnId: turnId
      });
    }

    const { buildServer } = await import("../index");
    const { turnListProbe } = await import("../admin/audit");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/audit/turns?user=fp-user&source=reported&limit=50")
        .expect(200);
      expect(res.body.data.total).toBe(TOTAL);
      expect(res.body.data.entries).toHaveLength(50);
      expect(res.body.data.entries[0]).toMatchObject({ id: "lucy_fp_056", source: "reported" });
      // AAT-02 probe: fact enrichment stayed page-sized, not window-wide.
      expect(turnListProbe.lastEnrichedTurnCount).toBe(50);
      expect(turnListProbe.lastEnrichedTurnCount).toBeLessThanOrEqual(50);

      // SC-03/AAT-03 server-side half: search hits beyond the first page.
      const needleRes = await request(app.server)
        .get("/api/admin/audit/turns?user=fp-user&source=reported&q=needle-zz-last-page-question")
        .expect(200);
      expect(needleRes.body.data.total).toBe(1);
      expect(needleRes.body.data.entries[0].id).toBe("lucy_fp_056");

      const offsetRes = await request(app.server)
        .get("/api/admin/audit/turns?user=fp-user&source=reported&limit=50&offset=50")
        .expect(200);
      expect(offsetRes.body.data.entries).toHaveLength(TOTAL - 50);
      expect(offsetRes.body.data.entries[0].id).toBe("lucy_fp_006");
    } finally {
      await app.close();
    }
  });

  it("paginated pages concatenate to the same row set as the full export path across filters", async () => {
    const { writeLog, writeConversationTurn, writeAccessLogSources } = await import("../proxy/audit");
    const now = Date.now();
    const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    for (let i = 0; i < 24; i += 1) {
      const turnId = `lucy_eq_${String(i).padStart(3, "0")}`;
      const outcome = i % 7 === 0 ? "error" : i % 5 === 0 ? "denied" : "ok";
      await writeConversationTurn({
        turnId,
        userId: "eq-user",
        questionSummary: `eq question ${i}`,
        questionSource: "reported_tool"
      });
      const logId = await writeLog({
        ts: at(i * 60_000),
        userId: "eq-user",
        tool: "sl_query",
        tables: ["dataforai.eq_orders"],
        outcome,
        durationMs: 10,
        requestId: `eq-${i}`,
        lucyTurnId: turnId
      });
      if (i % 4 === 0) {
        await writeAccessLogSources(logId, at(i * 60_000), "eq-user", "sl_query", [{
          connectionId: "demo-mysql",
          schemaName: "dataforai",
          sourceName: "eq_orders",
          physicalTable: "dataforai.eq_orders",
          extractionMethod: "args_source_name",
          confidence: "high"
        }]);
      }
    }
    // A few inferred turns interleaved with reported ones.
    for (let i = 0; i < 3; i += 1) {
      await writeLog({
        ts: at(500_000 + i * 300_000),
        userId: "eq-user",
        tool: "sl_read_source",
        tables: ["dataforai.eq_orders"],
        outcome: "ok",
        durationMs: 10,
        requestId: `eq-inf-${i}`
      });
      await writeLog({
        ts: at(510_000 + i * 300_000),
        userId: "eq-user",
        tool: "sl_read_source",
        tables: ["dataforai.eq_orders"],
        outcome: "ok",
        durationMs: 10,
        requestId: `eq-inf-${i}-b`
      });
    }

    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    const combos = [
      "user=eq-user",
      "user=eq-user&source=reported",
      "user=eq-user&source=inferred",
      "user=eq-user&tableSearch=eq_orders",
      "user=eq-user&q=eq+question+3",
      "user=eq-user&outcome=error",
      "user=eq-user&outcome=denied",
      "user=eq-user&outcome=ok",
      "user=eq-user&inquiryKind=real",
      "user=eq-user&inquiryKind=unreported_query"
    ];
    try {
      for (const combo of combos) {
        const fullRes = await request(app.server)
          .get(`/api/admin/audit/turns/export?${combo}`)
          .expect(200);
        const fullIds = csvTurnIds(fullRes.text);

        const pageIds: string[] = [];
        let offset = 0;
        for (let guard = 0; guard < 100; guard += 1) {
          const res = await request(app.server)
            .get(`/api/admin/audit/turns?${combo}&limit=10&offset=${offset}`)
            .expect(200);
          const data = res.body.data;
          pageIds.push(...data.entries.map((entry: { id: string }) => entry.id));
          if (data.entries.length === 0 || pageIds.length >= data.total) break;
          offset += 10;
        }
        expect(pageIds, `page/full row-set mismatch for: ${combo}`).toEqual(fullIds);
      }
    } finally {
      await app.close();
    }
  });
});
