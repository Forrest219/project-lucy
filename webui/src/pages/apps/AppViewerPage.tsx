import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AsyncRegion,
  Button,
  ConfirmDialog,
  EmptyState,
  PageHeader,
  StatusPill
} from "../../components/ui";
import { CLIPBOARD_COPY_FAILED_MESSAGE, copyTextToClipboard } from "../../lib/clipboard";

type PeriodMetrics = {
  salesScaled: number;
  profitScaled: number;
  orders: number;
};

type CategoryRow = {
  category: string;
  salesScaled: number;
  profitScaled: number;
  orders: number;
};

type ApprovedSummary = {
  sourceKey: string;
  sourceLabel: string;
  region: string;
  readVersion: string;
  businessAsOf: string;
  timezone: string;
  isDemoRelease: boolean;
  currentPeriod: { start: string; end: string };
  previousPeriod: { start: string; end: string };
  current: PeriodMetrics;
  previous: PeriodMetrics;
  categories: CategoryRow[];
  zeroRowDaysCurrent: number;
  zeroRowDaysPrevious: number;
};

type ReportMeta = {
  reportId: string;
  slug: string;
  version: number;
  status: string;
  title: string;
  sourceKey: string;
  readVersion: string;
  businessAsOf: string;
  contentDigest: string;
  confirmedAt: string | null;
  stoppedAt: string | null;
};

type ViewerLease = {
  checkedAt: string;
  earliestExpiry: string;
  leaseDurationMs: number;
  refreshAfterMs: number;
  instanceId: string;
  instanceGeneration: number;
  reportId: string;
  reportVersion: number;
  sessionGeneration: number;
  bindingGeneration: number;
  revocationEpoch: number;
  contentDigest: string;
};

function formatScaled2(scaled: number): string {
  const neg = scaled < 0;
  const abs = Math.abs(scaled);
  const cents = Math.floor((abs + 50) / 100);
  const whole = Math.floor(cents / 100).toLocaleString("en-US");
  const frac = String(cents % 100).padStart(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

async function sha256Browser(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * REQ-0393 (A1, ADJ-036 D2): Trusted Outer Shell for pure-static personal HTML snapshot reports.
 * - Renders verified HTML inside an opaque-origin `sandbox=""` `srcdoc` iframe with
 *   `pointer-events: none`, `tabIndex: -1`, `aria-hidden="true"`.
 * - Outer keyboard-focusable container handles scrolling; outer trusted controls provide
 *   one-click "复制核准汇总" and `sr-only` structured summary for screen readers.
 * - Synchronous hide-and-unmount on blur / visibilitychange / pagehide / offline + belt-and-suspenders
 *   `document.hasFocus()` watcher; never shows stale numbers before fresh lease verification.
 */
export function AppViewerPage() {
  const { slug = "" } = useParams();
  const navigate = useNavigate();

  const [state, setState] = useState<"loading" | "unauth" | "denied" | "ready">("loading");
  const [statusMessage, setStatusMessage] = useState("正在核验当前权限与快照完整性…");
  const [report, setReport] = useState<ReportMeta | null>(null);
  const [summary, setSummary] = useState<ApprovedSummary | null>(null);
  const [approvedSummaryText, setApprovedSummaryText] = useState("");
  const [verifiedHtml, setVerifiedHtml] = useState<string | null>(null);
  const [contentDigest, setContentDigest] = useState<string | null>(null);
  const [iframeVisible, setIframeVisible] = useState(false);
  const [shieldReason, setShieldReason] = useState<string | null>(null);
  const [offlineSecondsLeft, setOfflineSecondsLeft] = useState<number | null>(null);

  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dangerAction, setDangerAction] = useState<"stop" | "delete" | null>(null);

  const mountSeqRef = useRef(0);
  const awayRef = useRef(false);
  const lastVerifiedMonotonicRef = useRef<number>(0);
  const knownExpiryMsRef = useRef<number>(0);
  const leaseRef = useRef<ViewerLease | null>(null);
  const mountTimerRef = useRef<number | null>(null);

  const destroyIframe = useCallback((reason: string, markDenied = false) => {
    mountSeqRef.current += 1;
    if (mountTimerRef.current !== null) {
      window.clearTimeout(mountTimerRef.current);
      mountTimerRef.current = null;
    }
    setIframeVisible(false);
    setVerifiedHtml(null);
    setShieldReason(reason);
    if (markDenied) {
      setState("denied");
      setStatusMessage("当前不可查看");
    }
  }, []);

  const loadAndVerifyBundle = useCallback(async () => {
    if (!slug) {
      setState("denied");
      return;
    }
    const seq = ++mountSeqRef.current;
    setIframeVisible(false);
    setVerifiedHtml(null);
    setShieldReason("正在核验当前权限，暂不显示正文");
    setActionError(null);

    if (mountTimerRef.current !== null) {
      window.clearTimeout(mountTimerRef.current);
    }
    // 10-second readiness deadline watchdog (SC-12)
    mountTimerRef.current = window.setTimeout(() => {
      if (mountSeqRef.current === seq) {
        destroyIframe("报告装配超时（超过 10 秒未就绪），已安全卸载；外层操作仍可用。");
      }
    }, 9800);

    try {
      const reqStartMonotonic = performance.now();
      const res = await fetch(`/api/viewer/apps/${encodeURIComponent(slug)}/bundle`, {
        credentials: "include",
        cache: "no-store"
      });
      if (mountSeqRef.current !== seq) return;

      if (res.status === 401) {
        if (mountTimerRef.current !== null) window.clearTimeout(mountTimerRef.current);
        setState("unauth");
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || typeof data.html !== "string") {
        destroyIframe("当前不可查看", true);
        return;
      }

      // Verify SHA-256 content digest before mounting into sandboxed iframe
      const computed = await sha256Browser(data.html);
      if (mountSeqRef.current !== seq) return;
      if (computed !== data.contentDigest) {
        destroyIframe("快照摘要校验失败，已阻断展示", true);
        return;
      }

      if (document.hidden || !document.hasFocus()) {
        destroyIframe("页面已离开前台，恢复后将重新核验");
        awayRef.current = true;
        return;
      }

      if (mountTimerRef.current !== null) {
        window.clearTimeout(mountTimerRef.current);
        mountTimerRef.current = null;
      }

      const lease = data.lease as ViewerLease;
      leaseRef.current = lease;
      lastVerifiedMonotonicRef.current = reqStartMonotonic;
      knownExpiryMsRef.current = Math.min(
        reqStartMonotonic + (lease.leaseDurationMs || 60000),
        reqStartMonotonic + Math.max(0, Date.parse(lease.earliestExpiry) - Date.now())
      );

      setReport(data.report);
      setSummary(data.summary);
      setApprovedSummaryText(data.approvedSummaryText || "");
      setContentDigest(data.contentDigest);
      setVerifiedHtml(data.html);
      setOfflineSecondsLeft(null);
      setShieldReason(null);
      setState("ready");
      setStatusMessage(
        data.report.status === "pending"
          ? "待本人确认托管（确认前不对外生效）"
          : "固定快照 · 仅本人"
      );
    } catch {
      if (mountSeqRef.current === seq) {
        destroyIframe("无法连接授权服务，已暂停展示；恢复网络后可重试。");
      }
    }
  }, [destroyIframe, slug]);

  useEffect(() => {
    void loadAndVerifyBundle();
    return () => {
      if (mountTimerRef.current !== null) window.clearTimeout(mountTimerRef.current);
    };
  }, [loadAndVerifyBundle]);

  // Synchronous leave/return protection + belt-and-suspenders hasFocus watcher (ADJ-036 D2)
  useEffect(() => {
    function handleLeave(reason: string) {
      if (!awayRef.current) {
        awayRef.current = true;
        destroyIframe(reason);
      }
    }

    function handleReturn() {
      if (awayRef.current && !document.hidden && document.hasFocus()) {
        awayRef.current = false;
        void loadAndVerifyBundle();
      }
    }

    const onBlur = () => handleLeave("页面已切离前台，已隐藏正文；返回后将先重验权限。");
    const onFocus = () => handleReturn();
    const onVisibility = () => {
      if (document.hidden) handleLeave("标签页已隐藏，已卸载正文；返回后将先重验权限。");
      else handleReturn();
    };
    const onPageHide = () => handleLeave("页面已离开，已清除正文。");
    const onOffline = () => {
      setIframeVisible(false);
      setShieldReason("网络已断开，无法确认当前权限，已遮挡正文。");
    };
    const onOnline = () => {
      if (!document.hidden && document.hasFocus()) {
        void loadAndVerifyBundle();
      }
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);

    // Belt-and-suspenders focus watcher & 60s offline destroy countdown
    const watcher = window.setInterval(() => {
      if (!awayRef.current && (!document.hasFocus() || document.hidden)) {
        handleLeave("检测到窗口失焦，已隐藏并卸载正文。");
        return;
      }
      if (lastVerifiedMonotonicRef.current > 0) {
        const elapsed = performance.now() - lastVerifiedMonotonicRef.current;
        const remainingMs = Math.max(0, 60000 - elapsed);
        if (!navigator.onLine || shieldReason) {
          setOfflineSecondsLeft(Math.ceil(remainingMs / 1000));
        }
        if (remainingMs <= 0 && verifiedHtml) {
          destroyIframe("距上次成功核权已超过 60 秒，已强制销毁正文；请恢复网络后重新核验。");
        }
      }
    }, 250);

    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.clearInterval(watcher);
    };
  }, [destroyIframe, loadAndVerifyBundle, shieldReason, verifiedHtml]);

  // Periodic 20s lease re-verification with 5s timeout (<=30s online revocation stop-display, SC-13)
  useEffect(() => {
    if (state !== "ready" || !contentDigest || !slug) return;
    const interval = window.setInterval(async () => {
      if (awayRef.current || document.hidden || !document.hasFocus()) return;
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 5000);
      const reqMonotonic = performance.now();
      try {
        const res = await fetch(`/api/viewer/apps/${encodeURIComponent(slug)}/lease`, {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contentDigest })
        });
        window.clearTimeout(timeoutId);
        const data = await res.json().catch(() => null);
        if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 409) {
          destroyIframe("授权已失效或已撤回，已立即停止展示。", true);
          return;
        }
        if (!res.ok || !data?.ok || !data.lease) {
          setIframeVisible(false);
          setShieldReason("核权响应异常，已暂遮挡正文，正在等待下次复核。");
          return;
        }
        const nextLease = data.lease as ViewerLease;
        const prevLease = leaseRef.current;
        if (
          prevLease &&
          (nextLease.instanceId !== prevLease.instanceId ||
            nextLease.contentDigest !== prevLease.contentDigest)
        ) {
          destroyIframe("实例或快照摘要已变化，已停止展示。", true);
          return;
        }
        leaseRef.current = nextLease;
        lastVerifiedMonotonicRef.current = reqMonotonic;
        setOfflineSecondsLeft(null);
      } catch {
        window.clearTimeout(timeoutId);
        setIframeVisible(false);
        setShieldReason("核权超时或网络不可达，已遮挡正文（距上次核权 60 秒内无法恢复将自动销毁）。");
      }
    }, 20000);
    return () => window.clearInterval(interval);
  }, [contentDigest, destroyIframe, slug, state]);

  async function handleCopyApprovedSummary() {
    if (!approvedSummaryText) return;
    const res = await copyTextToClipboard(approvedSummaryText);
    if (res.ok) {
      setCopyFeedback("已复制核准汇总");
      window.setTimeout(() => setCopyFeedback(null), 3000);
    } else {
      setCopyFeedback(CLIPBOARD_COPY_FAILED_MESSAGE);
    }
  }

  async function runAuthorAction(action: "confirm" | "stop" | "delete") {
    if (!report) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/viewer/apps/${encodeURIComponent(slug)}/actions`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          expectedVersion: report.version,
          operationId: `${action}-${report.reportId}-${Date.now()}`
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setActionError(data?.error?.message || "操作失败，请刷新重试");
        return;
      }
      setDangerAction(null);
      if (action === "delete" || action === "stop") {
        destroyIframe(action === "delete" ? "已删除个人报告" : "已停止托管，旧书签不再可读");
        navigate("/apps", { replace: true });
        return;
      }
      await loadAndVerifyBundle();
    } catch {
      setActionError("提交操作失败，请稍后重试");
    } finally {
      setActionBusy(false);
    }
  }

  if (state === "unauth") {
    return (
      <main className="mx-auto max-w-4xl px-6 py-10">
        <section className="pl-page">
          <PageHeader title="个人报告" description="请先登录个人作者账号以核验本人访问权限。" />
          <EmptyState
            kind="no-data"
            title="需要作者本人登录"
            description="此书签仅对原作者本人开放，无需管理员权限或启动 Agent。"
            action={
              <Link to={`/apps?next=${encodeURIComponent(`/apps/${slug}`)}`} className="pl-btn pl-btn--primary no-underline">
                前往作者登录
              </Link>
            }
          />
        </section>
      </main>
    );
  }

  if (state === "denied") {
    return (
      <main className="mx-auto max-w-4xl px-6 py-10">
        <section className="pl-page">
          <PageHeader title="个人报告" description="独立核权与只读复访入口。" />
          <EmptyState
            kind="no-data"
            title="当前不可查看"
            description="该报告不存在、已停止托管、或当前账号无权查看。"
            action={
              <Link to="/apps" className="pl-btn pl-btn--secondary no-underline">
                返回个人报告列表
              </Link>
            }
          />
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-6 py-6">
      <section className="pl-page pl-page-stack">
        <PageHeader
          title={report?.title || "个人报告"}
          description={statusMessage}
          backAction={
            <Link to="/apps" className="pl-page-header-back no-underline">
              返回个人报告
            </Link>
          }
          badges={
            report && summary ? (
              <>
                <StatusPill tone={report.status === "active" ? "success" : "warning"}>
                  {report.status === "active" ? "已生效 · 固定快照" : "待确认"}
                </StatusPill>
                <StatusPill tone="neutral">
                  业务截至日：<span className="notranslate" translate="no">{summary.businessAsOf}</span>
                </StatusPill>
                <StatusPill tone="neutral">
                  <span className="notranslate" translate="no">
                    {summary.sourceKey} ({summary.readVersion})
                  </span>
                </StatusPill>
              </>
            ) : null
          }
          actions={
            report ? (
              <>
                {report.status === "pending" ? (
                  <Button
                    variant="primary"
                    onClick={() => runAuthorAction("confirm")}
                    disabled={actionBusy}
                    data-testid="confirm-hosting-btn"
                  >
                    确认托管
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  onClick={handleCopyApprovedSummary}
                  disabled={!approvedSummaryText}
                  data-testid="copy-approved-summary-btn"
                >
                  复制核准汇总
                </Button>
                <Button
                  variant="danger"
                  onClick={() => setDangerAction(report.status === "active" ? "stop" : "delete")}
                  disabled={actionBusy}
                  data-testid="stop-or-delete-btn"
                >
                  {report.status === "active" ? "停止托管" : "删除"}
                </Button>
              </>
            ) : null
          }
        />

        {copyFeedback ? (
          <p className="text-sm" role="status" aria-live="polite" data-testid="copy-feedback">
            {copyFeedback}
          </p>
        ) : null}
        {actionError ? (
          <p className="text-sm" role="alert">
            {actionError}
          </p>
        ) : null}

        {/* Outer screen-reader accessible structured summary from server-verified JSON (ADJ-036 D2) */}
        {summary && iframeVisible ? (
          <section className="sr-only" aria-label="核准报告结构化摘要" data-testid="sr-approved-summary">
            <h2>{report?.title || "销售概览"}</h2>
            <p>
              来源 {summary.sourceLabel}，业务截至日 {summary.businessAsOf}（{summary.timezone}）。
              本期 {summary.currentPeriod.start} 至 {summary.currentPeriod.end}：销售额 {formatScaled2(summary.current.salesScaled)}，
              利润 {formatScaled2(summary.current.profitScaled)}，订单量 {summary.current.orders}。
              上期 {summary.previousPeriod.start} 至 {summary.previousPeriod.end}：销售额 {formatScaled2(summary.previous.salesScaled)}，
              利润 {formatScaled2(summary.previous.profitScaled)}，订单量 {summary.previous.orders}。
            </p>
          </section>
        ) : null}

        <AsyncRegion
          status={state === "loading" ? "pending" : "success"}
          label="个人静态报告正文"
          minHeight={480}
        >
          {shieldReason ? (
            <div className="pl-card" role="status" data-testid="viewer-shield">
              <p className="text-sm font-medium">{shieldReason}</p>
              {offlineSecondsLeft !== null ? (
                <p className="mt-1 text-sm text-fg-muted">距强制销毁剩余约 {offlineSecondsLeft} 秒</p>
              ) : null}
              <div className="mt-3">
                <Button variant="secondary" size="sm" onClick={() => void loadAndVerifyBundle()}>
                  重新核验
                </Button>
              </div>
            </div>
          ) : verifiedHtml ? (
            <div
              className="pl-card overflow-y-auto p-0"
              style={{ maxHeight: "760px" }}
              tabIndex={0}
              aria-label="固定静态报告展示容器"
              data-testid="sandbox-scroll-container"
            >
              <iframe
                title="个人静态报告隔离展示区"
                sandbox=""
                srcDoc={verifiedHtml}
                tabIndex={-1}
                aria-hidden="true"
                data-testid="sandbox-report-iframe"
                onLoad={() => setIframeVisible(true)}
                style={{
                  width: "100%",
                  height: "680px",
                  border: "none",
                  display: "block",
                  pointerEvents: "none",
                  visibility: iframeVisible ? "visible" : "hidden"
                }}
              />
            </div>
          ) : null}
        </AsyncRegion>

        <ConfirmDialog
          open={dangerAction !== null}
          tone="danger"
          title={dangerAction === "stop" ? "确认停止托管" : "确认删除个人报告"}
          description={
            dangerAction === "stop"
              ? "停止后旧书签将立即不可查看且不可恢复；已截图或复制的内容无法追回。"
              : "删除后快照文件与访问权限将立即清除且不可恢复。"
          }
          impactItems={[
            `受影响报告：${report?.title ?? slug}`,
            "原书签链接将立即失效，不可复活",
            "普通问数与本地 HTML 文件不受影响"
          ]}
          confirmLabel={dangerAction === "stop" ? "确认停止托管" : "确认删除"}
          onConfirm={() => {
            if (dangerAction) void runAuthorAction(dangerAction);
          }}
          onOpenChange={(open) => {
            if (!open) setDangerAction(null);
          }}
        />
      </section>
    </main>
  );
}
