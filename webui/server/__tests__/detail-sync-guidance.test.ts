import { describe, expect, it } from "vitest";
import type { PublishAuthorityUnavailableReason } from "../publish-authority.js";
import {
  PROOF_REASON_MAP,
  buildDetailSyncGuidanceReceipt,
  mapDetailUnavailableToGuidance,
  type DetailGrainStage
} from "../proxy/detail-sync-guidance.js";

const ALL_31_PROOF_REASONS: PublishAuthorityUnavailableReason[] = [
  "baseline_missing",
  "baseline_unreadable",
  "identity_mismatch",
  "attempt_reference_missing",
  "attempt_reference_invalid",
  "release_reference_missing",
  "release_reference_invalid",
  "attempt_missing",
  "attempt_unreadable",
  "attempt_not_terminal",
  "attempt_generation_mismatch",
  "attempt_release_mismatch",
  "covered_input_mismatch",
  "manifest_digest_mismatch",
  "release_missing",
  "release_ambiguous",
  "release_attempt_ambiguous",
  "release_unpublished",
  "release_attempt_mismatch",
  "recovery_open",
  "activation_unconfirmed",
  "serving_view_missing",
  "serving_view_unreadable",
  "serving_generation_mismatch",
  "serving_view_not_open",
  "execution_view_unconfirmed",
  "execution_gate_armed",
  "execution_gate_unreadable",
  "baseline_changed_during_read",
  "state_file_invalid",
  "state_io_error"
];

const ALL_9_DETAIL_GRAIN_STAGES: DetailGrainStage[] = [
  "source_unresolved",
  "proof_not_proven",
  "generation_mismatch",
  "admission_denied",
  "view_current_check",
  "view_stale",
  "manifest_absent",
  "physical_table_mismatch",
  "published_content_unavailable"
];

describe("REQ-0212 exhaustive 31 proof reasons + 9 detail-grain stages mapping", () => {
  it("covers all 31 PublishAuthorityUnavailableReason values in PROOF_REASON_MAP", () => {
    expect(Object.keys(PROOF_REASON_MAP)).toHaveLength(31);
    for (const reason of ALL_31_PROOF_REASONS) {
      expect(PROOF_REASON_MAP[reason]).toBeDefined();
    }
  });

  it("maps conditional index_not_synced reasons only when hasPendingChanges === true", () => {
    const conditionalReasons: PublishAuthorityUnavailableReason[] = [
      "baseline_missing",
      "attempt_reference_missing",
      "release_reference_missing",
      "attempt_missing",
      "attempt_not_terminal",
      "release_missing"
    ];
    for (const proofReason of conditionalReasons) {
      const withPending = mapDetailUnavailableToGuidance({
        stage: "proof_not_proven",
        proofReason,
        hasPendingChanges: true
      });
      expect(withPending).toEqual({
        kind: "publish_sync_guidance",
        detailReason: "index_not_synced",
        allowOneClickSyncCta: true
      });

      const withoutPending = mapDetailUnavailableToGuidance({
        stage: "proof_not_proven",
        proofReason,
        hasPendingChanges: false
      });
      expect(withoutPending).toEqual({
        kind: "legacy_unavailable",
        detailReason: "definition_or_generation_unavailable",
        allowOneClickSyncCta: false
      });
    }
  });

  it("maps recovery_open to recovery_pending and forbids one-click sync CTA (avoids HTTP 409)", () => {
    const decision = mapDetailUnavailableToGuidance({
      stage: "proof_not_proven",
      proofReason: "recovery_open"
    });
    expect(decision).toEqual({
      kind: "publish_sync_guidance",
      detailReason: "recovery_pending",
      allowOneClickSyncCta: false
    });

    const receipt = buildDetailSyncGuidanceReceipt("recovery_pending", "trace-rec-001");
    expect(receipt.message.startsWith("Access denied")).toBe(false);
    expect(receipt.repair).toContain("不要直接触发一键同步索引");
    expect(receipt.repair).toContain("关闭挂起的恢复流程");
    expect(receipt.next_step.retryable).toBe(true);
    expect(receipt.retryable).toBe(true);
    expect(receipt.recovery).toEqual({
      owner: "governance",
      action: "handoff",
      phase: "planning",
      executionStatus: "not_executed",
      traceId: "trace-rec-001"
    });
    expect(receipt.trace_id).toBe("trace-rec-001");
  });

  it("maps integrity/reference/identity/io reasons to legacy definition_or_generation_unavailable", () => {
    const legacyReasons: PublishAuthorityUnavailableReason[] = [
      "covered_input_mismatch",
      "manifest_digest_mismatch",
      "attempt_reference_invalid",
      "release_reference_invalid",
      "identity_mismatch",
      "baseline_unreadable",
      "state_file_invalid",
      "state_io_error"
    ];
    for (const proofReason of legacyReasons) {
      expect(
        mapDetailUnavailableToGuidance({ stage: "proof_not_proven", proofReason, hasPendingChanges: true })
      ).toEqual({
        kind: "legacy_unavailable",
        detailReason: "definition_or_generation_unavailable",
        allowOneClickSyncCta: false
      });
    }
  });

  it("handles all 9 detail-grain stages accurately, keeping published_content_unavailable out of D2", () => {
    expect(ALL_9_DETAIL_GRAIN_STAGES).toHaveLength(9);

    expect(mapDetailUnavailableToGuidance({ stage: "generation_mismatch" })).toEqual({
      kind: "publish_sync_guidance",
      detailReason: "generation_mismatch",
      allowOneClickSyncCta: true
    });

    expect(mapDetailUnavailableToGuidance({ stage: "view_current_check" })).toEqual({
      kind: "internal_error_d2",
      detailReason: "detail_grain_internal_error",
      allowOneClickSyncCta: false
    });

    expect(
      mapDetailUnavailableToGuidance({ stage: "published_content_unavailable", isPublishedContentUnavailable: true })
    ).toEqual({
      kind: "legacy_unavailable",
      detailReason: "definition_or_generation_unavailable",
      allowOneClickSyncCta: false
    });

    for (const stage of [
      "source_unresolved",
      "admission_denied",
      "view_stale",
      "manifest_absent",
      "physical_table_mismatch"
    ] as const) {
      expect(mapDetailUnavailableToGuidance({ stage, hasPendingChanges: true })).toEqual({
        kind: "legacy_unavailable",
        detailReason: "definition_or_generation_unavailable",
        allowOneClickSyncCta: false
      });
    }
  });

  it("builds non-misleading, sanitized receipts for all 4 publish-sync subcodes", () => {
    for (const code of [
      "index_not_synced",
      "recovery_pending",
      "execution_unconfirmed",
      "generation_mismatch"
    ] as const) {
      const receipt = buildDetailSyncGuidanceReceipt(code, "tr_20261218_01");
      expect(receipt.reason).toBe("field_exposure_unavailable");
      expect(receipt.detail_reason).toBe(code);
      expect(receipt.message.startsWith("Access denied")).toBe(false);
      expect(receipt.message).not.toContain("/Users/");
      expect(receipt.feedbackCategory).toBe("governance");
      expect(receipt.next_step.retryable).toBe(true);
      expect(receipt.retryable).toBe(true);
      expect(receipt.recovery.owner).toBe("governance");
      expect(receipt.recovery.action).toBe("handoff");
      expect(receipt.recovery.phase).toBe("planning");
      expect(receipt.recovery.executionStatus).toBe("not_executed");
    }
  });
});
