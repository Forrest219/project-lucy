import type { PublishAuthorityUnavailableReason } from "./publish-authority.js";
import { randomUUID } from "node:crypto";
import {
  mapDetailUnavailableToGuidance,
  type DetailSyncMappedReason
} from "./proxy/detail-sync-guidance.js";

/**
 * REQ-0286 — Read-only startup/manual detail readiness self-check, D1 zero-change
 * generation reconfirmation metadata, and execution health timestamp refresh semantics.
 *
 * Strictly read-only: NEVER triggers reindex, NEVER mutates baseline files, NEVER queries
 * downstream databases, and shares REQ-0212's exhaustive `mapDetailUnavailableToGuidance`
 * as the single source of truth for `detail_reason`.
 */

export type DetailReadinessState = "ready" | "protected_blocked" | "degraded_unverified";

export type DetailReadinessRecommendedAction =
  | "none"
  | "close_recovery_first"
  | "reconfirm_generation_via_reindex"
  | "trigger_execution_reload_verify"
  | "inspect_integrity_error";

export type ReconfirmationMode =
  | "generation_reconfirmed_no_content_change"
  | "content_updated";

export interface PublishAuthoritySnapshotInput {
  proven: boolean;
  baselineState: string;
  baselineGeneration: number | null;
  servingGeneration: number | null;
  proofState: string;
  proofReason?: PublishAuthorityUnavailableReason;
  recoveryOpen: boolean;
  hasPendingChanges?: boolean;
}

export interface ExecutionHealthSnapshotInput {
  status: "ready" | "reload_required" | "unverified";
  configuredConnections: number;
  loadedConnections: number;
  unknownConnections: number;
  verificationCheckedAt: string | null;
  reloadFinishedAt: string | null;
}

export interface DetailReadinessReport {
  selfCheckCheckedAt: string;
  detailReadiness: DetailReadinessState;
  detailImpact: {
    aggregateAvailable: boolean;
    detailBlockedSourcesCount: number;
    blockedReasonCodes: DetailSyncMappedReason[];
  };
  publishAuthoritySummary: {
    baselineState: string;
    baselineGeneration: number | null;
    servingGeneration: number | null;
    proofState: string;
    proofReason?: PublishAuthorityUnavailableReason;
    recoveryOpen: boolean;
  };
  executionReloadSummary: {
    status: "ready" | "reload_required" | "unverified";
    configuredConnections: number;
    loadedConnections: number;
    unknownConnections: number;
    reloadReasonCode: string;
    verificationCheckedAt: string | null;
    reloadFinishedAt: string | null;
    timestampStale: boolean;
    staleReason?: string;
  };
  recommendedAction: DetailReadinessRecommendedAction;
  /** Diagnostic correlation id for fail-closed/integrity-error reports only. */
  traceId?: string;
}

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

function isTimestampStale(iso: string | null, checkedAtMs: number): boolean {
  if (!iso) return true;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return true;
  return checkedAtMs - parsed > STALE_THRESHOLD_MS;
}

export function buildDetailReadinessReport(input: {
  publishAuthority: PublishAuthoritySnapshotInput;
  executionHealth: ExecutionHealthSnapshotInput;
  blockedSourcesCount?: number;
  now?: Date;
}): DetailReadinessReport {
  const checkedAtDate = input.now ?? new Date();
  const selfCheckCheckedAt = checkedAtDate.toISOString();
  const checkedAtMs = checkedAtDate.getTime();
  const pa = input.publishAuthority;
  const health = input.executionHealth;

  const blockedReasonCodes: DetailSyncMappedReason[] = [];
  let detailReadiness: DetailReadinessState = "ready";
  let recommendedAction: DetailReadinessRecommendedAction = "none";

  if (pa.recoveryOpen || pa.proofReason === "recovery_open") {
    const mapped = mapDetailUnavailableToGuidance({
      stage: "proof_not_proven",
      proofReason: "recovery_open"
    });
    blockedReasonCodes.push(mapped.detailReason);
    detailReadiness = "protected_blocked";
    recommendedAction = "close_recovery_first";
  } else if (!pa.proven) {
    const mapped = mapDetailUnavailableToGuidance({
      stage: "proof_not_proven",
      proofReason: pa.proofReason,
      hasPendingChanges: pa.hasPendingChanges
    });
    blockedReasonCodes.push(mapped.detailReason);
    detailReadiness = "protected_blocked";
    if (mapped.kind === "publish_sync_guidance" && mapped.allowOneClickSyncCta) {
      recommendedAction = "reconfirm_generation_via_reindex";
    } else if (mapped.kind === "publish_sync_guidance") {
      recommendedAction = "close_recovery_first";
    } else {
      recommendedAction = "inspect_integrity_error";
    }
  } else if (health.status === "ready") {
    detailReadiness = "ready";
    recommendedAction = "none";
  } else {
    detailReadiness = "degraded_unverified";
    recommendedAction = "trigger_execution_reload_verify";
  }

  const timestampStale = isTimestampStale(health.verificationCheckedAt, checkedAtMs);
  let reloadReasonCode = "connections_verified";
  let staleReason: string | undefined;

  if (health.status === "ready") {
    if (timestampStale) {
      staleReason = "最近验证时间已超过 24 小时，建议刷新执行层核验状态。";
    }
  } else if (health.unknownConnections > 0) {
    reloadReasonCode = "unknown_connections_pending_reload";
    staleReason = `存在未加载/未验证连接（已加载 ${health.loadedConnections} / 配置 ${health.configuredConnections}，未知 ${health.unknownConnections}），不影响已确认代次的明细发布权威或已加载来源查询，需执行层重载校验。`;
  } else if (health.status === "reload_required") {
    reloadReasonCode = "execution_reload_required";
    staleReason = "执行层重载状态尚未确认，请执行重载校验以同步最新验证时间戳。";
  } else if (health.status === "unverified") {
    reloadReasonCode = "execution_health_unverified";
    staleReason = "执行层健康态尚未完成校验。";
  }

  const traceId =
    recommendedAction === "inspect_integrity_error" ? `readiness-${randomUUID()}` : undefined;

  return {
    selfCheckCheckedAt,
    detailReadiness,
    detailImpact: {
      aggregateAvailable: true,
      detailBlockedSourcesCount: pa.proven ? 0 : Math.max(0, input.blockedSourcesCount ?? 0),
      blockedReasonCodes
    },
    publishAuthoritySummary: {
      baselineState: pa.baselineState,
      baselineGeneration: pa.baselineGeneration,
      servingGeneration: pa.servingGeneration,
      proofState: pa.proofState,
      ...(pa.proofReason ? { proofReason: pa.proofReason } : {}),
      recoveryOpen: pa.recoveryOpen
    },
    executionReloadSummary: {
      status: health.status,
      configuredConnections: health.configuredConnections,
      loadedConnections: health.loadedConnections,
      unknownConnections: health.unknownConnections,
      reloadReasonCode,
      verificationCheckedAt: health.verificationCheckedAt,
      reloadFinishedAt: health.reloadFinishedAt,
      timestampStale,
      ...(staleReason ? { staleReason } : {})
    },
    recommendedAction,
    ...(traceId ? { traceId } : {})
  };
}

/**
 * Fail-closed fallback when reading publish authority or connection inventory throws.
 * Never reports `ready` and never leaks disk paths or raw exception messages.
 */
export function buildFailClosedDetailReadinessReport(
  sanitizedCode = "readiness_probe_failed",
  now?: Date
): DetailReadinessReport {
  const selfCheckCheckedAt = (now ?? new Date()).toISOString();
  const safeCode = /^[A-Za-z0-9._:-]{1,64}$/.test(sanitizedCode)
    ? sanitizedCode
    : "readiness_probe_failed";
  return {
    selfCheckCheckedAt,
    detailReadiness: "degraded_unverified",
    detailImpact: {
      aggregateAvailable: true,
      detailBlockedSourcesCount: 0,
      blockedReasonCodes: ["definition_or_generation_unavailable"]
    },
    publishAuthoritySummary: {
      baselineState: "unreadable",
      baselineGeneration: null,
      servingGeneration: null,
      proofState: "unavailable",
      recoveryOpen: false
    },
    executionReloadSummary: {
      status: "unverified",
      configuredConnections: 0,
      loadedConnections: 0,
      unknownConnections: 0,
      reloadReasonCode: safeCode,
      verificationCheckedAt: null,
      reloadFinishedAt: null,
      timestampStale: true,
      staleReason: "发布权威或执行层就绪状态读取失败，已按 fail-closed 输出未验证态，请核查运维日志。"
    },
    recommendedAction: "inspect_integrity_error",
    traceId: `readiness-${randomUUID()}`
  };
}

export interface ZeroChangeReconfirmationMeta {
  reconfirmationMode: ReconfirmationMode;
  summaryMessage: string;
  updatedCount: number;
  deletedCount: number;
  previousGeneration: number;
  newGeneration: number;
}

/**
 * REQ-0286 D1 — Explicit metadata for manual `POST /api/semantic-assets/reindex`
 * when `updated === 0 && deleted === 0` advances `baselineGeneration` (`N -> N+1`).
 */
export function buildZeroChangeReconfirmationMeta(input: {
  updatedCount: number;
  deletedCount: number;
  previousGeneration: number;
  newGeneration: number;
}): ZeroChangeReconfirmationMeta {
  const noContentChange = input.updatedCount === 0 && input.deletedCount === 0;
  return {
    reconfirmationMode: noContentChange
      ? "generation_reconfirmed_no_content_change"
      : "content_updated",
    summaryMessage: noContentChange
      ? "已重新确认代次；无内容变更"
      : "已同步索引并更新生效代次",
    updatedCount: input.updatedCount,
    deletedCount: input.deletedCount,
    previousGeneration: input.previousGeneration,
    newGeneration: input.newGeneration
  };
}

/**
 * REQ-0286 §2.2 — Refreshes `verificationCheckedAt` on reindex/self-check completion,
 * and ONLY updates `reloadFinishedAt` when a real execution reload actually completed
 * (never fabricates `reloadFinishedAt` on zero-change reconfirmation).
 */
export function refreshExecutionHealthTimestamps(
  prev: ExecutionHealthSnapshotInput,
  input: {
    checkedAt?: string;
    triggeredExecutionReload: boolean;
    allConnectionsLoaded?: boolean;
  }
): ExecutionHealthSnapshotInput {
  const checkedAt = input.checkedAt ?? new Date().toISOString();
  const nextStatus: ExecutionHealthSnapshotInput["status"] =
    input.allConnectionsLoaded === true && prev.unknownConnections === 0
      ? "ready"
      : prev.unknownConnections > 0
      ? "reload_required"
      : prev.status;

  return {
    ...prev,
    status: nextStatus,
    verificationCheckedAt: checkedAt,
    reloadFinishedAt: input.triggeredExecutionReload ? checkedAt : prev.reloadFinishedAt
  };
}
