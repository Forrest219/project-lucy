/**
 * REQ-0257 SC-01–05 / SC-08–13 采集合同单测。
 * 这些用例不是 QCF-v043 UAT，也不能写成测试台 PASS。
 */
import Database from "better-sqlite3";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeAuditExecutionArgs } from "../proxy/audit-privacy.js";
import { CostEndLock } from "../proxy/question-cost-clock.js";
import {
  COST_CAPTURE_MAX_BYTES,
  COST_CAPTURE_SCHEMA_VERSION,
  utf8Bytes
} from "../proxy/question-cost-contract.js";
import {
  buildCostCaptureRecord,
  costCaptureBootId,
  draftFromAuditObservation,
  encodeCostCaptureJson,
  getSyncCaptureStats,
  resetSyncCaptureStats,
  summarizeAttempts
} from "../proxy/question-cost-capture.js";
import { normalizeAssetRef } from "../proxy/question-cost-assets.js";
let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousContentRoot: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-qcf-capture-"));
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
  const admin = await import("../admin/audit.js");
  admin.resetAuditDbForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0257 capture contract", () => {
  it("SC-01: three UTF-8 byte boundaries stay independent and reuse originalBytes", () => {
    const envelope = Buffer.from('{"jsonrpc":"2.0","method":"tools/call","params":{"name":"lucy_query"}}', "utf8");
    const args = { connectionId: "订单库", sql: "select 1", token: "secret-token-value", question: "今天成交？" };
    const encoded = encodeAuditExecutionArgs(args);
    const prepared = Buffer.from('{"ok":true,"rows":[{"成交":"汉字😀"}]}', "utf8");
    const json = encodeCostCaptureJson({
      requestEnvelopeBytes: envelope.byteLength,
      executionArgsBytes: encoded.originalBytes,
      responsePreparedBytes: prepared.byteLength,
      originMono: 10,
      firstEndMono: 40,
      endBoundary: "handler_response_end_return",
      tool: "lucy_query",
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      principalKey: "agent-a",
      instanceKey: "inst-a"
    });
    expect(json).toBeTruthy();
    const record = JSON.parse(json!);
    expect(record.schema_version).toBe(COST_CAPTURE_SCHEMA_VERSION);
    expect(record.requestEnvelopeBytes).toBe(envelope.byteLength);
    expect(record.executionArgsBytes).toBe(encoded.originalBytes);
    expect(record.responsePreparedBytes).toBe(prepared.byteLength);
    expect(record.preparedBoundary).toBe("handler_buffer");
    expect(record.executionArgsBytes).not.toBe(Buffer.byteLength(JSON.stringify(args), "utf8"));
    expect(json).not.toContain("secret-token-value");
    expect(json).not.toContain("今天成交");
    expect(json).not.toContain("汉字😀");
    expect(utf8Bytes(json!)).toBeLessThanOrEqual(COST_CAPTURE_MAX_BYTES);
  });

  it("SC-02/SC-09: missing observations stay null and encoding failure does not throw", () => {
    const record = buildCostCaptureRecord({
      reconstructed: true,
      tool: "lucy_query",
      rpcMethod: "tools/call"
    });
    expect(record.requestEnvelopeBytes).toBeNull();
    expect(record.handlerElapsedMs).toBeNull();
    expect(record.missingReasons.requestEnvelopeBytes).toBe("reconstructed");
    expect(encodeCostCaptureJson({ originMono: Number.NaN })).toEqual(expect.any(String));
  });

  it("SC-03: 17 attempts keep 16 summaries and omitted=1 without inventing count", () => {
    const attempts = summarizeAttempts({
      attemptId: "attempt",
      records: Array.from({ length: 17 }, () => ({ target: "KTX", via: "direct" }))
    });
    const known = buildCostCaptureRecord({ attempts: attempts.attempts, attemptCountKnown: true, tool: "lucy_query" });
    expect(known.attemptCount).toBe(17);
    expect(known.attempts).toHaveLength(16);
    expect(known.omittedAttemptCount).toBe(1);
    expect(known.completeness.state).toBe("partial");
    const unknown = buildCostCaptureRecord({ attempts: attempts.attempts, attemptCountKnown: false, tool: "lucy_query" });
    expect(unknown.attemptCount).toBeNull();
  });

  it("SC-04: first-wins monotonic end lock ignores later settles and wall-clock jumps", () => {
    const lock = new CostEndLock(100);
    lock.lock(130, "handler_response_end_return");
    lock.lock(180, "connection_close");
    lock.lock(220, "safety_settle");
    expect(lock.endBoundary).toBe("handler_response_end_return");
    expect(lock.elapsedMs()).toBe(30);
    const jumped = buildCostCaptureRecord({
      originMono: 100,
      firstEndMono: 130,
      endBoundary: "handler_response_end_return",
      observedAt: "1999-01-01T00:00:00.000Z"
    });
    expect(jumped.handlerElapsedMs).toBe(30);
  });

  it("SC-05: invocationKind uses rpcMethod and probe still needs dual conditions", () => {
    const protocol = buildCostCaptureRecord({ rpcMethod: "initialize", tool: "initialize", ingressKind: "protocol" });
    expect(protocol.invocationKind).toBe("protocol");
    expect(protocol.usageClass).toBe("protocol");
    const content = buildCostCaptureRecord({ rpcMethod: "resources/read", tool: "resources/read", ingressKind: "protocol" });
    expect(content.invocationKind).toBe("content_read");
    const probe = buildCostCaptureRecord({
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      tool: "lucy_query",
      evalMark: true,
      usageConnectionName: "probe-demo"
    });
    expect(probe.usageClass).toBe("eval_probe");
    const unmarked = buildCostCaptureRecord({
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      tool: "lucy_query",
      evalMark: false,
      usageConnectionName: "probe-demo"
    });
    expect(unmarked.usageClass).not.toBe("eval_probe");
    const query = buildCostCaptureRecord({ tool: "lucy_query", rpcMethod: "tools/call", ingressKind: "tools_call" });
    expect(query.queryGrade).toBe(true);
    const candidate = buildCostCaptureRecord({
      association: "candidate",
      inquiryKey: "turn-1",
      principalKey: "agent-a"
    });
    expect(candidate.context.association).toBe("candidate");
    expect(candidate.context.inquiryKey).toBeNull();
  });

  it("SC-08/SC-10: additive nullable migration, replay idempotency, DTO strip, no CSV leak", async () => {
    const audit = await import("../proxy/audit.js");
    const admin = await import("../admin/audit.js");
    const db = await audit.getAuditDatabase();
    const columns = db.prepare(`PRAGMA table_info(access_log)`).all() as Array<{ name: string }>;
    expect(columns.some((column) => column.name === "cost_capture_json")).toBe(true);
    db.prepare(
      `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id)
       VALUES ('2026-01-01T00:00:00.000Z', 'legacy', 'lucy_query', 'ok', 0, 'legacy-1')`
    ).run();
    const legacy = db.prepare(`SELECT cost_capture_json, duration_ms FROM access_log WHERE request_id = 'legacy-1'`).get() as {
      cost_capture_json: string | null;
      duration_ms: number;
    };
    expect(legacy.cost_capture_json).toBeNull();
    expect(legacy.duration_ms).toBe(0);

    const original = {
      ts: "2026-12-16T00:00:00.000Z",
      userId: "agent-a",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 12,
      requestId: "qcf-1",
      operationId: "op-qcf-1",
      ingressKind: "tools_call",
      rpcMethod: "tools/call",
      costObserved: { requestEnvelopeBytes: 190, executionArgsBytes: 60, responsePreparedBytes: 1024 }
    } as const;
    const first = await audit.writeLog(original);
    expect(await audit.writeLog(original)).toBe(first);
    await expect(audit.writeLog({
      ts: "2026-12-16T00:00:01.000Z",
      userId: "agent-a",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 99,
      requestId: "qcf-1-replay",
      operationId: "op-qcf-1",
      costObserved: { requestEnvelopeBytes: 1, executionArgsBytes: 1, responsePreparedBytes: 1 }
    })).rejects.toMatchObject({ code: "audit_log_mismatch" });
    const stored = db.prepare(`SELECT cost_capture_json FROM access_log WHERE id = ?`).get(first) as { cost_capture_json: string };
    const parsed = JSON.parse(stored.cost_capture_json);
    expect(parsed.requestEnvelopeBytes).toBe(190);
    expect(parsed.executionArgsBytes).toBe(60);
    expect(parsed.responsePreparedBytes).toBe(1024);

    const presented = admin.presentCallRows(await admin.getAuditDb(), [
      { ...(db.prepare(`SELECT * FROM access_log WHERE id = ?`).get(first) as Record<string, unknown>) }
    ] as never);
    expect(presented[0]).not.toHaveProperty("cost_capture_json");
    const adminSource = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("../admin/audit.ts", import.meta.url), "utf8")
    );
    expect(adminSource.includes("cost_capture_json")).toBe(true);
    expect(adminSource).not.toMatch(/ACCESS_LOG_CSV_HEADERS = \[[^\]]*cost_capture_json/s);
  });

  it("SC-11/12/13: consumer skeleton, 17 refs trim, one operation with three assets, budget trims attempts then refs", () => {
    const refs = Array.from({ length: 17 }, (_, index) => ({
      kind: "table" as const,
      namespace: {
        instanceKey: "inst-a",
        projectKey: null,
        connectionId: index < 2 ? `conn-${index}` : "conn-same",
        catalog: null,
        schema: "main"
      },
      resourceKey: `table_${index}`,
      action: "query_attempted" as const,
      stage: "dispatch" as const,
      versionRef: null,
      versionSource: "unknown" as const,
      extraction: index === 0 ? "source_map_reverse" as const : "query_ref" as const,
      confidence: index === 0 ? "medium" as const : "high" as const,
      provenance: "access_log_source" as const,
      missingReason: "not_observed" as const
    }));
    const record = buildCostCaptureRecord({
      principalKey: "agent-a",
      instanceKey: "inst-a",
      assetRefs: refs,
      tool: "lucy_query"
    });
    expect(record.consumption.consumer.agentKey).toBe("agent-a");
    expect(record.consumption.consumer.actor.source).toBe("not_observed");
    expect(record.consumption.attribution.missingReason).toBe("not_observed");
    expect(record.consumption.assetRefs).toHaveLength(16);
    expect(record.consumption.resourceCoverage.state).toBe("partial");
    expect(record.consumption.assetRefs.some((ref) => ref.extraction === "source_map_reverse" && ref.confidence === "high")).toBe(false);
    expect(record.consumption.captureCohort.captureRuleVersion).toBe("qcf-consumption-v2");

    const bulkyAttempts = Array.from({ length: 16 }, (_, index) => ({
      attemptId: `attempt-${index}-${"x".repeat(80)}`,
      parentAttemptId: null,
      retryOf: null,
      targetKind: "ktx" as const,
      inputBytes: null,
      responsePreparedBytes: null,
      elapsedMs: null,
      missingReasons: { inputBytes: "not_observed" as const, responsePreparedBytes: "not_observed" as const }
    }));
    const json = encodeCostCaptureJson({
      attempts: bulkyAttempts,
      attemptCountKnown: true,
      assetRefs: refs,
      principalKey: "agent-a"
    });
    expect(json).toBeTruthy();
    expect(utf8Bytes(json!)).toBeLessThanOrEqual(COST_CAPTURE_MAX_BYTES);
    const trimmed = JSON.parse(json!);
    expect(trimmed.attemptCount).toBe(16);
    expect(trimmed.consumption.assetRefs.every((ref: { resourceKey: string }) => ref.resourceKey.startsWith("table_"))).toBe(true);
  });

  it("draft helper does not treat reconstructed duration 0 as elapsed", () => {
    const draft = draftFromAuditObservation({
      reconstructed: true,
      tool: "lucy_query",
      originMono: null,
      firstEndMono: null
    });
    expect(buildCostCaptureRecord(draft).handlerElapsedMs).toBeNull();
  });

  it("SC-12/SC-13: oversized namespace drops entire ref, wiki mismatch does not guess, bootId != instanceKey, toggle & timing probe work", () => {
    const oversizedNs = normalizeAssetRef({
      kind: "table",
      resourceKey: "orders",
      namespace: {
        instanceKey: "inst-1",
        projectKey: null,
        connectionId: "c".repeat(140),
        catalog: null,
        schema: "public"
      }
    });
    expect(oversizedNs).toBeNull();

    const record = buildCostCaptureRecord(
      draftFromAuditObservation({
        instanceId: null,
        wikiInjectedKeys: ["wiki-a", "wiki-b"],
        wikiVersions: ["v1"] // length mismatch: must NOT guess parallel index
      })
    );
    expect(record.context.instanceKey).toBeNull();
    expect(record.bootId).toBe(costCaptureBootId());
    expect(record.bootId.startsWith("boot-")).toBe(true);
    expect(record.consumption.assetRefs.every((ref) => ref.versionRef === null && ref.versionSource === "unknown")).toBe(true);

    const completeCohort = buildCostCaptureRecord({
      lucyVersion: "0.43.0",
      buildRef: "sha-abc",
      ktxVersion: "1.2.3",
      decisionStage: "revalidation",
      policyVersion: "pv-2",
      permissionSnapshotRef: "ps-2",
      sourceMapVersion: "sm-2",
      effectiveConfigRef: "cfg-2"
    });
    expect(completeCohort.consumption.captureCohort.completeness).toBe("complete");

    resetSyncCaptureStats();
    process.env.LUCY_COST_CAPTURE_TIMING_PROBE = "1";
    process.env.LUCY_COST_CAPTURE_DISABLED = "1";
    try {
      expect(encodeCostCaptureJson({ principalKey: "u1" })).toBeNull();
      const stats = getSyncCaptureStats();
      expect(stats.enabled).toBe(false);
      expect(stats.count).toBe(1);
      expect(stats.samplesNs.length).toBe(1);
    } finally {
      delete process.env.LUCY_COST_CAPTURE_DISABLED;
      delete process.env.LUCY_COST_CAPTURE_TIMING_PROBE;
    }
  });

  it("SC-08: auditTxAbortFailures rolls back access_log and cost_capture_json atomically", async () => {
    const audit = await import("../proxy/audit.js");
    const faults = await import("../proxy/audit-test-faults.js");
    const db = await audit.getAuditDatabase();
    faults.resetAuditTestFaultsForTests();
    faults.configureAuditTestFaultsForTests({ auditTxAbortFailures: 1 });
    try {
      await expect(
        audit.writeLog({
          ts: new Date().toISOString(),
          userId: "u-abort",
          client: "test-client",
          tool: "lucy_query",
          outcome: "ok",
          durationMs: 5,
          requestId: "req-tx-abort-1",
          operationId: "op-tx-abort-1",
          ingressKind: "tools_call",
          rpcMethod: "tools/call",
          costObserved: {
            requestEnvelopeBytes: 120,
            executionArgsBytes: 42,
            responsePreparedBytes: 88
          }
        })
      ).rejects.toThrow(/audit_tx_abort_failure/);

      const abortedRow = db
        .prepare("SELECT id, cost_capture_json FROM access_log WHERE operation_id = ?")
        .get("op-tx-abort-1") as { id: number; cost_capture_json: string | null } | undefined;
      expect(abortedRow).toBeUndefined();

      const okId = await audit.writeLog({
        ts: new Date().toISOString(),
        userId: "u-abort",
        client: "test-client",
        tool: "lucy_query",
        outcome: "ok",
        durationMs: 7,
        requestId: "req-tx-ok-1",
        operationId: "op-tx-ok-1",
        ingressKind: "tools_call",
        rpcMethod: "tools/call",
        costObserved: {
          requestEnvelopeBytes: 120,
          executionArgsBytes: 42,
          responsePreparedBytes: 88
        }
      });
      expect(okId).toBeGreaterThan(0);
      const saved = db
        .prepare("SELECT id, cost_capture_json FROM access_log WHERE operation_id = ?")
        .get("op-tx-ok-1") as { id: number; cost_capture_json: string | null } | undefined;
      expect(saved?.cost_capture_json).toBeTruthy();
    } finally {
      faults.resetAuditTestFaultsForTests();
      audit.closeAuditDb();
    }
  });
});
