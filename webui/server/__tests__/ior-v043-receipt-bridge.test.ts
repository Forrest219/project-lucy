import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getIorV043ReceiptBridgeStatus,
  isIorV043ReceiptBridgeActive,
  registerIorV043ReceiptBridge,
  resetIorV043ReceiptBridgeForTests
} from "../proxy/ior-v043-receipt-bridge.js";
import { registerIorUatFixtures } from "../proxy/ior-uat-fixtures.js";
import { lookupCertifiedRoute, resetCertifiedRoutesForTests } from "../proxy/certified-route.js";
import { hydrateTimeoutDiagnostics, TimeoutDiagnosticsRecorder } from "../proxy/timeout-diagnostics.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-ior-v043-bridge-"));
  tempDirs.push(dir);
  return dir;
}

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

afterEach(() => {
  resetIorV043ReceiptBridgeForTests();
  resetCertifiedRoutesForTests();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("REQ-0219 IOR-v043 test-only Docker receipt injection bridge", () => {
  it("stays completely inert unless BOTH LUCY_AUDIT_TEST_FAULTS=1 and LUCY_IOR_V043_RECEIPTS_FILE are set", async () => {
    const dir = makeTempDir();
    const manifestPath = path.join(dir, "receipts.json");
    writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, runId: "run-1", receipts: [] }));

    // Neither set
    expect((await registerIorV043ReceiptBridge({ NODE_ENV: "production" })).active).toBe(false);
    expect(isIorV043ReceiptBridgeActive()).toBe(false);

    // Only LUCY_AUDIT_TEST_FAULTS=1
    expect((await registerIorV043ReceiptBridge({ NODE_ENV: "production", LUCY_AUDIT_TEST_FAULTS: "1" })).active).toBe(false);

    // Only LUCY_IOR_V043_RECEIPTS_FILE (production default, no fault switch)
    expect(
      (
        await registerIorV043ReceiptBridge({
          NODE_ENV: "production",
          LUCY_IOR_V043_RECEIPTS_FILE: manifestPath
        })
      ).active
    ).toBe(false);
  });

  it("injects verified obtained receipt bound to traceId/attemptId/auditRowId without overwriting database_outcome", async () => {
    const dir = makeTempDir();
    const archiveContent = JSON.stringify({ query_time_s: 140, status: "completed" });
    const archivePath = path.join(dir, "audit-table-receipt.json");
    writeFileSync(archivePath, archiveContent);

    const rec = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    const attemptId = rec.finalize().payload.attempts[0]?.attempt_id ?? "att-1";
    const rec2 = new TimeoutDiagnosticsRecorder({ dispatchTarget: "ktx" });
    rec2.setSqlFingerprint("SELECT sum(amount) FROM dwd_orders");
    rec2.recordObservedError({
      category: "timeout",
      originLayer: "lucy_proxy",
      code: "upstream_inactivity_timeout",
      rawSource: "local_timer",
      trustedMessage: "timeout"
    });
    const finalized = rec2.finalize();
    const boundAttemptId = finalized.payload.attempts[0]?.attempt_id ?? attemptId;

    const manifestPath = path.join(dir, "receipts.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        runId: "ior-v043-run-001",
        receipts: [
          {
            runId: "ior-v043-run-001",
            caseId: "IOR-21",
            armId: "obtained-positive",
            channel: "audit_table",
            traceId: "trace-bound-001",
            attemptId: boundAttemptId,
            auditRowId: 701,
            receiptRef: "audit-table-receipt.json",
            receiptSha256: sha256(archiveContent),
            status: "obtained",
            association_method: "sql_time_candidate",
            candidate_count: 1,
            candidate_outcome_note: "audit_table_candidate_completed_140s"
          }
        ]
      })
    );

    const loadRes = await registerIorV043ReceiptBridge({
      NODE_ENV: "production",
      LUCY_AUDIT_TEST_FAULTS: "1",
      LUCY_IOR_V043_RECEIPTS_FILE: manifestPath
    });
    expect(loadRes.active).toBe(true);
    expect(loadRes.acceptedCount).toBe(1);
    expect(loadRes.rejected).toHaveLength(0);

    // Matching traceId + auditRowId gets obtained receipt
    const hydrated = hydrateTimeoutDiagnostics({
      rawJson: finalized.json,
      traceId: "trace-bound-001",
      auditRowId: 701
    });
    expect(hydrated.database_outcome.status).toBe("unknown");
    expect(hydrated.database_outcome.proven).toBe(false);
    expect(hydrated.fallback.association.status).toBe("single_candidate");
    const task = hydrated.fallback.evidence_tasks.find((t) => t.channel === "audit_table");
    expect(task?.status).toBe("obtained");
    expect(task?.note).toBe("audit_table_candidate_completed_140s");

    // Neighboring traceId MUST NOT receive the injected receipt (no cross-trace leakage)
    const otherHydrated = hydrateTimeoutDiagnostics({
      rawJson: finalized.json,
      traceId: "trace-other-999",
      auditRowId: 701
    });
    const otherTask = otherHydrated.fallback.evidence_tasks.find((t) => t.channel === "audit_table");
    expect(otherTask?.status).not.toBe("obtained");
  });

  it("fails closed on path traversal, SHA-256 mismatch, missing archive, runId mismatch, and unknown status", async () => {
    const dir = makeTempDir();
    const archivePath = path.join(dir, "valid.json");
    writeFileSync(archivePath, "hello-world");

    const manifestPath = path.join(dir, "receipts.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        runId: "run-strict",
        receipts: [
          // 0: path traversal
          {
            runId: "run-strict",
            caseId: "IOR-21",
            armId: "bad-traversal",
            channel: "audit_table",
            traceId: "t1",
            attemptId: "a1",
            receiptRef: "../etc/passwd",
            receiptSha256: sha256("hello-world"),
            status: "obtained"
          },
          // 1: sha mismatch
          {
            runId: "run-strict",
            caseId: "IOR-21",
            armId: "bad-sha",
            channel: "audit_table",
            traceId: "t2",
            attemptId: "a2",
            receiptRef: "valid.json",
            receiptSha256: "0".repeat(64),
            status: "obtained"
          },
          // 2: missing archive
          {
            runId: "run-strict",
            caseId: "IOR-21",
            armId: "missing-file",
            channel: "audit_table",
            traceId: "t3",
            attemptId: "a3",
            receiptRef: "does-not-exist.json",
            receiptSha256: sha256("hello-world"),
            status: "obtained"
          },
          // 3: runId mismatch
          {
            runId: "run-other",
            caseId: "IOR-21",
            armId: "bad-run",
            channel: "audit_table",
            traceId: "t4",
            attemptId: "a4",
            receiptRef: "valid.json",
            receiptSha256: sha256("hello-world"),
            status: "obtained"
          },
          // 4: unknown status
          {
            runId: "run-strict",
            caseId: "IOR-21",
            armId: "bad-status",
            channel: "audit_table",
            traceId: "t5",
            attemptId: "a5",
            status: "confirmed_magic"
          },
          // 5: missing binding keys
          {
            runId: "run-strict",
            caseId: "IOR-21",
            armId: "no-binding",
            channel: "audit_table",
            attemptId: "a6",
            status: "unavailable"
          }
        ]
      })
    );

    const res = await registerIorV043ReceiptBridge({
      NODE_ENV: "production",
      LUCY_AUDIT_TEST_FAULTS: "1",
      LUCY_IOR_V043_RECEIPTS_FILE: manifestPath
    });
    expect(res.active).toBe(true);
    expect(res.acceptedCount).toBe(0);
    expect(res.rejected.map((r) => r.reason)).toEqual([
      "receipt_ref_path_traversal",
      "receipt_sha256_mismatch",
      "receipt_archive_missing",
      "run_id_mismatch",
      "unknown_status",
      "missing_trace_and_audit_row_binding"
    ]);
    expect(getIorV043ReceiptBridgeStatus().rejected).toHaveLength(6);
  });
});

describe("REQ-0219 IOR run-scoped route/template marker fixtures", () => {
  it("registers run-scoped marker routes only when LUCY_AUDIT_TEST_FAULTS=1 and LUCY_IOR_UAT_FIXTURES=1", async () => {
    const dir = makeTempDir();
    const fixturesPath = path.join(dir, "routes.json");
    writeFileSync(
      fixturesPath,
      JSON.stringify({
        routes: [
          {
            routeId: "ior_v043_run1_ior03_route",
            source: "superstore_orders",
            runId: "run1",
            caseId: "IOR-03",
            armId: "certified-route",
            marker: "MKR_001",
            query: {
              connectionId: "demo-mysql",
              measures: ["superstore_orders.order_count"],
              filters: [{ field: "superstore_orders.region", op: "equals", value: "MKR_001" }],
              limit: 5
            }
          }
        ]
      })
    );

    // Off in production without flags
    const offRes = await registerIorUatFixtures({
      NODE_ENV: "production",
      LUCY_IOR_UAT_FIXTURES_FILE: fixturesPath
    });
    expect(offRes.registeredRoutes).toHaveLength(0);
    expect(lookupCertifiedRoute("ior_v043_run1_ior03_route")).toBeUndefined();

    // Enabled with test flags
    const onRes = await registerIorUatFixtures({
      NODE_ENV: "production",
      LUCY_AUDIT_TEST_FAULTS: "1",
      LUCY_IOR_UAT_FIXTURES: "1",
      LUCY_IOR_UAT_FIXTURES_FILE: fixturesPath
    });
    expect(onRes.registeredRoutes).toContain("ior_v043_run1_ior03_route");
    expect(onRes.rejectedRoutes).toHaveLength(0);
    const route = lookupCertifiedRoute("ior_v043_run1_ior03_route");
    expect(route?.source).toBe("superstore_orders");
    expect(route?.query.filters).toEqual([{ field: "superstore_orders.region", op: "equals", value: "MKR_001" }]);
  });
});
