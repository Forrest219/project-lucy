import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuthOptional } from "../../lib/auth";

export type DetailReadinessState = "ready" | "protected_blocked" | "degraded_unverified";
export type DetailReadinessRecommendedAction =
  | "none"
  | "close_recovery_first"
  | "reconfirm_generation_via_reindex"
  | "trigger_execution_reload_verify"
  | "inspect_integrity_error";

export interface DetailReadinessReportView {
  detailReadiness: DetailReadinessState;
  detailImpact: {
    aggregateAvailable: boolean;
    detailBlockedSourcesCount: number;
    blockedReasonCodes: string[];
  };
  publishAuthoritySummary: {
    baselineState: string;
    baselineGeneration: number | null;
    servingGeneration: number | null;
    proofState: "proven" | "unavailable";
    proofReason?: string;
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
  selfCheckCheckedAt: string;
  recommendedAction: DetailReadinessRecommendedAction;
  traceId?: string;
}

interface PublishAuthorityWithReadiness {
  globalPendingDigest?: string | null;
  totalPendingCount?: number;
  affectedSources?: string[];
  detailReadinessReport?: DetailReadinessReportView;
}

export interface DetailReadinessSelfCheckCardProps {
  /** Which route hosts this card (`/overview` or `/publish/history`). */
  surface: "overview" | "publish-history";
  onReconfirmed?: () => void;
}

function statusLabel(state: DetailReadinessState): string {
  switch (state) {
    case "ready":
      return "明细主路径已就绪";
    case "protected_blocked":
      return "纯明细查询处于保护性拦截";
    case "degraded_unverified":
    default:
      return "就绪态未验证（降级保护）";
  }
}

export function DetailReadinessSelfCheckCard({
  surface,
  onReconfirmed
}: DetailReadinessSelfCheckCardProps) {
  const auth = useAuthOptional();
  const role = auth?.status?.me?.role;
  const canManage = role === "owner" || role === "operator";

  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState<DetailReadinessReportView | null>(null);
  const [globalPendingDigest, setGlobalPendingDigest] = useState<string | null>(null);
  const [totalPendingCount, setTotalPendingCount] = useState<number>(0);
  const [affectedSources, setAffectedSources] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    summaryMessage: string;
    previousGeneration?: number;
    newGeneration?: number;
    reconfirmationMode?: string;
  } | null>(null);

  const loadSelfCheck = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/semantic-assets/publish-authority", {
        credentials: "same-origin"
      });
      if (!response.ok) return;
      const body = (await response.json()) as {
        ok?: boolean;
        data?: PublishAuthorityWithReadiness;
      };
      if (body?.ok && body.data?.detailReadinessReport) {
        setReport(body.data.detailReadinessReport);
        setGlobalPendingDigest(body.data.globalPendingDigest ?? null);
        setTotalPendingCount(body.data.totalPendingCount ?? 0);
        setAffectedSources(body.data.affectedSources ?? []);
      }
    } catch {
      // Fail-closed UI fallback when diagnostic endpoint is unreachable.
      setReport((prev) =>
        prev ?? {
          detailReadiness: "degraded_unverified",
          detailImpact: {
            aggregateAvailable: true,
            detailBlockedSourcesCount: 0,
            blockedReasonCodes: []
          },
          publishAuthoritySummary: {
            baselineState: "unknown",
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
            reloadReasonCode: "self_check_fetch_failed",
            verificationCheckedAt: null,
            reloadFinishedAt: null,
            timestampStale: true,
            staleReason: "无法读取发布权威与明细就绪自检状态，已按保护策略降级。"
          },
          selfCheckCheckedAt: new Date().toISOString(),
          recommendedAction: "inspect_integrity_error"
        }
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSelfCheck();
  }, [loadSelfCheck]);

  async function handleConfirmReindex() {
    if (submitting || !canManage) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const payload = globalPendingDigest ? { pendingDigest: globalPendingDigest } : {};
      const response = await fetch("/api/semantic-assets/reindex", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: { code?: string; message?: string };
        data?: {
          summaryMessage?: string;
          previousGeneration?: number;
          newGeneration?: number;
          reconfirmationMode?: string;
          readinessReport?: DetailReadinessReportView;
        };
      };
      if (!response.ok || body.ok === false) {
        setSubmitError(
          body.error?.message ?? `操作被拒绝或未成功（HTTP ${response.status}），未产生写入。`
        );
        return;
      }
      setConfirmOpen(false);
      if (body.data?.summaryMessage) {
        setReceipt({
          summaryMessage: body.data.summaryMessage,
          previousGeneration: body.data.previousGeneration,
          newGeneration: body.data.newGeneration,
          reconfirmationMode: body.data.reconfirmationMode
        });
      }
      if (body.data?.readinessReport) {
        setReport(body.data.readinessReport);
      } else {
        await loadSelfCheck();
      }
      onReconfirmed?.();
    } catch {
      setSubmitError("网络异常，未能提交代次确认请求，未产生写入。");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading && !report) {
    return (
      <section
        data-testid="detail-readiness-loading"
        className="rounded-lg border border-border-default bg-bg-muted px-4 py-3 text-sm text-fg-muted"
      >
        正在加载升级/重启只读明细就绪自检状态…
      </section>
    );
  }

  if (!report) return null;

  const { detailReadiness, detailImpact, publishAuthoritySummary, executionReloadSummary, recommendedAction } =
    report;

  // E2: ready + all connections verified -> compact ready summary, collapse blocked alert
  const isAllReady =
    detailReadiness === "ready" &&
    executionReloadSummary.status === "ready" &&
    executionReloadSummary.unknownConnections === 0;

  // E8/E16: recovery_open MUST NEVER render one-click sync button
  const canShowReconfirmCta =
    canManage &&
    recommendedAction === "reconfirm_generation_via_reindex" &&
    !publishAuthoritySummary.recoveryOpen;

  const isZeroPendingReconfirm =
    totalPendingCount === 0 && recommendedAction === "reconfirm_generation_via_reindex";

  const toneClass =
    detailReadiness === "protected_blocked" || publishAuthoritySummary.recoveryOpen
      ? "border-warning bg-warning-soft text-warning-strong"
      : detailReadiness === "degraded_unverified"
        ? "border-danger-strong bg-danger-soft text-danger-strong"
        : executionReloadSummary.unknownConnections > 0
          ? "border-info bg-info-soft text-info-strong"
          : "border-success bg-success-soft text-success-strong";

  return (
    <section
      data-testid="detail-readiness-self-check-card"
      data-surface={surface}
      data-readiness={detailReadiness}
      className={`rounded-lg border px-4 py-3 text-sm ${toneClass}`}
      aria-live="polite"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <span data-testid="detail-readiness-status-label">{statusLabel(detailReadiness)}</span>
            <span
              translate="no"
              className="notranslate rounded bg-white/70 px-1.5 py-0.5 font-mono text-[11px]"
            >
              {detailReadiness}
            </span>
          </div>

          {isAllReady ? (
            <p data-testid="detail-readiness-ready-summary" className="text-xs opacity-90">
              全部来源与执行层连接已就绪（已加载 {executionReloadSummary.loadedConnections} / 配置{" "}
              {executionReloadSummary.configuredConnections}），最近只读自检：
              <span translate="no" className="notranslate ml-1 font-mono">
                {report.selfCheckCheckedAt}
              </span>
            </p>
          ) : (
            <div className="space-y-1 text-xs opacity-90">
              <p data-testid="detail-readiness-impact-split">
                {detailImpact.aggregateAvailable
                  ? "带度量聚合查询（满足准入时）可用；"
                  : "带度量聚合查询受限；"}
                {detailReadiness === "protected_blocked"
                  ? "无度量纯明细查询当前处于保护性拦截。"
                  : detailReadiness === "degraded_unverified"
                    ? "发布权威或连接状态读取异常，已按 fail-closed 降级保护。"
                    : "无度量纯明细发布权威已确认。"}
              </p>

              {/* E5 / E14: zero-pending generation reconfirmation notice */}
              {isZeroPendingReconfirm ? (
                <p data-testid="detail-readiness-zero-pending-notice" className="font-medium">
                  当前待发布文件为 0，但发布权威尚未闭合；本次操作将推进基线代次以重新确认生效（无内容变更）。
                </p>
              ) : null}

              {/* E7: partial execution reload / unknown connections */}
              {(executionReloadSummary.unknownConnections > 0 ||
                executionReloadSummary.status === "reload_required") &&
              executionReloadSummary.staleReason ? (
                <p data-testid="detail-readiness-partial-reload-notice">
                  {executionReloadSummary.staleReason}
                </p>
              ) : null}

              {/* E4: degraded_unverified diagnostic summary */}
              {detailReadiness === "degraded_unverified" ? (
                <p data-testid="detail-readiness-degraded-diagnostic">
                  诊断摘要：{executionReloadSummary.staleReason ?? "状态文件暂不可读，不提供盲目同步。"}
                  {report.traceId ? (
                    <span translate="no" className="notranslate ml-1 font-mono">
                      trace_id={report.traceId}
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>
          )}

          {/* E9: separated decision info (generations, connections, 3 timestamps) */}
          <dl
            data-testid="detail-readiness-metrics"
            className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] opacity-85"
          >
            <div>
              <dt className="inline">基线/服务代次：</dt>
              <dd translate="no" className="notranslate inline font-mono">
                {publishAuthoritySummary.baselineGeneration ?? "—"} /{" "}
                {publishAuthoritySummary.servingGeneration ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="inline">连接（已加载/配置/未知）：</dt>
              <dd translate="no" className="notranslate inline font-mono">
                {executionReloadSummary.loadedConnections}/{executionReloadSummary.configuredConnections}/
                {executionReloadSummary.unknownConnections}
              </dd>
            </div>
            <div>
              <dt className="inline">自检时间（<span translate="no">selfCheckCheckedAt</span>）：</dt>
              <dd translate="no" className="notranslate inline font-mono">
                {report.selfCheckCheckedAt}
              </dd>
            </div>
            <div>
              <dt className="inline">核验时间（<span translate="no">verificationCheckedAt</span>）：</dt>
              <dd translate="no" className="notranslate inline font-mono">
                {executionReloadSummary.verificationCheckedAt ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="inline">上次真实重载（<span translate="no">reloadFinishedAt</span>）：</dt>
              <dd translate="no" className="notranslate inline font-mono">
                {executionReloadSummary.reloadFinishedAt ?? "—"}
              </dd>
            </div>
          </dl>

          {/* E6: zero-change reconfirmation receipt */}
          {receipt ? (
            <p
              data-testid="detail-readiness-reconfirm-receipt"
              className="mt-1 text-xs font-medium text-success-strong"
            >
              {receipt.summaryMessage}
              {receipt.previousGeneration !== undefined && receipt.newGeneration !== undefined
                ? `（代次 ${receipt.previousGeneration} → ${receipt.newGeneration}）`
                : ""}
            </p>
          ) : null}

          {!canManage && recommendedAction !== "none" ? (
            <p data-testid="detail-readiness-readonly-hint" className="text-xs opacity-80">
              当前账号为只读权限，请联系管理员（owner / operator）执行恢复动作。
            </p>
          ) : null}

          {submitError ? (
            <p data-testid="detail-readiness-submit-error" className="text-xs font-medium text-danger-strong">
              {submitError}
            </p>
          ) : null}
        </div>

        {/* E8 / E16: action bar */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            data-testid="detail-readiness-recheck-btn"
            disabled={loading || submitting}
            onClick={() => void loadSelfCheck()}
            className="rounded-md border border-current px-2.5 py-1 text-xs font-medium hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "检测中…" : "重新只读自检"}
          </button>

          {canShowReconfirmCta ? (
            <button
              type="button"
              data-testid="detail-readiness-reconfirm-cta"
              disabled={submitting}
              onClick={() => {
                setSubmitError(null);
                setConfirmOpen(true);
              }}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-fg hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? "处理中…" : "重新确认代次并同步索引"}
            </button>
          ) : null}

          {publishAuthoritySummary.recoveryOpen || recommendedAction === "close_recovery_first" ? (
            <Link
              to="/publish/workbench"
              data-testid="detail-readiness-recovery-link"
              className="rounded-md border border-current px-2.5 py-1 text-xs font-medium hover:opacity-80"
            >
              前往关闭恢复流程
            </Link>
          ) : null}
        </div>
      </div>

      {/* E12 / E17: explicit confirmation panel (single primary submit, cancel = zero writes) */}
      {confirmOpen && canShowReconfirmCta ? (
        <div
          data-testid="detail-readiness-confirm-modal"
          className="mt-3 rounded-md border border-border-default bg-bg-surface p-3 text-fg-default"
        >
          <div className="text-xs font-medium">确认「重新确认代次并同步索引」</div>
          <p className="mt-1 text-xs text-fg-body">
            {totalPendingCount === 0
              ? "当前待发布文件为 0，本次操作将推进基线代次以重新确认生效（无内容变更），并刷新验证时间。"
              : `本次将应用 ${totalPendingCount} 项待发布变更${affectedSources.length > 0 ? `（涉及：${affectedSources.join("、")}）` : ""}。`}
          </p>
          {detailImpact.blockedReasonCodes.length > 0 ? (
            <p className="mt-1 text-[11px] text-fg-muted">
              受阻原因白名单（<span translate="no">detail_reason</span>）：
              <code translate="no" className="ml-1 rounded bg-bg-muted px-1 py-0.5">
                {detailImpact.blockedReasonCodes.join(", ")}
              </code>
            </p>
          ) : null}
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              data-testid="detail-readiness-confirm-cancel"
              disabled={submitting}
              onClick={() => setConfirmOpen(false)}
              className="rounded-md border border-border-strong px-3 py-1 text-xs text-fg-body hover:bg-bg-muted disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="detail-readiness-confirm-submit"
              disabled={submitting}
              onClick={() => void handleConfirmReindex()}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-fg hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? "提交中…" : "确认重新确认代次并同步索引"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
