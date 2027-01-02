import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPut } from "../../lib/apiClient";
import type { EvalDomainInfo, EvalDriftDistribution, EvalTrendPoint, MonitorConfig } from "../../lib/types";
import { PageHeader } from "../../components/PageHeader";
import { MetricCard, type MetricCardTone } from "../../components/MetricCard";
import { EVAL_MONITOR_EMPTY_ACTIONS } from "../../lib/opsDashboard";
import { AsyncRegion, asyncStatus, EmptyState } from "../../components/ui";

type DomainsResponse = { domains: EvalDomainInfo[] };
type TrendResponse = { points: EvalTrendPoint[]; thresholds: { yellow: number; red: number } };
type TopFailuresResponse = { items: Array<{ caseId: string; failCount: number; lastFailAt: string }> };
type ConfigResponse = { config: MonitorConfig };
type FieldResponse = { bound: boolean; message?: string; rows: Array<{ family: string; calls: number; errorRate: number; denyRate: number }> };

// SVG line chart (native, no external library)
function TrendChart({ points, thresholds }: { points: EvalTrendPoint[]; thresholds: { yellow: number; red: number } }) {
  const W = 700;
  const H = 200;
  const PAD = { top: 20, right: 20, bottom: 40, left: 50 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  if (points.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-md border border-border-default text-sm text-fg-muted">
        暂无数据
      </div>
    );
  }

  const minDate = points[0].date;
  const maxDate = points[points.length - 1].date;
  const totalDays = Math.max(
    1,
    (new Date(maxDate).getTime() - new Date(minDate).getTime()) / 86400_000
  );

  function xPos(date: string): number {
    const days = (new Date(date).getTime() - new Date(minDate).getTime()) / 86400_000;
    return PAD.left + (days / totalDays) * innerW;
  }

  function yPos(rate: number): number {
    return PAD.top + (1 - rate) * innerH;
  }

  const pathD = points
    .filter((p) => typeof p.passRate === "number")
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xPos(p.date).toFixed(1)} ${yPos(p.passRate ?? 0).toFixed(1)}`)
    .join(" ");

  const yellowY = yPos(thresholds.yellow).toFixed(1);
  const redY = yPos(thresholds.red).toFixed(1);
  const yellowPct = Math.round(thresholds.yellow * 100);
  const redPct = Math.round(thresholds.red * 100);

  // Y axis ticks
  const yTicks = [0, 0.2, 0.4, 0.6, 0.8, 1.0];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ maxHeight: "220px" }} data-testid="monitor-trend-chart">
      {/* Grid lines */}
      {yTicks.map((t) => (
        <g key={t}>
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={yPos(t)}
            y2={yPos(t)}
            stroke="var(--color-border-default)"
            strokeDasharray="4 4"
            strokeWidth={0.5}
          />
          <text
            x={PAD.left - 6}
            y={yPos(t) + 4}
            fontSize={10}
            textAnchor="end"
            fill="var(--color-fg-muted)"
          >
            {Math.round(t * 100)}%
          </text>
        </g>
      ))}

      {/* Threshold lines (yellow + red) with text labels so colour is
          not the only carrier. M36 spec calls for explicit text labels
          next to the dashed lines. */}
      <line
        x1={PAD.left} x2={W - PAD.right}
        y1={yellowY} y2={yellowY}
        stroke="var(--color-warning)" strokeWidth={1.5} strokeDasharray="6 3"
        data-testid="monitor-threshold-yellow-line"
      />
      <text
        x={W - PAD.right + 3}
        y={Number(yellowY) + 4}
        fontSize={9}
        fill="var(--color-warning)"
        data-testid="monitor-threshold-yellow-label"
      >黄线 {yellowPct}%</text>
      <line
        x1={PAD.left} x2={W - PAD.right}
        y1={redY} y2={redY}
        stroke="var(--color-danger)" strokeWidth={1.5} strokeDasharray="6 3"
        data-testid="monitor-threshold-red-line"
      />
      <text
        x={W - PAD.right + 3}
        y={Number(redY) + 4}
        fontSize={9}
        fill="var(--color-danger)"
        data-testid="monitor-threshold-red-label"
      >红线 {redPct}%</text>

      {/* Pass rate line */}
      <path d={pathD} fill="none" stroke="var(--color-accent)" strokeWidth={2} />

      {/* Data points. Points below the red threshold are highlighted in
          danger colour and exposed as the drill-down target. */}
      {points.map((p) => {
        if (typeof p.passRate !== "number") return null;
        const rate = p.passRate;
        const belowRed = rate < thresholds.red;
        return (
          <circle
            key={p.date}
            cx={xPos(p.date)}
            cy={yPos(rate)}
            r={belowRed ? 4 : 3}
            fill={belowRed ? "var(--color-danger)" : "var(--color-accent)"}
            data-testid={belowRed ? `monitor-below-red-${p.date}` : `monitor-point-${p.date}`}
          >
            <title>{p.date}: {Math.round(rate * 100)}% ({p.totalRuns} 个运行)</title>
          </circle>
        );
      })}

      {/* X axis labels */}
      {points
        .filter((_, i) => i === 0 || i === points.length - 1 || i % Math.ceil(points.length / 5) === 0)
        .map((p) => (
          <text
            key={p.date}
            x={xPos(p.date)}
            y={H - PAD.bottom + 15}
            fontSize={9}
            textAnchor="middle"
            fill="var(--color-fg-muted)"
          >
            {p.date.slice(5)}
          </text>
        ))}
    </svg>
  );
}

function pct(value: number | undefined) {
  return typeof value === "number" ? `${Math.round(value * 100)}%` : "-";
}

function clampNumber(rawValue: string, min: number, max: number): number | null {
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.min(max, Math.max(min, parsed));
}

/**
 * Map an empty-state CTA to a destination href. Centralised here so the
 * Monitor empty state stays in sync with the dashboard view model.
 */
function emptyActionHref(action: string, domain: string): string {
  switch (action) {
    case "触发首次运行":
      return `/eval/runs${domain ? `?domain=${encodeURIComponent(domain)}` : ""}`;
    case "导入评测用例":
      return `/eval/cases${domain ? `/${encodeURIComponent(domain)}` : ""}`;
    case "配置阈值":
      return "#monitor-threshold-config";
    default:
      return "/eval/monitor";
  }
}

/**
 * Build a deep-link to the run list filtered to a specific date. M36 polish:
 * the link is documented as "查看相关运行" (not "查看失败 Case") because
 * the RunList page does not yet consume the `?date=` filter. The
 * `?domain=` half is honoured and lands the user on the right list; once
 * RunList honours `?date=` we can re-label the CTA back to "查看失败 Case".
 * M39 polish: "运行" replaces the English "Run" word in user-facing copy
 * per spec §11.
 */
function belowRedDeepLinkHref(
  points: EvalTrendPoint[],
  red: number,
  domain: string
): string {
  const first = [...points].reverse().find((point) => typeof point.passRate === "number" && point.passRate < red) ?? points[0];
  const params = new URLSearchParams();
  if (domain) params.set("domain", domain);
  if (first) params.set("date", first.date);
  return `/eval/runs${params.toString() ? `?${params.toString()}` : ""}`;
}

export function Monitor() {
  const qc = useQueryClient();
  const [domain, setDomain] = useState("");
  const [days, setDays] = useState(30);

  const domainsQuery = useQuery({
    queryKey: ["eval", "domains"],
    queryFn: () => apiGet<DomainsResponse>("/api/eval/domains")
  });
  const domains = domainsQuery.data?.domains ?? [];

  const activeDomain = domains.find((item) => item.domain === domain)?.domain ?? domains[0]?.domain ?? "";

  const trendQuery = useQuery({
    queryKey: ["eval", "monitor", "trend", activeDomain, days],
    queryFn: () => apiGet<TrendResponse>(`/api/eval/monitor/trend?domain=${activeDomain}&days=${days}`),
    enabled: Boolean(activeDomain)
  });

  const topFailQuery = useQuery({
    queryKey: ["eval", "monitor", "top-failures", activeDomain, days],
    queryFn: () => apiGet<TopFailuresResponse>(`/api/eval/monitor/top-failures?domain=${activeDomain}&days=${days}`),
    enabled: Boolean(activeDomain)
  });

  const driftQuery = useQuery({
    queryKey: ["eval", "monitor", "drift-distribution", activeDomain, days],
    queryFn: () => apiGet<EvalDriftDistribution>(`/api/eval/monitor/drift-distribution?domain=${activeDomain}&days=${days}`),
    enabled: Boolean(activeDomain)
  });

  const { data: fieldData } = useQuery({
    queryKey: ["eval", "monitor", "field", activeDomain, days],
    queryFn: () => apiGet<FieldResponse>(`/api/eval/monitor/field?domain=${encodeURIComponent(activeDomain)}&days=${days}`),
    enabled: Boolean(activeDomain)
  });

  const { data: configData } = useQuery({
    queryKey: ["eval", "monitor", "config"],
    queryFn: () => apiGet<ConfigResponse>("/api/eval/monitor/config")
  });

  const [configEdit, setConfigEdit] = useState<MonitorConfig | null>(null);
  const currentConfig = configEdit ?? configData?.config ?? { domains: {} };
  const invalidThresholdConfig = Object.values(currentConfig.domains).some((item) => item.passRateYellow <= item.passRateRed);

  const saveConfigMutation = useMutation({
    mutationFn: () => apiPut<unknown>("/api/eval/monitor/config", { config: currentConfig }),
    onSuccess: () => {
      toast.success("阈值配置已保存");
      setConfigEdit(null);
      void qc.invalidateQueries({ queryKey: ["eval", "monitor", "config"] });
      void qc.invalidateQueries({ queryKey: ["eval", "monitor"] });
    },
    onError: (err) => toast.error(`保存失败：${(err as Error).message}`)
  });

  const driftData = driftQuery.data;
  const topFailData = topFailQuery.data;
  const trendData = trendQuery.data;
  const points = useMemo(() => [...(trendData?.points ?? [])].sort((a, b) => a.date.localeCompare(b.date)), [trendData?.points]);
  const activeDomainConfig = activeDomain ? currentConfig.domains[activeDomain] : undefined;
  const thresholds = activeDomainConfig
    ? { yellow: activeDomainConfig.passRateYellow, red: activeDomainConfig.passRateRed }
    : trendData?.thresholds ?? { yellow: 0.9, red: 0.8 };
  const topFails = topFailData?.items ?? [];
  const driftItems = driftData?.items ?? [];
  const driftTotal = driftItems.reduce((sum, item) => sum + item.count, 0);

  // Alert banner: check last point vs threshold
  const lastPoint = points[points.length - 1];
  const lastRate = typeof lastPoint?.passRate === "number" ? lastPoint.passRate : undefined;
  const showAlert = lastRate !== undefined && lastRate < thresholds.red;
  const showWarning = lastRate !== undefined && !showAlert && lastRate < thresholds.yellow;
  const statusTone: MetricCardTone | undefined = showAlert
    ? "danger"
    : showWarning
      ? "warning"
      : undefined;
  const statusText = showAlert ? "红线" : showWarning ? "黄线" : lastPoint ? "正常" : "无数据";
  const failTone: MetricCardTone | undefined = topFails.length > 0 ? "warning" : undefined;

  const controls = (
    <>
      <PageHeader
        title="趋势监控"
        description="监控评测通过率、失败集中度与质量漂移趋势。"
        actions={
          <button
            className="pl-btn pl-btn--secondary"
            onClick={() => {
              void domainsQuery.refetch();
              void qc.invalidateQueries({ queryKey: ["eval", "monitor"] });
            }}
            type="button"
          >
            刷新
          </button>
        }
      />

      <div className="flex flex-wrap items-center gap-3" role="group" aria-label="趋势筛选">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-fg-muted">评测域</span>
          <select className="pl-input" value={activeDomain} onChange={(e) => setDomain(e.target.value)} aria-label="评测域">
            {domains.map((d) => (
              <option key={d.domain} value={d.domain} className="notranslate" translate="no">
                {d.domain}
              </option>
            ))}
          </select>
        </label>
        <div className="pl-segmented-control" role="tablist" aria-label="时间窗口">
          {[7, 30, 90].map((value) => (
            <button
              aria-selected={days === value}
              className={days === value ? "pl-segmented-control-item pl-segmented-control-item--active" : "pl-segmented-control-item"}
              key={value}
              onClick={() => setDays(value)}
              role="tab"
              type="button"
            >
              {value}d
            </button>
          ))}
        </div>
      </div>
    </>
  );

  if (!domainsQuery.isSuccess || !activeDomain) {
    return (
      <div className="pl-page-stack">
        {controls}
        <AsyncRegion status={domainsQuery.status} label="评测域" error={domainsQuery.error}
          onRetry={() => void domainsQuery.refetch()} minHeight={160}>
          <EmptyState
            kind="no-data"
            data-testid="monitor-no-domain"
            title="暂无评测域"
            description="原因：当前还没有可统计的评测域，无法读取通过率趋势与告警阈值。下一步：请维护人员配置评测用例文件后重新检查。"
            action={
              <button type="button" className="pl-btn pl-btn--secondary text-sm" disabled={domainsQuery.isFetching}
                onClick={() => void domainsQuery.refetch()}>重新检查评测域</button>
            }
          />
        </AsyncRegion>
      </div>
    );
  }

  return (
    <div className="pl-page-stack">
      {controls}
      <div className="pl-metric-grid">
        <MetricCard
          label="最新通过率"
          value={pct(lastRate)}
          help="新口径通过率 = 答对了 /（答对了 + 答错了）。没答出来不进分母，也不点亮黄线或红线。旧结果仍按 PASS / total。"
          subValue={[
            lastPoint?.date ?? "暂无趋势数据",
            lastPoint?.formulaLabel,
            lastPoint ? `没答出来 ${lastPoint.notAnsweredCount ?? 0}` : ""
          ].filter(Boolean).join(" · ")}
          tone={statusTone}
          helpId="latest-pass-rate"
        />
        <MetricCard
          label="最近运行"
          value={lastPoint?.totalRuns ?? "—"}
          help="最后一个统计点所覆盖的运行次数。"
          subValue={`近 ${days} 天最后统计点`}
          helpId="latest-runs"
        />
        <MetricCard
          label="Top 失败用例数"
          value={topFailData ? topFails.length : "—"}
          help="时间窗内 status='succeeded' 运行中失败次数靠前的用例数量（最多返回服务端配置上限条）；详见下方 Top 失败用例数列表。"
          subValue={!topFailData ? "尚未取得失败统计" : topFails.length > 0 ? "见下方 Top 失败用例数" : "暂无失败集中项"}
          tone={failTone}
          helpId="top-failures"
        />
        <MetricCard
          label="红线状态"
          value={statusText}
          help="用最新通过率对照黄线 / 红线阈值，判断是否跌破质量红线。"
          subValue={`红线 ${pct(thresholds.red)} / 黄线 ${pct(thresholds.yellow)}`}
          tone={statusTone}
          helpId="redline-status"
        />
      </div>

      <div className="pl-monitor-grid">
        <section className="pl-panel pl-monitor-trend" data-testid="monitor-trend-panel">
          <div className="flex items-center justify-between gap-2">
            <p className="pl-panel-title mb-0">通过率趋势（近 {days} 天）</p>
            <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
              <span data-testid="monitor-threshold-summary">
                黄线 {Math.round(thresholds.yellow * 100)}% · 红线 {Math.round(thresholds.red * 100)}%
              </span>
              {points.some((point) => typeof point.passRate === "number" && point.passRate < thresholds.red) ? (
                <span
                  className="pl-status-badge pl-status-validation_failed"
                  data-testid="monitor-below-red-summary"
                >
                  {points.filter((point) => typeof point.passRate === "number" && point.passRate < thresholds.red).length} 个点跌破红线
                </span>
              ) : null}
            </div>
          </div>
          <AsyncRegion
            status={asyncStatus(trendQuery)}
            label="趋势"
            error={trendQuery.error}
            onRetry={() => void trendQuery.refetch()}
            minHeight={200}
            className="mt-2"
          >
            {points.length === 0 ? (
              <div
                className="mt-3 grid gap-3 rounded-md border border-dashed border-border-default bg-bg-subtle p-4"
                data-testid="monitor-trend-empty"
              >
                <div className="grid gap-1">
                  <strong>暂无趋势数据</strong>
                  <p className="text-xs text-fg-muted">
                    原因：评测域 <span className="notranslate" translate="no">{activeDomain}</span> 在近 {days} 天内还没有符合趋势统计条件的运行，因此无法计算通过率趋势。下一步：你可以选择下面任一动作建立质量基线。
                  </p>
                </div>
                <div className="flex flex-wrap gap-2" data-testid="monitor-trend-empty-actions">
                  {EVAL_MONITOR_EMPTY_ACTIONS.map((action) => (
                    <a
                      key={action}
                      href={emptyActionHref(action, activeDomain)}
                      className="pl-btn pl-btn--secondary text-sm notranslate"
                      translate="no"
                      data-testid={`monitor-empty-action-${action}`}
                    >
                      {action}
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <TrendChart points={points} thresholds={thresholds} />
                {points.some((point) => typeof point.passRate === "number" && point.passRate < thresholds.red) ? (
                  <div
                    className="mt-3 rounded-md border border-danger-strong bg-danger-soft p-3 text-sm text-danger-strong"
                    data-testid="monitor-below-red-callout"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {points.filter((point) => typeof point.passRate === "number" && point.passRate < thresholds.red).length} 个点跌破红线，请查看相关运行。
                      </span>
                      <Link
                        to={belowRedDeepLinkHref(points, thresholds.red, activeDomain)}
                        className="pl-btn pl-btn--secondary text-sm notranslate"
                        translate="no"
                        data-testid="monitor-below-red-drilldown"
                      >
                        查看相关运行 →
                      </Link>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </AsyncRegion>
        </section>

        <section className="pl-panel">
          <p className="pl-panel-title">Drift 分布</p>
          <AsyncRegion status={asyncStatus(driftQuery)} label="Drift 分布" error={driftQuery.error}
            onRetry={() => void driftQuery.refetch()} minHeight={100}>
            {driftItems.length === 0 ? (
              <EmptyState
                kind="no-data"
                title="暂无 drift 数据"
                description={`原因：评测域 ${activeDomain} 在近 ${days} 天内没有符合条件的 Drift 统计。下一步：完成一次评测运行后回到本页查看分布，或切换上方时间窗口确认范围。`}
              />
            ) : (
              <div className="grid gap-2">
                {driftItems.map((item) => {
                  const percent = driftTotal > 0 ? (item.count / driftTotal) * 100 : 0;
                  return (
                    <div key={item.drift} className="pl-distribution-row">
                      <span>{item.drift}</span>
                      <div><i style={{ width: `${percent}%` }} /></div>
                      <strong>{item.count}</strong>
                    </div>
                  );
                })}
              </div>
            )}
          </AsyncRegion>
        </section>

        <section className="pl-panel">
          <p className="pl-panel-title">Top 失败用例数</p>
          <AsyncRegion status={asyncStatus(topFailQuery)} label="失败用例" error={topFailQuery.error}
            onRetry={() => void topFailQuery.refetch()} minHeight={100}>
            {topFails.length === 0 ? (
              <EmptyState
                kind="no-data"
                title="暂无失败用例集中项"
                description={`原因：评测域 ${activeDomain} 在近 ${days} 天内还没有已完成的失败用例记录。下一步：可切换上方时间窗口，或前往运行历史查看单次运行明细。`}
              />
            ) : (
            <section className="pl-data-grid-frame" data-testid="monitor-top-failures-grid-frame">
              <div className="pl-data-grid-scroll" data-testid="monitor-top-failures-grid-scroll">
              <table className="pl-data-grid pl-data-table w-full" data-testid="monitor-top-failures-table">
              <thead>
                <tr>
                  <th>Case ID</th>
                  <th>失败次数</th>
                  <th>最近失败</th>
                </tr>
              </thead>
              <tbody>
                {topFails.map((item) => (
                  <tr key={item.caseId}>
                    <td className="font-mono text-xs">{item.caseId}</td>
                    <td className="font-medium text-danger">{item.failCount}</td>
                    <td className="text-xs text-fg-muted">
                      {new Date(item.lastFailAt).toLocaleString("zh-CN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
              </div>
            </section>
            )}
          </AsyncRegion>
        </section>
      </div>

      <section className="pl-panel" data-testid="monitor-field-panel">
        <div className="flex items-center justify-between gap-2">
          <p className="pl-panel-title mb-0">现场</p>
          <Link className="text-sm" to="/eval/field-questions">查看现场提问</Link>
        </div>
        {fieldData?.bound === false ? (
          <p className="text-sm text-fg-muted mt-2">{fieldData.message}</p>
        ) : (
          <section className="pl-data-grid-frame mt-2" data-testid="monitor-field-grid-frame">
            <div className="pl-data-grid-scroll" data-testid="monitor-field-grid-scroll">
              <table className="pl-data-grid pl-data-table w-full" data-testid="monitor-field-table">
                <thead>
                  <tr>
                    <th>客户端</th>
                    <th>调用</th>
                    <th>错误率</th>
                  </tr>
                </thead>
                <tbody>
                  {(fieldData?.rows ?? []).map((row) => (
                    <tr key={row.family}>
                      <td>{row.family}</td>
                      <td className="tabular-nums">{row.calls}</td>
                      <td className="tabular-nums">{pct(row.errorRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </section>

      <section className="pl-panel">
        <p className="pl-panel-title">告警阈值配置</p>
          <div className="grid gap-3">
            <section className="pl-data-grid-frame" data-testid="monitor-thresholds-grid-frame">
              <div className="pl-data-grid-scroll" data-testid="monitor-thresholds-grid-scroll">
            <table className="pl-data-grid pl-data-table w-full" data-testid="monitor-thresholds-table">
              <thead>
                <tr>
                  <th>评测域</th>
                  <th>黄线（%）</th>
                  <th>红线（%）</th>
                  <th>连续失败告警次数</th>
                  <th>绑定角色</th>
                </tr>
              </thead>
              <tbody>
                {domains.map((d) => {
                  const dc = currentConfig.domains[d.domain] ?? { passRateYellow: 0.9, passRateRed: 0.8, consecutiveFailThreshold: 3 };
                  return (
                    <tr key={d.domain}>
                      <td className="font-medium notranslate" translate="no">{d.domain}</td>
                      <td>
                        <input
                          className="pl-input w-20 text-sm"
                          type="number"
                          min={0}
                          max={100}
                          aria-label={`${d.domain} 黄线（%）`}
                          value={Math.round(dc.passRateYellow * 100)}
                          onChange={(e) => {
                            const percent = clampNumber(e.target.value, 0, 100);
                            if (percent === null) {
                              return;
                            }
                            const v = percent / 100;
                            setConfigEdit((prev) => {
                              const cfg = prev ?? { ...currentConfig };
                              return {
                                ...cfg,
                                domains: { ...cfg.domains, [d.domain]: { ...dc, passRateYellow: v } }
                              };
                            });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          className="pl-input w-20 text-sm"
                          type="number"
                          min={0}
                          max={100}
                          aria-label={`${d.domain} 红线（%）`}
                          value={Math.round(dc.passRateRed * 100)}
                          onChange={(e) => {
                            const percent = clampNumber(e.target.value, 0, 100);
                            if (percent === null) {
                              return;
                            }
                            const v = percent / 100;
                            setConfigEdit((prev) => {
                              const cfg = prev ?? { ...currentConfig };
                              return {
                                ...cfg,
                                domains: { ...cfg.domains, [d.domain]: { ...dc, passRateRed: v } }
                              };
                            });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          className="pl-input w-20 text-sm"
                          type="number"
                          min={1}
                          max={20}
                          aria-label={`${d.domain} 连续失败告警次数`}
                          value={dc.consecutiveFailThreshold}
                          onChange={(e) => {
                            const v = clampNumber(e.target.value, 1, 20);
                            if (v === null) {
                              return;
                            }
                            setConfigEdit((prev) => {
                              const cfg = prev ?? { ...currentConfig };
                              return {
                                ...cfg,
                                domains: { ...cfg.domains, [d.domain]: { ...dc, consecutiveFailThreshold: v } }
                              };
                            });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          className="pl-input text-sm"
                          aria-label={`${d.domain} 绑定角色`}
                          value={(dc.roleIds ?? []).join(", ")}
                          onChange={(e) => {
                            const roleIds = e.target.value.split(",").map((item) => item.trim()).filter(Boolean);
                            setConfigEdit((prev) => {
                              const cfg = prev ?? { ...currentConfig };
                              return {
                                ...cfg,
                                domains: { ...cfg.domains, [d.domain]: { ...dc, roleIds } }
                              };
                            });
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
              </div>
            </section>
            <div className="flex justify-end">
              {invalidThresholdConfig ? <p className="pl-error mr-auto">黄线必须高于红线。</p> : null}
              <button
                type="button"
                className="pl-btn pl-btn--primary text-sm"
                onClick={() => saveConfigMutation.mutate()}
                disabled={saveConfigMutation.isPending || !configEdit || invalidThresholdConfig}
              >
                {saveConfigMutation.isPending ? "保存中…" : "保存阈值"}
              </button>
            </div>
          </div>
      </section>
    </div>
  );
}
