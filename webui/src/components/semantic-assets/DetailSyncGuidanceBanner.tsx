import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuthOptional } from "../../lib/auth";

export type DetailSyncBannerStatus =
  | "no_pending_change"
  | "index_not_synced"
  | "recovery_pending"
  | "execution_unconfirmed"
  | "generation_mismatch"
  | "state_unavailable";

export interface SourcePublishAuthorityPayload {
  state: "proven" | "unavailable";
  generation?: number;
  reason?: string;
  observedGeneration?: number;
  detailStatus: DetailSyncBannerStatus;
  detailBlocked: boolean;
  servingPreviousRelease: boolean;
  action: "none" | "run_sync_index" | "resolve_recovery" | "check_publish_authority";
  hint: string;
  globalPendingDigest: string | null;
  sourcePendingDigest: string | null;
  pendingChanges: Array<{ logicalPath: string; changeType: string; kind: string }>;
  totalPendingCount: number;
  affectedSources: string[];
}

export interface DetailSyncGuidanceBannerProps {
  connectionId?: string;
  sourceName?: string;
  schema?: string;
  refreshKey?: number | string;
  onSynced?: () => void;
}

function titleForStatus(status: DetailSyncBannerStatus, servingPreviousRelease: boolean): string {
  switch (status) {
    case "index_not_synced":
      return servingPreviousRelease
        ? "存在待发布语义变更（旧发布仍在服务）"
        : "尚未同步索引并生效，纯明细查询暂不可用";
    case "recovery_pending":
      return "存在未关闭的语义恢复流程，禁止直接同步索引";
    case "execution_unconfirmed":
      return "发布激活态或执行层确认未闭合，纯明细查询暂不可用";
    case "generation_mismatch":
      return "当前服务代次与发布基线不一致，纯明细查询暂不可用";
    case "state_unavailable":
    default:
      return "发布权威状态暂不可读，纯明细查询保持保护性拒绝";
  }
}

export function DetailSyncGuidanceBanner({
  connectionId,
  sourceName,
  schema,
  refreshKey,
  onSynced
}: DetailSyncGuidanceBannerProps) {
  const auth = useAuthOptional();
  const role = auth?.status?.me?.role;
  const canManagePublish = role === "owner" || role === "operator";

  const [authority, setAuthority] = useState<SourcePublishAuthorityPayload | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const loadAuthority = useCallback(async () => {
    const params = new URLSearchParams();
    if (connectionId) params.set("connectionId", connectionId);
    if (sourceName) params.set("sourceName", sourceName);
    if (schema) params.set("schema", schema);
    const qs = params.toString();
    const url = `/api/semantic-assets/publish-authority${qs ? `?${qs}` : ""}`;
    try {
      const response = await fetch(url, { credentials: "same-origin" });
      if (!response.ok) return;
      const body = (await response.json()) as { ok?: boolean; data?: SourcePublishAuthorityPayload };
      if (body?.ok && body.data) {
        setAuthority(body.data);
      }
    } catch {
      // Fail quietly on banner fetch error; do not disrupt primary page editing.
    }
  }, [connectionId, sourceName, schema]);

  useEffect(() => {
    void loadAuthority();
  }, [loadAuthority, refreshKey]);

  if (!authority || authority.detailStatus === "no_pending_change") {
    return null;
  }

  // REQ-0212 §2.1: recovery_pending and state_unavailable MUST NEVER expose a one-click sync CTA.
  const canShowSyncCta =
    canManagePublish &&
    authority.action === "run_sync_index" &&
    authority.detailStatus !== "recovery_pending" &&
    authority.detailStatus !== "state_unavailable";

  const isWarning = authority.detailBlocked || authority.detailStatus === "recovery_pending";
  const toneClass = isWarning
    ? "border-warning bg-warning-soft text-warning-strong"
    : "border-info bg-info-soft text-info-strong";

  async function handleConfirmSync() {
    if (submitting || !canShowSyncCta) return;
    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      const payload = authority?.globalPendingDigest
        ? { pendingDigest: authority.globalPendingDigest }
        : {};
      const response = await fetch("/api/semantic-assets/reindex", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: { code?: string; message?: string };
      };
      if (!response.ok || body.ok === false) {
        setSubmitError(
          body.error?.message ?? `同步索引请求未成功（HTTP ${response.status}），请前往发布工作台核对。`
        );
        return;
      }
      setConfirmOpen(false);
      setSubmitSuccess("已提交「同步索引并生效」，正在刷新发布权威状态。");
      await loadAuthority();
      onSynced?.();
    } catch {
      setSubmitError("网络异常，未能提交同步索引请求。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      data-testid="detail-sync-guidance-banner"
      data-detail-status={authority.detailStatus}
      className={`rounded-lg border px-4 py-3 text-sm ${toneClass}`}
      aria-live="polite"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="font-medium">
            {titleForStatus(authority.detailStatus, authority.servingPreviousRelease)}
          </div>
          <p className="text-xs opacity-90">{authority.hint}</p>
          {!canManagePublish ? (
            <p data-testid="detail-sync-guidance-readonly-hint" className="text-xs opacity-80">
              当前账号无语义发布权限，请联系管理员（owner / operator）在发布工作台处理。
            </p>
          ) : null}
          {submitSuccess ? (
            <p data-testid="detail-sync-guidance-success" className="text-xs font-medium text-success-strong">
              {submitSuccess}
            </p>
          ) : null}
          {submitError ? (
            <p data-testid="detail-sync-guidance-error" className="text-xs font-medium text-danger-strong">
              {submitError}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {canShowSyncCta ? (
            <button
              type="button"
              data-testid="detail-sync-guidance-cta"
              disabled={submitting}
              onClick={() => {
                setSubmitError(null);
                setConfirmOpen(true);
              }}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-fg hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? "处理中…" : "同步索引并生效"}
            </button>
          ) : null}
          {authority.detailStatus === "recovery_pending" ? (
            <Link
              to="/publish/workbench"
              data-testid="detail-sync-guidance-recovery-link"
              className="rounded-md border border-current px-3 py-1.5 text-xs font-medium hover:opacity-80"
            >
              前往关闭恢复流程
            </Link>
          ) : null}
        </div>
      </div>

      {confirmOpen && canShowSyncCta ? (
        <div
          data-testid="detail-sync-guidance-confirm-panel"
          className="mt-3 rounded-md border border-border-default bg-bg-surface p-3 text-fg-default"
        >
          <div className="font-medium text-xs">确认全局「同步索引并生效」</div>
          <p className="mt-1 text-xs text-fg-body">
            同步索引将应用当前全部待发布变更（共 {authority.totalPendingCount} 项
            {authority.affectedSources.length > 0
              ? `，涉及来源：${authority.affectedSources.join("、")}`
              : ""}
            ）。
          </p>
          {authority.globalPendingDigest ? (
            <p className="mt-1 text-xs text-fg-muted">
              全局摘要（<span translate="no">pendingDigest</span>）：
              <code translate="no" className="ml-1 rounded bg-bg-muted px-1 py-0.5 text-[11px]">
                {authority.globalPendingDigest}
              </code>
            </p>
          ) : null}
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setConfirmOpen(false)}
              className="rounded-md border border-border-strong px-3 py-1 text-xs text-fg-body hover:bg-bg-muted disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="detail-sync-guidance-confirm-submit"
              disabled={submitting}
              onClick={() => void handleConfirmSync()}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-fg hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? "同步中…" : "确认同步索引并生效"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
