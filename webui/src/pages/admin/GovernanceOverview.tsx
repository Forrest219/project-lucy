import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import * as Tooltip from "@radix-ui/react-tooltip";
import { apiGet } from "../../lib/apiClient";
import { PageHeader } from "../../components/PageHeader";
import { MetricCard } from "../../components/MetricCard";
import { getContract, type MetricState } from "../../lib/kpiContracts";

type UsageOverview = {
  agentCount: number;
  activeAgentCount: number | null;
  agentActiveRate: number | null;
  agentActiveRatePartial?: boolean;
  configuredTokenCount: number;
  activeTokenCount: number | null;
  tokenActiveRate: number | null;
  tokenActiveRatePartial?: boolean;
  tokenPrefixAmbiguous?: boolean;
  configuredTableCount: number;
  activeTableCount: number | null;
  hasOpenEndedTableScope: boolean;
  tableRate?: number | null;
  tableRatePartial?: boolean;
  calls: number | null;
  denied?: number | null;
  p95LatencyMs: number | null;
  avgLatencyMs: number | null;
  metricsState?: "ok" | "unavailable";
};

type PopularTable = {
  table: string;
  calls: number;
  lastSeen: string | null;
};

type QuestionMetric = {
  metricId: string;
  state: MetricState;
  value: number | null;
};

type DailyQuestionRow = {
  date: string;
  partialDay: boolean;
  realQuestions: number;
  unreportedQuerySessions: number;
  connectOnlySessions: number;
  browseWithoutAskSessions: number;
};

type OverviewResponse = {
  windowHours: number;
  localAdminNotice?: string;
  usageOverview: UsageOverview;
  popularTables: PopularTable[];
  tableStatsSource?: "access_log_sources" | "access_log.tables";
  cards?: Record<string, number | string>;
  realQuestions?: QuestionMetric;
  unreportedQuerySessions?: QuestionMetric;
  connectOnlySessions?: QuestionMetric;
  browseWithoutAskSessions?: QuestionMetric;
  unassignedQueryCalls?: QuestionMetric;
  unlinkedQueryCalls?: QuestionMetric;
  queriesPerQuestion?: QuestionMetric;
  questionActiveAgents?: QuestionMetric;
  dailyQuestions?: DailyQuestionRow[] | null;
  skippedBadTimestamp?: number;
};

type AgentRow = {
  id: string;
  name: string;
  calls: number;
  lastSeen: string | null;
  agentHref: string;
};

type TokenRow = {
  agentId: string;
  label: string;
  tokenHashPrefix: string | null;
  lastUsed: string | null;
  calls: number;
  activeInWindow: boolean;
  configured: boolean;
  auditHref: string;
};

type WindowHours = 24 | 168;
type UsageView = "access" | "interface";

type InterfaceRankRow = { id: string; label: string; visits: number };

type InterfaceUsageResponse = {
  windowHours: number;
  pageViews: number;
  visitorCount: number;
  activeMenuCount: number;
  unmappedViews: number;
  pageViewSeries?: {
    bucket: "hour" | "day";
    since: string;
    until: string;
    points: Array<{ start: string; end: string; pageViews: number }>;
  };
  groups: InterfaceRankRow[];
  menus: InterfaceRankRow[];
  pages: InterfaceRankRow[];
};

const RANK_LIMIT = 10;

function formatRate(value: number): string {
  return `${value}%`;
}

function assetCardState(
  loaded: boolean,
  count: number | null | undefined,
  partial: boolean
): "ok" | "partial" | "unavailable" {
  if (!loaded || count == null) return "unavailable";
  if (partial) return "partial";
  return "ok";
}

function windowLabel(hours: WindowHours): string {
  return hours === 24 ? "近 24 小时" : "近 7 天";
}

function contractHelp(id: string, fallback: string): string {
  return getContract(id)?.help ?? fallback;
}

function questionCardState(loaded: boolean, metric: QuestionMetric | undefined): MetricState {
  if (!loaded || !metric) return "unavailable";
  return metric.state;
}

function formatRatio(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function pageViewSeriesLabel(windowText: string, bucket: "hour" | "day" | undefined): string {
  return `${windowText}页面访问，${windowText}，按${bucket === "hour" ? "小时" : "天"}`;
}

/** Relative/absolute label aligned with `/overview` freshness badge. */
function formatStatsTimeLabel(statsAt: Date | null, now: Date): string {
  if (!statsAt) return "未知";
  const diffMs = now.getTime() - statsAt.getTime();
  if (diffMs < 5_000) return "刚刚";
  if (diffMs < 60_000) return `${Math.floor(diffMs / 1000)} 秒前`;
  if (diffMs < 15 * 60_000) return `${Math.floor(diffMs / 60_000)} 分钟前`;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(statsAt.getHours())}:${pad(statsAt.getMinutes())}:${pad(statsAt.getSeconds())}`;
}

function TableNameLabel({ table }: { table: string }) {
  return (
    <Tooltip.Provider delayDuration={200} skipDelayDuration={0}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <span className="notranslate block truncate" translate="no" title={table}>
            {table}
          </span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            className="rounded bg-fg-default px-2 py-1 text-xs text-bg-base shadow-card max-w-xs break-all"
            sideOffset={4}
          >
            {table}
            <Tooltip.Arrow className="fill-fg-default" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

function RankingBarList({
  rows,
  emptyLabel,
  testId
}: {
  rows: Array<{ key: string; label: ReactNode; calls: number }>;
  emptyLabel: ReactNode;
  testId: string;
}) {
  const maxCalls = rows.reduce((max, row) => Math.max(max, row.calls), 0);
  const totalCalls = rows.reduce((sum, row) => sum + row.calls, 0);
  if (rows.length === 0) {
    return (
      <div className="pl-usage-rank-body" data-testid={`${testId}-body`}>
        <p className="pl-usage-rank-empty" data-testid={testId}>
          {emptyLabel}
        </p>
      </div>
    );
  }
  return (
    <div className="pl-usage-rank-body" data-testid={`${testId}-body`}>
      <ul className="pl-usage-rank-list" data-testid={testId}>
        {rows.map((row) => {
          const widthPct = maxCalls <= 0 || row.calls <= 0
            ? 0
            : Math.max(4, Math.round((row.calls / maxCalls) * 100));
          const sharePct = totalCalls > 0 ? Math.round((row.calls / totalCalls) * 100) : 0;
          return (
            <li className="pl-usage-rank-row" key={row.key}>
              <div className="pl-usage-rank-label">{row.label}</div>
              <div className="pl-usage-rank-value tabular-nums">
                {row.calls}
                {totalCalls > 0 ? <span className="text-fg-muted"> ({sharePct}%)</span> : null}
              </div>
              <div className="pl-usage-rank-track" aria-hidden="true">
                <div className="pl-usage-rank-bar" style={{ width: `${widthPct}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function GovernanceOverview() {
  const [hours, setHours] = useState<WindowHours>(168);
  const [now, setNow] = useState(() => new Date());
  const [searchParams, setSearchParams] = useSearchParams();
  const view: UsageView = searchParams.get("view") === "interface" ? "interface" : "access";

  const setView = (next: UsageView) => {
    const params = new URLSearchParams(searchParams);
    if (next === "interface") params.set("view", "interface");
    else params.delete("view");
    setSearchParams(params, { replace: true });
  };

  const accessEnabled = view === "access";
  // REQ-0159 SC-02 — 本页四条 query 的短 staleTime：同窗暖回 0 请求；
  // 不做全局 QueryClient 策略（Spec 非目标）。
  const USAGE_STALE_TIME_MS = 60_000;
  const overviewQuery = useQuery({
    queryKey: ["admin", "governance", "overview", hours],
    queryFn: () => apiGet<OverviewResponse>(`/api/admin/governance/overview?hours=${hours}`),
    enabled: accessEnabled,
    staleTime: USAGE_STALE_TIME_MS
  });
  // REQ-0159 SC-03 — agents 必须带显式排行投影（limit=10 且 projection=rank），
  // 服务端跳过 p95／topDenied 重查询；无参全量接口不在此消费。
  const agentsQuery = useQuery({
    queryKey: ["admin", "governance", "agents", hours, "rank", RANK_LIMIT],
    queryFn: () => apiGet<{ agents: AgentRow[] }>(`/api/admin/governance/agents?hours=${hours}&limit=${RANK_LIMIT}&projection=rank`),
    enabled: accessEnabled,
    staleTime: USAGE_STALE_TIME_MS
  });
  const tokensQuery = useQuery({
    queryKey: ["admin", "governance", "tokens", hours],
    queryFn: () => apiGet<{ tokens: TokenRow[] }>(`/api/admin/governance/tokens?hours=${hours}`),
    enabled: accessEnabled,
    staleTime: USAGE_STALE_TIME_MS
  });
  const interfaceQuery = useQuery({
    queryKey: ["admin", "ui-usage", hours],
    queryFn: () => apiGet<InterfaceUsageResponse>(`/api/admin/ui-usage/overview?hours=${hours}`),
    enabled: view === "interface",
    staleTime: USAGE_STALE_TIME_MS
  });

  const overview = overviewQuery.data;
  const agentsData = agentsQuery.data;
  const tokensData = tokensQuery.data;

  const statsReady = view === "interface"
    ? interfaceQuery.isSuccess
    : overviewQuery.isSuccess && agentsQuery.isSuccess && tokensQuery.isSuccess;
  const statsUpdatedAtMs = statsReady
    ? (view === "interface"
      ? interfaceQuery.dataUpdatedAt
      : Math.max(
          overviewQuery.dataUpdatedAt,
          agentsQuery.dataUpdatedAt,
          tokensQuery.dataUpdatedAt
        ))
    : 0;
  const statsAt = statsUpdatedAtMs > 0 ? new Date(statsUpdatedAtMs) : null;

  useEffect(() => {
    if (statsUpdatedAtMs <= 0) return;
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, [statsUpdatedAtMs]);

  const statsTimeLabel = formatStatsTimeLabel(statsAt, now);

  const usage = overview?.usageOverview;
  const popularTables = overview?.popularTables ?? [];
  const assetLoaded = overviewQuery.isSuccess;

  const agents = useMemo(() => {
    const rows = [...(agentsData?.agents ?? [])];
    rows.sort((a, b) => {
      if (b.calls !== a.calls) return b.calls - a.calls;
      return (b.lastSeen ?? "").localeCompare(a.lastSeen ?? "");
    });
    return rows.filter((row) => row.calls > 0).slice(0, RANK_LIMIT);
  }, [agentsData?.agents]);
  const tokens = useMemo(() => {
    const rows = [...(tokensData?.tokens ?? [])];
    rows.sort((a, b) => {
      if ((b.calls ?? 0) !== (a.calls ?? 0)) return (b.calls ?? 0) - (a.calls ?? 0);
      return (b.lastUsed ?? "").localeCompare(a.lastUsed ?? "");
    });
    return rows.filter((row) => (row.calls ?? 0) > 0).slice(0, RANK_LIMIT);
  }, [tokensData?.tokens]);
  const tables = useMemo(
    () => popularTables.filter((row) => row.calls > 0).slice(0, RANK_LIMIT),
    [popularTables]
  );

  const windowText = windowLabel(hours);

  // REQ-0159 E4 — 三接口任一失败时的可读失败态。
  const accessStatsFailed = overviewQuery.isError || agentsQuery.isError || tokensQuery.isError;

  const agentCardState = assetCardState(assetLoaded, usage?.activeAgentCount, Boolean(usage?.agentActiveRatePartial));
  const tokenCardState = assetCardState(
    assetLoaded,
    usage?.activeTokenCount,
    Boolean(usage?.tokenActiveRatePartial || usage?.tokenPrefixAmbiguous)
  );
  const tableCardState = assetCardState(
    assetLoaded,
    usage?.activeTableCount,
    Boolean(usage?.tableRatePartial || usage?.hasOpenEndedTableScope)
  );
  const activeTableRate = tableCardState === "ok" && usage?.tableRate != null
    ? formatRate(usage.tableRate)
    : null;

  const agentCompoundValue = agentCardState !== "unavailable" ? (
    <span className="tabular-nums">
      <span className="text-fg-muted text-base font-normal">活跃 </span>
      <span>{usage?.activeAgentCount ?? 0}</span>
      <span className="text-fg-muted text-base font-normal"> / {usage?.agentCount ?? 0}</span>
    </span>
  ) : 0;

  // E8：配置数与活跃数**并列**（不再是「活跃 / 总数」这种会被读成比值的写法）。
  const tokenCompoundValue = tokenCardState !== "unavailable" ? (
    <span className="tabular-nums">
      <span className="text-fg-muted text-base font-normal">配置 </span>
      <span>{usage?.configuredTokenCount ?? 0}</span>
      <span className="text-fg-muted text-base font-normal"> · 活跃 </span>
      <span>{usage?.activeTokenCount ?? 0}</span>
    </span>
  ) : 0;

  const tableCompoundValue = tableCardState !== "unavailable" ? (
    <span className="tabular-nums">
      <span className="text-fg-muted text-base font-normal">活跃 </span>
      <span>{usage?.activeTableCount ?? 0}</span>
      <span className="text-fg-muted text-base font-normal"> / {usage?.configuredTableCount ?? 0}</span>
    </span>
  ) : 0;

  const agentRankRows = agents.map((agent) => ({
    key: agent.id,
    calls: agent.calls,
    label: (
      <Link
        className="pl-usage-rank-link notranslate"
        translate="no"
        to={agent.agentHref}
      >
        {agent.name || agent.id}
      </Link>
    )
  }));
  const tokenRankRows = tokens.map((token) => ({
    key: `${token.agentId}-${token.label}-${token.tokenHashPrefix ?? "none"}`,
    calls: token.calls ?? 0,
    label: (
      <Link
        className="pl-usage-rank-link notranslate"
        translate="no"
        to={`/admin/agents/${encodeURIComponent(token.agentId)}`}
      >
        {token.label}
      </Link>
    )
  }));
  const tableRankRows = tables.map((row) => ({
    key: row.table,
    calls: row.calls,
    label: <TableNameLabel table={row.table} />
  }));

  return (
    <div className="pl-page-stack" data-testid="governance-usage-overview">
      <PageHeader
        title="使用概况"
        description={
          view === "interface" ? (
            <span>查看 WebUI 近 24 小时或近 7 天的页面访问、访问账户与菜单使用。</span>
          ) : (
            <span>
              查看 <span className="notranslate" translate="no">Agent</span>、<span className="notranslate" translate="no">Token</span> 和数据表近 24 小时或近 7 天的活跃率与调用排行。
            </span>
          )
        }
        actions={
          <div
            className="flex items-center gap-3"
            data-testid="governance-stats-time-controls"
          >
            <span
              className="text-xs text-fg-muted whitespace-nowrap"
              data-testid="governance-stats-time"
              aria-hidden="true"
            >
              统计时间：{statsTimeLabel}
            </span>
            <div
              className="pl-segmented-control pl-segmented-control--cols-2"
              role="tablist"
              aria-label="时间窗口"
            >
              <button
                type="button"
                role="tab"
                className={hours === 24 ? "pl-segmented-control-item pl-segmented-control-item--active" : "pl-segmented-control-item"}
                aria-selected={hours === 24}
                data-testid="governance-window-24h"
                onClick={() => setHours(24)}
              >
                24 小时
              </button>
              <button
                type="button"
                role="tab"
                className={hours === 168 ? "pl-segmented-control-item pl-segmented-control-item--active" : "pl-segmented-control-item"}
                aria-selected={hours === 168}
                data-testid="governance-window-7d"
                onClick={() => setHours(168)}
              >
                7 天
              </button>
            </div>
          </div>
        }
      />

      <div
        className="pl-admin-tabbar"
        role="tablist"
        aria-label="使用视图"
        data-testid="governance-usage-view"
      >
        <button
          type="button"
          role="tab"
          id="governance-tab-access"
          className={view === "access" ? "pl-admin-tab pl-admin-tab--active" : "pl-admin-tab"}
          aria-selected={view === "access"}
          aria-controls="governance-usage-panel"
          data-testid="governance-view-access"
          onClick={() => setView("access")}
        >
          数据访问
        </button>
        <button
          type="button"
          role="tab"
          id="governance-tab-interface"
          className={view === "interface" ? "pl-admin-tab pl-admin-tab--active" : "pl-admin-tab"}
          aria-selected={view === "interface"}
          aria-controls="governance-usage-panel"
          data-testid="governance-view-interface"
          onClick={() => setView("interface")}
        >
          界面使用
        </button>
      </div>

      <div
        className="grid gap-4"
        role="tabpanel"
        id="governance-usage-panel"
        aria-labelledby={view === "interface" ? "governance-tab-interface" : "governance-tab-access"}
      >

      {view === "interface" ? (
        <InterfaceUsagePanel
          windowText={windowText}
          data={interfaceQuery.data}
          failed={interfaceQuery.isError}
        />
      ) : null}

      {/* REQ-0159 E3／SC-09 — statsReady 前诚实 loading：不把首帧三卡
          unavailable／空排行「暂无调用」当最终态；stats-time 保持「未知」。 */}
      {view === "access" ? (
        accessStatsFailed ? (
          <p className="pl-notice" data-testid="governance-stats-error">使用概况暂时无法统计。</p>
        ) : !statsReady ? (
          <p className="pl-notice" role="status" data-testid="governance-stats-loading">正在统计使用情况。</p>
        ) : <>
      <p className="text-sm text-fg-muted">
        调用是否报错、被拒绝或变慢，到调用监控查看。{" "}
        <Link className="pl-link" to="/ops/calls?range=24h" data-testid="usage-call-monitor-link">
          打开调用监控
        </Link>
      </p>
      <div className="pl-usage-metric-groups" data-testid="governance-usage-metrics">
        <div
          className="pl-metric-grid pl-metric-grid--three"
          aria-label="资产与活跃"
          data-testid="governance-usage-metrics-secondary"
        >
          <MetricCard
            label={<span><span className="notranslate" translate="no">Agent</span> 资产与活跃</span>}
            labelText="Agent 资产与活跃"
            value={agentCompoundValue}
            help={
              <span>
                {windowText}业务活跃 <span className="notranslate" translate="no">Agent</span> / 已配置 <span className="notranslate" translate="no">Agent</span> 总数（含未启用）。活跃率 = 有默认用量业务调用的 <span className="notranslate" translate="no">Agent</span> / 总数；分子只计当前配置资产，历史日志身份不计入分母。
              </span>
            }
            subValue={agentCardState === "ok" ? <span>活跃率 {formatRate(usage?.agentActiveRate ?? 0)}</span> : undefined}
            state={agentCardState}
            unavailableReason={agentCardState === "partial" ? "活跃数超过配置数，数据异常" : undefined}
            helpId="agent-asset"
            testId="metric-agent-asset"
          />
          <MetricCard
            label={<span><span className="notranslate" translate="no">Token</span> 凭据与活跃</span>}
            labelText="Token 凭据与活跃"
            value={tokenCompoundValue}
            help={
              <span>
                {windowText}业务活跃 <span className="notranslate" translate="no">Token</span> / 已下发凭证总数（含未启用 <span className="notranslate" translate="no">Agent</span> 的 <span className="notranslate" translate="no">Token</span>）。业务活跃 = 窗口内至少有 1 次默认用量业务调用，排除协议事件与默认视图排除的评测探针。D4：若多个 <span className="notranslate" translate="no">Token</span> 共享同一前缀，计数存在歧义（<span className="notranslate" translate="no">partial</span>）。
              </span>
            }
            subValue={tokenCardState === "ok" ? <span>活跃率 {formatRate(usage?.tokenActiveRate ?? 0)}</span> : undefined}
            state={tokenCardState}
            unavailableReason={
              tokenCardState === "partial"
                ? (usage?.tokenPrefixAmbiguous
                    ? "配置 Token 前缀存在冲突（D4），计数存在歧义"
                    : "活跃 Token 数超过配置数：身份／窗口／快照口径未同时一致，不自动等于数据异常；差异明细见下方入口")
                : undefined
            }
            helpId="token-asset"
            testId="metric-token-asset"
          />
          <MetricCard
            label="授权表与活跃"
            labelText="授权表与活跃"
            value={tableCompoundValue}
            help={
              <span>
                {windowText}活跃授权表数 / 角色权限中明确授权的表数。活跃率 = 活跃授权表 / 已解析授权表；存在前缀授权时显示 <span className="notranslate" translate="no">partial</span>（口径未完全解析）。{usage?.hasOpenEndedTableScope ? "（含前缀授权）" : ""}
              </span>
            }
            subValue={tableCardState === "ok" && activeTableRate != null
              ? <span>活跃率 {activeTableRate}</span>
              : undefined}
            state={tableCardState}
            unavailableReason={tableCardState === "partial" ? "含前缀/通配符授权，活跃率无法精确计算" : undefined}
            helpId="table-asset"
            testId="metric-table-asset"
          />
        </div>
        {/* E8：差异明细入口。四类差异集合的权威口径只在 P0-4 只读对账页；
            这里不重算、不下结论，只把管理员送到能看见差异明细与空值原因的地方。 */}
        <div
          className="pl-notice flex flex-wrap items-center justify-between gap-2"
          data-testid="governance-token-difference-entry"
        >
          <span>
            <span className="notranslate" translate="no">Token</span> 差异明细：已配置未活跃 · 活跃但当前配置不可见 · 已停用或已删除 · 身份未核验。「活跃数 &gt; 配置数」不自动等于数据异常。
          </span>
          <Link
            className="pl-link"
            to="/admin/audit-reconciliation"
            data-testid="governance-token-difference-link"
          >
            打开审计对账 · 使用概况
          </Link>
        </div>
      </div>

      <QuestionKpiSection
        windowText={windowText}
        loaded={assetLoaded}
        overview={overview}
      />

      <div className="pl-usage-rank-grid" data-testid="governance-usage-rank-grid">
        <section className="pl-panel" data-testid="governance-agent-usage">
          <div className="pl-section-heading">
            <div>
              <h2 className="pl-panel-title">
                <span className="notranslate" translate="no">Agent</span> 调用排行 · {windowText}
              </h2>
              <p className="pl-notice">
                看哪些 <span className="notranslate" translate="no">Agent</span> 调用最多，便于发现主力与闲置。
              </p>
            </div>
          </div>
          <RankingBarList
            rows={agentRankRows}
            emptyLabel={<span>{windowText}暂无调用</span>}
            testId="governance-agent-rank"
          />
        </section>

        <section className="pl-panel" data-testid="governance-token-usage">
          <div className="pl-section-heading">
            <div>
              <h2 className="pl-panel-title">
                <span className="notranslate" translate="no">Token</span> 调用排行 · {windowText}
              </h2>
              <p className="pl-notice">
                仅含当前配置 <span className="notranslate" translate="no">Token</span>；百分比按本排行合计，未配置或历史凭证不在排行内。
              </p>
            </div>
          </div>
          <RankingBarList
            rows={tokenRankRows}
            emptyLabel={<span>{windowText}暂无调用</span>}
            testId="governance-token-rank"
          />
        </section>

        <section className="pl-panel" data-testid="governance-popular-tables">
          <div className="pl-section-heading">
            <div>
              <h2 className="pl-panel-title">表调用排行 · {windowText}</h2>
              <p className="pl-notice">看哪些表被访问最多，便于评估授权与热度。</p>
            </div>
          </div>
          <RankingBarList
            rows={tableRankRows}
            emptyLabel={<span>{windowText}暂无调用</span>}
            testId="governance-table-rank"
          />
        </section>
      </div>
      </>) : null}
      </div>
    </div>
  );
}

function QuestionKpiSection({
  windowText,
  loaded,
  overview
}: {
  windowText: string;
  loaded: boolean;
  overview: OverviewResponse | undefined;
}) {
  const realState = questionCardState(loaded, overview?.realQuestions);
  const unreportedState = questionCardState(loaded, overview?.unreportedQuerySessions);
  const connectState = questionCardState(loaded, overview?.connectOnlySessions);
  const browseState = questionCardState(loaded, overview?.browseWithoutAskSessions);
  const activeAgents = overview?.questionActiveAgents;
  const perQuestion = overview?.queriesPerQuestion;
  const unlinked = overview?.unlinkedQueryCalls;
  const unassigned = overview?.unassignedQueryCalls;
  const realSub = realState === "ok" ? (
    <span>
      {activeAgents?.state === "ok" ? (
        <span>
          {activeAgents.value} 个 <span className="notranslate" translate="no">Agent</span> 有问询或未上报查数
        </span>
      ) : null}
      {perQuestion?.state === "ok" && perQuestion.value != null ? (
        <span>{activeAgents?.state === "ok" ? " · " : ""}每问询查数 {formatRatio(perQuestion.value)}</span>
      ) : null}
      {unlinked?.state === "ok" && (unlinked.value ?? 0) > 0 ? (
        <span> · 另有 {unlinked.value} 次查数未挂到已上报问询</span>
      ) : null}
    </span>
  ) : undefined;
  const unreportedSub = unreportedState === "ok" && unassigned?.state === "ok" && (unassigned.value ?? 0) > 0
    ? <span>另有 {unassigned.value} 次查数没有会话</span>
    : undefined;
  const daily = overview?.dailyQuestions;

  return (
    <div data-testid="governance-question-metrics">
      <div className="pl-metric-grid" aria-label="问询">
        <MetricCard
          label={<span>{windowText}真实问询</span>}
          labelText={`${windowText}真实问询`}
          value={overview?.realQuestions?.value ?? 0}
          help={contractHelp("real-questions", "窗口内已落库的原文问询数，按问询 ID 去重。")}
          subValue={realSub}
          state={realState}
          helpId="real-questions"
          testId="metric-real-questions"
        />
        <MetricCard
          label={<span>{windowText}未上报查数会话</span>}
          labelText={`${windowText}未上报查数会话`}
          value={overview?.unreportedQuerySessions?.value ?? 0}
          help={contractHelp("unreported-query-sessions", "窗口内有查数、且该会话从未落下原文问询。")}
          subValue={unreportedSub}
          state={unreportedState}
          helpId="unreported-query-sessions"
          testId="metric-unreported-query-sessions"
        />
        <MetricCard
          label={<span>{windowText}仅连接会话</span>}
          labelText={`${windowText}仅连接会话`}
          value={overview?.connectOnlySessions?.value ?? 0}
          help={contractHelp("connect-only-sessions", "窗口内调用全部是连接级的会话。")}
          state={connectState}
          helpId="connect-only-sessions"
          testId="metric-connect-only-sessions"
        />
        <MetricCard
          label={<span>{windowText}浏览未问会话</span>}
          labelText={`${windowText}浏览未问会话`}
          value={overview?.browseWithoutAskSessions?.value ?? 0}
          help={contractHelp("browse-without-ask-sessions", "到了浏览或准备，没有问询动作，也没有查数。")}
          state={browseState}
          helpId="browse-without-ask-sessions"
          testId="metric-browse-without-ask-sessions"
        />
      </div>
      {daily == null ? (
        <p className="pl-notice" data-testid="daily-question-unavailable">按日问询暂时无法统计。</p>
      ) : (
        <section className="pl-panel" data-testid="daily-question-panel">
          <div className="pl-section-heading">
            <h2 className="pl-panel-title">按日问询</h2>
          </div>
          <table className="pl-data-grid pl-data-table w-full" data-testid="daily-question-table">
            <thead>
              <tr>
                <th>日期</th>
                <th>真实问询</th>
                <th>未上报查数会话</th>
                <th>仅连接会话</th>
                <th>浏览未问会话</th>
              </tr>
            </thead>
            <tbody>
              {daily.map((row) => (
                <tr key={row.date} data-testid={`daily-question-${row.date}`}>
                  <td>
                    <span className="notranslate" translate="no">{row.date}</span>
                    {row.partialDay ? <span> 未覆盖全天</span> : null}
                  </td>
                  <td>{row.realQuestions}</td>
                  <td>{row.unreportedQuerySessions}</td>
                  <td>{row.connectOnlySessions}</td>
                  <td>{row.browseWithoutAskSessions}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(overview?.skippedBadTimestamp ?? 0) > 0 ? (
            <p className="pl-notice" data-testid="daily-question-skipped">
              有 {overview?.skippedBadTimestamp} 条时间无法解析，未计入。
            </p>
          ) : null}
        </section>
      )}
    </div>
  );
}

function InterfaceUsagePanel({
  windowText,
  data,
  failed
}: {
  windowText: string;
  data: InterfaceUsageResponse | undefined;
  failed: boolean;
}) {
  if (failed) {
    return <p className="pl-notice" data-testid="governance-interface-error">界面使用暂时无法统计。</p>;
  }
  if (!data) {
    return <p className="pl-notice" data-testid="governance-interface-loading">正在统计界面使用。</p>;
  }
  const toRows = (rows: InterfaceRankRow[]) => rows.map((row) => ({
    key: row.id,
    calls: row.visits,
    label: <span className="notranslate" translate="no">{row.label}</span>
  }));
  return (
    <div data-testid="governance-interface-usage">
      <div className="pl-metric-grid pl-metric-grid--three" data-testid="governance-interface-metrics">
        <MetricCard
          label={<span>{windowText}页面访问</span>}
          labelText={`${windowText}页面访问`}
          value={data.pageViews}
          help={`当前时间窗（${windowText}）内已记录的页面打开次数。`}
          helpId="interface-page-views"
          testId="metric-interface-page-views"
          series={data.pageViewSeries?.points.map((point) => point.pageViews)}
          seriesLabel={pageViewSeriesLabel(windowText, data.pageViewSeries?.bucket)}
          seriesTestId="usage-sparkline-page-views"
        />
        <MetricCard
          label={<span>{windowText}访问账户</span>}
          labelText={`${windowText}访问账户`}
          value={data.visitorCount}
          help="当前时间窗内打开过页面的登录账户数。未启用登录时记为本地管理员。"
          helpId="interface-visitors"
          testId="metric-interface-visitors"
        />
        <MetricCard
          label={<span>{windowText}活跃菜单</span>}
          labelText={`${windowText}活跃菜单`}
          value={data.activeMenuCount}
          help="当前时间窗内至少被打开 1 次的侧栏菜单数，含从深层页面归入的菜单。"
          helpId="interface-active-menus"
          testId="metric-interface-active-menus"
        />
      </div>
      {data.unmappedViews > 0 ? (
        <p className="pl-notice" data-testid="governance-interface-unmapped">
          另有 {data.unmappedViews} 次页面打开未能对应到已知页面。
        </p>
      ) : null}
      <div className="pl-usage-rank-grid" data-testid="governance-interface-rank-grid">
        <section className="pl-panel" data-testid="governance-interface-groups">
          <div className="pl-section-heading">
            <div>
              <h2 className="pl-panel-title">分组访问 · {windowText}</h2>
              <p className="pl-notice">看哪些侧栏分组被打开，含尚未访问的分组。</p>
            </div>
          </div>
          <RankingBarList
            rows={toRows(data.groups)}
            emptyLabel={<span>{windowText}暂无页面打开</span>}
            testId="governance-interface-group-rank"
          />
        </section>
        <section className="pl-panel" data-testid="governance-interface-menus">
          <div className="pl-section-heading">
            <div>
              <h2 className="pl-panel-title">菜单访问排行 · {windowText}</h2>
              <p className="pl-notice">看哪些菜单被打开最多。深层页面计入所属菜单。</p>
            </div>
          </div>
          <RankingBarList
            rows={toRows(data.menus)}
            emptyLabel={<span>{windowText}暂无页面打开</span>}
            testId="governance-interface-menu-rank"
          />
        </section>
        <section className="pl-panel" data-testid="governance-interface-pages">
          <div className="pl-section-heading">
            <div>
              <h2 className="pl-panel-title">页面访问排行 · {windowText}</h2>
              <p className="pl-notice">看哪些页面被打开最多，含尚未访问的页面。</p>
            </div>
          </div>
          <RankingBarList
            rows={toRows(data.pages)}
            emptyLabel={<span>{windowText}暂无页面打开</span>}
            testId="governance-interface-page-rank"
          />
        </section>
      </div>
    </div>
  );
}
