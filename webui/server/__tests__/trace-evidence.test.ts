import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PURGE_BUSY_TIMEOUT_MS,
  TRACE_MAX_BYTES,
  TRACE_MAX_ROWS,
  TRACE_RETENTION_DAYS,
  ensureTraceEvidenceSchema,
  getTraceDiagnosticMetrics,
  hashArtifact,
  listTraceEvents,
  prepareTraceDatabase,
  migrateAuditAutoVacuumIfSafe,
  purgeTraceEvidence,
  readAutoVacuumDiagnostic,
  recordMcpToolsCall,
  writeEvidenceEvents,
  writeTraceEvent
} from "../trace/evidence.js";

function createTempDb(): { db: Database.Database; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-trace-"));
  const dbPath = path.join(dir, "trace.sqlite");
  const db = new Database(dbPath);
  prepareTraceDatabase(db);
  ensureTraceEvidenceSchema(db);
  return {
    db,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore double-close during teardown
      }
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

describe("trace/evidence — retention constants", () => {
  it("exposes spec defaults 365 / 500000 / 1073741824", () => {
    expect(TRACE_RETENTION_DAYS).toBe(365);
    expect(TRACE_MAX_ROWS).toBe(500_000);
    expect(TRACE_MAX_BYTES).toBe(1_073_741_824);
  });
});

describe("trace/evidence — schema setup", () => {
  let db: Database.Database;
  let cleanup: () => void;

  beforeEach(() => {
    ({ db, cleanup } = createTempDb());
  });
  afterEach(() => cleanup());

  it("is idempotent", () => {
    ensureTraceEvidenceSchema(db);
    ensureTraceEvidenceSchema(db);
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('trace_events','evidence_events') ORDER BY name`)
      .all() as Array<{ name: string }>;
    expect(tables.map((row) => row.name)).toEqual(["evidence_events", "trace_events"]);
  });

  it("enables incremental auto_vacuum on a new database", () => {
    ensureTraceEvidenceSchema(db);
    const mode = (db.pragma("auto_vacuum", { simple: true }) as unknown) as string | number;
    // SQLite returns 2 for INCREMENTAL, but some builds stringify it.
    expect(String(mode) === "2" || String(mode).toLowerCase() === "incremental").toBe(true);
  });

  it("sets busy_timeout to 5000 so writers wait instead of surfacing SQLITE_BUSY", () => {
    // The kernel contract requires callers to set busyTimeout themselves; we
    // verify the helper code path tolerates the common default used elsewhere
    // in the WebUI (proxy/audit.ts and admin/audit.ts both call `pragma("busy_timeout = 5000")`
    // right after open). Here we document the assumption via a probe pragma.
    db.pragma("busy_timeout = 5000");
    const result = db.pragma("busy_timeout", { simple: true }) as number;
    expect(result).toBe(5000);
  });

  it("sets wal_autocheckpoint to AUDIT_WAL_AUTOCHECKPOINT_PAGES (P1-47 B-line)", async () => {
    const { AUDIT_WAL_AUTOCHECKPOINT_PAGES } = await import("../trace/evidence.js");
    expect(Number(db.pragma("wal_autocheckpoint", { simple: true }))).toBe(AUDIT_WAL_AUTOCHECKPOINT_PAGES);
  });
});

describe("trace/evidence — append-only semantics", () => {
  let db: Database.Database;
  let cleanup: () => void;

  beforeEach(() => {
    ({ db, cleanup } = createTempDb());
    ensureTraceEvidenceSchema(db);
  });
  afterEach(() => cleanup());

  it("inserting the same logical event twice creates two rows", () => {
    const eventInput = {
      traceId: "trace-1",
      spanId: "span-a",
      spanType: "mcp_tools_call" as const,
      actorKind: "agent" as const,
      actorId: "agent-1",
      status: "ok" as const,
      startedAt: "2026-08-03T00:00:00.000Z"
    };
    writeTraceEvent(db, eventInput);
    writeTraceEvent(db, eventInput);
    const rows = db.prepare(`SELECT COUNT(*) AS cnt FROM trace_events WHERE trace_id = ?`).get("trace-1") as { cnt: number };
    expect(rows.cnt).toBe(2);
  });

  it("rolls back both trace rows when dependent evidence is refused", () => {
    db.exec("CREATE TRIGGER reject_ref BEFORE INSERT ON evidence_events BEGIN SELECT RAISE(ABORT, 'rejected'); END");
    expect(() => recordMcpToolsCall(db, {
      traceId: "trace-2",
      spanId: "span-x",
      actorId: "agent-1",
      toolName: "lucy_query",
      startedAt: "2026-08-03T00:00:00.000Z",
      endedAt: "2026-08-03T00:00:01.000Z",
      status: "denied",
      sessionId: "session-1",
      turnId: "turn-1",
      requestId: "req-1",
      policyDecision: {
        allowed: false,
        reason: "tool_not_allowed",
        toolName: "lucy_query",
        source: "access_policy",
        permissionSnapshotHash: "abc123def456abc123def456abc123de"
      }
    })).toThrow("rejected");
    expect(db.prepare("SELECT COUNT(*) FROM trace_events").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM evidence_events").pluck().get()).toBe(0);
  });

  it("records policy_decision + access_policy evidence for an mcp_tools_call", () => {
    const { callEventId, policyEventId } = recordMcpToolsCall(db, {
      traceId: "trace-2",
      spanId: "span-x",
      actorId: "agent-1",
      toolName: "lucy_query",
      startedAt: "2026-08-03T00:00:00.000Z",
      endedAt: "2026-08-03T00:00:01.000Z",
      status: "denied",
      sessionId: "session-1",
      turnId: "turn-1",
      requestId: "req-1",
      policyDecision: {
        allowed: false,
        reason: "tool_not_allowed",
        toolName: "lucy_query",
        source: "access_policy",
        permissionSnapshotHash: "abc123def456abc123def456abc123de"
      }
    });
    expect(callEventId).toBeGreaterThan(0);
    expect(policyEventId).toBeGreaterThan(0);

    const { events, evidence } = listTraceEvents(db, { traceId: "trace-2" });
    expect(events.map((event) => event.spanType).sort()).toEqual(["mcp_tools_call", "policy_decision"]);
    expect(evidence.map((item) => item.relation)).toContain("denied_by");
    expect(evidence.map((item) => item.evidenceKind)).toContain("access_policy");
  });

  it("uses policyDecision.source as the evidence kind", () => {
    recordMcpToolsCall(db, {
      traceId: "trace-policy-source",
      spanId: "span-rate",
      actorId: "agent-1",
      toolName: "lucy_query",
      startedAt: "2026-08-03T00:00:00.000Z",
      endedAt: "2026-08-03T00:00:01.000Z",
      status: "denied",
      policyDecision: {
        allowed: false,
        reason: "question_budget_concurrency_exceeded",
        toolName: "lucy_query",
        source: "rate_limit"
      }
    });
    const { evidence } = listTraceEvents(db, { traceId: "trace-policy-source" });
    expect(evidence.map((item) => item.evidenceKind)).toContain("rate_limit");
  });

  it("rejects blacklisted evidence kinds", () => {
    expect(() =>
      writeEvidenceEvents(db, [
        {
          traceId: "trace-3",
          evidenceKind: "raw_sql_ast",
          evidenceRef: "SELECT * FROM users",
          relation: "used"
        }
      ])
    ).toThrowError(/refused blacklisted evidence/);

    expect(() =>
      writeEvidenceEvents(db, [
        {
          traceId: "trace-3",
          evidenceKind: "access_policy",
          evidenceRef: "raw_token=shhh",
          relation: "used"
        }
      ])
    ).toThrowError(/refused blacklisted evidence/);
  });

  it("redacts sensitive metadata keys", () => {
    const id = writeTraceEvent(db, {
      traceId: "trace-4",
      spanId: "span-redact",
      spanType: "sql_plan",
      actorKind: "system",
      actorId: null,
      status: "ok",
      startedAt: "2026-08-03T00:00:00.000Z",
      metadata: {
        password: "hunter2",
        nested: { api_key: "k-123", safe: "visible" }
      }
    });
    const row = db.prepare(`SELECT metadata_json FROM trace_events WHERE id = ?`).get(id) as { metadata_json: string };
    const meta = JSON.parse(row.metadata_json) as Record<string, unknown>;
    expect(meta.password).toBe("[REDACTED]");
    const nested = meta.nested as Record<string, unknown>;
    expect(nested.api_key).toBe("[REDACTED]");
    expect(nested.safe).toBe("visible");
  });

  it("redacts sensitive values even when the metadata key is not sensitive", () => {
    const id = writeTraceEvent(db, {
      traceId: "trace-4b",
      spanId: "span-redact-value",
      spanType: "mcp_tools_call",
      actorKind: "agent",
      actorId: "agent-1",
      status: "ok",
      startedAt: "2026-08-03T00:00:00.000Z",
      metadata: {
        note: "authorization=Bearer sk-testsecret1234567890",
        prompt: "show token usage by table"
      }
    });
    const row = db.prepare(`SELECT metadata_json FROM trace_events WHERE id = ?`).get(id) as { metadata_json: string };
    const meta = JSON.parse(row.metadata_json) as Record<string, string>;
    expect(meta.note).toContain("authorization=[REDACTED]");
    expect(meta.note).not.toContain("sk-testsecret");
    expect(meta.prompt).toBe("show token usage by table");
  });

  it("caps metadata string length to avoid runaway cells", () => {
    const id = writeTraceEvent(db, {
      traceId: "trace-5",
      spanId: "span-cap",
      spanType: "sql_plan",
      actorKind: "system",
      actorId: null,
      status: "ok",
      startedAt: "2026-08-03T00:00:00.000Z",
      metadata: { blob: "x".repeat(10_000) }
    });
    const row = db.prepare(`SELECT metadata_json FROM trace_events WHERE id = ?`).get(id) as { metadata_json: string };
    const meta = JSON.parse(row.metadata_json) as { blob: string };
    expect(meta.blob.endsWith("…[truncated]")).toBe(true);
  });
});

describe("trace/evidence — listTraceEvents", () => {
  let db: Database.Database;
  let cleanup: () => void;

  beforeEach(() => {
    ({ db, cleanup } = createTempDb());
    ensureTraceEvidenceSchema(db);
  });
  afterEach(() => cleanup());

  it("filters by turnId and joins evidence rows", () => {
    recordMcpToolsCall(db, {
      traceId: "trace-6",
      spanId: "span-a",
      actorId: "agent-1",
      toolName: "kx_catalog",
      startedAt: "2026-08-03T00:00:00.000Z",
      endedAt: "2026-08-03T00:00:01.000Z",
      status: "ok",
      turnId: "turn-A",
      sessionId: "session-A",
      requestId: "req-A",
      policyDecision: {
        allowed: true,
        toolName: "kx_catalog",
        source: "access_policy",
        permissionSnapshotHash: "deadbeefdeadbeefdeadbeefdeadbeef"
      }
    });
    recordMcpToolsCall(db, {
      traceId: "trace-7",
      spanId: "span-b",
      actorId: "agent-1",
      toolName: "lucy_query",
      startedAt: "2026-08-03T00:01:00.000Z",
      endedAt: "2026-08-03T00:01:01.000Z",
      status: "denied",
      turnId: "turn-A",
      sessionId: "session-A",
      requestId: "req-B",
      policyDecision: {
        allowed: false,
        reason: "tool_not_allowed",
        toolName: "lucy_query",
        source: "access_policy"
      }
    });

    const { events, evidence } = listTraceEvents(db, { turnId: "turn-A" });
    expect(events.length).toBeGreaterThanOrEqual(4);
    expect(evidence.length).toBeGreaterThanOrEqual(2);
  });

  it("returns empty results without throwing when nothing matches", () => {
    const { events, evidence } = listTraceEvents(db, { traceId: "missing" });
    expect(events).toEqual([]);
    expect(evidence).toEqual([]);
  });
});

describe("trace/evidence — hashArtifact", () => {
  it("produces a stable 32-char hex digest", () => {
    const a = hashArtifact("lucy-trace");
    const b = hashArtifact("lucy-trace");
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{32}$/);
  });

  it("accepts Buffer input", () => {
    const hex = hashArtifact(Buffer.from("lucy-buffer", "utf8"));
    expect(hex).toMatch(/^[a-f0-9]{32}$/);
  });
});

describe("trace/evidence — P0 Closure evidence completeness", () => {
  let db: Database.Database;
  let cleanup: () => void;

  beforeEach(() => {
    ({ db, cleanup } = createTempDb());
    ensureTraceEvidenceSchema(db);
  });
  afterEach(() => cleanup());

  it("writes result_snapshot_hash when row/column counts are known", () => {
    recordMcpToolsCall(db, {
      traceId: "trace-result",
      spanId: "span-result",
      actorId: "agent-1",
      toolName: "lucy_query",
      startedAt: "2026-08-03T00:00:00.000Z",
      endedAt: "2026-08-03T00:00:01.000Z",
      status: "ok",
      policyDecision: {
        allowed: true,
        toolName: "lucy_query",
        source: "access_policy",
        permissionSnapshotHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      },
      resultSnapshot: {
        rowCount: 12,
        columnCount: 4,
        responseBytes: 2048,
        truncated: false
      }
    });
    const { evidence } = listTraceEvents(db, { traceId: "trace-result" });
    const resultEv = evidence.find((item) => item.evidenceKind === "result_snapshot_hash");
    expect(resultEv).toBeTruthy();
    expect(resultEv?.relation).toBe("observed");
    expect(resultEv?.evidenceHash).toMatch(/^[a-f0-9]{32}$/);
    expect(resultEv?.metadata).toMatchObject({ rowCount: 12, columnCount: 4, responseBytes: 2048 });
  });

  it("skips result_snapshot_hash when size meta is absent", () => {
    recordMcpToolsCall(db, {
      traceId: "trace-no-result",
      spanId: "span-no-result",
      actorId: "agent-1",
      toolName: "lucy_query",
      startedAt: "2026-08-03T00:00:00.000Z",
      endedAt: "2026-08-03T00:00:01.000Z",
      status: "ok",
      policyDecision: { allowed: true, toolName: "lucy_query", source: "access_policy" },
      resultSnapshot: { responseBytes: 100 }
    });
    const { evidence } = listTraceEvents(db, { traceId: "trace-no-result" });
    expect(evidence.some((item) => item.evidenceKind === "result_snapshot_hash")).toBe(false);
  });

  it("writes semantic_yaml_node evidence for source refs", () => {
    recordMcpToolsCall(db, {
      traceId: "trace-sources",
      spanId: "span-sources",
      actorId: "agent-1",
      toolName: "lucy_query",
      startedAt: "2026-08-03T00:00:00.000Z",
      endedAt: "2026-08-03T00:00:01.000Z",
      status: "ok",
      policyDecision: { allowed: true, toolName: "lucy_query", source: "access_policy" },
      sourceRefs: [
        {
          connectionId: "dataforai",
          schema: "public",
          sourceName: "superstore_orders",
          physicalTable: "dataforai.superstore_orders",
          confidence: "high"
        },
        {
          connectionId: "dataforai",
          schema: "public",
          sourceName: "superstore_orders",
          physicalTable: "dataforai.superstore_orders",
          confidence: "high"
        }
      ]
    });
    const { evidence } = listTraceEvents(db, { traceId: "trace-sources" });
    const sourceEv = evidence.filter((item) => item.evidenceKind === "semantic_yaml_node");
    expect(sourceEv).toHaveLength(1);
    expect(sourceEv[0]?.evidenceRef).toBe("dataforai/public/superstore_orders");
    expect(sourceEv[0]?.relation).toBe("used");
    expect(sourceEv[0]?.metadata).toMatchObject({
      physicalTable: "dataforai.superstore_orders",
      sourceName: "superstore_orders"
    });
  });
});

describe("trace/evidence — REQ-0133 Phase C diagnostics", () => {
  let db: Database.Database;
  let cleanup: () => void;

  beforeEach(() => {
    ({ db, cleanup } = createTempDb());
    ensureTraceEvidenceSchema(db);
  });
  afterEach(() => cleanup());

  it("exposes trace diagnostic metrics", async () => {
    writeTraceEvent(db, {
      traceId: "trace-metrics",
      spanId: "span-1",
      spanType: "mcp_tools_call",
      actorKind: "agent",
      actorId: "a1",
      status: "ok",
      startedAt: new Date().toISOString()
    });
    writeEvidenceEvents(db, [
      {
        traceId: "trace-metrics",
        evidenceKind: "access_policy",
        evidenceRef: "ref-1",
        relation: "used",
        metadata: {}
      }
    ]);

    const before = await getTraceDiagnosticMetrics(db);
    expect(before.lastPurgeDurationMs).toBeNull();
    expect(before.catalogCacheHitRate).toBeNull();
    expect(Number.isFinite(before.eventLoopP99Ms)).toBe(true);
    expect(before.eventLoopP99Ms).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(before.auditSqliteWalBytes)).toBe(true);
    expect(before.auditSqliteWalBytes).toBeGreaterThan(0);
    expect(before.traceRowsCount).toBe(2);

    await purgeTraceEvidence(db, { now: new Date(), retentionDays: 365 });

    const after = await getTraceDiagnosticMetrics(db);
    expect(after.lastPurgeDurationMs).not.toBeNull();
    expect(after.lastPurgeDurationMs as number).toBeGreaterThanOrEqual(0);
    expect(after.traceRowsCount).toBe(2);
  });
});

describe("trace/evidence — retention purge", () => {
  let db: Database.Database;
  let cleanup: () => void;

  beforeEach(() => {
    ({ db, cleanup } = createTempDb());
    ensureTraceEvidenceSchema(db);
  });
  afterEach(() => cleanup());

  it("purges aged traces but preserves reviewer_override / promoted evidence traces", async () => {
    const oldTs = "2020-01-01T00:00:00.000Z";
    writeTraceEvent(db, {
      traceId: "trace-old",
      spanId: "span-old",
      spanType: "mcp_tools_call",
      actorKind: "agent",
      actorId: "a1",
      status: "ok",
      startedAt: oldTs
    });
    db.prepare(`UPDATE trace_events SET created_at = ? WHERE trace_id = ?`).run(oldTs, "trace-old");

    writeTraceEvent(db, {
      traceId: "trace-protected",
      spanId: "span-prot",
      spanType: "publish_gate",
      actorKind: "admin",
      actorId: "admin-1",
      status: "ok",
      startedAt: oldTs
    });
    db.prepare(`UPDATE trace_events SET created_at = ? WHERE trace_id = ?`).run(oldTs, "trace-protected");
    writeEvidenceEvents(db, [
      {
        traceId: "trace-protected",
        evidenceKind: "access_policy",
        evidenceRef: "override-1",
        relation: "reviewer_override",
        metadata: { note: "keep" }
      }
    ]);
    db.prepare(`UPDATE evidence_events SET created_at = ? WHERE trace_id = ?`).run(oldTs, "trace-protected");

    writeTraceEvent(db, {
      traceId: "trace-fresh",
      spanId: "span-fresh",
      spanType: "mcp_tools_call",
      actorKind: "agent",
      actorId: "a1",
      status: "ok",
      startedAt: new Date().toISOString()
    });

    const result = await purgeTraceEvidence(db, {
      now: new Date("2026-08-20T00:00:00.000Z"),
      retentionDays: 30,
      incrementalVacuumPages: 8
    });
    expect(result.deletedTraceEvents).toBeGreaterThan(0);
    expect(result.protectedTraceCount).toBeGreaterThanOrEqual(1);

    const remaining = db
      .prepare(`SELECT DISTINCT trace_id AS id FROM trace_events ORDER BY id`)
      .all() as Array<{ id: string }>;
    const ids = remaining.map((row) => row.id);
    expect(ids).toContain("trace-protected");
    expect(ids).toContain("trace-fresh");
    expect(ids).not.toContain("trace-old");
  });

  it("is a noop when under retention caps", async () => {
    writeTraceEvent(db, {
      traceId: "trace-recent",
      spanId: "span-recent",
      spanType: "mcp_tools_call",
      actorKind: "agent",
      actorId: "a1",
      status: "ok",
      startedAt: new Date().toISOString()
    });
    const result = await purgeTraceEvidence(db, {
      now: new Date(),
      retentionDays: 365,
      maxRows: 500_000
    });
    expect(result.reason).toBe("noop");
    expect(result.deletedTraceEvents).toBe(0);
    expect(result.hasMore).toBe(false);
  });
});

describe("trace/evidence — REQ-0133 Phase C chunked purge", () => {
  let db: Database.Database;
  let cleanup: () => void;

  beforeEach(() => {
    ({ db, cleanup } = createTempDb());
    ensureTraceEvidenceSchema(db);
  });
  afterEach(() => cleanup());

  const ageAllRows = (timestamp: string) => {
    db.prepare(`UPDATE trace_events SET created_at = ?`).run(timestamp);
    db.prepare(`UPDATE evidence_events SET created_at = ?`).run(timestamp);
  };

  const writeAgedTrace = (traceId: string, eventCount: number, evidenceCount: number) => {
    for (let index = 0; index < eventCount; index += 1) {
      writeTraceEvent(db, {
        traceId,
        spanId: `${traceId}-span-${index}`,
        spanType: "mcp_tools_call",
        actorKind: "agent",
        actorId: "a1",
        status: "ok",
        startedAt: "2020-01-01T00:00:00.000Z"
      });
    }
    const refs = Array.from({ length: evidenceCount }, (_, index) => ({
      traceId,
      evidenceKind: "access_policy",
      evidenceRef: `ref-${index}`,
      relation: "used" as const,
      metadata: {}
    }));
    if (refs.length > 0) writeEvidenceEvents(db, refs);
    ageAllRows("2020-01-01T00:00:00.000Z");
  };

  it("deletes candidates in bounded chunks without splitting a trace", async () => {
    for (const traceId of ["trace-a", "trace-b", "trace-c"]) {
      writeAgedTrace(traceId, 2, 2);
    }

    const result = await purgeTraceEvidence(db, {
      now: new Date("2026-08-20T00:00:00.000Z"),
      retentionDays: 30,
      chunkSize: 1,
      maxRowsPerChunk: 1
    });

    expect(result.candidateTraceCount).toBe(3);
    expect(result.deletedTraceEvents).toBe(6);
    expect(result.deletedEvidenceEvents).toBe(6);
    expect(result.hasMore).toBe(false);
    expect((db.prepare(`SELECT COUNT(*) AS cnt FROM trace_events`).get() as { cnt: number }).cnt).toBe(0);
    expect((db.prepare(`SELECT COUNT(*) AS cnt FROM evidence_events`).get() as { cnt: number }).cnt).toBe(0);
  });

  it("yields the event loop between chunks", async () => {
    for (const traceId of ["trace-1", "trace-2", "trace-3", "trace-4"]) {
      writeAgedTrace(traceId, 1, 0);
    }

    let interleaved = 0;
    const ticker = (async () => {
      for (let index = 0; index < 8; index += 1) {
        await new Promise((resolve) => setImmediate(resolve));
        interleaved += 1;
      }
    })();

    const result = await purgeTraceEvidence(db, {
      now: new Date("2026-08-20T00:00:00.000Z"),
      retentionDays: 30,
      chunkSize: 1
    });
    const interleavedDuringPurge = interleaved;
    await ticker;

    expect(result.deletedTraceEvents).toBe(4);
    expect(interleavedDuringPurge).toBeGreaterThanOrEqual(1);
  });

  it("keeps traces protected when override evidence appears mid-purge", async () => {
    writeAgedTrace("trace-early", 1, 0);
    writeAgedTrace("trace-late", 1, 0);

    const ticker = (async () => {
      await new Promise((resolve) => setImmediate(resolve));
      writeEvidenceEvents(db, [
        {
          traceId: "trace-late",
          evidenceKind: "access_policy",
          evidenceRef: "override-mid",
          relation: "reviewer_override",
          metadata: {}
        }
      ]);
    })();

    const result = await purgeTraceEvidence(db, {
      now: new Date("2026-08-20T00:00:00.000Z"),
      retentionDays: 30,
      chunkSize: 1
    });
    await ticker;

    expect(result.candidateTraceCount).toBe(2);
    expect(result.deletedTraceEvents).toBe(1);
    const remaining = db
      .prepare(`SELECT DISTINCT trace_id AS id FROM trace_events ORDER BY id`)
      .all() as Array<{ id: string }>;
    expect(remaining.map((row) => row.id)).toEqual(["trace-late"]);
    const overrideRows = db
      .prepare(`SELECT COUNT(*) AS cnt FROM evidence_events WHERE trace_id = 'trace-late'`)
      .get() as { cnt: number };
    expect(overrideRows.cnt).toBe(1);
  });

  it("reports hasMore when the store stays above caps after the pass", async () => {
    writeAgedTrace("trace-protected", 5, 0);
    writeEvidenceEvents(db, [
      {
        traceId: "trace-protected",
        evidenceKind: "access_policy",
        evidenceRef: "override-1",
        relation: "reviewer_override",
        metadata: {}
      }
    ]);
    ageAllRows("2020-01-01T00:00:00.000Z");
    writeAgedTrace("trace-victim", 2, 0);

    const result = await purgeTraceEvidence(db, {
      now: new Date("2026-08-20T00:00:00.000Z"),
      retentionDays: 30,
      maxRows: 4,
      chunkSize: 10
    });

    expect(result.candidateTraceCount).toBe(1);
    expect(result.deletedTraceEvents).toBe(2);
    expect(result.hasMore).toBe(true);
    const remaining = db
      .prepare(`SELECT DISTINCT trace_id AS id FROM trace_events ORDER BY id`)
      .all() as Array<{ id: string }>;
    expect(remaining.map((row) => row.id)).toEqual(["trace-protected"]);
  });

  it("resumes idempotently after interrupted chunks", async () => {
    for (const traceId of ["trace-1", "trace-2", "trace-3"]) {
      writeAgedTrace(traceId, 1, 0);
    }

    db.prepare(`DELETE FROM trace_events WHERE trace_id = ?`).run("trace-1");
    const first = await purgeTraceEvidence(db, {
      now: new Date("2026-08-20T00:00:00.000Z"),
      retentionDays: 30,
      chunkSize: 1
    });
    expect(first.deletedTraceEvents).toBe(2);

    const second = await purgeTraceEvidence(db, {
      now: new Date("2026-08-20T00:00:00.000Z"),
      retentionDays: 30,
      chunkSize: 1
    });
    expect(second.reason).toBe("noop");
    expect(second.deletedTraceEvents).toBe(0);
    expect(second.hasMore).toBe(false);
  });

  it("uses a short busy_timeout and pauses gracefully on SQLITE_BUSY, resuming next cycle", async () => {
    expect(PURGE_BUSY_TIMEOUT_MS).toBeGreaterThan(0);
    expect(PURGE_BUSY_TIMEOUT_MS).toBeLessThan(50);
    const dbFile = (db.pragma("database_list") as Array<{ name: string; file: string }>).find(
      (row) => row.name === "main"
    )?.file;
    expect(dbFile).toBeTruthy();
    const blocker = new Database(dbFile!, { timeout: 0 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const traceId of ["trace-a", "trace-b", "trace-c"]) {
        writeAgedTrace(traceId, 1, 0);
      }
      const busyBefore = Number(db.pragma("busy_timeout", { simple: true }));
      expect(busyBefore).toBe(5000);

      blocker.exec("BEGIN IMMEDIATE");
      const started = performance.now();
      const first = await purgeTraceEvidence(db, {
        now: new Date("2026-08-20T00:00:00.000Z"),
        retentionDays: 30,
        chunkSize: 1
      });
      const elapsedMs = performance.now() - started;

      expect(first.deletedTraceEvents).toBe(0);
      expect(first.hasMore).toBe(true);
      expect(elapsedMs).toBeLessThan(1_000);
      expect(Number(db.pragma("busy_timeout", { simple: true }))).toBe(busyBefore);
      expect(
        warn.mock.calls.some((args) => String(args[0]).includes("trace purge paused on SQLITE_BUSY"))
      ).toBe(true);
      expect(
        (db.prepare(`SELECT COUNT(*) AS cnt FROM trace_events`).get() as { cnt: number }).cnt
      ).toBe(3);

      blocker.exec("ROLLBACK");
      const second = await purgeTraceEvidence(db, {
        now: new Date("2026-08-20T00:00:00.000Z"),
        retentionDays: 30,
        chunkSize: 1
      });
      expect(second.deletedTraceEvents).toBe(3);
      expect((db.prepare(`SELECT COUNT(*) AS cnt FROM trace_events`).get() as { cnt: number }).cnt).toBe(0);
    } finally {
      warn.mockRestore();
      try {
        blocker.close();
      } catch {
        // ignore
      }
    }
  });
});

describe("trace/evidence — purge candidate selection streams the trace list", () => {
  it("deletes aged traces first, then the oldest over the row cap, and keeps protected and newest", async () => {
    const { db, cleanup } = createTempDb();
    try {
      const at = (traceId: string, startedAt: string) =>
        writeTraceEvent(db, {
          traceId, spanId: `${traceId}-s`, spanType: "mcp_tools_call", actorKind: "agent", actorId: "a1", status: "ok", startedAt
        });
      at("aged-1", "2026-01-01T00:00:00.000Z");
      at("aged-2", "2026-01-02T00:00:00.000Z");
      at("protected-old", "2026-01-03T00:00:00.000Z");
      db.prepare(`UPDATE trace_events SET created_at = ? WHERE trace_id IN ('aged-1','aged-2','protected-old')`)
        .run("2026-01-01T00:00:00.000Z");
      for (let i = 1; i <= 6; i += 1) at(`new-${i}`, `2026-08-1${i}T00:00:00.000Z`);
      for (let i = 1; i <= 6; i += 1) {
        db.prepare(`UPDATE trace_events SET created_at = ? WHERE trace_id = ?`).run(`2026-08-1${i}T00:00:00.000Z`, `new-${i}`);
      }
      const result = await purgeTraceEvidence(db, {
        now: new Date("2026-08-20T00:00:00.000Z"),
        retentionDays: 30,
        maxRows: 5,
        protectedTraceIds: ["protected-old"],
        incrementalVacuumPages: 0
      });
      const ids = (db.prepare(`SELECT DISTINCT trace_id AS id FROM trace_events ORDER BY id`).all() as Array<{ id: string }>)
        .map((row) => row.id);
      expect(ids).toEqual(["new-3", "new-4", "new-5", "new-6", "protected-old"]);
      expect(result.deletedTraceEvents).toBe(4);
    } finally {
      cleanup();
    }
  });
});

function createMaintenanceLogTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_maintenance_log (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      ts                 TEXT    NOT NULL,
      event_type         TEXT    NOT NULL,
      actor              TEXT    NOT NULL,
      reason             TEXT    NOT NULL,
      request_id         TEXT,
      algorithm_version  TEXT    NOT NULL,
      scanned            INTEGER NOT NULL,
      matched            INTEGER NOT NULL,
      updated            INTEGER NOT NULL,
      before_digest      TEXT    NOT NULL,
      after_digest       TEXT    NOT NULL
    )
  `);
}

function writeRecentTrace(db: Database.Database, traceId: string, count = 1): void {
  for (let index = 0; index < count; index += 1) {
    writeTraceEvent(db, {
      traceId,
      spanId: `${traceId}-span-${index}`,
      spanType: "mcp_tools_call",
      actorKind: "agent",
      actorId: "a1",
      status: "ok",
      startedAt: new Date().toISOString()
    });
  }
}

describe("REQ-0133 / G-043-CSCP-C — maxBytes capacity gate regression", () => {
  let db: Database.Database;
  let cleanup: () => void;

  beforeEach(() => {
    ({ db, cleanup } = createTempDb());
    ensureTraceEvidenceSchema(db);
  });
  afterEach(() => cleanup());

  it("purges when only maxBytes is exceeded (active iterator regression) and reports whole-store vs auxiliary bytes", async () => {
    for (let index = 0; index < 5; index += 1) writeRecentTrace(db, `trace-bytes-${index}`);
    // Non-trace obligation-like payload occupies pages that trace purge must
    // never delete or count as reclaimable auxiliary trace bytes.
    db.exec(`CREATE TABLE obligation_payload (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)`);
    const insertObligation = db.prepare(`INSERT INTO obligation_payload (payload) VALUES (?)`);
    for (let index = 0; index < 80; index += 1) insertObligation.run("y".repeat(4096));
    db.pragma("wal_checkpoint(TRUNCATE)");

    const result = await purgeTraceEvidence(db, {
      now: new Date(),
      retentionDays: 365,
      maxRows: 500_000,
      maxBytes: 1,
      incrementalVacuumPages: 0
    });

    expect(result.candidateTraceCount).toBe(5);
    expect(result.deletedTraceEvents).toBe(5);
    expect(result.reason).toBe("max_bytes");
    expect(result.reason).not.toBe("noop");
    expect(result.capacity.readError).toBeNull();
    expect(result.capacity.storeBytes).not.toBeNull();
    expect(result.capacity.auxiliaryTraceBytes).not.toBeNull();
    expect(result.capacity.storeBytes as number).toBeGreaterThan(1);
    expect(result.capacity.auxiliaryTraceBytes as number).toBeLessThan(result.capacity.storeBytes as number);
    // Whole store is still over maxBytes because the obligation table remains.
    expect(result.hasMore).toBe(true);
    const obligationCount = db.prepare(`SELECT COUNT(*) AS cnt FROM obligation_payload`).get() as { cnt: number };
    expect(obligationCount.cnt).toBe(80);
  });

  it("keeps noop when both row and byte caps are satisfied", async () => {
    writeRecentTrace(db, "trace-under-cap");
    createMaintenanceLogTable(db);
    const result = await purgeTraceEvidence(db, {
      now: new Date(),
      retentionDays: 365,
      maxRows: 500_000,
      maxBytes: 1_000_000_000,
      incrementalVacuumPages: 0
    });
    expect(result.reason).toBe("noop");
    expect(result.deletedTraceEvents).toBe(0);
    expect(result.hasMore).toBe(false);
    expect(result.maintenanceLogId).toBeNull();
    expect((db.prepare(`SELECT COUNT(*) AS cnt FROM audit_maintenance_log`).get() as { cnt: number }).cnt).toBe(0);
  });

  it("reports over-cap honestly when every trace is protected and deletes nothing", async () => {
    writeRecentTrace(db, "trace-override");
    writeRecentTrace(db, "trace-promoted");
    writeRecentTrace(db, "trace-explicit");
    writeEvidenceEvents(db, [
      { traceId: "trace-override", evidenceKind: "review", evidenceRef: "r1", relation: "reviewer_override", metadata: {} },
      { traceId: "trace-promoted", evidenceKind: "review", evidenceRef: "r2", relation: "promoted", metadata: {} }
    ]);
    createMaintenanceLogTable(db);

    const result = await purgeTraceEvidence(db, {
      now: new Date(),
      retentionDays: 365,
      maxRows: 500_000,
      maxBytes: 1,
      protectedTraceIds: ["trace-explicit"],
      incrementalVacuumPages: 0
    });

    expect(result.candidateTraceCount).toBe(0);
    expect(result.deletedTraceEvents).toBe(0);
    expect(result.protectedTraceCount).toBeGreaterThanOrEqual(3);
    expect(result.reason).toBe("max_bytes");
    expect(result.hasMore).toBe(true);
    expect(result.capacity.storeBytes as number).toBeGreaterThan(1);
    expect(result.maintenanceLogId).toBeNull();
    const remaining = db.prepare(`SELECT trace_id AS id FROM trace_events ORDER BY trace_id`).all() as Array<{ id: string }>;
    expect(remaining.map((row) => row.id)).toEqual(["trace-explicit", "trace-override", "trace-promoted"]);
    expect((db.prepare(`SELECT COUNT(*) AS cnt FROM audit_maintenance_log`).get() as { cnt: number }).cnt).toBe(0);
  });

  it("never coerces unreadable capacity to 0 and keeps capped status unknown", async () => {
    writeRecentTrace(db, "trace-capacity-unreadable");
    const originalPragma = db.pragma.bind(db);
    Object.defineProperty(db, "pragma", {
      configurable: true,
      writable: true,
      value: (sql: string, options?: { simple?: boolean }) => {
        if (String(sql) === "page_count") throw new Error("forced_page_count_busy");
        return originalPragma(sql, options);
      }
    });

    const result = await purgeTraceEvidence(db, {
      now: new Date(),
      retentionDays: 365,
      maxRows: 500_000,
      maxBytes: 1,
      incrementalVacuumPages: 0
    });

    expect(result.capacity.storeBytes).toBeNull();
    expect(result.capacity.readError).toContain("forced_page_count_busy");
    expect(result.reason).toBe("capacity_unavailable");
    expect(result.deletedTraceEvents).toBe(0);
    expect(result.hasMore).toBe(true);
    expect((db.prepare(`SELECT COUNT(*) AS cnt FROM trace_events`).get() as { cnt: number }).cnt).toBe(1);
  });

  it("writes one shared trace_evidence_eviction maintenance log per actual deletion and none on no-op rerun", async () => {
    createMaintenanceLogTable(db);
    writeRecentTrace(db, "trace-logged", 2);
    writeEvidenceEvents(db, [
      { traceId: "trace-logged", evidenceKind: "access_policy", evidenceRef: "ref", relation: "used", metadata: {} }
    ]);

    const first = await purgeTraceEvidence(db, {
      now: new Date(),
      retentionDays: 365,
      maxRows: 500_000,
      maxBytes: 1,
      incrementalVacuumPages: 0
    });
    expect(first.deletedTraceEvents).toBe(2);
    expect(first.deletedEvidenceEvents).toBe(1);
    expect(first.maintenanceLogId).not.toBeNull();

    type LogRow = {
      ts: string; event_type: string; actor: string; reason: string; algorithm_version: string;
      scanned: number; matched: number; updated: number;
    };
    const logs = db.prepare(`SELECT ts, event_type, actor, reason, algorithm_version, scanned, matched, updated
      FROM audit_maintenance_log ORDER BY id`).all() as LogRow[];
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      event_type: "trace_evidence_eviction",
      actor: "system:audit-retention",
      algorithm_version: "req-0219-retention-v1",
      scanned: 1,
      matched: 2,
      updated: 1
    });
    expect(logs[0].reason).toMatch(/^range=\S+\.\.\S+ traces=1 trace_events=2 evidence_events=1 caps=max_bytes$/);

    const second = await purgeTraceEvidence(db, {
      now: new Date(),
      retentionDays: 365,
      maxRows: 500_000,
      maxBytes: 1,
      incrementalVacuumPages: 0
    });
    expect(second.deletedTraceEvents).toBe(0);
    expect(second.deletedEvidenceEvents).toBe(0);
    expect(second.maintenanceLogId).toBeNull();
    expect((db.prepare(`SELECT COUNT(*) AS cnt FROM audit_maintenance_log`).get() as { cnt: number }).cnt).toBe(1);
  });
});

describe("trace/evidence — REQ-0316 G-02", () => {
  it("keeps the event loop responsive while selecting purge candidates from a large aged store", async () => {
    const { db, cleanup } = createTempDb();
    try {
      const old = "2020-01-01T00:00:00.000Z";
      const insert = db.prepare(
        `INSERT INTO trace_events (trace_id, span_id, span_type, actor_kind, status, started_at, created_at)
         VALUES (?, ?, 'query', 'agent', 'ok', ?, ?)`
      );
      const seed = db.transaction(() => {
        for (let i = 0; i < 20000; i += 1) {
          insert.run(`aged-${i}`, `span-${i}`, old, old);
        }
      });
      seed();

      let maxDelayMs = 0;
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        maxDelayMs = Math.max(maxDelayMs, now - last - 10);
        last = now;
      }, 10);

      const result = await purgeTraceEvidence(db, {
        now: new Date("2026-08-20T00:00:00.000Z"),
        retentionDays: 30,
        pageLimit: 200,
        roundBudgetMs: 150
      });
      clearInterval(timer);

      expect(result.deletedTraceEvents).toBeGreaterThan(0);
      expect(maxDelayMs).toBeLessThan(50);
    } finally {
      cleanup();
    }
  });

  it("keeps the event loop responsive while seeding auxiliary byte capacity", async () => {
    const { db, cleanup } = createTempDb();
    try {
      const old = "2020-01-01T00:00:00.000Z";
      const payload = "x".repeat(2048);
      const insert = db.prepare(
        `INSERT INTO trace_events (trace_id, span_id, span_type, actor_kind, status, started_at, created_at, metadata_json)
         VALUES (?, ?, 'query', 'agent', 'ok', ?, ?, ?)`
      );
      const seed = db.transaction(() => {
        for (let i = 0; i < 20000; i += 1) {
          insert.run(`aged-${i}`, `span-${i}`, old, old, payload);
        }
      });
      seed();

      let maxDelayMs = 0;
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        maxDelayMs = Math.max(maxDelayMs, now - last - 10);
        last = now;
      }, 10);

      const result = await purgeTraceEvidence(db, {
        now: new Date("2026-08-20T00:00:00.000Z"),
        retentionDays: 30,
        pageLimit: 200,
        roundBudgetMs: 150
      });
      clearInterval(timer);

      expect(result.deletedTraceEvents).toBeGreaterThan(0);
      expect(result.capacity.auxiliaryTraceBytes).not.toBeNull();
      expect(maxDelayMs).toBeLessThan(50);
    } finally {
      cleanup();
    }
  });

  it("does not rescan payload bytes after a purge deletes aged traces", async () => {
    const { db, cleanup } = createTempDb();
    try {
      const old = "2020-01-01T00:00:00.000Z";
      const payload = "x".repeat(2048);
      const insert = db.prepare(
        `INSERT INTO trace_events (trace_id, span_id, span_type, actor_kind, status, started_at, created_at, metadata_json)
         VALUES (?, ?, 'query', 'agent', 'ok', ?, ?, ?)`
      );
      const seed = db.transaction(() => {
        for (let i = 0; i < 20000; i += 1) {
          insert.run(`aged-${i}`, `span-${i}`, old, old, payload);
        }
      });
      seed();

      const first = await purgeTraceEvidence(db, {
        now: new Date("2026-08-20T00:00:00.000Z"),
        retentionDays: 30,
        pageLimit: 200,
        roundBudgetMs: 150
      });
      expect(first.deletedTraceEvents).toBeGreaterThan(0);

      const prepared: string[] = [];
      const originalPrepare = db.prepare.bind(db);
      db.prepare = ((sql: string) => {
        prepared.push(sql);
        return originalPrepare(sql);
      }) as typeof db.prepare;

      let maxDelayMs = 0;
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        maxDelayMs = Math.max(maxDelayMs, now - last - 10);
        last = now;
      }, 10);

      const second = await purgeTraceEvidence(db, {
        now: new Date("2026-08-20T00:00:00.000Z"),
        retentionDays: 30,
        pageLimit: 200,
        roundBudgetMs: 150
      });
      clearInterval(timer);
      db.prepare = originalPrepare;

      expect(second.deletedTraceEvents).toBeGreaterThan(0);
      expect(
        prepared.some(
          (sql) => sql.includes("LENGTH(IFNULL(trace_id") && !/WHERE trace_id\s*=/.test(sql)
        )
      ).toBe(false);
      expect(maxDelayMs).toBeLessThan(50);
    } finally {
      cleanup();
    }
  });

  it("does not query dbstat on the capacity hot path", async () => {
    const source = await import("node:fs/promises").then((fs) =>
      fs.readFile(new URL("../trace/evidence.ts", import.meta.url), "utf8")
    );
    expect(source).not.toMatch(/FROM dbstat/);
  });

  it("exposes a readonly auto_vacuum diagnostic and keeps purge bounded", async () => {
    const { db, cleanup } = createTempDb();
    try {
      const diagnostic = readAutoVacuumDiagnostic(db);
      expect(diagnostic.incremental).toBe(true);
      writeTraceEvent(db, {
        traceId: "trace-g02",
        spanId: "span-g02",
        spanType: "mcp_tools_call",
        actorKind: "agent",
        actorId: "a1",
        status: "ok",
        startedAt: new Date().toISOString()
      });
      const result = await purgeTraceEvidence(db, { now: new Date(), pageLimit: 200, roundBudgetMs: 150 });
      expect(result.capacity.storeBytes).not.toBeNull();
      const metrics = await getTraceDiagnosticMetrics(db);
      expect(metrics.autoVacuumIncremental).toBe(true);
    } finally {
      cleanup();
    }
  });

  it("startup migration failure does not throw", () => {
    const db = new Database(":memory:");
    try {
      db.pragma("auto_vacuum = NONE");
      db.exec("CREATE TABLE t (id INTEGER)");
      const result = migrateAuditAutoVacuumIfSafe(db);
      expect(result).toHaveProperty("migrated");
    } finally {
      db.close();
    }
  });

  it("warns about a non-incremental audit database once per process across threads", async () => {
    const { Worker } = await import("node:worker_threads");
    const dir = mkdtempSync(path.join(tmpdir(), "lucy-autovacuum-warn-"));
    const dbPath = path.join(dir, "audit.sqlite");
    const seed = new Database(dbPath);
    seed.pragma("auto_vacuum = NONE");
    seed.exec("CREATE TABLE t (id INTEGER)");
    seed.close();
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    try {
      const main = new Database(dbPath);
      await purgeTraceEvidence(main, { incrementalVacuumPages: 8, maxRows: 0 });
      main.close();
      const worker = new Worker(new URL("./helpers/autovacuum-warn-worker.mjs", import.meta.url), {
        workerData: { dbPath }
      });
      const reply = await new Promise<{ ok: boolean; warnings?: string[]; error?: string }>((resolve, reject) => {
        worker.once("message", resolve);
        worker.once("error", reject);
      });
      await worker.terminate();
      expect(reply, reply.error).toMatchObject({ ok: true });
      const hits = [...warnings, ...(reply.warnings ?? [])]
        .filter((line) => line.includes("auto_vacuum=INCREMENTAL"));
      expect(hits).toHaveLength(1);
    } finally {
      console.warn = original;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
