/**
 * REQ-0257 SC-07 / SC-12 / SC-13 internal light processing. Not QCF-v043 UAT.
 */
import type Database from "better-sqlite3";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createVerifiedCostContext,
  createVerifiedCostReadContext,
  issueProducerCapability,
  registerModelUsageProducer,
  resetModelUsageProducersForTests,
  resetProducerCapabilitiesForTests
} from "../proxy/question-cost-contract.js";
import { encodeCostCaptureJson } from "../proxy/question-cost-capture.js";
import { writeModelUsageFinal } from "../proxy/model-usage-facts.js";
import { readCostCaptureSummary } from "../admin/question-cost-summary.js";

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousContentRoot: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-qcf-summary-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
});

afterEach(async () => {
  const audit = await import("../proxy/audit.js");
  audit.closeAuditDb();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

function readCtx() {
  return createVerifiedCostReadContext({
    scopeKey: "scope-a",
    principalKeys: ["agent-a"],
    canReadAll: true,
    auditReadCapability: "audit_read"
  });
}

function insertCall(
  db: Database.Database,
  input: {
    ts: string;
    userId?: string;
    requestId: string;
    operationId?: string;
    reconstructed?: number;
    durationMs?: number;
    costJson?: string | null;
    turnId?: string | null;
  }
) {
  db.prepare(
    `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, operation_id, reconstructed_from_ledger, lucy_turn_id, cost_capture_json)
     VALUES (?, ?, 'lucy_query', 'ok', ?, ?, ?, ?, ?, ?)`
  ).run(
    input.ts,
    input.userId ?? "agent-a",
    input.durationMs ?? 0,
    input.requestId,
    input.operationId ?? input.requestId,
    input.reconstructed ?? 0,
    input.turnId ?? null,
    input.costJson ?? null
  );
}

describe("REQ-0257 summary reader", () => {
  it("SC-07: windows on access_log.ts, reconstructed duration 0 is missing, rejects free cohort/cursor", async () => {
    const audit = await import("../proxy/audit.js");
    const db = await audit.getAuditDatabase();
    const cost = encodeCostCaptureJson({
      requestEnvelopeBytes: 10,
      executionArgsBytes: 4,
      responsePreparedBytes: 8,
      originMono: 1,
      firstEndMono: 5,
      endBoundary: "handler_response_end_return",
      tool: "lucy_query",
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      principalKey: "agent-a",
      association: "confirmed",
      inquiryKey: "turn-1"
    });
    insertCall(db, {
      ts: "2026-06-01T00:00:00.000Z",
      requestId: "in-window",
      costJson: cost,
      turnId: "turn-1"
    });
    insertCall(db, {
      ts: "2026-06-02T00:00:00.000Z",
      requestId: "legacy",
      reconstructed: 1,
      durationMs: 0,
      costJson: null
    });
    insertCall(db, {
      ts: "2026-07-01T00:00:00.000Z",
      requestId: "outside",
      costJson: cost
    });
    const ctx = readCtx();
    const result = readCostCaptureSummary(ctx, {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-03T00:00:00.000Z"
    }, db);
    expect(result.state === "ok" || result.state === "partial").toBe(true);
    expect(result.boundary).toBe("access_log.ts");
    const calls = result.groups.reduce((sum, group) => sum + (group.ingress.calls.count ?? 0), 0);
    expect(calls).toBeGreaterThanOrEqual(2);
    const missingElapsed = result.groups.some((group) => (group.ingress.handlerElapsedMs.missingCount ?? 0) > 0);
    expect(missingElapsed).toBe(true);
    expect(readCostCaptureSummary(ctx, {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-03T00:00:00.000Z",
      cohort: { free: true }
    }, db).state).toBe("invalid");
    expect(readCostCaptureSummary({ scopeKey: "x" }, {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-03T00:00:00.000Z"
    }, db).state).toBe("invalid");
  });

  it("SC-07: two MAX_SAFE and 1025 MAX_SAFE overflow the whole result", async () => {
    const audit = await import("../proxy/audit.js");
    const db = await audit.getAuditDatabase();
    const maxJson = encodeCostCaptureJson({
      requestEnvelopeBytes: Number.MAX_SAFE_INTEGER,
      executionArgsBytes: Number.MAX_SAFE_INTEGER,
      responsePreparedBytes: 1,
      originMono: 1,
      firstEndMono: 2,
      endBoundary: "handler_response_end_return",
      tool: "lucy_query",
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      principalKey: "agent-a",
      association: "unassigned"
    });
    insertCall(db, { ts: "2026-06-01T00:00:00.000Z", requestId: "max-1", costJson: maxJson });
    insertCall(db, { ts: "2026-06-01T00:00:01.000Z", requestId: "max-2", costJson: maxJson });
    const two = readCostCaptureSummary(readCtx(), {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z"
    }, db);
    expect(two.state).toBe("unavailable");
    expect(two.reason).toBe("numeric_overflow");
    expect(two.groups).toEqual([]);
    expect(two.numericNull).toBe(true);

    db.prepare(`DELETE FROM access_log`).run();
    for (let index = 0; index < 1025; index += 1) {
      insertCall(db, {
        ts: "2026-06-01T00:00:00.000Z",
        requestId: `ov-${index}`,
        operationId: `ov-${index}`,
        costJson: maxJson
      });
    }
    const many = readCostCaptureSummary(readCtx(), {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z"
    }, db);
    expect(many.state).toBe("unavailable");
    expect(many.reason).toBe("numeric_overflow");
    expect(many.numericNull).toBe(true);
  });

  it("SC-07/13: 101 groups return partial/group_limit without continue key; asset buckets do not copy call cost", async () => {
    const audit = await import("../proxy/audit.js");
    const db = await audit.getAuditDatabase();
    for (let index = 0; index < 101; index += 1) {
      const cost = encodeCostCaptureJson({
        requestEnvelopeBytes: 3,
        executionArgsBytes: 2,
        responsePreparedBytes: 1,
        originMono: 1,
        firstEndMono: 2,
        endBoundary: "handler_response_end_return",
        tool: "lucy_query",
        rpcMethod: "tools/call",
        ingressKind: "tools_call",
        principalKey: "agent-a",
        association: "confirmed",
        inquiryKey: `turn-${String(index).padStart(3, "0")}`,
        assetRefs: [
          {
            kind: "table",
            namespace: { instanceKey: "inst-a", projectKey: null, connectionId: "c1", catalog: null, schema: "main" },
            resourceKey: "orders",
            action: "query_attempted",
            stage: "dispatch",
            versionRef: null,
            versionSource: "unknown",
            extraction: "query_ref",
            confidence: "high",
            provenance: "access_log_source",
            missingReason: "not_observed"
          },
          {
            kind: "table",
            namespace: { instanceKey: "inst-a", projectKey: null, connectionId: "c1", catalog: null, schema: "main" },
            resourceKey: "items",
            action: "query_attempted",
            stage: "dispatch",
            versionRef: null,
            versionSource: "unknown",
            extraction: "query_ref",
            confidence: "high",
            provenance: "access_log_source",
            missingReason: "not_observed"
          },
          {
            kind: "table",
            namespace: { instanceKey: "inst-a", projectKey: null, connectionId: "c2", catalog: null, schema: "main" },
            resourceKey: "orders",
            action: "query_attempted",
            stage: "dispatch",
            versionRef: null,
            versionSource: "unknown",
            extraction: "query_ref",
            confidence: "high",
            provenance: "access_log_source",
            missingReason: "not_observed"
          }
        ]
      });
      insertCall(db, {
        ts: "2026-06-01T00:00:00.000Z",
        requestId: `g-${index}`,
        operationId: `g-${index}`,
        turnId: `turn-${String(index).padStart(3, "0")}`,
        costJson: cost
      });
    }
    const limited = readCostCaptureSummary(readCtx(), {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z"
    }, db);
    expect(limited.state).toBe("partial");
    expect(limited.reason).toBe("group_limit");
    expect(limited.coverageComplete).toBe(false);
    expect(limited.groups).toHaveLength(100);
    expect(limited).not.toHaveProperty("cursor");
    expect(limited).not.toHaveProperty("next");

    const assets = readCostCaptureSummary(readCtx(), {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z",
      groupBy: "asset"
    }, db);
    expect(assets.groups.length).toBeGreaterThan(0);
    for (const group of assets.groups) {
      expect(group.assets?.callCost).toBeNull();
      expect(group.assets?.callCostReason).toBe("not_applicable");
      expect(group.ingress.calls.sum).toBeNull();
    }
    const mixed = readCostCaptureSummary(readCtx(), {
      source: "fixture-producer",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z",
      groupBy: "asset"
    }, db);
    expect(mixed.state).toBe("invalid");
  });

  it("SC-07: timeout is unavailable; empty model source is unknown not zero", async () => {
    const audit = await import("../proxy/audit.js");
    const db = await audit.getAuditDatabase();
    insertCall(db, { ts: "2026-06-01T00:00:00.000Z", requestId: "t-1", costJson: null });
    const timed = readCostCaptureSummary(readCtx(), {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z"
    }, db, { timeBudgetMs: -1 });
    expect(timed.state).toBe("unavailable");
    expect(timed.reason).toBe("timeout");
    registerModelUsageProducer({
      producerKey: "fixture-producer",
      providers: ["p"],
      models: ["m"],
      usageSchemaKeys: ["s"]
    });
    const empty = readCostCaptureSummary(readCtx(), {
      source: "fixture-producer",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z"
    }, db);
    expect(empty.state).toBe("no_data");
    expect(empty.capability).toBe("unknown");
    resetModelUsageProducersForTests();
  });

  it("SC-07/10/13: enforces scope isolation on model source, NULL-first BINARY order, and historyCoverage reasons", async () => {
    const audit = await import("../proxy/audit.js");
    const db = await audit.getAuditDatabase();

    // NULL-first BINARY ordering on (inquiryKey, association, invocationKind, usageClass)
    insertCall(db, {
      ts: "2026-06-01T00:01:00.000Z",
      requestId: "ord-b",
      costJson: encodeCostCaptureJson({
        association: "confirmed",
        inquiryKey: "inq-b",
        rpcMethod: "tools/call",
        tool: "lucy_query",
        requestEnvelopeBytes: 10
      })
    });
    insertCall(db, {
      ts: "2026-06-01T00:02:00.000Z",
      requestId: "ord-null",
      costJson: encodeCostCaptureJson({
        association: "unassigned",
        inquiryKey: null,
        rpcMethod: "tools/call",
        tool: "lucy_query",
        requestEnvelopeBytes: 20
      })
    });
    insertCall(db, {
      ts: "2026-06-01T00:03:00.000Z",
      requestId: "ord-a",
      costJson: encodeCostCaptureJson({
        association: "confirmed",
        inquiryKey: "inq-a",
        rpcMethod: "tools/call",
        tool: "lucy_query",
        requestEnvelopeBytes: 30
      })
    });
    const ordered = readCostCaptureSummary(readCtx(), {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z"
    }, db, { nowMs: Date.parse("2026-06-02T00:00:00.000Z") });
    expect(ordered.state).toBe("ok");
    expect(ordered.historyCoverage).toBe("complete");
    expect(ordered.groups.map((g) => g.key.inquiryKey)).toEqual([null, "inq-a", "inq-b"]);

    // outside_retention detection
    const outside = readCostCaptureSummary(readCtx(), {
      source: "lucy_boundary",
      since: "2024-01-01T00:00:00.000Z",
      until: "2024-01-02T00:00:00.000Z"
    }, db, { nowMs: Date.parse("2026-06-02T00:00:00.000Z") });
    expect(outside.historyCoverage).toBe("partial");
    expect(outside.historyReason).toBe("outside_retention");

    // Cross-scope isolation on model_usage_facts even with canReadAll=true
    registerModelUsageProducer({
      producerKey: "scope-prod",
      providers: ["p"],
      models: ["m"],
      usageSchemaKeys: ["s"]
    });
    const producerCapability = issueProducerCapability("scope-prod");
    const now = Date.parse("2026-06-01T12:00:00.000Z");
    const ctxOtherScope = createVerifiedCostContext({
      instanceKey: "inst-b",
      principalKey: "agent-a",
      scopeKey: "scope-other",
      producerKey: "scope-prod",
      producerCapability,
      nowMs: now - 1000
    });
    const writeRes = await writeModelUsageFinal(
      ctxOtherScope,
      {
        modelCallKey: ctxOtherScope.modelCallKey,
        revision: 0,
        snapshotKind: "final",
        provider: "p",
        model: "m",
        usageSchemaKey: "s",
        observedAt: now,
        finishedAt: now,
        elapsedMs: 10,
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        totalTokens: 150,
        missingReasons: {},
        observability: "producer_observed"
      },
      db,
      now
    );
    expect(writeRes.status).toBe("inserted");

    const fromScopeA = readCostCaptureSummary(readCtx(), {
      source: "scope-prod",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z"
    }, db, { nowMs: now });
    expect(fromScopeA.state).toBe("no_data");
    expect(fromScopeA.groups).toHaveLength(0);

    const fromOtherScope = readCostCaptureSummary(
      createVerifiedCostReadContext({
        scopeKey: "scope-other",
        principalKeys: [],
        canReadAll: true,
        auditReadCapability: "audit_read"
      }),
      {
        source: "scope-prod",
        since: "2026-06-01T00:00:00.000Z",
        until: "2026-06-02T00:00:00.000Z"
      },
      db,
      { nowMs: now }
    );
    expect(fromOtherScope.state).toBe("ok");
    expect(fromOtherScope.groups[0].model?.totalTokens.sum).toBe(150);
    resetModelUsageProducersForTests();
    resetProducerCapabilitiesForTests();
  });
});
