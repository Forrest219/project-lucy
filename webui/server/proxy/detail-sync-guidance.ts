import type { PublishAuthorityUnavailableReason } from "../publish-authority.js";

/**
 * REQ-0212 §2.2 / REQ-0284 §2.6 / REQ-0286 — Shared single source of truth for
 * exhaustive PublishAuthorityUnavailableReason (31 values) + detail-grain (9 stages)
 * + D2 internal error mapping into sanitized public `detail_reason` and recovery receipts.
 */

export type PublishSyncDetailReason =
  | "index_not_synced"
  | "recovery_pending"
  | "execution_unconfirmed"
  | "generation_mismatch";

export type DetailSyncMappedReason =
  | PublishSyncDetailReason
  | "definition_or_generation_unavailable"
  | "detail_grain_internal_error";

export type DetailGrainStage =
  | "source_unresolved"
  | "proof_not_proven"
  | "generation_mismatch"
  | "admission_denied"
  | "view_current_check"
  | "view_stale"
  | "manifest_absent"
  | "physical_table_mismatch"
  | "published_content_unavailable";

export const PUBLISH_SYNC_DETAIL_REASONS: ReadonlySet<PublishSyncDetailReason> = new Set([
  "index_not_synced",
  "recovery_pending",
  "execution_unconfirmed",
  "generation_mismatch"
]);

export function isPublishSyncDetailReason(value: unknown): value is PublishSyncDetailReason {
  return typeof value === "string" && PUBLISH_SYNC_DETAIL_REASONS.has(value as PublishSyncDetailReason);
}

type ProofReasonMappingRule =
  | { kind: "conditional_index_not_synced" }
  | { kind: "sync_reason"; reason: PublishSyncDetailReason }
  | { kind: "legacy_unavailable" };

/**
 * Exhaustive compile-time checked map over ALL 31 `PublishAuthorityUnavailableReason` members.
 */
export const PROOF_REASON_MAP: Readonly<Record<PublishAuthorityUnavailableReason, ProofReasonMappingRule>> = {
  // Conditional index_not_synced: only when source-level pending diff is proven true.
  baseline_missing: { kind: "conditional_index_not_synced" },
  attempt_reference_missing: { kind: "conditional_index_not_synced" },
  release_reference_missing: { kind: "conditional_index_not_synced" },
  attempt_missing: { kind: "conditional_index_not_synced" },
  attempt_not_terminal: { kind: "conditional_index_not_synced" },
  release_missing: { kind: "conditional_index_not_synced" },

  // Open recovery: must close recovery first, NEVER show one-click sync CTA (avoids HTTP 409).
  recovery_open: { kind: "sync_reason", reason: "recovery_pending" },

  // Execution / activation / serving state unconfirmed.
  release_unpublished: { kind: "sync_reason", reason: "execution_unconfirmed" },
  activation_unconfirmed: { kind: "sync_reason", reason: "execution_unconfirmed" },
  serving_view_missing: { kind: "sync_reason", reason: "execution_unconfirmed" },
  serving_view_unreadable: { kind: "sync_reason", reason: "execution_unconfirmed" },
  serving_view_not_open: { kind: "sync_reason", reason: "execution_unconfirmed" },
  execution_view_unconfirmed: { kind: "sync_reason", reason: "execution_unconfirmed" },
  execution_gate_armed: { kind: "sync_reason", reason: "execution_unconfirmed" },
  execution_gate_unreadable: { kind: "sync_reason", reason: "execution_unconfirmed" },
  release_ambiguous: { kind: "sync_reason", reason: "execution_unconfirmed" },
  release_attempt_ambiguous: { kind: "sync_reason", reason: "execution_unconfirmed" },
  attempt_unreadable: { kind: "sync_reason", reason: "execution_unconfirmed" },
  baseline_changed_during_read: { kind: "sync_reason", reason: "execution_unconfirmed" },

  // Generation mismatch.
  attempt_generation_mismatch: { kind: "sync_reason", reason: "generation_mismatch" },
  attempt_release_mismatch: { kind: "sync_reason", reason: "generation_mismatch" },
  release_attempt_mismatch: { kind: "sync_reason", reason: "generation_mismatch" },
  serving_generation_mismatch: { kind: "sync_reason", reason: "generation_mismatch" },

  // Integrity / identity / invalid references / unreadable state -> legacy unavailable (no sync CTA).
  covered_input_mismatch: { kind: "legacy_unavailable" },
  manifest_digest_mismatch: { kind: "legacy_unavailable" },
  attempt_reference_invalid: { kind: "legacy_unavailable" },
  release_reference_invalid: { kind: "legacy_unavailable" },
  identity_mismatch: { kind: "legacy_unavailable" },
  baseline_unreadable: { kind: "legacy_unavailable" },
  state_file_invalid: { kind: "legacy_unavailable" },
  state_io_error: { kind: "legacy_unavailable" }
};

export interface DetailSyncGuidanceInput {
  stage?: DetailGrainStage | "table_definition_absent" | string;
  proofReason?: PublishAuthorityUnavailableReason;
  /** Generation-bound source-level pending diff cache result. Undefined/false fails closed. */
  hasPendingChanges?: boolean;
  /** True only for real D2 internal errors (e.g. view_current_check failure). */
  isInternalError?: boolean;
  /** PublishedContentUnavailableError is explicitly NEVER D2 internal_error. */
  isPublishedContentUnavailable?: boolean;
}

export type DetailSyncGuidanceDecision =
  | {
      kind: "publish_sync_guidance";
      detailReason: PublishSyncDetailReason;
      allowOneClickSyncCta: boolean;
    }
  | {
      kind: "legacy_unavailable";
      detailReason: "definition_or_generation_unavailable";
      allowOneClickSyncCta: false;
    }
  | {
      kind: "internal_error_d2";
      detailReason: "detail_grain_internal_error";
      allowOneClickSyncCta: false;
    };

export function mapDetailUnavailableToGuidance(
  input: DetailSyncGuidanceInput
): DetailSyncGuidanceDecision {
  // PublishedContentUnavailableError MUST stay definition_or_generation_unavailable, NEVER D2.
  if (input.isPublishedContentUnavailable || input.stage === "published_content_unavailable") {
    return { kind: "legacy_unavailable", detailReason: "definition_or_generation_unavailable", allowOneClickSyncCta: false };
  }

  // Real D2 internal error (REQ-0235 D2).
  if (input.isInternalError || input.stage === "view_current_check") {
    return { kind: "internal_error_d2", detailReason: "detail_grain_internal_error", allowOneClickSyncCta: false };
  }

  if (input.stage === "generation_mismatch") {
    return { kind: "publish_sync_guidance", detailReason: "generation_mismatch", allowOneClickSyncCta: true };
  }

  if (input.stage === "table_definition_absent") {
    if (input.hasPendingChanges === true) {
      return { kind: "publish_sync_guidance", detailReason: "index_not_synced", allowOneClickSyncCta: true };
    }
    return { kind: "legacy_unavailable", detailReason: "definition_or_generation_unavailable", allowOneClickSyncCta: false };
  }

  if (
    input.stage === "source_unresolved" ||
    input.stage === "admission_denied" ||
    input.stage === "view_stale" ||
    input.stage === "manifest_absent" ||
    input.stage === "physical_table_mismatch"
  ) {
    return { kind: "legacy_unavailable", detailReason: "definition_or_generation_unavailable", allowOneClickSyncCta: false };
  }

  if (input.proofReason) {
    const rule = PROOF_REASON_MAP[input.proofReason];
    if (!rule || rule.kind === "legacy_unavailable") {
      return { kind: "legacy_unavailable", detailReason: "definition_or_generation_unavailable", allowOneClickSyncCta: false };
    }
    if (rule.kind === "conditional_index_not_synced") {
      if (input.hasPendingChanges === true) {
        return { kind: "publish_sync_guidance", detailReason: "index_not_synced", allowOneClickSyncCta: true };
      }
      return { kind: "legacy_unavailable", detailReason: "definition_or_generation_unavailable", allowOneClickSyncCta: false };
    }
    return {
      kind: "publish_sync_guidance",
      detailReason: rule.reason,
      allowOneClickSyncCta: rule.reason !== "recovery_pending"
    };
  }

  return { kind: "legacy_unavailable", detailReason: "definition_or_generation_unavailable", allowOneClickSyncCta: false };
}

export interface DetailSyncGuidanceReceipt {
  reason: "field_exposure_unavailable";
  detail_reason: PublishSyncDetailReason;
  message: string;
  repair: string;
  retryable: true;
  next_step: { retryable: true };
  recovery: {
    owner: "governance";
    action: "handoff";
    phase: "planning";
    executionStatus: "not_executed";
    traceId?: string;
  };
  feedbackCategory: "governance";
  trace_id?: string;
}

/**
 * Builds the sanitized, non-misleading MCP receipt for the 4 publish-sync detail subcodes.
 * Never starts with `Access denied` and never leaks disk paths or unauthorized object names.
 */
export function buildDetailSyncGuidanceReceipt(
  detailReason: PublishSyncDetailReason,
  traceId?: string
): DetailSyncGuidanceReceipt {
  const safeTrace = typeof traceId === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(traceId.trim())
    ? traceId.trim()
    : undefined;

  const repair =
    detailReason === "recovery_pending"
      ? "当前并非字段权限不足，请勿反复增减明细列盲试，也不要直接触发一键同步索引；请联系管理员先在 WebUI 完成或关闭挂起的恢复流程后再用原请求重试，或在不依赖逐行明细时改用带 measures 的聚合查询。"
      : detailReason === "index_not_synced"
      ? "当前并非字段权限不足或字段组合超限，请勿反复调整明细列盲试；请联系管理员在 WebUI 执行「同步索引并生效」后再用原请求重试，或在不依赖逐行明细时改用带 measures 的聚合查询。"
      : detailReason === "generation_mismatch"
      ? "当前并非字段权限不足，语义发布代次与服务执行代次尚未对齐，请勿反复增减明细列盲试；请联系管理员在 WebUI 确认发布状态并完成代次同步后再用原请求重试，或改用带 measures 的聚合查询。"
      : "当前并非字段权限不足，语义发布激活态或执行层状态尚未确认，请勿反复增减明细列盲试；请联系管理员在 WebUI 核验发布权威状态后再用原请求重试，或改用带 measures 的聚合查询。";

  const message =
    `Detail query unavailable (${detailReason}): semantic publish authority or index synchronization is not confirmed for row-level queries. This is not a field permission error.`;

  return {
    reason: "field_exposure_unavailable",
    detail_reason: detailReason,
    message,
    repair,
    retryable: true,
    next_step: { retryable: true },
    recovery: {
      owner: "governance",
      action: "handoff",
      phase: "planning",
      executionStatus: "not_executed",
      ...(safeTrace ? { traceId: safeTrace } : {})
    },
    feedbackCategory: "governance",
    ...(safeTrace ? { trace_id: safeTrace } : {})
  };
}
