/**
 * REQ-0297 T5 — 运行时黑匣子诊断面板（/admin/audit 页内面板）。
 *
 * 功能：展示当前进程心跳摘要、上次异常退出标识与决策信息，提供
 * 一键导出故障诊断包（fetch+blob，携带并发护栏与错误提示）。
 *
 * 布局决策：以可折叠 <details> 卡片呈现，默认收起，不将主审计列表
 * 推出首屏以下；展开后置于分页区上方，管理员可在不跳页的情况下取证。
 *
 * 管理员可见性：本组件挂载于已受路由级鉴权保护的 /admin/audit 页面内，
 * 无需再做独立 role 判断。
 *
 * Authority: docs/specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md
 * Elements: E1–E9
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, ApiError } from "../../lib/apiClient";
import type { RuntimeDiagnosticsSummary } from "../../lib/types";
import { formatConfigAuditTs } from "../../lib/configAuditLabels";

// ── 合法小时窗口 ────────────────────────────────────────────────────────────
const HOUR_OPTIONS = [1, 2, 4, 8, 24] as const;
type DiagHours = (typeof HOUR_OPTIONS)[number];

// ── 工具函数 ────────────────────────────────────────────────────────────────
function formatUptime(uptimeS: number): string {
  if (uptimeS < 60) return `${Math.round(uptimeS)} 秒`;
  const minutes = Math.floor(uptimeS / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const remainMinutes = minutes % 60;
  return remainMinutes > 0 ? `${hours} 小时 ${remainMinutes} 分钟` : `${hours} 小时`;
}

function formatRssVsCgroup(rssMb: number, cgroupMb: number | null): string {
  if (!cgroupMb) return `${rssMb} MiB（cgroup 限额未知）`;
  const pct = Math.round((rssMb / cgroupMb) * 100);
  return `${rssMb} / ${cgroupMb} MiB（${pct}%）`;
}

/** Sanitize error codes into user-visible Chinese messages (never show raw code). */
function diagnosticsErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return error instanceof Error && error.message
      ? error.message
      : "加载诊断数据失败，请刷新页面重试。";
  }
  if (error.code === "DIAGNOSTIC_RANGE_EXCEEDED") {
    return "诊断窗口超过 24 小时上限，请选择更短的时间窗。";
  }
  if (error.code === "DIAGNOSTIC_EXPORT_BUSY" || error.httpStatus === 503) {
    const wait = error.retryAfterSeconds ?? 3;
    return `诊断包导出任务并发许可已用满，请 ${wait} 秒后重试。`;
  }
  if (error.httpStatus === 403) {
    return "无权访问诊断接口，请确认管理员身份。";
  }
  return error.message || "加载诊断数据失败。";
}

function isRuntimeDiagnosticsSummary(value: unknown): value is RuntimeDiagnosticsSummary {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<RuntimeDiagnosticsSummary>;
  return typeof v.processRunId === "string"
    && !!v.eventLoopStalls && typeof v.eventLoopStalls.count === "number"
    && !!v.accessLog && typeof v.accessLog.entries5xx === "number";
}

// ── 主组件 ───────────────────────────────────────────────────────────────────

export function RuntimeDiagnosticsPanel() {
  const [hours, setHours] = useState<DiagHours>(2);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const summaryQuery = useQuery({
    queryKey: ["admin", "diagnostics", "runtime-summary", hours],
    queryFn: async () => {
      const summary = await apiGet<RuntimeDiagnosticsSummary>(
        `/api/admin/diagnostics/runtime-summary?hours=${hours}`
      );
      // The panel sits on the audit page; an unexpected payload must surface as a panel error, not crash the page.
      if (!isRuntimeDiagnosticsSummary(summary)) throw new Error("诊断摘要格式无法识别，请稍后重试。");
      return summary;
    },
    // E4: 400/503 禁止自动重试
    retry: false,
    staleTime: 15_000,
  });

  const data = summaryQuery.data;

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const response = await fetch(
        `/api/admin/diagnostics/incident-bundle?hours=${hours}`,
        { credentials: "same-origin" }
      );
      if (!response.ok) {
        // Parse JSON error envelope
        const contentType = response.headers.get("content-type") ?? "";
        if (/json/i.test(contentType)) {
          const body = await response.json() as { ok: false; error?: { code?: string; message?: string; detail?: { retryAfterSeconds?: number } } };
          const code = body?.error?.code ?? "";
          const rawMsg = body?.error?.message ?? "";
          if (code === "DIAGNOSTIC_RANGE_EXCEEDED") {
            setExportError("诊断包窗口超过 24 小时上限，请选择更短的时间窗。");
          } else if (code === "DIAGNOSTIC_EXPORT_BUSY") {
            const wait =
              (body?.error?.detail as Record<string, number> | undefined)?.retryAfterSeconds ?? 3;
            setExportError(`导出任务并发许可已用满，请 ${wait} 秒后重试。`);
          } else if (response.status === 403) {
            setExportError("无权导出诊断包，请确认管理员身份。");
          } else {
            setExportError(rawMsg || `导出失败（HTTP ${response.status}）`);
          }
        } else {
          setExportError(`导出失败（HTTP ${response.status}）`);
        }
        return;
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") ?? "";
      const filenameMatch = disposition.match(/filename[*]?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
      const filename = filenameMatch?.[1]?.trim() ?? `lucy-incident-bundle-${Date.now()}.tar.gz`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "导出失败，网络错误。");
    } finally {
      setExporting(false);
    }
  }

  return (
    <details
      className="pl-card text-sm"
      data-testid="runtime-diagnostics-panel"
    >
      <summary
        className="cursor-pointer font-medium flex items-center gap-2 px-4 py-3 select-none"
        data-testid="runtime-diagnostics-summary-toggle"
      >
        <span>运行时诊断</span>
        {data?.lastUncleanExit ? (
          <span
            className="pl-status-badge pl-status-warning"
            data-testid="runtime-diagnostics-unclean-badge"
          >
            检测到异常退出
          </span>
        ) : data && data.eventLoopStalls.count > 0 ? (
          <span
            className="pl-status-badge pl-status-warning"
            data-testid="runtime-diagnostics-stall-badge"
          >
            有卡顿记录
          </span>
        ) : summaryQuery.isSuccess ? (
          <span
            className="pl-status-badge pl-status-done"
            data-testid="runtime-diagnostics-clean-badge"
          >
            无异常记录
          </span>
        ) : null}
      </summary>

      <div className="px-4 pb-4 pt-2 grid gap-4">
        {/* 窗口选择器 */}
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-fg-muted whitespace-nowrap">诊断窗口</span>
          <select
            className="pl-input w-24"
            value={hours}
            onChange={(e) => setHours(Number(e.target.value) as DiagHours)}
            aria-label="诊断窗口（小时）"
            data-testid="runtime-diagnostics-hours-select"
          >
            {HOUR_OPTIONS.map((h) => (
              <option key={h} value={h}>
                {h === 1 ? "近 1 小时" : h === 24 ? "近 24 小时" : `近 ${h} 小时`}
              </option>
            ))}
          </select>
          {/* E8: 唯一 primary 主动作 */}
          <button
            type="button"
            className="pl-btn pl-btn--primary pl-btn--sm"
            disabled={exporting}
            onClick={() => void handleExport()}
            data-testid="runtime-diagnostics-export-btn"
            aria-busy={exporting}
          >
            {exporting ? "打包中…" : "导出诊断包"}
          </button>
        </div>

        {/* E4: 导出错误展示（保留选择，不静默重试） */}
        {exportError ? (
          <div
            className="pl-notice pl-notice--error text-xs"
            role="alert"
            data-testid="runtime-diagnostics-export-error"
          >
            {exportError}
            <button
              type="button"
              className="ml-2 pl-inline-link"
              onClick={() => setExportError(null)}
              aria-label="关闭错误提示"
            >
              关闭
            </button>
          </div>
        ) : null}

        {/* 加载态 E3 */}
        {summaryQuery.isLoading ? (
          <div
            className="animate-pulse flex flex-col gap-2"
            data-testid="runtime-diagnostics-skeleton"
          >
            <div className="h-4 bg-bg-muted rounded w-2/3" />
            <div className="h-4 bg-bg-muted rounded w-1/2" />
          </div>
        ) : summaryQuery.error ? (
          /* E4: 加载错误（不自动重试，保留用户选择） */
          <div
            className="pl-notice pl-notice--error text-xs"
            role="alert"
            data-testid="runtime-diagnostics-load-error"
          >
            {diagnosticsErrorMessage(summaryQuery.error)}
          </div>
        ) : data ? (
          <div className="grid gap-3">
            {/* E1: 进程基本信息 */}
            <div
              className="pl-audit-detail-grid text-xs"
              data-testid="runtime-diagnostics-process-info"
            >
              <div>
                <span className="font-medium">进程 ID（运行批次）：</span>
                <span
                  className="ml-2 text-fg-muted font-mono notranslate"
                  translate="no"
                  data-testid="runtime-diagnostics-run-id"
                >
                  {data.processRunId}
                </span>
              </div>
              <div>
                <span className="font-medium">启动时间：</span>
                <span
                  className="ml-2 text-fg-muted"
                  data-testid="runtime-diagnostics-started-at"
                >
                  {formatConfigAuditTs(data.startedAt)}
                </span>
              </div>
              <div>
                <span className="font-medium">已运行：</span>
                <span
                  className="ml-2 text-fg-muted"
                  data-testid="runtime-diagnostics-uptime"
                >
                  {formatUptime(data.uptimeS)}
                </span>
              </div>
              {data.eventLoopStalls.count > 0 ? (
                <div>
                  <span className="font-medium">事件循环卡顿：</span>
                  <span
                    className="ml-2 text-fg-muted"
                    data-testid="runtime-diagnostics-stalls"
                  >
                    窗口内 {data.eventLoopStalls.count} 次，最长{" "}
                    {data.eventLoopStalls.maxStallMs} ms
                    {data.eventLoopStalls.latestAt
                      ? `，最近 ${formatConfigAuditTs(data.eventLoopStalls.latestAt)}`
                      : ""}
                  </span>
                </div>
              ) : null}
              {(data.accessLog.entries5xx > 0 || data.accessLog.clientAborted > 0) ? (
                <div>
                  <span className="font-medium">入口访问日志（窗口）：</span>
                  <span
                    className="ml-2 text-fg-muted"
                    data-testid="runtime-diagnostics-access-log"
                  >
                    5xx 错误 {data.accessLog.entries5xx} 条，客户端中断 {data.accessLog.clientAborted} 条
                  </span>
                </div>
              ) : null}
            </div>

            {/* E2: 无异常空态 */}
            {!data.lastUncleanExit && data.eventLoopStalls.count === 0 ? (
              <div
                className="text-xs text-fg-muted"
                data-testid="runtime-diagnostics-empty-state"
              >
                当前窗口无异常记录
              </div>
            ) : null}

            {/* E9: 上次异常退出决策信息 */}
            {data.lastUncleanExit ? (
              <div
                className="border border-warning-strong bg-warning-soft rounded p-3 grid gap-2 text-xs"
                data-testid="runtime-diagnostics-unclean-exit"
              >
                <div className="font-medium flex items-center gap-2">
                  <span>上次异常退出（进程被强制终止，未留退出遗言）</span>
                </div>
                <div className="pl-audit-detail-grid">
                  <div>
                    <span className="font-medium">检测时间：</span>
                    <span className="ml-2 text-fg-muted" data-testid="runtime-diagnostics-unclean-detected-at">
                      {formatConfigAuditTs(data.lastUncleanExit.detectedAt)}
                    </span>
                  </div>
                  <div>
                    <span className="font-medium">最后心跳时间：</span>
                    <span className="ml-2 text-fg-muted" data-testid="runtime-diagnostics-unclean-heartbeat-at">
                      {formatConfigAuditTs(data.lastUncleanExit.lastHeartbeatAt)}
                    </span>
                  </div>
                  <div>
                    <span className="font-medium">内存（RSS / cgroup 限额）：</span>
                    <span className="ml-2 text-fg-muted" data-testid="runtime-diagnostics-unclean-rss">
                      {formatRssVsCgroup(
                        data.lastUncleanExit.lastRssMb,
                        data.lastUncleanExit.cgroupMemoryLimitMb
                      )}
                    </span>
                  </div>
                  {data.lastUncleanExit.lastEventLoopMaxMs > 0 ? (
                    <div>
                      <span className="font-medium">事件循环最长卡顿：</span>
                      <span className="ml-2 text-fg-muted" data-testid="runtime-diagnostics-unclean-stall">
                        {data.lastUncleanExit.lastEventLoopMaxMs} ms
                      </span>
                    </div>
                  ) : null}
                  {data.lastUncleanExit.inFlightCount > 0 ? (
                    <div>
                      <span className="font-medium">在途请求：</span>
                      <span className="ml-2 text-fg-muted" data-testid="runtime-diagnostics-unclean-inflight">
                        共 {data.lastUncleanExit.inFlightCount} 条
                        {data.lastUncleanExit.topInFlightRoute ? (
                          <>
                            {" "}，耗时最长路由：
                            <span
                              className="font-mono notranslate"
                              translate="no"
                              data-testid="runtime-diagnostics-unclean-top-route"
                            >
                              {data.lastUncleanExit.topInFlightRoute}
                            </span>
                            {data.lastUncleanExit.topInFlightElapsedMs
                              ? ` (${data.lastUncleanExit.topInFlightElapsedMs} ms)`
                              : ""}
                          </>
                        ) : null}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* 上次正常退出信号 */}
            {data.lastProcessExit ? (
              <div
                className="text-xs text-fg-muted"
                data-testid="runtime-diagnostics-last-exit"
              >
                上次正常退出：{formatConfigAuditTs(data.lastProcessExit.ts)}
                {data.lastProcessExit.signal
                  ? <>，信号 <span className="font-mono notranslate" translate="no" data-testid="runtime-diagnostics-last-exit-signal">{data.lastProcessExit.signal}</span></>
                  : null}
                ，运行时长 {formatUptime(data.lastProcessExit.uptimeS)}，
                RSS {data.lastProcessExit.rssMb} MiB
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </details>
  );
}
