import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet, ApiError } from "../lib/apiClient";
import { copyTextWithToast } from "../lib/clipboard";
import {
  deliveryPromptKind,
  TRACE_ACCESS_CLASS_HIDDEN_TEMPLATE,
  TRACE_ACCESS_CLASS_LABELS,
  TRACE_DELIVERY_PROMPT_TEXT,
  TRACE_DELIVERY_STATE_LABELS,
  TRACE_ERROR_CODES,
  TRACE_FACET_LABELS,
  TRACE_FACET_NAMES,
  TRACE_MISSING_REASON_LABELS,
  TRACE_QUESTION_STATE_LABELS,
  TRACE_SQL_EXEC_LABELS,
  TRACE_SQL_SENT_LABELS,
  TRACE_STEP_LEGACY_LABEL,
  TRACE_TRUNCATED_LABELS,
  type TraceAccessClass,
  type TraceAccessClassFilter,
  type TraceCallSummaryBlock,
  type TraceFacetName,
  type TraceReadBlock,
  type TraceReadCompleteness,
  type TraceReadFacetResponse,
  type TraceReadHiddenCounts,
  type TraceStepDTO,
  type TraceStepMissingReason,
  type TraceTurnDetailBlock
} from "../lib/audit-inquiry-trace-contract";

// ─── Delivery / legacy labels ───────────────────────────────────────────────

const DELIVERY_REASON_LABELS: Record<string, string> = {
  sop: "入口账本已结算",
  failed: "入口账本记录失败",
  legacy: "改造前记录",
  admission_direct_write: "准入直接写出",
  in_flight: "在途",
  cursor_lag: "投影未追平",
  window_not_settled: "窗口未结算",
  no_terminal: "无终态记录",
  interrupted: "已中断",
  unknown: "未知"
};

function deliveryReasonLabel(reason: string | null | undefined): string {
  if (!reason) return "无";
  return DELIVERY_REASON_LABELS[reason] ?? reason;
}

function missingReasonLabel(reason: TraceStepMissingReason | undefined | null): string {
  if (!reason) return "";
  return TRACE_MISSING_REASON_LABELS[reason] ?? reason;
}

// ─── Step detail (shared by drawer, call-row expansion and exact step link) ──

export function TraceStepView({ step }: { step: TraceStepDTO }) {
  const stepDto = step;
  const promptKind = deliveryPromptKind(stepDto.deliveryOutcome);
  const legacy = stepDto.questionState === "legacy"
    || Object.values(stepDto.missingReasons ?? {}).includes("legacy");
  const sql = stepDto.sql;
  const output = stepDto.outputSummary;

  return (
    <div className="grid gap-2 text-xs" data-testid={`trace-step-view-${stepDto.accessLogId}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-fg-muted">接入类别</span>
        <span className="pl-status-badge pl-status-neutral" data-testid="trace-step-access-class">
          {TRACE_ACCESS_CLASS_LABELS[stepDto.accessClass]}
        </span>
        <span className="text-fg-muted">原文状态</span>
        <span className="pl-status-badge pl-status-neutral" data-testid="trace-step-question-state">
          {TRACE_QUESTION_STATE_LABELS[stepDto.questionState]}
        </span>
        {legacy ? (
          <span className="pl-status-badge pl-status-partial" data-testid="trace-step-legacy-badge">
            {TRACE_STEP_LEGACY_LABEL}
          </span>
        ) : null}
      </div>

      <section className="grid gap-1" data-testid="trace-step-args">
        <div className="font-semibold text-fg-default">执行参数</div>
        {stepDto.argsExec ? (
          <>
            <pre className="whitespace-pre-wrap break-all font-mono notranslate" translate="no">
              {JSON.stringify(stepDto.argsExec.json, null, 2)}
            </pre>
            <div className="text-fg-muted">
              原始字节 <span className="notranslate font-mono" translate="no">{stepDto.argsExec.valueBytes}</span>
              {" · "}
              SHA-256 <span className="notranslate font-mono break-all" translate="no">{stepDto.argsExec.sha256}</span>
              {stepDto.argsExec.truncated ? " · 已截断（保留截断包装）" : ""}
            </div>
          </>
        ) : (
          <div className="text-fg-muted" data-testid="trace-step-args-missing">
            {missingReasonLabel(stepDto.missingReasons?.argsExec) || "未采集"}
          </div>
        )}
      </section>

      <section className="grid gap-1" data-testid="trace-step-attempts">
        <div className="font-semibold text-fg-default">传输边界尝试</div>
        {stepDto.upstreamStatus === "not_called" ? (
          <div className="text-fg-muted" data-testid="trace-step-upstream-not-called">未调用上游</div>
        ) : stepDto.attempts && stepDto.attempts.length > 0 ? (
          <ul className="grid gap-1">
            {stepDto.attempts.map((attempt, index) => (
              <li key={`${attempt.attemptId ?? "attempt"}-${index}`} className="pl-card grid gap-0.5 p-2">
                <div>
                  尝试 <span className="tabular-nums">{index + 1}</span>
                  {" · "}目标 <span className="notranslate" translate="no">{attempt.target}</span>
                  {" · "}通道 <span className="notranslate" translate="no">{attempt.via}</span>
                  {" · "}结果 <span className="notranslate" translate="no">{attempt.result}</span>
                </div>
                <div>
                  发出时间{" "}
                  <span className="notranslate" translate="no">{attempt.sentAt ?? "—"}</span>
                </div>
                {attempt.upstreamNotCalled ? (
                  <div className="text-fg-muted">未调用上游</div>
                ) : null}
                {attempt.reason ? (
                  <div>
                    原因 <span className="notranslate font-mono" translate="no">{attempt.reason}</span>
                  </div>
                ) : null}
                {attempt.args ? (
                  <pre className="whitespace-pre-wrap break-all font-mono notranslate" translate="no">
                    {JSON.stringify(attempt.args.json, null, 2)}
                  </pre>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-fg-muted">
            {stepDto.upstreamStatus === "legacy"
              ? TRACE_STEP_LEGACY_LABEL
              : "未观测到上游尝试"}
          </div>
        )}
      </section>

      <section className="grid gap-1" data-testid="trace-step-sql">
        <div className="font-semibold text-fg-default">SQL 留痕</div>
        {sql ? (
          <>
            {sql.text ? (
              <div className="grid gap-1">
                <pre className="whitespace-pre-wrap break-all font-mono notranslate" translate="no">
                  {sql.text}
                </pre>
                <button
                  type="button"
                  className="pl-btn pl-btn--secondary text-xs w-fit"
                  data-testid="trace-step-sql-copy"
                  onClick={() => {
                    void copyTextWithToast(sql.text ?? "", {
                      successMessage: "已复制 SQL",
                      failureMessage: "复制失败，请重试"
                    });
                  }}
                >
                  复制 SQL
                </button>
              </div>
            ) : (
              <div className="text-fg-muted" data-testid="trace-step-sql-missing">
                SQL 缺失原因 <span className="notranslate" translate="no">{sql.missingReason ?? "未提供"}</span>
              </div>
            )}
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span data-testid="trace-step-sql-sent">
                是否发往数据库{" "}
                <span className="notranslate" translate="no">
                  {sql.sent ? TRACE_SQL_SENT_LABELS[sql.sent] : "未采集"}
                </span>
              </span>
              <span data-testid="trace-step-sql-exec">
                执行结果{" "}
                <span className="notranslate" translate="no">
                  {sql.execution ? TRACE_SQL_EXEC_LABELS[sql.execution] : "未采集"}
                </span>
              </span>
            </div>
          </>
        ) : (
          <div className="text-fg-muted" data-testid="trace-step-sql-none">无 SQL 留痕</div>
        )}
      </section>

      <section className="grid gap-1" data-testid="trace-step-output">
        <div className="font-semibold text-fg-default">输出摘要</div>
        {promptKind !== "none" ? (
          <div
            className="pl-card grid gap-0.5 p-2"
            data-testid={`trace-delivery-prompt-${promptKind}`}
            data-delivery-state={stepDto.deliveryOutcome.state}
          >
            <div className="font-medium text-fg-default">{TRACE_DELIVERY_PROMPT_TEXT[promptKind]}</div>
            <div className="text-fg-muted">
              交付终态{" "}
              <span className="notranslate" translate="no">
                {TRACE_DELIVERY_STATE_LABELS[stepDto.deliveryOutcome.state]}
              </span>
              {" · "}原因码{" "}
              <span className="notranslate font-mono" translate="no">
                {deliveryReasonLabel(stepDto.deliveryOutcome.reason)}
              </span>
              {" · "}观测时刻{" "}
              <span className="notranslate" translate="no">{stepDto.deliveryOutcome.observedAt}</span>
            </div>
          </div>
        ) : null}
        {output ? (
          <div className="grid gap-0.5" data-testid="trace-step-output-summary">
            <div data-testid="trace-step-output-columns">
              列名与类型：
              {output.columns && output.columns.length > 0 ? (
                <ul className="grid gap-0.5">
                  {output.columns.map((column, index) => (
                    <li key={`${column.name}-${index}`}>
                      <span className="notranslate font-mono" translate="no">{column.name}</span>
                      {" · "}
                      <span className="notranslate font-mono" translate="no">
                        {column.type ?? "未提供类型"}
                      </span>
                      {column.missingReason ? (
                        <span className="text-fg-muted">（{missingReasonLabel(column.missingReason as TraceStepMissingReason) || column.missingReason}）</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                "—"
              )}
              {output.columnsTruncated ? (
                <span className="text-fg-muted">
                  （列数 {output.columnCount ?? "—"}，已截断显示前 500 列）
                </span>
              ) : null}
            </div>
            <div>
              返回行数 <span className="tabular-nums">{output.rowCount ?? "—"}</span>
              {" · "}截断{" "}
              <span className="notranslate" translate="no">
                {output.truncated === null
                  ? "未采集"
                  : output.truncated
                    ? `已截断${output.limit != null ? `（上限 ${output.limit}）` : "（上限未提供）"}`
                    : "未截断"}
              </span>
              {" · "}字节数 <span className="tabular-nums">{output.bytes ?? "—"}</span>
            </div>
            {output.errorText || output.errorCode ? (
              <div data-testid="trace-step-output-error">
                {legacy ? (
                  <span className="pl-status-badge pl-status-partial mr-1">{TRACE_STEP_LEGACY_LABEL}</span>
                ) : null}
                错误文本{" "}
                <span className="notranslate font-mono" translate="no">
                  {output.errorText ?? output.errorCode}
                </span>
              </div>
            ) : null}
            {output.nextStepKind ? (
              <div>
                下一步提示{" "}
                <span className="notranslate" translate="no">{output.nextStepKind}</span>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="text-fg-muted" data-testid="trace-step-output-none">无输出摘要</div>
        )}
        <div className="text-fg-muted">
          记录观测时刻 <span className="notranslate" translate="no">{stepDto.observedAt}</span>
        </div>
      </section>
    </div>
  );
}

type StepQueryData = {
  total: number;
  entries: Array<{ id: number; trace?: TraceCallSummaryBlock & { step?: TraceStepDTO } }>;
};

/** Exact `eventId` single-step read; same StepDTO as the drawer and row expansion. */
export function TraceStepPanel({ eventId }: { eventId: number }) {
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; step: TraceStepDTO }
    | { status: "error"; message: string }
  >({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    const url = `/api/admin/audit?eventId=${eventId}&includeAuthFailures=0&limit=1&traceSchema=1&traceDetail=step`;
    void apiGet<StepQueryData>(url)
      .then((data) => {
        if (cancelled) return;
        const step = data.entries?.[0]?.trace?.step;
        if (!step) {
          setState({ status: "error", message: "单步详情暂不可用" });
          return;
        }
        setState({ status: "ready", step });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof Error && error.message ? error.message : "单步详情暂不可用";
        setState({ status: "error", message });
      });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  if (state.status === "loading") {
    return <div className="text-xs text-fg-muted" data-testid={`trace-step-loading-${eventId}`}>正在加载步骤详情…</div>;
  }
  if (state.status === "error") {
    return (
      <div className="text-xs text-fg-muted" data-testid={`trace-step-error-${eventId}`}>
        步骤详情暂不可用：{state.message}
      </div>
    );
  }
  return <TraceStepView step={state.step} />;
}

// ─── Completeness (D9 / E17) ────────────────────────────────────────────────

function HourBounds({ since, until }: { since: string; until: string }) {
  const sinceMs = Date.parse(since);
  const untilMs = Date.parse(until);
  if (Number.isNaN(sinceMs) || Number.isNaN(untilMs)) return null;
  const hourStart = Math.floor(sinceMs / 3_600_000) * 3_600_000;
  const hourEnd = Math.floor(untilMs / 3_600_000) * 3_600_000 + 3_600_000;
  return (
    <span className="text-fg-muted">
      （实际统计整点小时 <span className="notranslate" translate="no">{new Date(hourStart).toISOString()}</span>
      {" 至 "}
      <span className="notranslate" translate="no">{new Date(hourEnd).toISOString()}</span>）
    </span>
  );
}

export function TraceCompletenessNotices({
  completeness
}: {
  completeness: TraceReadCompleteness | null | undefined;
}) {
  if (!completeness) return null;
  const health = completeness.currentWriteHealth;
  const historical = completeness.historical;
  const evictions = completeness.evictions;

  const healthVisible = health
    && (health.unavailableReason || (health.failures ?? 0) > 0);
  const historicalVisible = historical
    && (historical.unavailableReason
      || (historical.missing ?? 0) > 0
      || (historical.duplicate ?? 0) > 0
      || (historical.noTerminal ?? 0) > 0
      || (historical.metadataOnly ?? 0) > 0
      || (historical.pendingWindows?.length ?? 0) > 0);
  const evictionsVisible = evictions
    && (evictions.unavailableReason || (evictions.ranges?.length ?? 0) > 0);

  if (!healthVisible && !historicalVisible && !evictionsVisible) return null;

  return (
    <div className="grid gap-2" data-testid="audit-trace-completeness">
      {healthVisible && health ? (
        <div className="pl-notice text-xs" data-testid="audit-trace-health-notice">
          当前写入健康：
          {health.unavailableReason
            ? "近期写入健康暂不可用"
            : `最近 ${health.windowMinutes} 分钟有 ${health.failures ?? 0} 次写入失败`}
          {"（观测时刻 "}
          <span className="notranslate" translate="no">{health.observedAt}</span>
          {"）"}
        </div>
      ) : null}
      {historicalVisible && historical ? (
        <div className="pl-notice grid gap-1 text-xs" data-testid="audit-trace-historical-notice">
          {historical.unavailableReason ? (
            <div>历史缺口暂不可用（观测时刻 <span className="notranslate" translate="no">{historical.observedAt}</span>）</div>
          ) : (
            <>
              <div>
                历史缺口：漏记 <span className="tabular-nums">{historical.missing ?? 0}</span>
                {" · "}重复 <span className="tabular-nums">{historical.duplicate ?? 0}</span>
                {" · "}缺终态 <span className="tabular-nums">{historical.noTerminal ?? 0}</span>
                {" · "}仅补元数据 <span className="tabular-nums">{historical.metadataOnly ?? 0}</span>
                <HourBounds since={historical.since} until={historical.until} />
              </div>
              {historical.pendingWindows?.length ? (
                <ul className="grid gap-0.5" data-testid="audit-trace-pending-windows">
                  {historical.pendingWindows.map((window, index) => (
                    <li key={`${window.since}-${index}`}>
                      待结算时段{" "}
                      <span className="notranslate" translate="no">{window.since}</span>
                      {" 至 "}
                      <span className="notranslate" translate="no">{window.until}</span>
                      {" · "}
                      {window.reason === "in_flight" ? "在途长连接" : "投影未追平"}
                      {window.earliestIngressAt ? (
                        <>
                          {" · "}最早入口{" "}
                          <span className="notranslate" translate="no">{window.earliestIngressAt}</span>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {evictionsVisible && evictions ? (
        <div className="pl-notice grid gap-1 text-xs" data-testid="audit-trace-evictions-notice">
          {evictions.unavailableReason ? (
            <div>辅助记录淘汰披露暂不可用（观测时刻 <span className="notranslate" translate="no">{evictions.observedAt}</span>）</div>
          ) : (
            <>
              <div>辅助记录淘汰：所选范围内有提前淘汰记录</div>
              <ul className="grid gap-0.5">
                {evictions.ranges.map((range) => (
                  <li key={range.maintenanceId} data-testid={`audit-trace-eviction-${range.maintenanceId}`}>
                    时间区间{" "}
                    <span className="notranslate" translate="no">{range.from ?? "—"}</span>
                    {" 至 "}
                    <span className="notranslate" translate="no">{range.to ?? "—"}</span>
                    {" · "}淘汰 <span className="tabular-nums">{range.count}</span> 条
                    {" · "}维护记录{" "}
                    <span className="notranslate" translate="no">{range.maintenanceId}</span>
                    {" · "}记录时刻{" "}
                    <span className="notranslate" translate="no">{range.observedAt}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

// ─── Access-class hidden notice (D2 / E1) ───────────────────────────────────

export function TraceHiddenAccessNotice({
  hiddenCounts,
  selected,
  onSelectAll
}: {
  hiddenCounts: TraceReadHiddenCounts | null | undefined;
  selected: TraceAccessClassFilter;
  onSelectAll: () => void;
}) {
  if (!hiddenCounts) return null;
  const text = TRACE_ACCESS_CLASS_HIDDEN_TEMPLATE(hiddenCounts, selected);
  if (!text) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted" data-testid="audit-trace-hidden-access">
      <span>{text}</span>
      <button
        type="button"
        className="pl-btn pl-btn--ghost text-xs h-6 px-1.5"
        data-testid="audit-trace-show-all-access-classes"
        onClick={onSelectAll}
      >
        切换到全部接入类别
      </button>
    </div>
  );
}

// ─── Facets (D3 / E3 / E4 / E11) ────────────────────────────────────────────

export type TraceFacetState =
  | { status: "loading" }
  | { status: "ready"; values: Array<{ value: string; count: number }> }
  | { status: "unavailable"; reason: string | null };

export type TraceFacetMap = Partial<Record<TraceFacetName, TraceFacetState>>;

function facetQueryString(
  view: "turns" | "calls",
  facet: TraceFacetName,
  traceRead: TraceReadBlock
): string {
  const params = new URLSearchParams();
  params.set("traceSchema", "1");
  params.set("view", view);
  params.set("facet", facet);
  params.set("readToken", traceRead.readToken);
  for (const [key, value] of Object.entries(traceRead.filters ?? {})) {
    if (value === null || value === undefined || value === "") continue;
    if (key === "readToken") continue;
    params.set(key, String(value));
  }
  return params.toString();
}

/**
 * Bounded facet reads bound to one list watermark. Stale responses are dropped
 * by generation; a 409 conflict triggers at most ONE whole-round refresh, after
 * which counts stay stale/not-updated with an explicit manual refresh.
 */
export function useTraceFacets(args: {
  view: "turns" | "calls" | null;
  traceRead: TraceReadBlock | null | undefined;
  filterSignature: string;
  requestListRefresh: () => void;
}) {
  const { view, traceRead, filterSignature } = args;
  const [facets, setFacets] = useState<TraceFacetMap>({});
  const [stale, setStale] = useState(false);
  const generationRef = useRef(0);
  const recoveryRef = useRef(0);
  const refreshRef = useRef(args.requestListRefresh);
  refreshRef.current = args.requestListRefresh;

  // New filter round: reset the single automatic-recovery allowance.
  useEffect(() => {
    recoveryRef.current = 0;
    setStale(false);
  }, [filterSignature]);

  const token = traceRead?.readToken ?? null;
  const issuedAt = traceRead?.watermark?.issuedAt ?? null;

  useEffect(() => {
    if (!view || !traceRead || !token) {
      setFacets({});
      return;
    }
    const generation = ++generationRef.current;
    const active: Array<{ gen: number; cancelled: boolean }> = [{ gen: generation, cancelled: false }];
    const cancelled = () => active[0]!.cancelled || generation !== generationRef.current;
    const initial: TraceFacetMap = {};
    for (const facet of TRACE_FACET_NAMES) initial[facet] = { status: "loading" };
    setFacets(initial);

    const queue: TraceFacetName[] = [...TRACE_FACET_NAMES];
    let conflictSeen = false;

    async function worker() {
      while (queue.length > 0) {
        if (cancelled()) return;
        const facet = queue.shift()!;
        try {
          const data = await apiGet<TraceReadFacetResponse>(
            `/api/admin/audit/facets?${facetQueryString(view!, facet, traceRead!)}`
          );
          if (cancelled()) return;
          setFacets((prev) => ({
            ...prev,
            [facet]: data.status === "ready"
              ? { status: "ready", values: data.values ?? [] }
              : { status: "unavailable", reason: data.reason ?? "unavailable" }
          }));
        } catch (error) {
          if (cancelled()) return;
          if (error instanceof ApiError && (error.code === TRACE_ERROR_CODES.VIEW_EXPIRED || error.code === TRACE_ERROR_CODES.VIEW_INVALIDATED)) {
            if (!conflictSeen) {
              conflictSeen = true;
              if (recoveryRef.current < 1) {
                recoveryRef.current += 1;
                refreshRef.current();
                return;
              }
              setStale(true);
              setFacets((prev) => {
                const next: TraceFacetMap = { ...prev };
                for (const name of TRACE_FACET_NAMES) {
                  next[name] = { status: "unavailable", reason: "view_invalidated" };
                }
                return next;
              });
              return;
            }
            return;
          }
          setFacets((prev) => ({
            ...prev,
            [facet]: {
              status: "unavailable",
              reason: error instanceof Error ? error.message : "read_failed"
            }
          }));
        }
      }
    }

    // Client concurrency cap: at most two facet requests per round.
    void Promise.all([worker(), worker()]);
    return () => {
      active[0]!.cancelled = true;
      generationRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, token, issuedAt]);

  const manualRefresh = useCallback(() => {
    recoveryRef.current = 0;
    setStale(false);
    refreshRef.current();
  }, []);

  return { facets, stale, manualRefresh };
}

export function TraceFacetPanel({
  facets,
  stale,
  onManualRefresh,
  selected,
  onSelect
}: {
  facets: TraceFacetMap;
  stale: boolean;
  onManualRefresh: () => void;
  selected: Partial<Record<TraceFacetName, string>>;
  onSelect: (facet: TraceFacetName, value: string) => void;
}) {
  const anyReady = TRACE_FACET_NAMES.some((facet) => facets[facet]?.status !== undefined);
  if (!anyReady) return null;
  return (
    <section className="pl-card grid gap-1.5 text-xs" data-testid="audit-trace-facets">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-fg-default">筛选计数</span>
        {stale ? (
          <>
            <span className="pl-status-badge pl-status-partial" data-testid="audit-trace-facets-stale">
              计数未更新
            </span>
            <button
              type="button"
              className="pl-btn pl-btn--secondary text-xs h-6 px-2"
              data-testid="audit-trace-facets-manual-refresh"
              onClick={onManualRefresh}
            >
              手动刷新
            </button>
          </>
        ) : null}
      </div>
      <div className="grid gap-1">
        {TRACE_FACET_NAMES.map((facet) => {
          const state = facets[facet];
          if (!state) return null;
          return (
            <div key={facet} className="flex flex-wrap items-center gap-1.5" data-testid={`audit-trace-facet-${facet}`}>
              <span className="text-fg-muted min-w-[8rem]">{TRACE_FACET_LABELS[facet]}</span>
              {state.status === "loading" ? (
                <span className="text-fg-muted">正在加载计数…</span>
              ) : state.status === "unavailable" ? (
                <span className="text-fg-muted" data-testid={`audit-trace-facet-unavailable-${facet}`}>
                  计数暂不可用（{state.reason === "cardinality_limit"
                    ? "取值过多"
                    : state.reason === "budget_exceeded"
                      ? "超出扫描预算"
                      : state.reason === "timeout"
                        ? "超过 2 秒"
                        : state.reason === "window_too_large"
                          ? "时间窗内调用过多"
                          : "读取失败"}）
                </span>
              ) : (
                state.values.map((item) => {
                  const active = selected[facet] === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      className={`pl-btn text-xs h-6 px-1.5 ${active ? "pl-btn--secondary" : "pl-btn--ghost"}`}
                      data-testid={`audit-trace-facet-option-${facet}-${item.value}`}
                      aria-pressed={active}
                      onClick={() => onSelect(facet, item.value)}
                    >
                      <span className="notranslate" translate="no">{item.value}</span>
                      {" "}
                      <span className="tabular-nums">{item.count}</span>
                    </button>
                  );
                })
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ─── Trace badges for list rows ─────────────────────────────────────────────

export function TraceAccessClassBadge({ accessClass }: { accessClass: TraceAccessClass }) {
  return (
    <span className="pl-status-badge pl-status-neutral" data-testid="audit-trace-access-class-badge">
      {TRACE_ACCESS_CLASS_LABELS[accessClass]}
    </span>
  );
}

export function TraceQuestionStateBadge({ state }: { state: string | undefined }) {
  if (!state) return null;
  const label = state in TRACE_QUESTION_STATE_LABELS
    ? TRACE_QUESTION_STATE_LABELS[state as keyof typeof TRACE_QUESTION_STATE_LABELS]
    : state;
  return (
    <span className="pl-status-badge pl-status-neutral" data-testid="audit-trace-question-state-badge">
      {label}
    </span>
  );
}

export function TraceTruncatedBadge({ value }: { value: string | undefined }) {
  if (!value) return null;
  const label = value in TRACE_TRUNCATED_LABELS
    ? TRACE_TRUNCATED_LABELS[value as keyof typeof TRACE_TRUNCATED_LABELS]
    : value;
  return <span className="pl-status-badge pl-status-neutral">{label}</span>;
}

export type { TraceTurnDetailBlock };
