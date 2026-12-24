import { describe, expect, it } from "vitest";
import {
  buildDetailReadinessReport,
  buildFailClosedDetailReadinessReport,
  buildZeroChangeReconfirmationMeta,
  refreshExecutionHealthTimestamps
} from "../detail-readiness-self-check.js";

describe("REQ-0286 read-only detail readiness self-check, D1 reconfirmation & timestamp refresh", () => {
  it("SC-01: reports protected_blocked with reconfirm_generation_via_reindex when upgrade/restart leaves proof unconfirmed", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: {
        proven: false,
        baselineState: "ready",
        baselineGeneration: 120,
        servingGeneration: 119,
        proofState: "unavailable",
        proofReason: "serving_generation_mismatch",
        recoveryOpen: false
      },
      executionHealth: {
        status: "reload_required",
        configuredConnections: 13,
        loadedConnections: 5,
        unknownConnections: 8,
        verificationCheckedAt: "2026-12-14T08:28:12Z",
        reloadFinishedAt: "2026-12-14T08:28:12Z"
      },
      blockedSourcesCount: 5,
      now: new Date("2026-12-18T07:00:00Z")
    });

    expect(report.detailReadiness).toBe("protected_blocked");
    expect(report.recommendedAction).toBe("reconfirm_generation_via_reindex");
    expect(report.detailImpact.blockedReasonCodes).toEqual(["generation_mismatch"]);
    expect(report.detailImpact.detailBlockedSourcesCount).toBe(5);
    expect(report.executionReloadSummary.unknownConnections).toBe(8);
    expect(report.executionReloadSummary.timestampStale).toBe(true);
    expect(report.executionReloadSummary.staleReason).toContain("已加载 5 / 配置 13，未知 8");
  });

  it("SC-02 (D1): marks updated=0 & deleted=0 reindex as generation_reconfirmed_no_content_change", () => {
    const meta = buildZeroChangeReconfirmationMeta({
      updatedCount: 0,
      deletedCount: 0,
      previousGeneration: 120,
      newGeneration: 121
    });
    expect(meta).toEqual({
      reconfirmationMode: "generation_reconfirmed_no_content_change",
      summaryMessage: "已重新确认代次；无内容变更",
      updatedCount: 0,
      deletedCount: 0,
      previousGeneration: 120,
      newGeneration: 121
    });

    const updated = buildZeroChangeReconfirmationMeta({
      updatedCount: 3,
      deletedCount: 0,
      previousGeneration: 121,
      newGeneration: 122
    });
    expect(updated.reconfirmationMode).toBe("content_updated");
  });

  it("SC-03: refreshes verificationCheckedAt without forging reloadFinishedAt on zero-change reconfirmation", () => {
    const prev = {
      status: "reload_required" as const,
      configuredConnections: 13,
      loadedConnections: 5,
      unknownConnections: 8,
      verificationCheckedAt: "2026-12-14T08:28:12Z",
      reloadFinishedAt: "2026-12-14T08:28:12Z"
    };

    // Case 1: zero-change reconfirmation with unknown connections still present -> refresh verificationCheckedAt only, keep reloadFinishedAt.
    const stillPartial = refreshExecutionHealthTimestamps(prev, {
      checkedAt: "2026-12-18T07:06:00Z",
      triggeredExecutionReload: false
    });
    expect(stillPartial.verificationCheckedAt).toBe("2026-12-18T07:06:00Z");
    expect(stillPartial.reloadFinishedAt).toBe("2026-12-14T08:28:12Z");
    expect(stillPartial.status).toBe("reload_required");

    // Case 2: all connections loaded, zero-change reconfirmation -> status becomes ready, reloadFinishedAt still NOT forged.
    const allLoaded = refreshExecutionHealthTimestamps(
      { ...prev, loadedConnections: 13, unknownConnections: 0 },
      {
        checkedAt: "2026-12-18T07:07:00Z",
        triggeredExecutionReload: false,
        allConnectionsLoaded: true
      }
    );
    expect(allLoaded.status).toBe("ready");
    expect(allLoaded.verificationCheckedAt).toBe("2026-12-18T07:07:00Z");
    expect(allLoaded.reloadFinishedAt).toBe("2026-12-14T08:28:12Z");

    // Case 3: real execution reload completed -> both verificationCheckedAt and reloadFinishedAt refresh.
    const reloaded = refreshExecutionHealthTimestamps(
      { ...prev, loadedConnections: 13, unknownConnections: 0 },
      {
        checkedAt: "2026-12-18T07:08:00Z",
        triggeredExecutionReload: true,
        allConnectionsLoaded: true
      }
    );
    expect(reloaded.verificationCheckedAt).toBe("2026-12-18T07:08:00Z");
    expect(reloaded.reloadFinishedAt).toBe("2026-12-18T07:08:00Z");
  });

  it("SC-04: recovery_open maps to close_recovery_first and never recommends one-click sync", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: {
        proven: false,
        baselineState: "ready",
        baselineGeneration: 120,
        servingGeneration: 120,
        proofState: "unavailable",
        proofReason: "recovery_open",
        recoveryOpen: true
      },
      executionHealth: {
        status: "ready",
        configuredConnections: 5,
        loadedConnections: 5,
        unknownConnections: 0,
        verificationCheckedAt: "2026-12-18T07:00:00Z",
        reloadFinishedAt: "2026-12-18T07:00:00Z"
      },
      now: new Date("2026-12-18T07:05:00Z")
    });
    expect(report.detailReadiness).toBe("protected_blocked");
    expect(report.recommendedAction).toBe("close_recovery_first");
    expect(report.detailImpact.blockedReasonCodes).toEqual(["recovery_pending"]);
  });

  it("SC-08/SC-09: status ready is not stuck degraded_unverified by unqueried connections", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: {
        proven: true,
        baselineState: "ready",
        baselineGeneration: 121,
        servingGeneration: 121,
        proofState: "proven",
        recoveryOpen: false
      },
      executionHealth: {
        status: "ready",
        configuredConnections: 13,
        loadedConnections: 5,
        unknownConnections: 8,
        verificationCheckedAt: "2026-12-22T10:00:00Z",
        reloadFinishedAt: "2026-12-22T10:00:00Z"
      },
      now: new Date("2026-12-22T10:05:00Z")
    });

    expect(report.detailReadiness).toBe("ready");
    expect(report.recommendedAction).toBe("none");
    expect(report.executionReloadSummary.status).toBe("ready");
    expect(report.executionReloadSummary.configuredConnections).toBe(13);
    expect(report.executionReloadSummary.loadedConnections).toBe(5);
    expect(report.executionReloadSummary.unknownConnections).toBe(8);
    expect(report.executionReloadSummary.reloadReasonCode).toBe("connections_verified");
  });

  it("SC-08: proven publish authority with reload_required stays degraded_unverified", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: {
        proven: true,
        baselineState: "ready",
        baselineGeneration: 121,
        servingGeneration: 121,
        proofState: "proven",
        recoveryOpen: false
      },
      executionHealth: {
        status: "reload_required",
        configuredConnections: 13,
        loadedConnections: 13,
        unknownConnections: 0,
        verificationCheckedAt: "2026-12-22T10:00:00Z",
        reloadFinishedAt: "2026-12-22T10:00:00Z"
      },
      now: new Date("2026-12-22T10:05:00Z")
    });

    expect(report.detailReadiness).toBe("degraded_unverified");
    expect(report.recommendedAction).toBe("trigger_execution_reload_verify");
    expect(report.executionReloadSummary.unknownConnections).toBe(0);
    expect(report.executionReloadSummary.status).toBe("reload_required");
  });

  it("SC-05: fails closed on unreadable state without leaking paths or recommending blind sync", () => {
    const fallback = buildFailClosedDetailReadinessReport("/Users/secret/baseline.json");
    expect(fallback.detailReadiness).toBe("degraded_unverified");
    expect(fallback.recommendedAction).toBe("inspect_integrity_error");
    expect(fallback.executionReloadSummary.reloadReasonCode).toBe("readiness_probe_failed");
    expect(fallback.traceId).toMatch(/^readiness-[0-9a-f-]{36}$/);
    expect(JSON.stringify(fallback)).not.toContain("/Users/secret");
  });

  it("SC-05/SC-08: integrity_error on unreadable publish authority emits sanitized diagnostic traceId", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: {
        proven: false,
        baselineState: "uninitialized",
        baselineGeneration: null,
        servingGeneration: null,
        proofState: "unavailable",
        proofReason: "state_io_error",
        recoveryOpen: false
      },
      executionHealth: {
        status: "ready",
        configuredConnections: 1,
        loadedConnections: 1,
        unknownConnections: 0,
        verificationCheckedAt: "2026-12-22T10:00:00Z",
        reloadFinishedAt: "2026-12-22T10:00:00Z"
      },
      now: new Date("2026-12-22T10:05:00Z")
    });

    expect(report.detailReadiness).toBe("protected_blocked");
    expect(report.recommendedAction).toBe("inspect_integrity_error");
    expect(report.publishAuthoritySummary.proofReason).toBe("state_io_error");
    expect(report.traceId).toMatch(/^readiness-[0-9a-f-]{36}$/);
    expect(JSON.stringify(report)).not.toContain("/data/lucy");
  });
});

describe("REQ-0309 SC-02 — single/multi source blocked count and blockedReasonCodes calibration", () => {
  const provenAuthority = {
    proven: true,
    baselineState: "ready",
    baselineGeneration: 120,
    servingGeneration: 120,
    proofState: "proven",
    recoveryOpen: false
  };
  const readyHealth = {
    status: "ready" as const,
    configuredConnections: 2,
    loadedConnections: 2,
    unknownConnections: 0,
    verificationCheckedAt: "2026-12-23T00:00:00Z",
    reloadFinishedAt: "2026-12-23T00:00:00Z"
  };

  it("does not zero blocked count when pa.proven is true and reflects blockedReasonCodes", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: provenAuthority,
      executionHealth: readyHealth,
      sourceBlocked: {
        blockedSourcesCount: 2,
        blockedReasonCodes: ["definition_or_generation_unavailable"]
      },
      now: new Date("2026-12-23T01:00:00Z")
    });
    expect(report.detailImpact.detailBlockedSourcesCount).toBe(2);
    expect(report.detailImpact.blockedReasonCodes).toEqual(["definition_or_generation_unavailable"]);
    expect(report.detailReadiness).toBe("protected_blocked");
    expect(report.recommendedAction).toBe("inspect_integrity_error");
    expect(report.detailImpact.aggregateAvailable).toBe(true);
  });

  it("reflects a single-source block as at least one blocked source and keeps whitelisted reasons", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: provenAuthority,
      executionHealth: readyHealth,
      sourceBlocked: {
        singleSourceBlock: { detailReason: "detail_grain_internal_error" }
      }
    });
    expect(report.detailImpact.detailBlockedSourcesCount).toBe(1);
    expect(report.detailImpact.blockedReasonCodes).toEqual(["detail_grain_internal_error"]);
    expect(report.detailReadiness).toBe("protected_blocked");
    expect(report.recommendedAction).toBe("inspect_integrity_error");
  });

  it("falls back to definition_or_generation_unavailable when blocked count has no reason", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: provenAuthority,
      executionHealth: readyHealth,
      blockedSourcesCount: 3
    });
    expect(report.detailImpact.detailBlockedSourcesCount).toBe(3);
    expect(report.detailImpact.blockedReasonCodes).toEqual(["definition_or_generation_unavailable"]);
    expect(report.detailReadiness).toBe("protected_blocked");
  });

  it("deduplicates whitelisted reasons and rejects non-whitelisted values", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: provenAuthority,
      executionHealth: readyHealth,
      sourceBlocked: {
        blockedReasonCodes: [
          "definition_or_generation_unavailable",
          "not_a_real_reason" as never,
          "definition_or_generation_unavailable"
        ]
      }
    });
    expect(report.detailImpact.blockedReasonCodes).toEqual(["definition_or_generation_unavailable"]);
    expect(report.detailImpact.detailBlockedSourcesCount).toBe(0);
  });

  it("freezes multi-reason recommendedAction priority", () => {
    const reconfirm = buildDetailReadinessReport({
      publishAuthority: provenAuthority,
      executionHealth: readyHealth,
      sourceBlocked: {
        blockedSourcesCount: 1,
        blockedReasonCodes: ["index_not_synced"]
      }
    });
    expect(reconfirm.recommendedAction).toBe("reconfirm_generation_via_reindex");

    const recoveryFirst = buildDetailReadinessReport({
      publishAuthority: provenAuthority,
      executionHealth: readyHealth,
      sourceBlocked: {
        blockedSourcesCount: 2,
        blockedReasonCodes: ["index_not_synced", "recovery_pending"]
      }
    });
    expect(recoveryFirst.recommendedAction).toBe("close_recovery_first");

    const integrityFirst = buildDetailReadinessReport({
      publishAuthority: provenAuthority,
      executionHealth: readyHealth,
      sourceBlocked: {
        blockedSourcesCount: 2,
        blockedReasonCodes: ["generation_mismatch", "detail_grain_internal_error"]
      }
    });
    expect(integrityFirst.recommendedAction).toBe("inspect_integrity_error");
  });

  it("does not false-report blocked sources when pa.proven is true and no signals are provided", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: provenAuthority,
      executionHealth: readyHealth
    });
    expect(report.detailImpact.detailBlockedSourcesCount).toBe(0);
    expect(report.detailImpact.blockedReasonCodes).toEqual([]);
    expect(report.detailReadiness).toBe("ready");
    expect(report.recommendedAction).toBe("none");
  });

  it("keeps REQ-0286 not-proven behavior while reflecting passed blocked count", () => {
    const report = buildDetailReadinessReport({
      publishAuthority: {
        ...provenAuthority,
        proven: false,
        servingGeneration: 119,
        proofState: "unavailable",
        proofReason: "serving_generation_mismatch"
      },
      executionHealth: readyHealth,
      blockedSourcesCount: 5
    });
    expect(report.detailReadiness).toBe("protected_blocked");
    expect(report.recommendedAction).toBe("reconfirm_generation_via_reindex");
    expect(report.detailImpact.detailBlockedSourcesCount).toBe(5);
    expect(report.detailImpact.blockedReasonCodes).toEqual(["generation_mismatch"]);
  });
});
