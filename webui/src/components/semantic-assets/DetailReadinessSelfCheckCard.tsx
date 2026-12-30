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
  detailExecutionSummary?: { verifiedSources: number; configRejectedSources: number };
  executionReloadSummary: {
    verificationScope?: "current" | "historical";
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

export interface DetailReadinessSelfCheckController {
  loading: boolean;
  report: DetailReadinessReportView | null;
  globalPendingDigest: string | null;
  totalPendingCount: number;
  affectedSources: string[];
  loadSelfCheck: () => Promise<void>;
  setReport: (report: DetailReadinessReportView | null) => void;
}

export interface DetailReadinessSelfCheckCardProps {
  /** Which route hosts this card (`/overview` or `/publish/history`). */
  surface: "overview" | "publish-history";
  onReconfirmed?: () => void;
  /** Shared read-only controller so `/overview` can reuse the same fetch for its cold hint. */
  controller?: DetailReadinessSelfCheckController;
}

function statusLabel(state: DetailReadinessState): string {
  switch (state) {
    case "ready":
      return "发布权威已确认";
    case "protected_blocked":
      return "纯明细查询处于保护性拦截";
    case "degraded_unverified":
    default:
      return "就绪态未验证（降级保护）";
  }
}

function buildUnreachableReport(traceId?: string): DetailReadinessReportView {
  return {
    detailReadiness: "degraded_unverified",
    detailImpact: {
      aggregateAvailable: true,
      detailBlockedSourcesCount: 0,
      blockedReasonCodes: []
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
      reloadReasonCode: "self_check_fetch_failed",
      verificationCheckedAt: null,
      reloadFinishedAt: null,
      timestampStale: true,
      staleReason: "无法读取发布权威与明细就绪自检状态，已按保护策略降级。"
    },
    selfCheckCheckedAt: new Date().toISOString(),
    recommendedAction: "inspect_integrity_error",
    ...(traceId ? { traceId } : {})
  };
}

function extractTraceId(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const record = body as Record<string, unknown>;
  const error = record.error && typeof record.error === "object"
    ? (record.error as Record<string, unknown>)
    : undefined;
  for (const candidate of [record.traceId, error?.traceId]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return undefined;
}

export function useDetailReadinessSelfCheckController(
  options?: { enabled?: boolean }
): DetailReadinessSelfCheckController {
  const enabled = options?.enabled ?? true;
  const [loading, setLoading] = useState(enabled);
  const [report, setReport] = useState<DetailReadinessReportView | null>(null);
  const [globalPendingDigest, setGlobalPendingDigest] = useState<string | null>(null);
  const [totalPendingCount, setTotalPendingCount] = useState<number>(0);
  const [affectedSources, setAffectedSources] = useState<string[]>([]);

  const loadSelfCheck = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/semantic-assets/publish-authority", {
        credentials: "same-origin"
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        data?: PublishAuthorityWithReadiness;
        error?: { code?: string; message?: string; traceId?: string };
        traceId?: string;
      } | null;
      if (!response.ok || body?.ok !== true) {
        setReport((prev) => prev ?? buildUnreachableReport(extractTraceId(body)));
        return;
      }
      if (body.data?.detailReadinessReport) {
        setReport(body.data.detailReadinessReport);
        setGlobalPendingDigest(body.data.globalPendingDigest ?? null);
        setTotalPendingCount(body.data.totalPendingCount ?? 0);
        setAffectedSources(body.data.affectedSources ?? []);
      }
    } catch {
      // Fail-closed UI fallback when diagnostic endpoint is unreachable.
      setReport((prev) => prev ?? buildUnreachableReport());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void loadSelfCheck();
  }, [enabled, loadSelfCheck]);

  return {
    loading,
    report,
    globalPendingDigest,
    totalPendingCount,
    affectedSources,
    loadSelfCheck,
    setReport
  };
}

export function isExecutionPendingInfoReport(report: DetailReadinessReportView | null): boolean {
  return Boolean(
    report &&
      report.detailReadiness === "degraded_unverified" &&
      report.recommendedAction === "trigger_execution_reload_verify" &&
      report.publishAuthoritySummary.proofState === "proven"
  );
}

export function detailReadinessColdHintTitle(report: DetailReadinessReportView): string {
  if (report.detailExecutionSummary?.configRejectedSources) return "明细查询遇到配置问题，请管理员核查";
  if (report.executionReloadSummary.unknownConnections > 0) {
    return "执行层连接待核验";
  }
  if (report.executionReloadSummary.status === "reload_required") {
    return "执行层待重载校验";
  }
  return "执行层待核验";
}

type CardTone = "success" | "info" | "warning" | "danger";

function toneClassFor(tone: CardTone): string {
  switch (tone) {
    case "danger":
      return "border-danger-strong bg-danger-soft text-danger-strong";
    case "warning":
      return "border-warning bg-warning-soft text-warning-strong";
    case "info":
      return "border-info bg-info-soft text-info-strong";
    case "success":
    default:
      return "border-success bg-success-soft text-success-strong";
  }
}

export function DetailReadinessSelfCheckCard({
  surface,
  onReconfirmed,
  controller
}: DetailReadinessSelfCheckCardProps) {
  const auth = useAuthOptional();
  const role = auth?.status?.me?.role;
  const isOwner = role === "owner";
  const canManage = role === "owner" || role === "operator";

  const internalController = useDetailReadinessSelfCheckController({ enabled: !controller });
  const activeController = controller ?? internalController;
  const {
    loading,
    report,
    globalPendingDigest,
    totalPendingCount,
    affectedSources,
    loadSelfCheck,
    setReport
  } = activeController;

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    summaryMessage: string;
    previousGeneration?: number;
    newGeneration?: number;
    reconfirmationMode?: string;
  } | null>(null);

  const [reloadConfirmOpen, setReloadConfirmOpen] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<string | null>(null);
  const [reloadReceipt, setReloadReceipt] = useState<string | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);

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

  async function handleConfirmReload() {
    if (reloading || !isOwner) return;
    setReloading(true);
    setReloadError(null);
    setReloadReceipt(null);
    try {
      const response = await fetch("/api/admin/mcp-runtime/reload", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "detail_readiness_verify" })
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: { code?: string; message?: string; traceId?: string };
        data?: { reloadStatus?: string; detail?: string };
      } | null;
      if (response.status === 400 && body?.error?.code === "AUTH_NOT_CONFIGURED") {
        setReloadError("尚未配置所有者账户，无法执行执行层重载校验（AUTH_NOT_CONFIGURED）。");
        return;
      }
      if (response.status === 403) {
        setReloadError("仅所有者（owner）可执行执行层重载校验（HTTP 403）。");
        return;
      }
      if (!response.ok || body?.ok === false) {
        const detail = [body?.error?.code, body?.error?.message].filter(Boolean).join(" · ");
        setReloadError(
          detail
            ? `执行层重载校验未成功：${detail}`
            : `执行层重载校验未成功（HTTP ${response.status}）。`
        );
        return;
      }
      const reloadStatus = body?.data?.reloadStatus;
      if (reloadStatus !== "succeeded") {
        if (reloadStatus === "failed") {
          setReloadError(`执行层重载校验失败：${body?.data?.detail ?? "执行层未完成重载"}`);
        } else if (reloadStatus === "unsupported") {
          setReloadError("当前环境不支持执行层重载校验（unsupported）。");
        } else if (reloadStatus === "already_running") {
          setReloadError("执行层重载正在进行中，请稍后重试。");
        } else {
          setReloadError(`执行层重载校验未成功（reloadStatus=${String(reloadStatus ?? "missing")}）。`);
        }
        return;
      }
      setReloadConfirmOpen(false);
      setReloadReceipt("执行层重载校验成功，已自动执行只读自检。");
      await loadSelfCheck();
    } catch {
      setReloadError("网络异常，未能执行执行层重载校验。");
    } finally {
      setReloading(false);
    }
  }

  if (surface === "overview") {
    if (loading && !report) return null;
    if (!report) return null;
    const showOverviewBlocked =
      report.detailReadiness === "protected_blocked" ||
      report.recommendedAction === "inspect_integrity_error";
    if (!showOverviewBlocked) return null;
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

  const {
    detailReadiness,
    detailImpact,
    publishAuthoritySummary,
    executionReloadSummary,
    recommendedAction
  } = report;

  const isExecutionPendingInfo = isExecutionPendingInfoReport(report);
  const isColdUnknownPending =
    isExecutionPendingInfo && executionReloadSummary.unknownConnections > 0;
  const isConfigReloadPending =
    isExecutionPendingInfo &&
    executionReloadSummary.unknownConnections === 0 &&
    executionReloadSummary.status === "reload_required";
  const isIntegrityError = recommendedAction === "inspect_integrity_error";
  const isAllReady =
    detailReadiness === "ready" && executionReloadSummary.status === "ready";
  const showReloadAction = recommendedAction === "trigger_execution_reload_verify";

  let tone: CardTone;
  if (isIntegrityError) {
    tone = "danger";
  } else if (detailReadiness === "protected_blocked" || publishAuthoritySummary.recoveryOpen) {
    tone = "warning";
  } else if (isExecutionPendingInfo) {
    tone = "info";
  } else if (detailReadiness === "ready") {
    tone = "success";
  } else if (detailReadiness === "degraded_unverified") {
    tone = "danger";
  } else {
    tone = "info";
  }

  const verifiedSources = report.detailExecutionSummary?.verifiedSources ?? 0;
  const rejectedSources = report.detailExecutionSummary?.configRejectedSources ?? 0;
  if (rejectedSources > 0 && !isIntegrityError) tone = "warning";
  const headline = isExecutionPendingInfo ? detailReadinessColdHintTitle(report) : statusLabel(detailReadiness);

  // E8/E16: recovery_open MUST NEVER render one-click sync button
  const canShowReconfirmCta =
    canManage &&
    recommendedAction === "reconfirm_generation_via_reindex" &&
    !publishAuthoritySummary.recoveryOpen;

  const isZeroPendingReconfirm =
    totalPendingCount === 0 && recommendedAction === "reconfirm_generation_via_reindex";

  const showDiagnostics = surface === "publish-history" || diagnosticsOpen;

  return (
    <section
      data-testid="detail-readiness-self-check-card"
      data-surface={surface}
      data-readiness={detailReadiness}
      data-tone={tone}
      className={`rounded-lg border px-4 py-3 text-sm ${toneClassFor(tone)}`}
      aria-live="polite"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <span data-testid="detail-readiness-status-label">{headline}</span>
            <span
              translate="no"
              className="notranslate rounded bg-white/70 px-1.5 py-0.5 font-mono text-[11px]"
            >
              {detailReadiness}
            </span>
          </div>

          {isExecutionPendingInfo ? (
            <div className="space-y-1 text-xs opacity-90">
              <p
                data-testid={
                  isColdUnknownPending
                    ? "detail-readiness-info-cold-unknown-reason"
                    : isConfigReloadPending
                      ? "detail-readiness-info-reload-pending-reason"
                      : "detail-readiness-info-unverified-reason"
                }
              >
                {isColdUnknownPending ? (
                  <>
                    发布权威已确认，仍有连接尚未核验（已加载{" "}
                    <span translate="no" className="notranslate font-mono">
                      {executionReloadSummary.loadedConnections}
                    </span>{" "}
                    / 配置{" "}
                    <span translate="no" className="notranslate font-mono">
                      {executionReloadSummary.configuredConnections}
                    </span>
                    ，未知{" "}
                    <span translate="no" className="notranslate font-mono">
                      {executionReloadSummary.unknownConnections}
                    </span>
                    ）。
                  </>
                ) : isConfigReloadPending ? (
                  "配置变更尚未完成执行层重载核验，不影响已确认代次的发布权威。"
                ) : (
                  "发布权威已确认，仅执行层健康核验尚未完成，不影响已确认代次的发布权威。"
                )}
              </p>
            </div>
          ) : isAllReady ? (
            <p data-testid="detail-readiness-ready-summary" className="text-xs opacity-90">
              {executionReloadSummary.unknownConnections === 0 ? (
                <>
                  执行层连接（已加载{" "}
                  <span translate="no" className="notranslate font-mono">
                    {executionReloadSummary.loadedConnections}
                  </span>{" "}
                  / 配置{" "}
                  <span translate="no" className="notranslate font-mono">
                    {executionReloadSummary.configuredConnections}
                  </span>
                  ），最近只读自检：
                </>
              ) : (
                <>
                  执行层连接（已加载{" "}
                  <span translate="no" className="notranslate font-mono">
                    {executionReloadSummary.loadedConnections}
                  </span>{" "}
                  / 配置{" "}
                  <span translate="no" className="notranslate font-mono">
                    {executionReloadSummary.configuredConnections}
                  </span>
                  ，未知{" "}
                  <span translate="no" className="notranslate font-mono">
                    {executionReloadSummary.unknownConnections}
                  </span>
                  ），最近只读自检：
                </>
              )}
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

              {/* E4: degraded_unverified / integrity-error diagnostic summary */}
              {detailReadiness === "degraded_unverified" || isIntegrityError ? (
                <p data-testid="detail-readiness-degraded-diagnostic">
                  诊断摘要：{executionReloadSummary.staleReason ?? "状态文件暂不可读，不提供盲目同步。"}
                  {publishAuthoritySummary.proofReason ? (
                    <span translate="no" className="notranslate ml-1 font-mono">
                      proofReason={publishAuthoritySummary.proofReason}
                    </span>
                  ) : null}
                  {report.traceId ? (
                    <span translate="no" className="notranslate ml-1 font-mono">
                      trace_id={report.traceId}
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>
          )}

          {!isIntegrityError && (
            <p data-testid="detail-execution-observation" className="text-xs opacity-90">
              已知发布阻塞来源 {detailImpact.detailBlockedSourcesCount} 个。
              {verifiedSources > 0
                ? `本代已观测到 ${verifiedSources} 个来源的明细直读成功。`
                : rejectedSources > 0 ? "本代尚无明细直读成功记录。" : "本代明细直读尚未核验。"}
              {rejectedSources > 0
                ? `${rejectedSources} 个来源的明细查询因配置被拒绝。请管理员核查受限审计中的连接配置和表结构，修正后重试原请求。`
                : null}
            </p>
          )}

          {surface === "overview" ? (
            <button
              type="button"
              data-testid="detail-readiness-diagnostics-toggle"
              aria-expanded={diagnosticsOpen}
              onClick={() => setDiagnosticsOpen((open) => !open)}
              className="text-xs font-medium underline-offset-4 hover:underline"
            >
              {diagnosticsOpen ? "收起诊断详情" : "查看诊断详情"}
            </button>
          ) : null}

          {/* E9: separated decision info (generations, connections, 3 timestamps) */}
          {showDiagnostics ? (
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
                <dt className="inline">
                  自检时间（
                  <span translate="no" className="notranslate">
                    selfCheckCheckedAt
                  </span>
                  ）：
                </dt>
                <dd translate="no" className="notranslate inline font-mono">
                  {report.selfCheckCheckedAt}
                </dd>
              </div>
              <div>
                <dt className="inline">
                  {executionReloadSummary.verificationScope === "current" ? "本代核验时间" : "历史核验时间"}（
                  <span translate="no" className="notranslate">
                    verificationCheckedAt
                  </span>
                  ）：
                </dt>
                <dd translate="no" className="notranslate inline font-mono">
                  {executionReloadSummary.verificationCheckedAt ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="inline">
                  上次真实重载（
                  <span translate="no" className="notranslate">
                    reloadFinishedAt
                  </span>
                  ）：
                </dt>
                <dd translate="no" className="notranslate inline font-mono">
                  {executionReloadSummary.reloadFinishedAt ?? "—"}
                </dd>
              </div>
            </dl>
          ) : null}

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

          {reloadReceipt ? (
            <p
              data-testid="detail-readiness-reload-receipt"
              className="mt-1 text-xs font-medium text-success-strong"
            >
              {reloadReceipt}
            </p>
          ) : null}

          {showReloadAction && !isOwner ? (
            <p data-testid="detail-readiness-owner-only-hint" className="text-xs opacity-80">
              仅所有者（
              <span translate="no" className="notranslate">
                owner
              </span>
              ）可执行执行层重载校验，请联系所有者处理
            </p>
          ) : null}

          {!canManage && recommendedAction !== "none" && !showReloadAction ? (
            <p data-testid="detail-readiness-readonly-hint" className="text-xs opacity-80">
              当前账号为只读权限，请联系管理员（
              <span translate="no" className="notranslate">
                owner / operator
              </span>
              ）执行恢复动作。
            </p>
          ) : null}

          {submitError ? (
            <p data-testid="detail-readiness-submit-error" className="text-xs font-medium text-danger-strong">
              {submitError}
            </p>
          ) : null}

          {reloadError ? (
            <p data-testid="detail-readiness-reload-error" className="text-xs font-medium text-danger-strong">
              <span translate="no" className="notranslate">
                {reloadError}
              </span>
            </p>
          ) : null}
        </div>

        {/* E8 / E16: action bar */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            data-testid="detail-readiness-recheck-btn"
            disabled={loading || submitting || reloading}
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

          {showReloadAction && isOwner ? (
            <button
              type="button"
              data-testid="detail-readiness-reload-verify-cta"
              disabled={reloading}
              onClick={() => {
                setReloadError(null);
                setReloadReceipt(null);
                setReloadConfirmOpen(true);
              }}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-fg hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              执行层重载校验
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
              受阻原因白名单（<span translate="no" className="notranslate">detail_reason</span>）：
              <code translate="no" className="notranslate ml-1 rounded bg-bg-muted px-1 py-0.5">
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

      {/* SC-08: owner inline reload verification confirmation panel */}
      {reloadConfirmOpen && showReloadAction && isOwner ? (
        <div
          data-testid="detail-readiness-reload-confirm-modal"
          className="mt-3 rounded-md border border-border-default bg-bg-surface p-3 text-fg-default"
        >
          <div className="text-xs font-medium">确认「执行层重载校验」</div>
          <p className="mt-1 text-xs text-fg-body">
            将调用执行层重载接口核验当前配置；仅在重载成功后自动执行一次只读自检。取消不会产生任何请求。
          </p>
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              data-testid="detail-readiness-reload-confirm-cancel"
              disabled={reloading}
              onClick={() => setReloadConfirmOpen(false)}
              className="rounded-md border border-border-strong px-3 py-1 text-xs text-fg-body hover:bg-bg-muted disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="detail-readiness-reload-confirm-submit"
              disabled={reloading}
              onClick={() => void handleConfirmReload()}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-fg hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {reloading ? "重载校验中…" : "确认执行层重载校验"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
