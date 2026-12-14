/**
 * REQ-0212 — MCP publication-guidance enrichment (unit, injectable observation).
 */
import { describe, expect, it, vi } from "vitest";
import type { PublishAuthorityVerdict } from "../publish-authority.js";
import type { PublishLockHolder } from "../publish-coordinator.js";
import type { SemanticAssetReleaseRecord } from "../semantic-assets.js";
import type { PublicationObservationSnapshot } from "../detail-publication-guidance.js";
import {
  applyMcpPublicationAdviceToRecovery,
  enrichPlanningDenialWithPublicationGuidance,
  isMissingPublicationProofDetailReason,
  MCP_PUBLICATION_GUIDANCE_CAPABILITIES,
  resolveAuthorizedPublicationScope
} from "./mcp-detail-publication-guidance.js";
import type { DetailRecovery } from "./detail-recovery.js";

const TRACE = "trace-pg-mcp-unit";

const BASE: DetailRecovery = {
  owner: "governance",
  action: "handoff",
  phase: "planning",
  executionStatus: "not_executed",
  traceId: TRACE
};

function unavailable(reason: string): PublishAuthorityVerdict {
  return {
    state: "unavailable",
    reason: reason as Extract<PublishAuthorityVerdict, { state: "unavailable" }>["reason"]
  };
}

function activeRelease(
  id: string,
  patch: Partial<SemanticAssetReleaseRecord> = {}
): SemanticAssetReleaseRecord {
  return {
    id,
    createdAt: "2026-12-14T08:00:00.000Z",
    actor: "admin",
    status: "reindexing",
    connectionIds: ["mysql-aliyun"],
    files: [],
    changedSources: [{ connectionId: "mysql-aliyun", sourceName: "superstore_orders" }],
    validation: { ok: true, results: [] },
    ...patch
  };
}

function lock(releaseId: string): PublishLockHolder {
  return {
    kind: "batch_import",
    operationId: "op-1",
    acquiredAt: "2026-12-14T08:00:00.000Z",
    pid: process.pid,
    releaseId,
    phase: "reindexing"
  };
}

function snapshot(
  partial: Partial<PublicationObservationSnapshot> = {}
): PublicationObservationSnapshot {
  return {
    verdict: unavailable("baseline_missing"),
    lock: null,
    releases: [],
    recoveryRequired: false,
    ...partial
  };
}

describe("isMissingPublicationProofDetailReason", () => {
  it("accepts only the authorized missing-proof planning reason", () => {
    expect(isMissingPublicationProofDetailReason("definition_or_generation_unavailable")).toBe(true);
    expect(isMissingPublicationProofDetailReason("no_grain")).toBe(false);
    expect(isMissingPublicationProofDetailReason("grain_not_exposed")).toBe(false);
    expect(isMissingPublicationProofDetailReason("field_not_exposed")).toBe(false);
    expect(isMissingPublicationProofDetailReason(undefined)).toBe(false);
  });
});

describe("resolveAuthorizedPublicationScope", () => {
  it("requires both connection and source; never same-name-only", () => {
    expect(
      resolveAuthorizedPublicationScope({
        connectionId: "mysql-aliyun",
        sourceName: "superstore_orders"
      })
    ).toEqual({ connectionId: "mysql-aliyun", sourceName: "superstore_orders" });
    expect(resolveAuthorizedPublicationScope({ sourceName: "superstore_orders" })).toBeUndefined();
    expect(resolveAuthorizedPublicationScope({ connectionId: "mysql-aliyun" })).toBeUndefined();
    expect(resolveAuthorizedPublicationScope({})).toBeUndefined();
  });
});

describe("applyMcpPublicationAdviceToRecovery", () => {
  it("maps wait advice to asker retry without contradicting the hint", () => {
    const recovery = applyMcpPublicationAdviceToRecovery(BASE, {
      publicationState: "unavailable",
      reason: "serving_view_not_open",
      retryable: true,
      waitForPublication: true,
      adviseSync: false,
      hint: "正在发布，请查看进度，无需再次同步。",
      phase: "planning",
      executionStatus: "not_executed"
    });
    expect(recovery).toEqual({
      owner: "asker",
      action: "retry_same_request",
      phase: "planning",
      executionStatus: "not_executed",
      traceId: TRACE,
      hint: "正在发布，请查看进度，无需再次同步。"
    });
  });

  it("keeps governance handoff for non-wait advice and never advises sync", () => {
    const recovery = applyMcpPublicationAdviceToRecovery(BASE, {
      publicationState: "unavailable",
      reason: "baseline_missing",
      retryable: false,
      waitForPublication: false,
      adviseSync: true,
      hint: "请联系有权限的治理人员处理。",
      phase: "planning",
      executionStatus: "not_executed"
    });
    expect(recovery.owner).toBe("governance");
    expect(recovery.action).toBe("handoff");
    expect(recovery.hint).toContain("治理人员");
    expect(JSON.stringify(recovery)).not.toMatch(/run_sync_index|rel_/);
  });
});

describe("enrichPlanningDenialWithPublicationGuidance", () => {
  it("skips enrichment without authorization, binding, or the missing-proof reason", async () => {
    const readOnce = vi.fn(async () => snapshot());
    const noAuth = await enrichPlanningDenialWithPublicationGuidance({
      baseRecovery: BASE,
      detailReason: "definition_or_generation_unavailable",
      connectionId: "mysql-aliyun",
      sourceName: "superstore_orders",
      sourceAuthorized: false,
      projectRoot: "/tmp",
      readOnce
    });
    expect(noAuth).toEqual({ recovery: BASE, enriched: false });
    expect(readOnce).not.toHaveBeenCalled();

    const noScope = await enrichPlanningDenialWithPublicationGuidance({
      baseRecovery: BASE,
      detailReason: "definition_or_generation_unavailable",
      connectionId: "mysql-aliyun",
      sourceAuthorized: true,
      projectRoot: "/tmp",
      readOnce
    });
    expect(noScope.enriched).toBe(false);
    expect(readOnce).not.toHaveBeenCalled();

    const wrongReason = await enrichPlanningDenialWithPublicationGuidance({
      baseRecovery: BASE,
      detailReason: "no_grain",
      connectionId: "mysql-aliyun",
      sourceName: "superstore_orders",
      sourceAuthorized: true,
      projectRoot: "/tmp",
      readOnce
    });
    expect(wrongReason.enriched).toBe(false);
    expect(readOnce).not.toHaveBeenCalled();
  });

  it("waits only when lock+release cover the authorized scope", async () => {
    const releaseId = "rel_20261214_080842_683_d50aa74c";
    const readOnce = vi.fn(async () =>
      snapshot({
        verdict: unavailable("serving_view_not_open"),
        lock: lock(releaseId),
        releases: [activeRelease(releaseId)]
      })
    );
    const out = await enrichPlanningDenialWithPublicationGuidance({
      baseRecovery: BASE,
      detailReason: "definition_or_generation_unavailable",
      connectionId: "mysql-aliyun",
      sourceName: "superstore_orders",
      sourceAuthorized: true,
      projectRoot: "/tmp",
      readOnce
    });
    expect(out.enriched).toBe(true);
    expect(out.retryable).toBe(true);
    expect(out.recovery).toMatchObject({
      owner: "asker",
      action: "retry_same_request",
      phase: "planning",
      executionStatus: "not_executed",
      traceId: TRACE
    });
    expect(out.guidanceHint).toContain("正在发布");
    expect(out.guidanceHint).not.toMatch(/同步索引/);
    expect(JSON.stringify(out.recovery)).not.toContain(releaseId);
    expect(MCP_PUBLICATION_GUIDANCE_CAPABILITIES).toEqual({
      canViewReleaseDetails: false,
      canAdviseManualSync: false
    });
  });

  it("does not wait on same-name-only releases across connections", async () => {
    const releaseId = "rel_other_conn";
    const readOnce = vi.fn(async () =>
      snapshot({
        verdict: unavailable("serving_view_not_open"),
        lock: lock(releaseId),
        releases: [
          activeRelease(releaseId, {
            connectionIds: ["hive-jd"],
            changedSources: [
              { connectionId: "hive-jd", sourceName: "superstore_orders" }
            ]
          })
        ]
      })
    );
    const out = await enrichPlanningDenialWithPublicationGuidance({
      baseRecovery: BASE,
      detailReason: "definition_or_generation_unavailable",
      connectionId: "mysql-aliyun",
      sourceName: "superstore_orders",
      sourceAuthorized: true,
      projectRoot: "/tmp",
      readOnce
    });
    expect(out.enriched).toBe(true);
    expect(out.retryable).toBe(false);
    expect(out.recovery.owner).toBe("governance");
    expect(out.recovery.action).toBe("handoff");
    expect(out.guidanceHint).toContain("无法确认");
    expect(out.guidanceHint).not.toMatch(/正在发布|同步索引/);
    expect(JSON.stringify(out.recovery)).not.toContain(releaseId);
  });

  it("hands off first baseline without sync advice under dual-false caps", async () => {
    const readOnce = vi.fn(async () => snapshot());
    const out = await enrichPlanningDenialWithPublicationGuidance({
      baseRecovery: BASE,
      detailReason: "definition_or_generation_unavailable",
      connectionId: "mysql-aliyun",
      sourceName: "superstore_orders",
      sourceAuthorized: true,
      projectRoot: "/tmp",
      readOnce
    });
    expect(out.enriched).toBe(true);
    expect(out.retryable).toBe(false);
    expect(out.recovery).toMatchObject({
      owner: "governance",
      action: "handoff",
      phase: "planning",
      executionStatus: "not_executed"
    });
    expect(out.guidanceHint).toContain("治理人员");
    expect(out.guidanceHint).not.toMatch(/同步索引|run_sync_index/);
  });

  it("preserves the original recovery when guidance read throws", async () => {
    const readOnce = vi.fn(async () => {
      throw new Error("status unreadable");
    });
    const out = await enrichPlanningDenialWithPublicationGuidance({
      baseRecovery: BASE,
      detailReason: "definition_or_generation_unavailable",
      connectionId: "mysql-aliyun",
      sourceName: "superstore_orders",
      sourceAuthorized: true,
      projectRoot: "/tmp",
      readOnce
    });
    expect(out).toEqual({ recovery: BASE, enriched: false });
  });
});
