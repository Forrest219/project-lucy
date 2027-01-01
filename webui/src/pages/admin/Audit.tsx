import { Fragment, startTransition, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { apiGet, ApiError } from "../../lib/apiClient";
import { adminAgentsIdentityQueryOptions } from "../../lib/displayQueryOptions";
import { copyTextWithToast } from "../../lib/clipboard";
import { formatConfigAuditTs } from "../../lib/configAuditLabels";
import { mergeObjectDetailSearch } from "../../lib/objectDetail";
import { useUrlMirroredField } from "../../lib/useUrlMirroredField";
import {
  useDebouncedSearchValue,
  useDebouncedStringTuple,
  useStablePage
} from "../../lib/useDebouncedSearchValue";
import type {
  Agent,
  AuditLogEntry,
  AuditPrimaryStatus,
  AuditResponse,
  AuditTurnDetailResponse,
  AuditTurnEntry,
  AuditTurnsResponse,
  ToolSearchMode
} from "../../lib/types";
import {
  isToolSearchMode,
  TOOL_SEARCH_MODE_LABELS,
  TOOL_SEARCH_MODES
} from "../../lib/mcpToolNames";
import {
  annotateToolEcho,
  expectedToolChannelScope,
  inspectToolFilterSearchParams,
  validateToolExportHeaders,
  type ExpectedToolExportContract,
  type ToolEchoMismatch,
  type ToolEchoRequest
} from "../../lib/auditToolFilterContract";
import { ToolNameEvidence } from "../../components/ToolNameEvidence";
import { callMonitorWindow } from "../../lib/callMonitorWindow";
import {
  classifyMonitorSnapshotError,
  classifyMonitorSnapshotResponseFailure,
  inspectMonitorSnapshotEntry,
  monitorSnapshotBlockedMessage,
  selectFreshRankingSnapshotRef,
  MONITOR_SNAPSHOT_PARAM,
  type MonitorSnapshotFailureReason,
  type MonitorRankingResponseLike
} from "../../lib/monitorSnapshotContract";
import { PageHeader } from "../../components/PageHeader";
import { AsyncRegion, asyncStatus } from "../../components/ui";
import { DecisionReasonCell } from "../../components/DecisionReasonCell";
import {
  AssociationRevisionTimeline,
  AuditStatusTriad,
  ClientCoveragePill,
  CredentialPrincipalCell,
  ReadonlySqlRowset,
  type AssociationRevisionTimelineItem
} from "../../components/audit-trust";
import {
  associationAxisFrom,
  coverageAxisFrom,
  executionAxisFrom,
  LEGACY_OUTCOME_LABELS,
  PRIMARY_STATUS_ORDER,
  primaryStatusLabel,
  primaryStatusPalette,
  sqlRowsetStatusFrom
} from "../../lib/auditTrust";
import {
  buildCallStoryLine,
  isConnectGradeTool,
  type CallStoryInput
} from "../../lib/audit-call-storyline";
import { ApiDownloadLink } from "../../components/ApiDownloadLink";
import type { DownloadApiFileHeaders, DownloadApiFileResult } from "../../lib/downloadApiFile";
import {
  TRACE_ACCESS_CLASS_LABELS,
  TRACE_DELIVERY_STATE_LABELS,
  TRACE_OUTCOME_LABELS,
  TRACE_QUESTION_STATE_LABELS,
  TRACE_SHAPE_LABELS,
  TRACE_SHAPE_VALUES,
  TRACE_SQL_EXEC_LABELS,
  TRACE_SQL_SENT_LABELS,
  TRACE_TRUNCATED_LABELS,
  TRACE_ACCESS_CLASS_FILTER_VALUES,
  TRACE_READ_UNAVAILABLE_CODE,
  TRACE_SCHEMA_UNSUPPORTED_CODE,
  type TraceAccessClassFilter,
  type TraceCallSummaryBlock,
  type TraceEntryListBlock,
  type TraceFacetName,
  type TraceReadBlock,
  type TraceResultShape,
  type TraceStepDTO,
  type TraceTurnDetailBlock
} from "../../lib/audit-inquiry-trace-contract";
import {
  TraceAccessClassBadge,
  TraceCompletenessNotices,
  TraceFacetPanel,
  TraceHiddenAccessNotice,
  TraceStepPanel,
  TraceStepView,
  useTraceFacets
} from "../../components/AuditTrace";
import { RuntimeDiagnosticsPanel } from "../../components/admin/RuntimeDiagnosticsPanel";

type TraceEntryLike = AuditTurnEntry & { trace?: TraceEntryListBlock };
type TraceTurnsData = AuditTurnsResponse & {
  traceRead?: TraceReadBlock;
  entries: TraceEntryLike[];
  __traceFallback?: boolean;
  __toolEchoMismatch?: ToolEchoMismatch | null;
};
type TraceCallEntryLike = AuditLogEntry & {
  trace?: TraceCallSummaryBlock & { step?: TraceStepDTO };
};
type TraceCallsData = AuditResponse & {
  traceRead?: TraceReadBlock;
  entries: TraceCallEntryLike[];
  __traceFallback?: boolean;
  __toolEchoMismatch?: ToolEchoMismatch | null;
};
type TraceTurnDetailData = AuditTurnDetailResponse & {
  trace?: TraceTurnDetailBlock;
  accessLogs: Array<AuditTurnDetailResponse["accessLogs"][number] & {
    trace?: TraceCallSummaryBlock;
  }>;
};

type ReadTokenAnchor = {
  view: AuditTab;
  filterSignature: string;
  readToken: string;
  canonicalFilters: Record<string, unknown>;
  mappingVersion: string | null;
};

const TRACE_QUERY_ERROR_CODES = new Set([
  "AUDIT_TIME_RANGE_EXCEEDED",
  "AUDIT_TRACE_WINDOW_TOO_LARGE",
  "AUDIT_TRACE_QUERY_INVALID",
  "AUDIT_QUERY_BUSY",
  "AUDIT_TRACE_READ_TIMEOUT",
  "AUDIT_TRACE_READ_OVERLOADED",
  "AUDIT_INVALID_TIMESTAMP",
  "AUDIT_INVALID_TIME_RANGE"
]);

function isNonRetryableTraceError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (classifyMonitorSnapshotError(error) !== null) {
    return true;
  }
  return error.status === 400 || error.httpStatus === 400 || error.retryable === false;
}

function traceQueryErrorText(error: ApiError): string {
  switch (error.code) {
    case "AUDIT_TIME_RANGE_EXCEEDED": {
      const detail = error.detail as Record<string, number> | undefined;
      return `查询时间窗超过 31 天上限（当前 ${detail?.requestedDays ?? "?"} 天），请缩小时间范围后重试。`;
    }
    case "AUDIT_TRACE_WINDOW_TOO_LARGE":
      return error.message || "所选时间窗内调用过多，请缩小时间范围或增加筛选条件后重试。";
    case "AUDIT_QUERY_BUSY":
      return `统计任务并发许可已用满，请 ${error.retryAfterSeconds ?? 3} 秒后重试。`;
    case "AUDIT_TRACE_READ_TIMEOUT":
      return "审计查询超时，请缩小时间窗或增加筛选条件后重试。";
    case "AUDIT_TRACE_READ_OVERLOADED":
      return "审计查询资源不足，请稍后重试。";
    case "AUDIT_TRACE_QUERY_INVALID":
      return error.message || "请求参数无效，请检查筛选条件后重试。";
    case "AUDIT_INVALID_TIMESTAMP":
      return error.message || "时间参数格式无效，请检查后重试。";
    case "AUDIT_INVALID_TIME_RANGE":
      return error.message || "开始时间不能晚于结束时间，请检查时间范围。";
    default:
      return error.message;
  }
}

async function fetchTraceWithLegacyFallback<T extends object>(
  traceUrl: string,
  legacyUrl: string,
  signal?: AbortSignal
): Promise<T> {
  const options = signal ? { signal } : undefined;
  try {
    return await apiGet<T>(traceUrl, options);
  } catch (error) {
    if (
      error instanceof ApiError
      && (error.code === TRACE_READ_UNAVAILABLE_CODE || error.code === TRACE_SCHEMA_UNSUPPORTED_CODE)
    ) {
      const legacy = await apiGet<T>(legacyUrl, options);
      return { ...legacy, __traceFallback: true } as T;
    }
    throw error;
  }
}

// 202608-01 — Trace / Evidence Kernel read model
type LucySpanTypeView =
  | "reindex"
  | "mcp_initialize"
  | "mcp_tools_list"
  | "mcp_tools_call"
  | "policy_decision"
  | "ktx_retrieval"
  | "sql_plan"
  | "sql_execute"
  | "eval_run"
  | "publish_gate"
  | "copilot_candidate";

type LucySpanStatusView = "ok" | "error" | "denied" | "running";

interface PolicyDecisionView {
  allowed: boolean;
  reason?: string;
  toolName?: string;
  permissionSnapshotHash?: string;
  matchedRule?: string;
  source?: "access_policy" | "rate_limit" | "tool_exposure" | "wiki_acl" | "other";
}

interface TraceEventView {
  id: number;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  spanType: LucySpanTypeView;
  actorKind: string;
  actorId?: string;
  status: LucySpanStatusView;
  startedAt: string;
  endedAt?: string;
  sessionId?: string;
  turnId?: string;
  requestId?: string;
  policyDecision?: PolicyDecisionView;
  artifactHashes: string[];
  metadata: Record<string, unknown>;
}

interface TraceEvidenceView {
  id: number;
  traceEventId?: number;
  traceId: string;
  evidenceKind: string;
  evidenceRef: string;
  evidenceVersion?: string;
  evidenceHash?: string;
  relation: "observed" | "used" | "denied_by" | "superseded" | "reviewer_override" | "promoted";
  metadata: Record<string, unknown>;
}

interface TraceResponse {
  ok: boolean;
  data?: { events: TraceEventView[]; evidence: TraceEvidenceView[] };
}

const STATUS_LABEL: Record<LucySpanStatusView, string> = {
  ok: "成功",
  error: "错误",
  denied: "拒绝",
  running: "进行中"
};

const RELATION_LABEL: Record<TraceEvidenceView["relation"], string> = {
  observed: "观测到",
  used: "被使用",
  denied_by: "被拒绝依据",
  superseded: "已替代",
  reviewer_override: "审核覆盖",
  promoted: "已晋升"
};

/**
 * Detect a metadata value that has already been redacted at write time by
 * the trace/evidence kernel. The kernel writes the literal string
 * "[REDACTED]" for sensitive keys (e.g. password, secret) and for value-side
 * patterns (e.g. "password=…", "Bearer …"). The viewer uses this to render
 * a tooltip on redacted entries so admins know the field was scrubbed,
 * without ever re-reading or re-displaying the underlying value.
 */
function isRedactedMarker(value: unknown): value is string {
  return typeof value === "string" && value === "[REDACTED]";
}

function isRedactedMetaKey(key: string): boolean {
  return (
    /(password|passwd|pwd|secret|api[-_]?key|authorization|credential|private[-_]?key|cert)/i.test(key) ||
    // Raw payload keys are also redacted in metadata, matching the
    // evidence_events.kind blacklist (raw_sql_ast | raw_token |
    // raw_result_row | full_question_payload) — keeping the surface
    // consistent so the kernel's "never store raw payloads" rule
    // also applies to span metadata.
    /^(raw_sql_ast|raw_token|raw_result_row|full_question_payload)$/i.test(key) ||
    // Token-like keys: redact any field whose name contains "token"
    // except the well-known semantic fields ("token_usage", "tokenCount",
    // "tokenLabel") which the kernel guarantees do not carry secrets.
    (/\btoken\b/i.test(key) &&
      !/token_(usage|count|label)|tokenusage|tokencount|tokenlabel/i.test(key))
  );
}

function formatPolicySource(source: PolicyDecisionView["source"]): string {
  if (!source) return "—";
  switch (source) {
    case "access_policy":
      return "访问策略";
    case "rate_limit":
      return "限流";
    case "tool_exposure":
      return "工具暴露控制";
    case "wiki_acl":
      return "Wiki ACL";
    case "other":
      return "其他";
    default:
      return source;
  }
}

function orderSpansByTopology(events: TraceEventView[]): TraceEventView[] {
  // Order: root spans first (parentSpanId == null) sorted by startedAt,
  // then descendants by startedAt. Within a sibling group preserve
  // startedAt order so the timeline reads top-to-bottom.
  const byId = new Map<string, TraceEventView>();
  for (const ev of events) byId.set(ev.spanId, ev);
  const sorted = [...events].sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""));
  const childrenOf = new Map<string | null, TraceEventView[]>();
  for (const ev of sorted) {
    const key = ev.parentSpanId && byId.has(ev.parentSpanId) ? ev.parentSpanId : null;
    const list = childrenOf.get(key) ?? [];
    list.push(ev);
    childrenOf.set(key, list);
  }
  const ordered: TraceEventView[] = [];
  const visit = (parentKey: string | null) => {
    const list = childrenOf.get(parentKey) ?? [];
    for (const ev of list) {
      ordered.push(ev);
      visit(ev.spanId);
    }
  };
  visit(null);
  return ordered;
}

function groupEvidenceByKind(evidence: TraceEvidenceView[]): Array<[string, TraceEvidenceView[]]> {
  const grouped = new Map<string, TraceEvidenceView[]>();
  for (const ev of evidence) {
    const list = grouped.get(ev.evidenceKind) ?? [];
    list.push(ev);
    grouped.set(ev.evidenceKind, list);
  }
  // Sort: largest group first, then alpha
  return Array.from(grouped.entries()).sort((a, b) => {
    if (b[1].length !== a[1].length) return b[1].length - a[1].length;
    return a[0].localeCompare(b[0]);
  });
}

function MetaEntryRow({ entryKey, value }: { entryKey: string; value: unknown }) {
  return (
    <>
      <span className="pl-trace-detail-meta-key">{entryKey}</span>
      <MetaValue value={value} keyName={entryKey} />
    </>
  );
}

function MetaValue({ value, keyName }: { value: unknown; keyName: string }) {
  if (isRedactedMarker(value) || isRedactedMetaKey(keyName)) {
    return (
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <span className="pl-trace-detail-meta-redacted" data-testid={`trace-meta-redacted-${keyName}`}>
            [REDACTED]
          </span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            className="rounded bg-fg-default px-2 py-1 text-xs text-bg-base shadow-card"
            sideOffset={4}
            data-testid={`trace-meta-redacted-tooltip-${keyName}`}
          >
            敏感字段已在写入 trace 时脱敏,无法在此查看原值。
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    );
  }
  if (value === null || value === undefined) {
    return <span className="pl-trace-detail-meta-value text-fg-muted">—</span>;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return <span className="pl-trace-detail-meta-value">{String(value)}</span>;
  }
  return (
    <code className="pl-trace-detail-meta-value break-all rounded bg-bg-muted px-1.5 py-0.5 text-[11px]">
      {JSON.stringify(value)}
    </code>
  );
}

function PolicyBlock({ policy }: { policy: PolicyDecisionView }) {
  const allowedClass = policy.allowed
    ? "pl-trace-detail-policy-allowed"
    : "pl-trace-detail-policy-denied";
  return (
    <div className="pl-trace-detail-policy" data-testid="trace-span-policy">
      <div className="pl-trace-detail-policy-title text-xs font-semibold text-fg-muted">策略裁决</div>
      <div className={allowedClass} data-testid="trace-span-policy-allowed">
        {policy.allowed ? "✓ 允许" : "✗ 拒绝"}
      </div>
      {policy.source ? (
        <div className="pl-trace-detail-policy-row">
          <span className="pl-trace-detail-policy-key">来源</span>
          <span className="pl-trace-detail-policy-value" data-testid="trace-span-policy-source">
            {formatPolicySource(policy.source)}
          </span>
        </div>
      ) : null}
      {policy.matchedRule ? (
        <div className="pl-trace-detail-policy-row">
          <span className="pl-trace-detail-policy-key">规则</span>
          <span className="pl-trace-detail-policy-value">{policy.matchedRule}</span>
        </div>
      ) : null}
      {policy.reason ? (
        <div className="pl-trace-detail-policy-row">
          <span className="pl-trace-detail-policy-key">原因</span>
          <span className="pl-trace-detail-policy-value">{policy.reason}</span>
        </div>
      ) : null}
      {policy.toolName ? (
        <div className="pl-trace-detail-policy-row">
          <span className="pl-trace-detail-policy-key">工具</span>
          <span className="pl-trace-detail-policy-value">{policy.toolName}</span>
        </div>
      ) : null}
      {policy.permissionSnapshotHash ? (
        <div className="pl-trace-detail-policy-row">
          <span className="pl-trace-detail-policy-key">快照</span>
          <span className="pl-trace-detail-policy-value">{policy.permissionSnapshotHash}</span>
        </div>
      ) : null}
    </div>
  );
}

function SpanBlock({ event, isRoot }: { event: TraceEventView; isRoot: boolean }) {
  const statusClass =
    event.status === "ok"
      ? "pl-status-done"
      : event.status === "denied"
        ? "pl-status-partial"
        : event.status === "error"
          ? "pl-status-validation_failed"
          : "pl-status-pending";
  const artifactHashes = event.artifactHashes ?? [];
  const metaEntries = Object.entries(event.metadata ?? {});
  return (
    <div
      className={isRoot ? "pl-trace-detail-span-root" : "pl-trace-detail-span"}
      data-testid={`trace-span-${event.spanId}`}
      data-span-type={event.spanType}
      data-span-status={event.status}
    >
      <div className="pl-trace-detail-span-header">
        <span className="pl-trace-detail-span-type notranslate" translate="no">
          {event.spanType}
        </span>
        <span className={`pl-status-badge ${statusClass}`}>{STATUS_LABEL[event.status]}</span>
        <span className="text-fg-muted font-mono notranslate" translate="no">
          {event.spanId}
        </span>
        {event.actorId ? (
          <span className="text-fg-muted">
            · <span className="notranslate" translate="no">{event.actorKind}</span>{" "}
            <span className="notranslate" translate="no">
              {event.actorId}
            </span>
          </span>
        ) : null}
        <span className="ml-auto text-fg-muted">
          {event.startedAt ? new Date(event.startedAt).toLocaleString("zh-CN") : "—"}
          {event.endedAt ? ` → ${new Date(event.endedAt).toLocaleTimeString("zh-CN")}` : ""}
        </span>
      </div>
      {event.policyDecision ? <PolicyBlock policy={event.policyDecision} /> : null}
      {artifactHashes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1" data-testid="trace-span-artifacts">
          <span className="text-fg-muted">Artifact:</span>
          {artifactHashes.map((hash) => (
            <span key={hash} className="pl-trace-detail-hash notranslate" translate="no" title={hash}>
              {hash.slice(0, 16)}…
            </span>
          ))}
        </div>
      ) : null}
      {metaEntries.length > 0 ? (
        <div className="pl-trace-detail-meta-grid">
          {metaEntries.map(([key, value]) => (
            <MetaEntryRow key={key} entryKey={key} value={value} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Read-only trace inspector. Renders the kernel view model in a right-side
 * Drawer; never raw args, raw SQL AST, or full question payload. P0-CLOSE-01
 * upgrades the inline disclosure to a Drawer so admins can explain a single
 * access decision (allowed/denied) from the audit page alone, without
 * falling back to the API. Pairs with /api/admin/trace/events.
 */
export function TraceLink({ traceId }: { traceId: string }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["admin", "trace", "events", traceId],
    queryFn: () => apiGet<TraceResponse>(`/api/admin/trace/events?traceId=${encodeURIComponent(traceId)}`),
    enabled: open && Boolean(traceId)
  });

  const orderedSpans = useMemo(
    () => (query.data?.data ? orderSpansByTopology(query.data.data.events) : []),
    [query.data]
  );
  const evidenceGroups = useMemo(
    () => (query.data?.data ? groupEvidenceByKind(query.data.data.evidence) : []),
    [query.data]
  );
  const totalSpans = query.data?.data?.events.length ?? 0;
  const totalEvidence = query.data?.data?.evidence.length ?? 0;

  return (
    <span className="ml-2">
      <Dialog.Root onOpenChange={setOpen} open={open}>
        <Dialog.Trigger asChild>
          <button
            type="button"
            className="pl-btn pl-btn--ghost text-xs"
            data-testid={`audit-trace-link-${traceId}`}
          >
            查看 Trace
          </button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="pl-trace-detail-overlay" />
          <Dialog.Content
            className="pl-trace-detail-content"
            aria-describedby={`trace-detail-${traceId}-desc`}
            data-testid={`audit-trace-drawer-${traceId}`}
          >
            <header className="pl-trace-detail-header pl-trace-detail-header--toolbar">
              <div>
                <Dialog.Title className="pl-trace-detail-title" data-testid="trace-detail-title">
                  Trace 详情
                </Dialog.Title>
                <p
                  className="pl-trace-detail-trace-id notranslate font-mono text-xs text-fg-muted"
                  translate="no"
                  data-testid="trace-detail-trace-id"
                >
                  {traceId}
                </p>
                <Dialog.Description
                  id={`trace-detail-${traceId}-desc`}
                  className="pl-trace-detail-subtitle"
                >
                  只读核查链路 · {totalSpans}{" "}
                  <span className="notranslate" translate="no">
                    Span
                  </span>{" "}
                  · {totalEvidence}{" "}
                  <span className="notranslate" translate="no">
                    Evidence
                  </span>
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="pl-btn pl-btn--ghost pl-trace-detail-close text-xs"
                  data-testid="trace-detail-close"
                  aria-label="关闭 Trace 详情"
                >
                  关闭
                </button>
              </Dialog.Close>
            </header>

            {query.isLoading ? (
              <div data-testid="trace-detail-loading">
                <AsyncRegion status="pending" label="Trace 详情" minHeight={160} />
              </div>
            ) : null}
            {query.error ? (
              <div className="pl-notice pl-status-validation_failed" data-testid="trace-detail-error">
                Trace 加载失败:{(query.error as Error).message}
              </div>
            ) : null}
            {query.data?.data ? (
              <>
                {orderedSpans.length === 0 && evidenceGroups.length === 0 ? (
                  <div className="pl-audit-drawer-empty" data-testid="trace-detail-empty">
                    该 Trace 暂无 Span 或 Evidence 记录。
                  </div>
                ) : null}
                {orderedSpans.length > 0 ? (
                  <section className="pl-trace-detail-section" data-testid="trace-detail-spans">
                    <h3 className="pl-trace-detail-section-title">有序 Span</h3>
                    {orderedSpans.map((event) => (
                      <SpanBlock
                        key={event.spanId}
                        event={event}
                        isRoot={!event.parentSpanId}
                      />
                    ))}
                  </section>
                ) : null}
                {evidenceGroups.length > 0 ? (
                  <section className="pl-trace-detail-section" data-testid="trace-detail-evidence">
                    <h3 className="pl-trace-detail-section-title">
                      <span className="notranslate" translate="no">
                        Evidence Ref
                      </span>
                    </h3>
                    {evidenceGroups.map(([kind, list]) => (
                      <div key={kind} className="pl-trace-detail-evidence-group">
                        <h4 className="text-xs font-semibold text-fg-muted">
                          <span className="notranslate" translate="no">
                            {kind}
                          </span>{" "}
                          · {list.length}
                        </h4>
                        {list.map((ev) => (
                          <div
                            key={ev.id}
                            className="pl-trace-detail-evidence-row"
                            data-testid={`trace-evidence-${ev.id}`}
                          >
                            <span
                              className="pl-trace-detail-evidence-kind notranslate"
                              translate="no"
                            >
                              {ev.evidenceKind}
                            </span>
                            <span className="pl-trace-detail-evidence-relation">
                              {RELATION_LABEL[ev.relation] ?? ev.relation}
                            </span>
                            <span
                              className="pl-trace-detail-evidence-ref notranslate"
                              translate="no"
                              title={ev.evidenceRef}
                            >
                              {ev.evidenceRef}
                            </span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </section>
                ) : null}
              </>
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </span>
  );
}

/**
 * 旧三桶 outcome。**只作 legacy 直方图**，不作为执行状态展示
 * （B27 / Spec §4.3(a) 规则 9：旧 `outcome=ok` 不推定成功）。
 * 执行状态一律用八桶 `primaryStatus` + 三条独立判断轴。
 */
const OUTCOME_LABELS = LEGACY_OUTCOME_LABELS;
const PAGE_SIZE = 50;

function playgroundReplayHref(entry: Pick<AuditLogEntry, "userId" | "tool" | "argsSummary">): string {
  const params = new URLSearchParams({
    agentId: entry.userId ?? "",
    tool: entry.tool ?? "",
    mode: "dry-run"
  });
  if (entry.argsSummary && typeof entry.argsSummary === "object") {
    try {
      params.set("args", JSON.stringify(entry.argsSummary));
    } catch {
      // ignore non-serializable args
    }
  }
  return `/admin/mcp-playground?${params.toString()}`;
}
type AuditTab = "turns" | "calls";
type WindowHours = 1 | 24 | 168 | 720;
type RangePreset = "1h" | "24h" | "7d" | "30d";
type TimePreset = "1h" | "24h" | "7d" | "30d" | "today" | "custom";

const TIME_PRESET_LABELS: Record<TimePreset, string> = {
  "1h": "近 1 小时",
  "24h": "近 24 小时",
  "7d": "近 7 天",
  "30d": "近 30 天",
  "today": "今日",
  "custom": "自定义"
};

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes} m ${seconds} s`;
}

/** Spec 106 + Spec 165: prefer `range=1h|24h|7d|30d`; accept legacy `hours=1|24|168|720`. */
function parseRangePreset(searchParams: URLSearchParams): RangePreset {
  const range = searchParams.get("range");
  if (range === "1h" || range === "24h" || range === "7d" || range === "30d") return range;
  const hours = searchParams.get("hours");
  if (hours === "1") return "1h";
  if (hours === "24") return "24h";
  if (hours === "168") return "7d";
  if (hours === "720") return "30d";
  return "24h";
}

function rangeToHours(range: RangePreset): WindowHours {
  if (range === "1h") return 1;
  if (range === "24h") return 24;
  if (range === "30d") return 720;
  return 168;
}

function sinceForRange(range: RangePreset, now = new Date()): string {
  if (range === "30d") {
    return toLocalDateTimeValue(new Date(callMonitorWindow("30d", now).since));
  }
  return sinceLocalFromHours(rangeToHours(range), now);
}

/** Spec 106: prefer `view=turns|calls`; accept legacy `tab=`. */
function parseAuditView(searchParams: URLSearchParams): AuditTab {
  const view = searchParams.get("view");
  if (view === "calls" || view === "turns") return view;
  const tab = searchParams.get("tab");
  return tab === "calls" ? "calls" : "turns";
}

/** Convert an absolute URL bound (ISO, including ms) to the local input display value. */
function absoluteBoundToLocalInput(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return undefined;
  return toLocalDateTimeValue(date);
}

/** Local `YYYY-MM-DDTHH:mm` for datetime-local inputs (browser timezone). */
function toLocalDateTimeValue(date: Date): string {
  const localMs = date.getTime() - date.getTimezoneOffset() * 60_000;
  return new Date(localMs).toISOString().slice(0, 16);
}

function sinceLocalFromHours(hours: WindowHours, now = new Date()): string {
  const d = new Date(now.getTime());
  d.setHours(d.getHours() - hours, 0, 0, 0);
  return toLocalDateTimeValue(d);
}

/** Convert datetime-local value to UTC ISO for API / CSV. */
function localDateTimeValueToIso(value: string): string | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString();
}

function AuditDateTime({ value }: { value: string }) {
  const formatted = formatConfigAuditTs(value);
  const lastSpace = formatted.lastIndexOf(" ");
  const date = lastSpace > 0 ? formatted.slice(0, lastSpace) : formatted;
  const time = lastSpace > 0 ? formatted.slice(lastSpace + 1) : "—";
  return (
    <span className="pl-audit-date-time">
      <span data-part="date">{date}</span>
      <span data-part="time">{time}</span>
    </span>
  );
}

function formatAgentLabel(agentId: string, nameById: Map<string, string>): string {
  const name = nameById.get(agentId);
  if (!name || name === agentId) return agentId;
  return `${name} (${agentId})`;
}

/** Resolve filter text to a single agent id when name/id uniquely matches. */
function resolveAgentFilterParam(input: string, agents: Array<Pick<Agent, "id" | "name">>): string {
  const needle = input.trim().toLowerCase();
  if (!needle) return "";
  const exactId = agents.find((agent) => agent.id.toLowerCase() === needle);
  if (exactId) return exactId.id;
  const exactName = agents.find((agent) => agent.name.toLowerCase() === needle);
  if (exactName) return exactName.id;
  const partial = agents.filter(
    (agent) => agent.id.toLowerCase().includes(needle) || agent.name.toLowerCase().includes(needle)
  );
  if (partial.length === 1) return partial[0].id;
  return input.trim();
}

function CopyableId({ value, testId, label, shortDisplay = false }: { value: string; testId: string; label: string; shortDisplay?: boolean }) {
  const displayValue = shortDisplay && value.length > 14
    ? `${value.slice(0, 12)}…`
    : value;
  return (
    <button
      type="button"
      className="pl-audit-id-copy notranslate font-mono text-xs text-fg-body"
      translate="no"
      title={value}
      aria-label={`复制${label} ${value}`}
      data-testid={testId}
      onClick={(event) => {
        event.stopPropagation();
        void copyTextWithToast(value, {
          successMessage: `已复制${label}`,
          failureMessage: "复制失败，请重试"
        });
      }}
    >
      {displayValue}
    </button>
  );
}

/**
 * 涉及数据表清单。
 *
 * E7：**不截断**、不写「等 N 个」——完整清单必须可见（可复制）。
 * 单表直接显示；多表用换行 + 分隔符逐个列出。
 */
function formatTablesCell(sources: AuditTurnEntry["sources"]): string {
  const tables = sources.map((s) => s.physicalTable).filter(Boolean);
  if (tables.length === 0) return "—";
  return tables.join("、");
}

/**
 * 问询行的八桶主状态（非零桶，按八桶固定顺序）。
 *
 * 一次问询聚合多次调用，因此**不合成单一结论** —— 逐桶列出真实计数。
 * 历史行没有 primary_status 时，八桶全部落在 `unknown`。
 */
function turnStatusBuckets(entry: AuditTurnEntry): Array<{ bucket: AuditPrimaryStatus; count: number }> {
  const counts = entry.primaryStatusSummary;
  if (!counts) return [];
  return PRIMARY_STATUS_ORDER.map((bucket) => ({ bucket, count: counts[bucket] ?? 0 })).filter(
    (item) => item.count > 0
  );
}

const TURN_SOURCE_FILTER_TITLE =
  "来源类型：用户原始问询为客户端上报。没有原文的查数问询摘要固定为「未上报问询原文」，会话访问以「会话建立：」开头。两者都不等同于用户原话。";

/** Spec 135: ID-like input routes to `key`; free text routes to turnSearch / tableSearch. */
function looksLikeIdQuery(raw: string): boolean {
  const value = raw.trim();
  if (!value) return false;
  if (/^lucy_/i.test(value)) return true;
  if (/^(inf_|turn_)/i.test(value)) return true;
  if (/^\d+$/.test(value)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    return true;
  }
  return false;
}

function inquiryKindLabel(kind: AuditTurnEntry["inquiryKind"]): string {
  if (kind === "real") return "真实问询";
  if (kind === "unreported_query") return "未上报问询";
  if (kind === "session_visit") return "会话访问";
  return "—";
}

function accessGradeLabel(grade: AuditLogEntry["accessGrade"]): string {
  switch (grade) {
    case "connect":
      return "连接";
    case "browse":
      return "浏览";
    case "prepare":
      return "准备";
    case "ask":
      return "问询动作";
    case "query":
      return "查数";
    case "control":
      return "运维操作";
    case "unclassified":
      return "未分级";
    default:
      return "—";
  }
}

function TurnSourceBadge({ source }: { source: AuditTurnEntry["source"] }) {
  if (source === "reported") {
    return <span className="pl-status-badge pl-status-done">已上报问询</span>;
  }
  return (
    <span className="pl-status-badge pl-status-partial" title="没有客户端上报的原文，不等同于用户原话">
      推断问询
    </span>
  );
}

function toCallStoryInput(log: {
  tool?: string | null;
  accessGrade?: CallStoryInput["accessGrade"];
  tables?: string[];
  argsSummary?: Record<string, unknown>;
  outcome?: string;
  decisionReason?: string;
  errorDetail?: string;
  responseRowCount?: number;
}): CallStoryInput {
  return {
    tool: log.tool ?? "",
    accessGrade: log.accessGrade,
    tables: log.tables,
    argsSummary: log.argsSummary,
    outcome: log.outcome,
    decisionReason: log.decisionReason,
    errorDetail: log.errorDetail,
    responseRowCount: log.responseRowCount
  };
}

function TurnDetailDrawer({
  turnId,
  hours,
  open,
  onOpenChange,
  agentNameById,
  onNavigateTurn
}: {
  turnId: string | null;
  hours: WindowHours;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentNameById: Map<string, string>;
  onNavigateTurn?: (turnId: string) => void;
}) {
  const [showConnectCalls, setShowConnectCalls] = useState(false);
  const [expandedCallId, setExpandedCallId] = useState<number | null>(null);
  const [stepLimit, setStepLimit] = useState(50);
  const [nextLimit, setNextLimit] = useState(20);
  useEffect(() => {
    setStepLimit(50);
    setNextLimit(20);
    setExpandedCallId(null);
  }, [turnId]);
  const detailQueryString = buildQuery({
    traceSchema: "1",
    hours,
    stepLimit,
    stepOffset: 0,
    nextLimit,
    nextOffset: 0
  });
  const query = useQuery({
    queryKey: ["admin", "audit", "turn", turnId, hours, stepLimit, nextLimit],
    queryFn: () =>
      fetchTraceWithLegacyFallback<TraceTurnDetailData>(
        `/api/admin/audit/turns/${encodeURIComponent(turnId ?? "")}${detailQueryString}`,
        `/api/admin/audit/turns/${encodeURIComponent(turnId ?? "")}?hours=${hours}`
      ),
    enabled: open && Boolean(turnId)
  });
  const detail = query.data;
  const detailErrorCode = query.error instanceof ApiError ? query.error.code : null;
  const trace = detail?.trace;
  const drawerSources = Array.isArray(detail?.sources)
    ? (detail.sources as Array<{ connectionId?: string; physical_table?: string; physicalTable?: string }>)
    : [];
  const visibleTurnCalls = useMemo(() => {
    const logs = detail?.accessLogs ?? [];
    return showConnectCalls ? logs : logs.filter((log) => !isConnectGradeTool(log.tool));
  }, [detail?.accessLogs, showConnectCalls]);
  // 关联修订（只读）。历史更正**不改写原始账本**，因此这里展示时间线，
  // 最新一条是生效视图，更早的是历史。
  const revisionsQuery = useQuery({
    queryKey: ["admin", "audit", "association-revisions", turnId],
    queryFn: () =>
      apiGet<{ data: AssociationRevisionTimelineItem[] }>(
        `/api/admin/audit/association-revisions?originalTurnId=${encodeURIComponent(turnId ?? "")}&limit=50`
      ),
    enabled: open && Boolean(turnId)
  });
  const revisions = revisionsQuery.data?.data ?? [];
  // 最早一条修订的 pre-image = 准入时记录的原始关联状态（不可变）。
  const originalAssociation = revisions.length > 0 ? revisions[revisions.length - 1]?.originalAssociationStatus ?? null : null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="pl-trace-detail-overlay" />
        <Dialog.Content className="pl-trace-detail-content" data-testid="audit-turn-drawer">
          <header className="pl-trace-detail-header pl-trace-detail-header--toolbar">
            <div>
              <Dialog.Title className="pl-trace-detail-title">问询详情</Dialog.Title>
              <Dialog.Description className="pl-trace-detail-subtitle">
                {detail?.userId ? (
                  <>
                    <span className="notranslate" translate="no">{formatAgentLabel(detail.userId, agentNameById)}</span>
                    {detail.source ? <> · <TurnSourceBadge source={detail.source} /></> : null}
                  </>
                ) : "正在加载…"}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="pl-btn pl-btn--ghost pl-trace-detail-close text-xs" aria-label="关闭问询详情" data-testid="audit-turn-drawer-close">
                关闭
              </button>
            </Dialog.Close>
          </header>

          {!detail ? (
            <>
              <AsyncRegion
                status={asyncStatus(query)}
                label="问询详情"
                error={query.error}
                onRetry={() => void query.refetch()}
                minHeight={160}
              />
              {detailErrorCode === "AUDIT_RECORD_NOT_FOUND" ? (
                <div className="pl-notice text-xs" data-testid="audit-turn-drawer-expired">
                  记录已过期或不存在
                </div>
              ) : null}
            </>
          ) : null}

          {detail ? (
            <>
              {detail.source === "inferred" ? (
                <section className="pl-card text-xs text-fg-muted" data-testid="audit-turn-inferred-disclaimer">
                  没有客户端上报的原文。问询摘要不是用户原话，涉及的数据表见明细。
                </section>
              ) : null}

              {trace ? (
                <section className="pl-card grid gap-1.5 text-xs" data-testid="audit-turn-question-card">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-fg-default">原话</span>
                    <TraceAccessClassBadge accessClass={trace.accessClass} />
                    <span className="pl-status-badge pl-status-neutral" data-testid="audit-turn-question-state">
                      {TRACE_QUESTION_STATE_LABELS[trace.question.state]}
                    </span>
                  </div>
                  {trace.question.state === "reported" ? (
                    trace.question.text !== null ? (
                      <>
                        <pre
                          className="whitespace-pre-wrap break-words font-sans text-sm text-fg-default"
                          data-testid="audit-turn-question-text"
                        >
                          {trace.question.text}
                        </pre>
                        {trace.question.truncated ? (
                          <div className="text-fg-muted" data-testid="audit-turn-question-truncated">
                            原文已被截断，原始长度{" "}
                            <span className="tabular-nums">{trace.question.originalCodePointLength ?? "未知"}</span>{" "}
                            码点
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <div className="text-fg-muted" data-testid="audit-turn-question-unreported">
                        未上报问询原文
                      </div>
                    )
                  ) : trace.question.state === "suppressed" ? (
                    <div className="text-fg-muted" data-testid="audit-turn-question-suppressed">
                      原文未存储（预览开关关闭）
                    </div>
                  ) : trace.question.state === "legacy" ? (
                    <div className="text-fg-muted" data-testid="audit-turn-question-legacy">
                      改造前记录，未采集
                    </div>
                  ) : (
                    <div className="text-fg-muted" data-testid="audit-turn-question-unreported">
                      未上报问询原文
                    </div>
                  )}
                </section>
              ) : null}

              {trace ? (
                <section className="pl-card grid gap-1.5 text-xs" data-testid="audit-turn-chain-card">
                  <div className="text-sm font-semibold text-fg-default">追问关系</div>
                  <div className="flex flex-wrap items-center gap-2" data-testid="audit-turn-chain-previous">
                    {trace.previous ? (
                      <>
                        {trace.previous.relation === "follow_up" ? (
                          <span>
                            追问自：问询 ID{" "}
                            <span className="tabular-nums" data-testid="audit-turn-previous-inquiry-no">
                              {trace.previous.inquiryNo ?? "—"}
                            </span>
                          </span>
                        ) : (
                          <span>
                            同会话前序：问询 ID{" "}
                            <span className="tabular-nums" data-testid="audit-turn-previous-inquiry-no">
                              {trace.previous.inquiryNo ?? "—"}
                            </span>
                            （关系未声明）
                          </span>
                        )}
                        {trace.previous.expired ? (
                          <span className="pl-status-badge pl-status-partial" data-testid="audit-turn-previous-expired">
                            前序已过期
                          </span>
                        ) : trace.previous.correlationKey && onNavigateTurn ? (
                          <button
                            type="button"
                            className="pl-btn pl-btn--ghost text-xs h-6 px-1.5"
                            data-testid="audit-turn-previous-jump"
                            onClick={() => onNavigateTurn(trace.previous!.correlationKey!)}
                          >
                            查看前序
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-fg-muted">无前序</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2" data-testid="audit-turn-chain-next">
                    <span className="text-fg-muted">后续追问</span>
                    {trace.next.length === 0 ? (
                      <span className="text-fg-muted">无</span>
                    ) : (
                      trace.next.map((ref, index) => (
                        ref.expired || !ref.correlationKey || !onNavigateTurn ? (
                          <span key={`${ref.correlationKey ?? "next"}-${index}`}>
                            问询 ID <span className="tabular-nums">{ref.inquiryNo ?? "—"}</span>
                          </span>
                        ) : (
                          <button
                            key={`${ref.correlationKey}-${index}`}
                            type="button"
                            className="pl-btn pl-btn--ghost text-xs h-6 px-1.5"
                            data-testid={`audit-turn-next-jump-${ref.inquiryNo ?? index}`}
                            onClick={() => onNavigateTurn(ref.correlationKey!)}
                          >
                            问询 ID{" "}
                            <span className="tabular-nums">
                              {ref.inquiryNo ?? "—"}
                            </span>
                          </button>
                        )
                      ))
                    )}
                    {trace.nextPage?.hasMore ? (
                      <button
                        type="button"
                        className="pl-btn pl-btn--ghost text-xs h-6 px-1.5"
                        data-testid="audit-turn-next-more"
                        onClick={() => setNextLimit((value) => Math.min(100, value + 20))}
                      >
                        加载更多后续追问（共 {trace.nextPage.total} 条）
                      </button>
                    ) : null}
                  </div>
                </section>
              ) : null}

              <section className="pl-card grid gap-2 text-xs" data-testid="audit-turn-meta-card">
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-fg-muted">
                  <span data-testid="audit-turn-kind">问询种类 {inquiryKindLabel(detail.inquiryKind)}</span>
                  <span className="inline-flex items-center gap-1">
                    问询 ID
                    {detail.inquiryNo != null ? (
                      <CopyableId
                        value={String(detail.inquiryNo)}
                        testId="audit-turn-drawer-inquiry-no"
                        label="问询 ID"
                      />
                    ) : (
                      "—"
                    )}
                  </span>
                  <span>
                    关联键{" "}
                    <span className="notranslate" translate="no" data-testid="audit-turn-correlation-key">
                      {detail.correlationKey ?? detail.id}
                    </span>
                  </span>
                  {detail.startedAt || detail.createdAt ? (
                    <span>开始 {formatConfigAuditTs(detail.startedAt ?? detail.createdAt ?? "")}</span>
                  ) : null}
                  {detail.endedAt ? <span>结束 {formatConfigAuditTs(detail.endedAt)}</span> : null}
                  {detail.client ? (
                    <span>客户端 <span className="notranslate" translate="no">{detail.client}</span></span>
                  ) : null}
                  {detail.sessionId ? (
                    <span>会话 ID <span className="notranslate" translate="no">{detail.sessionId}</span></span>
                  ) : null}
                  {typeof detail.linkedCallCount === "number" ? (
                    <span>关联调用 {detail.linkedCallCount}</span>
                  ) : null}
                  {typeof detail.businessCallCount === "number" ? (
                    <span>工具调用 {detail.businessCallCount}</span>
                  ) : null}
                </div>
              </section>

              {(detail.inquiryKind === "session_visit" || detail.questionSummary || detail.questionPreview) ? (
                <section className="pl-card grid gap-2" data-testid="audit-turn-summary-card">
                  <h3 className="text-sm font-semibold text-fg-default">问询摘要</h3>
                  <p className="text-sm text-fg-muted">
                    {detail.inquiryKind === "session_visit"
                      ? "这次只有会话访问，没有问句。"
                      : (detail.questionPreview ?? detail.questionSummary)}
                  </p>
                </section>
              ) : null}

              {/* 关联修订时间线（只读）。历史更正**不改写原始账本**：
                  生效视图与历史修订分开展示，准入时的原始状态单列。 */}
              <section className="pl-card grid gap-2" data-testid="audit-turn-association-revisions">
                <h3 className="text-sm font-semibold text-fg-default">关联修订</h3>
                <AssociationRevisionTimeline
                  revisions={revisions}
                  originalFromAccessLog={originalAssociation}
                />
              </section>

              {drawerSources.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="audit-turn-tables-inline">
                  <span className="text-fg-muted whitespace-nowrap">触达表：</span>
                  {/* E7：默认**全部展开**，不再截断为前 4 个、不写「+N 更多」。
                      完整清单必须可见（管理员要据此判断范围）。 */}
                  {drawerSources.map((source, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 rounded bg-bg-muted px-2 py-0.5 font-mono text-fg-default notranslate"
                      translate="no"
                    >
                      {source.connectionId ? <span className="text-fg-muted">{source.connectionId} ·</span> : null}
                      <span>{source.physicalTable ?? source.physical_table ?? "—"}</span>
                    </span>
                  ))}
                  <button
                    type="button"
                    className="pl-btn pl-btn--ghost text-xs h-6 px-1.5"
                    data-testid="audit-turn-tables-copy"
                    onClick={() => {
                      void copyTextWithToast(
                        drawerSources
                          .map((source) => `${source.connectionId ? `${source.connectionId} · ` : ""}${source.physicalTable ?? source.physical_table ?? ""}`)
                          .join("、"),
                        { successMessage: "已复制触达表清单", failureMessage: "复制失败，请重试" }
                      );
                    }}
                  >
                    复制清单
                  </button>
                </div>
              ) : null}

              <section className="pl-card grid gap-3" data-testid="audit-turn-calls-card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-fg-default">
                    调用明细
                    {trace?.stepsPage ? (
                      <span className="ml-2 text-xs font-normal text-fg-muted" data-testid="audit-turn-steps-page">
                        共 {trace.stepsPage.total} 步
                      </span>
                    ) : null}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    {trace?.stepsPage?.hasMore ? (
                      <button
                        type="button"
                        className="pl-btn pl-btn--ghost text-xs h-6 px-1.5"
                        data-testid="audit-turn-steps-more"
                        onClick={() => setStepLimit((value) => Math.min(100, value + 50))}
                      >
                        加载更多调用
                      </button>
                    ) : null}
                    <label className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
                      <input
                        type="checkbox"
                        className="pl-checkbox"
                        checked={showConnectCalls}
                        onChange={(event) => setShowConnectCalls(event.target.checked)}
                        data-testid="audit-turn-calls-show-connect"
                      />
                      显示连接级
                    </label>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="pl-data-grid pl-data-table pl-audit-table w-full" data-testid="audit-turn-calls-table">
                    <thead>
                      <tr>
                        <th className="w-14 whitespace-nowrap">序号</th>
                        <th className="whitespace-nowrap">时间</th>
                        <th className="whitespace-nowrap">访问等级</th>
                        <th className="whitespace-nowrap">动作</th>
                        <th>意图</th>
                        <th>结果摘要</th>
                        <th className="whitespace-nowrap">相对上步</th>
                        <th className="whitespace-nowrap min-w-[140px]">耗时</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleTurnCalls.length === 0 ? (
                        <tr><td colSpan={9} className="px-3 py-4 text-center text-fg-muted">暂无调用记录</td></tr>
                      ) : (
                        visibleTurnCalls.map((log, index) => {
                          const prev = index > 0 ? visibleTurnCalls[index - 1] : null;
                          const story = buildCallStoryLine(
                            toCallStoryInput(log),
                            prev ? toCallStoryInput(prev) : null
                          );
                          const expanded = expandedCallId === log.id;
                          return (
                            <Fragment key={log.id}>
                              <tr
                                className="pl-audit-row cursor-pointer"
                                data-testid={`audit-turn-call-row-${log.id}`}
                                onClick={() => setExpandedCallId(expanded ? null : log.id)}
                              >
                                <td className="pl-audit-table-num">{index + 1}</td>
                                <td className="pl-audit-table-muted whitespace-nowrap">{formatConfigAuditTs(log.ts)}</td>
                                <td data-testid={`audit-turn-call-grade-${log.id}`}>
                                  {accessGradeLabel(story.accessGrade)}
                                </td>
                                <td data-testid={`audit-turn-call-action-${log.id}`}>{story.action}</td>
                                <td className="text-xs" data-testid={`audit-turn-call-intent-${log.id}`}>
                                  <span className="notranslate" translate="no">{story.intent}</span>
                                </td>
                                <td className="text-xs" data-testid={`audit-turn-call-result-${log.id}`}>
                                  {story.resultSummary}
                                </td>
                                <td className="text-xs text-fg-muted whitespace-nowrap" data-testid={`audit-turn-call-hint-${log.id}`}>
                                  {story.stepHint}
                                </td>
                                <td className="whitespace-nowrap min-w-[140px]">
                                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                                    <span className="tabular-nums font-mono">{log.durationMs} ms</span>
                                    {log.isSlowCall ? (
                                      <span className="pl-status-badge pl-status-partial text-[11px] px-1.5 whitespace-nowrap">慢于多数请求</span>
                                    ) : null}
                                  </div>
                                </td>
                                <td onClick={(event) => event.stopPropagation()}>
                                  {log.traceId ? <TraceLink traceId={log.traceId} /> : null}
                                </td>
                              </tr>
                              {expanded ? (
                                <tr className="pl-audit-detail" data-testid={`audit-turn-call-expand-${log.id}`}>
                                  <td colSpan={9} className="px-3 py-3 text-xs">
                                    <div className="grid gap-2">
                                      <div>事件 ID <span className="font-mono notranslate" translate="no">{log.id}</span></div>
                                      <div>工具 <span className="font-mono notranslate" translate="no">{log.tool}</span></div>
                                      <div>连接 <span className="notranslate" translate="no">{log.connectionId ?? "—"}</span></div>
                                      <div>涉及数据表 <span className="notranslate" translate="no">{log.tables?.join(", ") ?? "—"}</span></div>
                                      <div>裁决原因 <span className="notranslate" translate="no">{log.decisionReason ?? "—"}</span></div>
                                      <div>
                                        Args{" "}
                                        <code className="notranslate" translate="no">
                                          {log.argsSummary ? JSON.stringify(log.argsSummary) : "—"}
                                        </code>
                                      </div>
                                      <div>
                                        生成 SQL{" "}
                                        {log.generatedSql ? (
                                          <code className="block whitespace-pre-wrap break-all font-mono notranslate" translate="no">
                                            {log.generatedSql}
                                          </code>
                                        ) : (
                                          "—"
                                        )}
                                      </div>
                                      <div>
                                        错误{" "}
                                        <span className={log.errorDetail ? "text-danger" : "text-fg-muted"}>
                                          {log.errorDetail ?? "—"}
                                        </span>
                                      </div>
                                      {log.trace ? (
                                        <div className="text-fg-muted">
                                          接入类别{" "}
                                          {TRACE_ACCESS_CLASS_LABELS[log.trace.accessClass]}
                                          {" · "}交付终态{" "}
                                          {TRACE_DELIVERY_STATE_LABELS[log.trace.deliveryOutcome.state]}
                                        </div>
                                      ) : null}
                                      <div className="pl-card p-2" data-testid={`audit-turn-call-step-${log.id}`}>
                                        <TraceStepPanel eventId={log.id} />
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              ) : null}
                            </Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * localStorage key for the Audit page's last-used filter snapshot. We
 * persist only the "non-shareable" filter values (the most-recent tab and
 * the last non-empty filter values) so users can come back to the page
 * and see what they were investigating, but URL params still drive the
 * shareable surface.
 */
const AUDIT_FILTER_STORAGE_KEY = "lucy:webui:audit:filters:v3";
const FILTER_PERSIST_FIELDS = [
  "view",
  "range",
  "user",
  "tool",
  "toolMode",
  "outcome",
  "tokenHashPrefix",
  "tableSearch",
  "key",
  "sessionId",
  "turnId",
  "platform",
  "turnSource",
  "turnSearch",
  "callSource",
  "clientIp",
  "deviceName"
] as const;
/** Reserved lucy_platform value for MCP 调试台受控试调 (must match server MCP_PLAYGROUND_PLATFORM). */
const MCP_PLAYGROUND_PLATFORM = "mcp-playground";

function formatCallOriginLabel(platform: string | undefined): { kind: "playground" | "agent"; label: string } {
  if (platform === MCP_PLAYGROUND_PLATFORM) {
    return { kind: "playground", label: "受控试调" };
  }
  return { kind: "agent", label: "Agent 接入调用" };
}
type FilterSnapshot = Partial<Record<(typeof FILTER_PERSIST_FIELDS)[number], string>>;

function readFilterSnapshot(): FilterSnapshot {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(AUDIT_FILTER_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as FilterSnapshot;
  } catch {
    return {};
  }
}

function writeFilterSnapshot(snapshot: FilterSnapshot) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUDIT_FILTER_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // localStorage may be disabled (e.g. private mode); fall back to URL-only.
  }
}

/**
 * Persist one filter field into the last-used snapshot. The stored value is
 * the **raw** text the user typed — the URL keeps the raw text too, so the
 * snapshot and the URL stay in sync (Spec §7.1).
 */
function persistFilterSnapshot(key: string, value: string) {
  if (!(FILTER_PERSIST_FIELDS as readonly string[]).includes(key)) return;
  const snapshot = readFilterSnapshot();
  if (value) snapshot[key as (typeof FILTER_PERSIST_FIELDS)[number]] = value;
  else delete snapshot[key as (typeof FILTER_PERSIST_FIELDS)[number]];
  writeFilterSnapshot(snapshot);
}
const SENSITIVE_KEY = /(password|token|secret|api[_-]?key|private[_-]?key|cert|credentials?)/i;
const SENSITIVE_PAIR = /\b(password|token|secret|api[_-]?key|private[_-]?key|cert|credentials?)\b\s*[:=]\s*([^,\s;]+)/gi;

function buildQuery(params: Record<string, string | undefined | number | boolean>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "" && v !== null) q.set(k, String(v));
  }
  return q.toString() ? `?${q.toString()}` : "";
}

/** Build a query string from an arbitrary (server-canonical) filter record. */
function buildRawQuery(params: Record<string, unknown>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "" && v !== null) q.set(k, String(v));
  }
  return q.toString() ? `?${q.toString()}` : "";
}

/** REQ-0127 A1: v2 pack only accepts from／until／userId (+ mode). */
function buildPackV2ExportQuery(params: {
  mode: "diagnostic" | "complete";
  from?: string;
  until?: string;
  userId?: string;
}): string {
  return buildQuery({
    mode: params.mode,
    ...(params.mode === "diagnostic" ? { confirmDiagnostic: "true" } : {}),
    from: params.from,
    until: params.until,
    userId: params.userId
  });
}

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactValue);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
        key,
        SENSITIVE_KEY.test(key) ? "[REDACTED]" : redactValue(nested)
      ])
    );
  }
  return value;
}

function redactErrorDetail(detail: string) {
  const firstLine = detail.split("\n")[0] ?? detail;
  return firstLine.replace(SENSITIVE_PAIR, "$1=[REDACTED]");
}

const USER_AGENT_LIST_MAX = 40;

function truncateUserAgent(value: string, max = USER_AGENT_LIST_MAX): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`;
}

function AuditDetailField({
  label,
  children,
  labelClassName
}: {
  label: ReactNode;
  children: ReactNode;
  labelClassName?: string;
}) {
  return (
    <div className="pl-audit-detail-field">
      <div className={`pl-audit-detail-label ${labelClassName ?? ""}`}>{label}</div>
      <div className="pl-audit-detail-value">{children}</div>
    </div>
  );
}

function AuditDetailSection({
  title,
  children,
  testId,
  wide
}: {
  title: string;
  children: ReactNode;
  testId?: string;
  wide?: boolean;
}) {
  return (
    <section className={`pl-audit-detail-section${wide ? " pl-audit-detail-section--wide" : ""}`} data-testid={testId}>
      <h4 className="pl-audit-detail-section-title">{title}</h4>
      <div className="pl-audit-detail-section-body">{children}</div>
    </section>
  );
}

function AccessContextCell({
  clientIp,
  userAgent,
  testId
}: {
  clientIp?: string;
  userAgent?: string;
  testId?: string;
}) {
  return (
    <div className="pl-audit-access-context" data-testid={testId}>
      <span className="pl-audit-access-context-ip notranslate font-mono" translate="no">
        {clientIp || "—"}
      </span>
      <span
        className="pl-audit-access-context-ua notranslate"
        translate="no"
        title={userAgent || undefined}
      >
        {userAgent ? truncateUserAgent(userAgent) : "—"}
      </span>
    </div>
  );
}

function EntryRow({
  entry,
  index,
  agentNameById,
  onOpenTurn,
  forceExpand
}: {
  entry: AuditLogEntry;
  index: number;
  agentNameById: Map<string, string>;
  onOpenTurn: (turnId: string) => void;
  forceExpand?: boolean;
}) {
  const [searchParams] = useSearchParams();
  const [expanded, setExpanded] = useState(Boolean(forceExpand));
  useEffect(() => {
    if (forceExpand) setExpanded(true);
  }, [forceExpand]);
  const entryTrace = (entry as TraceCallEntryLike).trace;
  const turnKey = (entry.lucyTurnId ?? (entry as { inferredTurnId?: string }).inferredTurnId ?? (entry.inquiryNo != null ? String(entry.inquiryNo) : "")) || "";
  // 八桶主状态（不是旧三桶 outcome）。历史行 → unknown。
  const primaryStatus = entry.primaryStatus ?? "unknown";
  const redactedArgs = entry.argsSummary ? redactValue(entry.argsSummary) : null;
  const callOrigin = formatCallOriginLabel(entry.lucyPlatform);
  const auditEventHref = {
    search: mergeObjectDetailSearch(searchParams, { kind: "auditEvent", eventId: entry.id }).toString()
  };
  const agentHref = entry.userId
    ? {
        search: mergeObjectDetailSearch(searchParams, { kind: "agent", agentId: entry.userId }).toString()
      }
    : null;
  const clientLabel =
    entry.client
      ? `${entry.client}${entry.clientVersion ? ` ${entry.clientVersion}` : ""}`
      : null;
  const hasQueryAudit = Boolean(entry.queryHash || entry.queryPreview);
  const hasResponseScale =
    entry.responseBytes !== undefined
    || entry.responseRowCount !== undefined
    || entry.responseColumnCount !== undefined;
  const isAuthFailure = entry.eventType === "auth_failure";
  const story = isAuthFailure
    ? null
    : buildCallStoryLine(toCallStoryInput(entry));
  const toolDisplay = entry.toolDisplay;
  const toolDisplayName = toolDisplay?.displayName ?? entry.tool ?? "";

  if (isAuthFailure) {
    return (
      <tr className="pl-audit-row" data-testid={`audit-auth-failure-row-${entry.id}`}>
        <td className="pl-audit-table-num">{index}</td>
        <td className="pl-audit-table-muted whitespace-nowrap">
          <AuditDateTime value={entry.ts} />
        </td>
        <td className="pl-audit-table-mono">
          <CopyableId value={String(entry.id)} testId={`audit-event-id-${entry.id}`} label="事件 ID" />
        </td>
        <td className="pl-audit-table-mono whitespace-nowrap">
          <span className="text-fg-muted">—</span>
        </td>
        <td data-testid={`audit-call-grade-${entry.id}`}>
          <span className="pl-status-badge pl-status-error">鉴权失败</span>
        </td>
        <td data-testid={`audit-call-action-${entry.id}`}>
          <span className="font-mono text-xs notranslate" translate="no">
            {entry.reason || "auth_failure"}
          </span>
        </td>
        <td className="text-xs max-w-xs" data-testid={`audit-call-intent-${entry.id}`}>
          <span className="text-fg-muted">
            {[entry.clientIp, entry.tokenHashPrefix].filter(Boolean).join(" · ") || "—"}
          </span>
        </td>
        <td>
          <span
            className="pl-status-badge pl-status-error"
            data-testid={`audit-primary-status-${entry.id}`}
          >
            拒绝
          </span>
        </td>
        <td className="pl-audit-table-muted">
          <span className="text-fg-muted">—</span>
        </td>
        <td className="pl-audit-table-muted">
          <span className="font-mono text-xs notranslate" translate="no">
            {entry.reason || "—"}
          </span>
        </td>
      </tr>
    );
  }

  return (
    <>
      <tr className="pl-audit-row" onClick={() => setExpanded(!expanded)}>
        <td className="pl-audit-table-num">{index}</td>
        <td className="pl-audit-table-muted whitespace-nowrap">
          <AuditDateTime value={entry.ts} />
        </td>
        <td className="pl-audit-table-mono">
          <div className="flex flex-col items-start gap-1">
            <CopyableId value={String(entry.id)} testId={`audit-event-id-${entry.id}`} label="事件 ID" />
            <Link
              to={auditEventHref}
              state={{ initialAuditEntry: entry }}
              className="pl-inline-link notranslate text-xs"
              translate="no"
              aria-label={`查看审计事件 #${entry.id} 的对象详情`}
              data-testid={`audit-row-detail-${entry.id}`}
              onClick={(event) => event.stopPropagation()}
            >
              查看详情
            </Link>
          </div>
        </td>
        <td className="pl-audit-table-mono whitespace-nowrap">
          {entry.inquiryNo != null && (entry.lucyTurnId || entry.inferredTurnId) ? (
            <button
              type="button"
              className="pl-inline-link notranslate font-mono text-xs"
              translate="no"
              data-testid={`audit-call-turn-id-${entry.id}`}
              onClick={(event) => {
                event.stopPropagation();
                onOpenTurn(entry.lucyTurnId ?? entry.inferredTurnId!);
              }}
            >
              {entry.inquiryNo}
            </button>
          ) : entry.lucyTurnId ? (
            <button
              type="button"
              className="pl-inline-link notranslate font-mono text-xs"
              translate="no"
              data-testid={`audit-call-turn-id-${entry.id}`}
              onClick={(event) => {
                event.stopPropagation();
                onOpenTurn(entry.lucyTurnId!);
              }}
            >
              {entry.lucyTurnId}
            </button>
          ) : entry.inferredTurnId ? (
            <button
              type="button"
              className="pl-inline-link notranslate font-mono text-xs"
              translate="no"
              title="推断问询 ID"
              data-testid={`audit-call-inferred-turn-id-${entry.id}`}
              onClick={(event) => {
                event.stopPropagation();
                onOpenTurn(entry.inferredTurnId!);
              }}
            >
              {entry.inferredTurnId}
            </button>
          ) : (
            <span className="text-fg-muted">—</span>
          )}
        </td>
        <td data-testid={`audit-call-grade-${entry.id}`}>{accessGradeLabel(entry.accessGrade)}</td>
        <td data-testid={`audit-call-action-${entry.id}`}>
          <div className="flex flex-col items-start gap-0.5">
            <span>{story!.action}</span>
            <ToolNameEvidence
              projection={toolDisplay}
              fallback={entry.tool ?? ""}
              testId={`audit-call-tool-${entry.id}`}
              className="text-xs text-fg-muted"
            />
          </div>
        </td>
        <td className="text-xs max-w-xs" data-testid={`audit-call-intent-${entry.id}`}>
          <span className="notranslate" translate="no">{story!.intent}</span>
        </td>
        <td>
          <div className="flex flex-col items-start gap-1" data-testid={`audit-status-cell-${entry.id}`}>
            <span
              className={`pl-status-badge ${primaryStatusPalette(primaryStatus)}`}
              data-testid={`audit-primary-status-${entry.id}`}
              data-primary-status={primaryStatus}
            >
              {primaryStatusLabel(primaryStatus)}
            </span>
            <span className="text-[11px] text-fg-muted" data-testid={`audit-call-result-${entry.id}`}>
              {story!.resultSummary}
            </span>
            <AuditStatusTriad
              execution={executionAxisFrom(entry)}
              association={associationAxisFrom(entry.associationStatus)}
              coverage={coverageAxisFrom(entry)}
            />
          </div>
        </td>
        <td className="pl-audit-table-muted">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="tabular-nums">{entry.durationMs ?? 0}ms</span>
            {entry.usageSlowCall ? (
              <span
                className="pl-status-badge pl-status-partial text-[11px] px-1.5 whitespace-nowrap"
                data-testid={`audit-usage-slow-${entry.id}`}
              >
                问询慢标记
              </span>
            ) : null}
          </span>
        </td>
        <td className="pl-audit-table-muted">
          <DecisionReasonCell code={entry.decisionReason} />
          {entry.outcome === "denied" ? (
            <Link
              to={playgroundReplayHref(entry)}
              className="pl-inline-link notranslate mt-1 inline-block text-xs"
              translate="no"
              data-testid={`audit-replay-playground-${entry.id}`}
              onClick={(event) => event.stopPropagation()}
            >
              在调试台复现
            </Link>
          ) : null}
        </td>
      </tr>
      {expanded && (
        <tr className="pl-audit-detail">
          <td colSpan={10} className="px-3 py-3 text-xs">
            <div className="pl-audit-detail-panels" data-testid={`audit-detail-panels-${entry.id}`}>
              <AuditDetailSection title="调用方" testId={`audit-detail-caller-${entry.id}`}>
                <AuditDetailField
                  label={
                    <>
                      关联 <span className="notranslate" translate="no">Agent</span>
                    </>
                  }
                >
                  <span className="inline-flex flex-wrap items-center gap-2" data-testid={`audit-call-agent-${entry.id}`}>
                    <span className="notranslate" translate="no">{formatAgentLabel(entry.userId ?? "", agentNameById)}</span>
                    {agentHref ? (
                      <Link
                        to={agentHref}
                        className="pl-inline-link notranslate"
                        translate="no"
                        aria-label={`查看 Agent ${entry.userId} 的对象详情`}
                        data-testid={`audit-related-agent-${entry.id}`}
                      >
                        查看 Agent 详情
                      </Link>
                    ) : null}
                    {entry.userId ? (
                      <span className="font-mono text-fg-muted notranslate" translate="no">
                        ({entry.userId})
                      </span>
                    ) : null}
                  </span>
                </AuditDetailField>
                <AuditDetailField label="凭证主体">
                  <CredentialPrincipalCell
                    userId={entry.credentialPrincipalId ?? entry.userId ?? ""}
                    hint={
                      entry.credentialPrincipalId && entry.credentialPrincipalId !== entry.userId
                        ? "凭证主体"
                        : "凭证主体（未单独登记，等同 Agent 主体）"
                    }
                  />
                </AuditDetailField>
                <AuditDetailField label="访问上下文">
                  <AccessContextCell
                    clientIp={entry.clientIp}
                    userAgent={entry.userAgent}
                    testId={`audit-access-context-${entry.id}`}
                  />
                  <ClientCoveragePill
                    observed={coverageAxisFrom(entry) === "observed"}
                    reason={coverageAxisFrom(entry) === "observed" ? undefined : "no_client_observation"}
                  />
                </AuditDetailField>
                <AuditDetailField label="调用来源">
                  {callOrigin.kind === "playground" ? (
                    <span className="pl-status-badge pl-status-partial" data-testid={`audit-call-source-playground-${entry.id}`}>
                      {callOrigin.label}
                    </span>
                  ) : (
                    <span className="text-fg-muted notranslate" translate="no" data-testid={`audit-call-source-agent-${entry.id}`}>
                      {callOrigin.label}
                    </span>
                  )}
                </AuditDetailField>
                <AuditDetailField
                  label={<span className="notranslate" translate="no">Token</span>}
                >
                  <span className="text-fg-muted">
                    {entry.tokenLabel || entry.tokenHashPrefix ? (
                      <>
                        {entry.tokenLabel ?? "—"}
                        {entry.tokenHashPrefix ? (
                          <span className="font-mono"> ({entry.tokenHashPrefix}…)</span>
                        ) : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </span>
                </AuditDetailField>
                <AuditDetailField label="访问 IP">
                  <span className="font-mono notranslate" translate="no">{entry.clientIp || "—"}</span>
                </AuditDetailField>
                <AuditDetailField
                  label={<span className="notranslate" translate="no">User-Agent</span>}
                >
                  <span className="notranslate break-all" translate="no">{entry.userAgent || "—"}</span>
                </AuditDetailField>
                <AuditDetailField label="客户端">
                  {clientLabel ? (
                    <span className="notranslate" translate="no">{clientLabel}</span>
                  ) : (
                    "—"
                  )}
                </AuditDetailField>
                <AuditDetailField label="最近设备名">
                  {entry.deviceName ? (
                    <span className="notranslate" translate="no">{entry.deviceName}</span>
                  ) : (
                    "—"
                  )}
                </AuditDetailField>
              </AuditDetailSection>

              <AuditDetailSection title="裁决与权限" testId={`audit-detail-decision-${entry.id}`}>
                <AuditDetailField label="角色">
                  <span className="text-fg-muted">{entry.roleIds?.join(", ") || "—"}</span>
                </AuditDetailField>
                <AuditDetailField label="权限快照">
                  <span className="text-fg-muted">
                    {entry.permissionSnapshotHash ? (
                      <span className="font-mono">{entry.permissionSnapshotHash.slice(0, 16)}…</span>
                    ) : (
                      "—"
                    )}
                    {entry.effectiveTablesCount !== undefined ? ` · ${entry.effectiveTablesCount} 张有效表` : ""}
                  </span>
                </AuditDetailField>
                {entry.outcome === "denied" ? (
                  <div>
                    <Link
                      to={playgroundReplayHref(entry)}
                      className="pl-inline-link notranslate"
                      translate="no"
                    >
                      在调试台复现
                    </Link>
                  </div>
                ) : null}
              </AuditDetailSection>

              {toolDisplay || entry.tool ? (
                <AuditDetailSection title="工具名称" testId={`audit-detail-tool-${entry.id}`}>
                  <AuditDetailField label="规范名">
                    {toolDisplayName ? (
                      <CopyableId
                        value={toolDisplayName}
                        testId={`audit-tool-name-${entry.id}`}
                        label="规范名"
                      />
                    ) : (
                      <span className="text-fg-muted">—</span>
                    )}
                  </AuditDetailField>
                  <AuditDetailField label="记录值">
                    {toolDisplay?.recordedTool || entry.tool ? (
                      <CopyableId
                        value={toolDisplay?.recordedTool ?? entry.tool ?? ""}
                        testId={`audit-tool-recorded-${entry.id}`}
                        label="记录值"
                      />
                    ) : (
                      <span className="text-fg-muted">—</span>
                    )}
                  </AuditDetailField>
                  <AuditDetailField label="实际请求名">
                    {toolDisplay?.requestedNameKnown ? (
                      <CopyableId
                        value={toolDisplay.requestedName ?? ""}
                        testId={`audit-tool-requested-${entry.id}`}
                        label="实际请求名"
                      />
                    ) : toolDisplay?.isMcpTool ? (
                      <span
                        className="text-fg-muted"
                        data-testid={`audit-tool-requested-missing-${entry.id}`}
                      >
                        原始请求名未记录
                      </span>
                    ) : (
                      <span className="text-fg-muted">—</span>
                    )}
                  </AuditDetailField>
                  {toolDisplay?.executionName ? (
                    <AuditDetailField label="执行名">
                      <CopyableId
                        value={toolDisplay.executionName}
                        testId={`audit-tool-execution-${entry.id}`}
                        label="执行名"
                      />
                    </AuditDetailField>
                  ) : null}
                </AuditDetailSection>
              ) : null}

              <AuditDetailSection title="请求与结果" testId={`audit-detail-request-${entry.id}`} wide>
                <AuditDetailField label="涉及数据表">
                  <span className="notranslate" translate="no">{entry.tables?.join(", ") || "—"}</span>
                </AuditDetailField>
                <AuditDetailField label="Args">
                  {redactedArgs !== null ? (
                    <code data-testid={`audit-detail-args-${entry.id}`}>{JSON.stringify(redactedArgs)}</code>
                  ) : (
                    "—"
                  )}
                </AuditDetailField>
                <AuditDetailField label="生成 SQL">
                  {entry.generatedSql ? (
                    <code
                      className="block max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-xs notranslate"
                      translate="no"
                      data-testid={`audit-generated-sql-${entry.id}`}
                    >
                      {entry.generatedSql}
                    </code>
                  ) : (
                    <span className="text-fg-muted">—</span>
                  )}
                  <ReadonlySqlRowset
                    rows={entry.responseRowCount ?? null}
                    cols={entry.responseColumnCount ?? null}
                    bytes={entry.responseBytes ?? null}
                    status={sqlRowsetStatusFrom(
                      entry.responseRowCount !== undefined && entry.responseRowCount !== null,
                      entry.nullReason
                    )}
                  />
                </AuditDetailField>
                <AuditDetailField label="错误" labelClassName={entry.errorDetail ? "text-danger" : undefined}>
                  {entry.errorDetail ? (
                    <span className="text-fg-muted">{redactErrorDetail(entry.errorDetail)}</span>
                  ) : (
                    "—"
                  )}
                </AuditDetailField>
                {hasQueryAudit ? (
                  <AuditDetailField label="Query 审计">
                    <span className="text-fg-muted">
                      {entry.queryOperation ?? "unknown"}
                      {entry.queryLength !== undefined ? ` · ${entry.queryLength} chars` : ""}
                      {entry.queryHash ? <span className="font-mono"> · {entry.queryHash.slice(0, 16)}…</span> : ""}
                    </span>
                    {entry.queryPreview ? <code className="mt-1 block">{entry.queryPreview}</code> : null}
                  </AuditDetailField>
                ) : null}
                <AuditDetailField label="返回规模">
                  {hasResponseScale ? (
                    <span className="text-fg-muted">
                      {entry.responseBytes !== undefined ? `${entry.responseBytes} bytes` : "—"}
                      {entry.responseRowCount !== undefined ? ` · ${entry.responseRowCount} rows` : ""}
                      {entry.responseColumnCount !== undefined ? ` · ${entry.responseColumnCount} cols` : ""}
                      {entry.responseTruncated ? " · truncated" : ""}
                    </span>
                  ) : (
                    "—"
                  )}
                </AuditDetailField>
              </AuditDetailSection>

              <AuditDetailSection title="关联取证" testId={`audit-detail-forensics-${entry.id}`}>
                <AuditDetailField label="请求 ID">
                  <span className="inline-flex flex-wrap items-center gap-2 font-mono text-fg-muted">
                    {entry.requestId}
                    {entry.traceId ? <TraceLink traceId={entry.traceId} /> : null}
                  </span>
                </AuditDetailField>
                <AuditDetailField label="关联会话">
                  <span className="text-fg-muted">
                    {entry.lucyPlatform ? (
                      <>
                        <span
                          className={entry.lucyPlatform === MCP_PLAYGROUND_PLATFORM ? undefined : "notranslate"}
                          translate={entry.lucyPlatform === MCP_PLAYGROUND_PLATFORM ? undefined : "no"}
                        >
                          {entry.lucyPlatform === MCP_PLAYGROUND_PLATFORM
                            ? formatCallOriginLabel(entry.lucyPlatform).label
                            : entry.lucyPlatform}
                        </span>
                        {" · "}
                      </>
                    ) : null}
                    {entry.lucySessionId ? <span className="font-mono">{entry.lucySessionId}</span> : "—"}
                    {entry.lucyTurnId ? <span className="font-mono"> / {entry.lucyTurnId}</span> : ""}
                  </span>
                </AuditDetailField>
              </AuditDetailSection>

              {!isAuthFailure ? (
                <AuditDetailSection title="步骤详情" testId={`audit-detail-step-${entry.id}`}>
                  <div className="grid gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {entryTrace ? (
                        <>
                          <TraceAccessClassBadge accessClass={entryTrace.accessClass} />
                          <span className="pl-status-badge pl-status-neutral" data-testid={`audit-call-question-state-${entry.id}`}>
                            {TRACE_QUESTION_STATE_LABELS[entryTrace.questionState]}
                          </span>
                        </>
                      ) : null}
                      {turnKey ? (
                        <button
                          type="button"
                          className="pl-btn pl-btn--ghost text-xs h-6 px-1.5"
                          data-testid={`audit-call-open-turn-${entry.id}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpenTurn(turnKey);
                          }}
                        >
                          查看所属问询
                        </button>
                      ) : (
                        <span className="text-fg-muted" data-testid={`audit-call-unassigned-${entry.id}`}>
                          未归属问询
                        </span>
                      )}
                    </div>
                    {entryTrace ? (
                      <div className="pl-card p-2">
                        <TraceStepPanel eventId={entry.id} />
                      </div>
                    ) : (
                      <div className="text-fg-muted">步骤详情暂不可用</div>
                    )}
                  </div>
                </AuditDetailSection>
              ) : null}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export function Audit() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [page, setPage] = useState(0);
  const [listMode, setListMode] = useState<"enhanced" | "stale" | "legacy">("enhanced");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [readTokenAnchor, setReadTokenAnchor] = useState<ReadTokenAnchor | null>(null);
  const [exportRejected, setExportRejected] = useState<string | null>(null);
  const [hasHydratedFromStorage, setHasHydratedFromStorage] = useState(false);
  const hydrationTargetRef = useRef<string | null>(null);
  const [selectedTurnId, setSelectedTurnId] = useState<string | null>(searchParams.get("turnId"));
  const [turnDrawerOpen, setTurnDrawerOpen] = useState(Boolean(searchParams.get("turnId")));
  const [now, setNow] = useState(() => new Date());
  const [advancedOpen, setAdvancedOpen] = useState(false);
  /**
   * 刷新状态。暂停时**冻结**筛选与序列上界：后台不得换范围、不得把更新的
   * 数据悄悄塞进来（20261019 §5「暂停固定筛选和序列上界，不能后台换范围」）。
   */
  const [refreshPaused, setRefreshPaused] = useState(false);
  const [timePreset, setTimePreset] = useState<TimePreset>(() => parseRangePreset(searchParams));
  // REQ-0397 — ranking snapshot (CallMonitor drilldown) state.
  const [monitorSnapshotUpdatedRef, setMonitorSnapshotUpdatedRef] = useState<string | null>(null);
  const [monitorSnapshotRequeryError, setMonitorSnapshotRequeryError] = useState<string | null>(null);
  const [monitorSnapshotRequeryPending, setMonitorSnapshotRequeryPending] = useState(false);
  const [monitorSnapshotUnboundNotice, setMonitorSnapshotUnboundNotice] = useState(false);
  const [monitorSnapshotExportFailure, setMonitorSnapshotExportFailure] = useState<MonitorSnapshotFailureReason | null>(null);
  const [monitorSnapshotQueryFailure, setMonitorSnapshotQueryFailure] = useState<MonitorSnapshotFailureReason | null>(null);
  const monitorSnapshotRequerySeqRef = useRef(0);
  const monitorSnapshotRequeryInFlightRef = useRef(false);
  const monitorSnapshotMountedRef = useRef(true);
  const monitorSnapshotGuardRef = useRef({
    present: false,
    ref: "",
    search: ""
  });

  const user = searchParams.get("user") ?? "";
  const tool = searchParams.get("tool") ?? "";
  // REQ-0378 F05 — explicit toolMode; omitted = legacy exact `record` semantics.
  const rawToolMode = searchParams.get("toolMode") ?? "";
  const explicitToolMode: ToolSearchMode | null = isToolSearchMode(rawToolMode) ? rawToolMode : null;
  const toolModeQueryValue = rawToolMode || undefined;
  const rawChannelParam = (searchParams.get("channel") ?? "").trim();
  const channelQueryValue = rawChannelParam || undefined;
  const toolRequestIssue = inspectToolFilterSearchParams(searchParams);
  const activeToolMode: ToolSearchMode | null = tool ? (explicitToolMode ?? "record") : null;
  const toolModeSelectValue = tool
    ? explicitToolMode ?? (rawToolMode ? rawToolMode : "record")
    : "capability";
  const legacyToolLink = Boolean(tool) && !rawToolMode;
  const urlSinceRaw = searchParams.get("since");
  const urlUntilRaw = searchParams.get("until");
  const hasUrlAbsoluteBounds = Boolean(
    (urlSinceRaw !== null && urlSinceRaw !== "") || (urlUntilRaw !== null && urlUntilRaw !== "")
  );
  const outcome = searchParams.get("outcome") ?? "";
  const tokenHashPrefix = searchParams.get("tokenHashPrefix") ?? "";
  const tableSearch = searchParams.get("tableSearch") ?? "";
  const sessionId = searchParams.get("sessionId") ?? "";
  const clientIp = searchParams.get("clientIp") ?? "";
  const deviceNameFilter = searchParams.get("deviceName") ?? "";
  const keySearch = searchParams.get("key") ?? searchParams.get("turnIdFilter") ?? "";
  const platform = searchParams.get("platform") ?? "";
  const callSource = searchParams.get("callSource") ?? "";
  const turnSource = searchParams.get("turnSource") ?? "";
  const turnSearch = searchParams.get("turnSearch") ?? "";
  const inquiryKind = searchParams.get("inquiryKind") ?? "";
  const accessGrade = searchParams.get("accessGrade") ?? "";
  const eventId = searchParams.get("eventId") ?? "";
  // 文本筛选发请求前防抖：URL 仍按每键写入原文（Spec D4），只有查询等停顿。
  const debouncedUser = useDebouncedSearchValue(user);
  const debouncedTool = useDebouncedSearchValue(tool);
  const debouncedSessionId = useDebouncedSearchValue(sessionId);
  const debouncedClientIp = useDebouncedSearchValue(clientIp);
  const debouncedDeviceName = useDebouncedSearchValue(deviceNameFilter);
  const debouncedEventId = useDebouncedSearchValue(eventId);
  // key / turnSearch / tableSearch are mutually exclusive Unified-search
  // targets; debounce them as one tuple so a classification switch never
  // clears the old filter ahead of the new one, while explicit URL params
  // keep their own names and simultaneous presence.
  const [queryKeySearch, queryTurnSearch, queryTableSearch] = useDebouncedStringTuple([
    keySearch,
    turnSearch,
    tableSearch
  ] as const);
  const auditTextPending = user !== debouncedUser
    || tool !== debouncedTool
    || keySearch !== queryKeySearch
    || turnSearch !== queryTurnSearch
    || tableSearch !== queryTableSearch
    || sessionId !== debouncedSessionId
    || clientIp !== debouncedClientIp
    || deviceNameFilter !== debouncedDeviceName
    || eventId !== debouncedEventId;
  const includeProtocol = searchParams.get("includeProtocol") === "true" || callSource === "playground";
  const slowOnly = searchParams.get("slowOnly") === "1";
  // REQ-0220 D2/D4/D13 — URL-driven enhancement parameters.
  const accessClassParam = searchParams.get("accessClass") ?? "";
  const shapeParam = searchParams.get("shape") ?? "";
  const questionStateParam = searchParams.get("questionState") ?? "";
  const truncatedParam = searchParams.get("truncated") ?? "";
  const sqlSentParam = searchParams.get("sqlSent") ?? "";
  const sqlExecParam = searchParams.get("sqlExec") ?? "";
  const deliveryStateParam = searchParams.get("deliveryState") ?? "";
  const [drawerOpenedFromList, setDrawerOpenedFromList] = useState(false);
  const directTurnId = (searchParams.get("turnId") ?? "").trim();
  // Committed event ID governs both the direct lookup and the tab/list
  // comparison; the input and URL still keep the live text.
  const directEventId = debouncedEventId.trim();
  const isDirectLink = Boolean(directEventId || (directTurnId && !drawerOpenedFromList));
  // D13: an event-id deep link always lands on the calls tab; other views keep
  // their existing legacy `view`/`tab` semantics.
  const tab = directEventId ? "calls" : parseAuditView(searchParams);
  const range = parseRangePreset(searchParams);
  const hours = rangeToHours(range);
  // REQ-0397 — a link that carries `monitorSnapshot` is a ranking snapshot
  // entry: its reference is required and it never degrades to a normal query.
  const monitorSnapshotEntry = inspectMonitorSnapshotEntry(searchParams);
  const monitorSnapshotPresent = monitorSnapshotEntry.present;
  const monitorSnapshotRef = monitorSnapshotEntry.ref;
  const monitorSnapshotMissingRef = monitorSnapshotEntry.missingRef;
  const monitorSnapshotTabMismatch = monitorSnapshotPresent && tab !== "calls";
  const monitorSnapshotQueryValue = monitorSnapshotPresent
    && !monitorSnapshotMissingRef
    && !monitorSnapshotTabMismatch
    ? monitorSnapshotRef
    : undefined;
  const monitorSnapshotSearchKey = searchParams.toString();
  monitorSnapshotGuardRef.current = {
    present: monitorSnapshotPresent,
    ref: monitorSnapshotRef,
    search: monitorSnapshotSearchKey
  };

  useEffect(() => {
    monitorSnapshotMountedRef.current = true;
    return () => {
      monitorSnapshotMountedRef.current = false;
      monitorSnapshotRequerySeqRef.current += 1;
    };
  }, []);

  const monitorSnapshotIdentity = monitorSnapshotPresent
    ? `${monitorSnapshotRef}|${monitorSnapshotSearchKey}`
    : "";
  const lastMonitorSnapshotIdentityRef = useRef(monitorSnapshotIdentity);
  useEffect(() => {
    if (lastMonitorSnapshotIdentityRef.current === monitorSnapshotIdentity) return;
    lastMonitorSnapshotIdentityRef.current = monitorSnapshotIdentity;
    // Any navigation away from / change of the snapshot entry invalidates an
    // in-flight re-query and any prior export-failure teardown.
    monitorSnapshotRequerySeqRef.current += 1;
    monitorSnapshotRequeryInFlightRef.current = false;
    setMonitorSnapshotRequeryPending(false);
    setMonitorSnapshotExportFailure(null);
    setMonitorSnapshotQueryFailure(null);
    setMonitorSnapshotRequeryError(null);
    if (!monitorSnapshotPresent) {
      setMonitorSnapshotUpdatedRef(null);
    }
  }, [monitorSnapshotIdentity, monitorSnapshotPresent]);
  const defaultAccessClass: TraceAccessClassFilter = tab === "turns" ? "interactive" : "all";
  const accessClass: TraceAccessClassFilter = (
    TRACE_ACCESS_CLASS_FILTER_VALUES as readonly string[]
  ).includes(accessClassParam)
    ? (accessClassParam as TraceAccessClassFilter)
    : (isDirectLink ? "all" : defaultAccessClass);
  const hasActiveEnhancedFilters = Boolean(
    (accessClassParam && accessClassParam !== defaultAccessClass)
    || (isDirectLink && accessClass !== defaultAccessClass)
    || shapeParam
    || questionStateParam
    || truncatedParam
    || sqlSentParam
    || sqlExecParam
    || deliveryStateParam
  );

  // ── 局部状态镜像（Spec §5.2／§5.3）──────────────────────────────────────
  //
  // 这 7 个筛选栏文本输入框的 `value` 一律由**本地 state** 驱动，URL 作为下游
  // 事实源跟随。直接把 `value={searchParams.get(...)}` 绑上去会让 React 在旧 URL 值
  // 渲染的那一帧写 `node.value`，Chrome 随即取消进行中的 IME 组合
  // （Spec §1.3）。反向同步走回声协议：只有 POP 与真正的外部 PUSH／REPLACE
  // 才写草稿，自身回声与晚到的旧值都不写（Spec §5.3）。
  const userMirror = useUrlMirroredField({
    read: (sp) => sp.get("user") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("user", raw);
      else next.delete("user");
      return next;
    },
    history: "push"
  });
  const toolMirror = useUrlMirroredField({
    read: (sp) => sp.get("tool") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) {
        next.set("tool", raw);
        // Fresh UI input defaults to capability search when no explicit mode yet.
        if (!isToolSearchMode(next.get("toolMode"))) next.set("toolMode", "capability");
      } else {
        next.delete("tool");
        next.delete("toolMode");
      }
      return next;
    },
    history: "push"
  });
  const sessionIdMirror = useUrlMirroredField({
    read: (sp) => sp.get("sessionId") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("sessionId", raw);
      else next.delete("sessionId");
      return next;
    },
    history: "push"
  });
  const clientIpMirror = useUrlMirroredField({
    read: (sp) => sp.get("clientIp") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("clientIp", raw);
      else next.delete("clientIp");
      return next;
    },
    history: "push"
  });
  const deviceNameMirror = useUrlMirroredField({
    read: (sp) => sp.get("deviceName") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("deviceName", raw);
      else next.delete("deviceName");
      return next;
    },
    history: "push"
  });
  const tableSearchMirror = useUrlMirroredField({
    read: (sp) => sp.get("tableSearch") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("tableSearch", raw);
      else next.delete("tableSearch");
      return next;
    },
    history: "push"
  });
  const eventIdMirror = useUrlMirroredField({
    read: (sp) => sp.get("eventId") ?? "",
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      if (raw) next.set("eventId", raw);
      else next.delete("eventId");
      return next;
    },
    history: "push"
  });
  /**
   * 统一搜索：一个输入框聚合 `key`（含遗留 `turnIdFilter`）／`turnSearch`／
   * `tableSearch`。`read` 保持既有聚合口径；`write` 仍按 `looksLikeIdQuery`
   * 与当前 tab 分派，但写入**原文**（不再 trim）。
   */
  const unifiedSearchMirror = useUrlMirroredField({
    read: (sp) => {
      const key = sp.get("key") ?? sp.get("turnIdFilter") ?? "";
      const turnSearch = sp.get("turnSearch") ?? "";
      const tableSearchValue = sp.get("tableSearch") ?? "";
      return key || (tab === "turns" ? turnSearch : tableSearchValue);
    },
    write: (prev, raw) => {
      const next = new URLSearchParams(prev);
      next.delete("key");
      next.delete("turnIdFilter");
      next.delete("turnSearch");
      if (tab === "calls") next.delete("tableSearch");
      if (raw) {
        if (looksLikeIdQuery(raw)) next.set("key", raw);
        else if (tab === "turns") next.set("turnSearch", raw);
        else next.set("tableSearch", raw);
      }
      return next;
    },
    history: "push"
  });

  useEffect(() => {
    if (hasHydratedFromStorage) return;
    // REQ-0397 — a ranking snapshot entry is self-contained: never merge old
    // local-storage filters into its frozen scope.
    if (monitorSnapshotPresent) {
      setHasHydratedFromStorage(true);
      return;
    }
    if (searchParams.toString().length > 0) {
      setHasHydratedFromStorage(true);
      return;
    }
    const snapshot = readFilterSnapshot();
    if (Object.keys(snapshot).length === 0) {
      setHasHydratedFromStorage(true);
      return;
    }
    const next = new URLSearchParams(searchParams);
    for (const field of FILTER_PERSIST_FIELDS) {
      if (field === "toolMode" && !snapshot.tool) continue;
      const value = snapshot[field];
      if (value) next.set(field, value);
    }
    // Migrate legacy snapshot keys
    const legacy = snapshot as Record<string, string>;
    if (legacy.tab && !next.get("view")) next.set("view", legacy.tab);
    if (legacy.hours === "24") next.set("range", "24h");
    else if (legacy.hours === "168") next.set("range", "7d");
    const target = next.toString();
    if (target === searchParams.toString()) {
      setHasHydratedFromStorage(true);
      return;
    }
    hydrationTargetRef.current = target;
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasHydratedFromStorage]);

  // The snapshot restore is applied atomically with its URL commit: keep the
  // list queries paused until the URL actually carries the restored filters,
  // so no unfiltered heavy read fires during the restore transition.
  useEffect(() => {
    if (hasHydratedFromStorage) return;
    const target = hydrationTargetRef.current;
    if (target !== null && searchParams.toString() === target) {
      setHasHydratedFromStorage(true);
    }
  }, [hasHydratedFromStorage, searchParams]);

  const [since, setSince] = useState(
    () => absoluteBoundToLocalInput(urlSinceRaw) ?? sinceForRange(parseRangePreset(searchParams))
  );
  const [until, setUntil] = useState(() => absoluteBoundToLocalInput(urlUntilRaw) ?? "");
  // REQ-0378 SC-05 — absolute URL bounds keep the exact millisecond instant; the
  // datetime-local inputs only mirror them for display/editing.
  const effectiveSinceIso = urlSinceRaw !== null && urlSinceRaw !== ""
    ? urlSinceRaw
    : localDateTimeValueToIso(since);
  const effectiveUntilIso = urlUntilRaw !== null && urlUntilRaw !== ""
    ? urlUntilRaw
    : localDateTimeValueToIso(until);
  // Preset clicks set `since` synchronously together with the URL range, so
  // this effect must only react to range changes from outside (deep link,
  // browser back/forward) or it re-fires a second query with a re-generated
  // `since` and trips the heavy-query concurrency limit.
  const lastSyncedRangeRef = useRef<RangePreset | null>(range);
  const lastUrlBoundsKeyRef = useRef(`${urlSinceRaw ?? ""}\u0000${urlUntilRaw ?? ""}`);
  const skipUrlBoundsSyncRef = useRef(false);

  useEffect(() => {
    const key = `${urlSinceRaw ?? ""}\u0000${urlUntilRaw ?? ""}`;
    if (lastUrlBoundsKeyRef.current === key) return;
    lastUrlBoundsKeyRef.current = key;
    if (skipUrlBoundsSyncRef.current) {
      skipUrlBoundsSyncRef.current = false;
      return;
    }
    const nextSince = absoluteBoundToLocalInput(urlSinceRaw);
    const nextUntil = absoluteBoundToLocalInput(urlUntilRaw);
    if (urlSinceRaw !== null && urlSinceRaw !== "") {
      if (nextSince) setSince(nextSince);
    } else {
      setSince(sinceForRange(range));
    }
    if (urlUntilRaw !== null && urlUntilRaw !== "") {
      if (nextUntil) setUntil(nextUntil);
    } else {
      setUntil("");
    }
    setPage(0);
    setReadTokenAnchor(null);
  }, [urlSinceRaw, urlUntilRaw, range]);

  useEffect(() => {
    if (lastSyncedRangeRef.current === range) return;
    lastSyncedRangeRef.current = range;
    if (hasUrlAbsoluteBounds) {
      setTimePreset(range);
      setPage(0);
      return;
    }
    setSince(sinceForRange(range));
    setTimePreset(range);
    setPage(0);
  }, [hours, range, hasUrlAbsoluteBounds]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  function updateParam(key: string, value: string) {
    // REQ-0397 — every list filter is frozen into the ranking snapshot scope.
    if (monitorSnapshotPresent) return;
    // 函数式更新：从 prev 拷贝后再改本字段，禁止闭包快照（Spec §5.2 写入契约）。
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      // Drop legacy aliases when writing canonical keys
      if (key === "view") next.delete("tab");
      if (key === "range") next.delete("hours");
      if (key === "key") next.delete("turnIdFilter");
      return next;
    });
    setPage(0);
    persistFilterSnapshot(key, value);
  }

  /**
   * Mirror-backed text change. The raw text goes into the local draft and into
   * the URL (no trim / case / split / filter — INV-2); the snapshot stores the
   * same raw text so URL and snapshot agree (Spec §7.1).
   */
  function applyMirroredText(
    mirror: { onChange: (raw: string) => void },
    raw: string,
    snapshotKey?: string
  ) {
    if (monitorSnapshotPresent) return;
    mirror.onChange(raw);
    if (snapshotKey) persistFilterSnapshot(snapshotKey, raw);
  }

  /**
   * REQ-0378 F05 — tool input writes `toolMode=capability` on first fresh input
   * and removes both `tool` and `toolMode` when cleared.
   */
  function applyToolText(raw: string) {
    // REQ-0397 — the tool grouping/mode is bound into the ranking snapshot.
    if (monitorSnapshotPresent) return;
    toolMirror.onChange(raw);
    const snapshot = readFilterSnapshot();
    if (raw) {
      snapshot.tool = raw;
      snapshot.toolMode = isToolSearchMode(searchParams.get("toolMode"))
        ? (searchParams.get("toolMode") as ToolSearchMode)
        : "capability";
    } else {
      delete snapshot.tool;
      delete snapshot.toolMode;
    }
    writeFilterSnapshot(snapshot);
  }

  /**
   * REQ-0397 — changing a snapshot-bound filter (tool / mode) explicitly
   * unbinds the ranking snapshot instead of silently mixing two snapshots.
   */
  function markMonitorSnapshotUnbound() {
    if (!monitorSnapshotPresent) return;
    setMonitorSnapshotUnboundNotice(true);
    setMonitorSnapshotUpdatedRef(null);
    setMonitorSnapshotRequeryError(null);
    setMonitorSnapshotExportFailure(null);
  }

  function setToolMode(nextMode: ToolSearchMode) {
    if (!tool.trim()) return;
    markMonitorSnapshotUnbound();
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("toolMode", nextMode);
      next.delete(MONITOR_SNAPSHOT_PARAM);
      return next;
    });
    setPage(0);
    setReadTokenAnchor(null);
    setExportRejected(null);
    persistFilterSnapshot("toolMode", nextMode);
  }

  function updateToolFilter(value: string) {
    markMonitorSnapshotUnbound();
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) {
        next.set("tool", value);
        next.set("toolMode", "capability");
      } else {
        next.delete("tool");
        next.delete("toolMode");
      }
      next.delete(MONITOR_SNAPSHOT_PARAM);
      return next;
    });
    setPage(0);
    setReadTokenAnchor(null);
    persistFilterSnapshot("tool", value);
    persistFilterSnapshot("toolMode", value ? "capability" : "");
  }

  /** R2-04 — explicit legacy exact-record re-query after a capability mismatch. */
  function requeryLegacyToolRecord() {
    if (!tool.trim()) return;
    markMonitorSnapshotUnbound();
    setReadTokenAnchor(null);
    setListMode("enhanced");
    setPage(0);
    setExportRejected(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("toolMode");
      next.delete(MONITOR_SNAPSHOT_PARAM);
      return next;
    });
    persistFilterSnapshot("toolMode", "");
  }

  /**
   * Unified search snapshot. The dispatch mirrors the URL write: ID-like →
   * `key`, otherwise `turnSearch` (turns) / `tableSearch` (calls).
   */
  function persistUnifiedSearchSnapshot(raw: string) {
    const snapshot = readFilterSnapshot();
    delete snapshot.key;
    delete snapshot.turnSearch;
    if (tab === "calls") delete snapshot.tableSearch;
    if (raw) {
      if (looksLikeIdQuery(raw)) snapshot.key = raw;
      else if (tab === "turns") snapshot.turnSearch = raw;
      else snapshot.tableSearch = raw;
    }
    writeFilterSnapshot(snapshot);
  }

  /** Spec 135: single search box — ID-like → key; else turnSearch (turns) / tableSearch (calls). */
  function applyUnifiedSearch(raw: string) {
    if (monitorSnapshotPresent) return;
    unifiedSearchMirror.onChange(raw);
    persistUnifiedSearchSnapshot(raw);
  }

  function setCallSource(nextSource: string) {
    if (monitorSnapshotPresent) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextSource) next.set("callSource", nextSource);
      else next.delete("callSource");
      if (nextSource === "playground") next.set("includeProtocol", "true");
      else next.delete("includeProtocol");
      return next;
    });
    setPage(0);
    const snapshot = readFilterSnapshot();
    if (nextSource) snapshot.callSource = nextSource;
    else delete snapshot.callSource;
    writeFilterSnapshot(snapshot);
  }

  function clearUrlAbsoluteBounds() {
    if (!searchParams.has("since") && !searchParams.has("until")) return;
    skipUrlBoundsSyncRef.current = true;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("since");
      next.delete("until");
      return next;
    });
  }

  function applyTimePreset(preset: TimePreset) {
    // REQ-0397 — the window is frozen into the ranking snapshot.
    if (monitorSnapshotPresent) return;
    if (preset === "1h" || preset === "24h" || preset === "7d" || preset === "30d") {
      // React Router commits URL navigation inside a transition. Schedule the
      // local `since`/range updates in the same transition lane so URL range
      // and `since` commit together in ONE render — otherwise the urgent
      // state update fires a stale-hours request before the URL catches up.
      lastSyncedRangeRef.current = preset;
      const nextSince = sinceForRange(preset);
      if (searchParams.has("since") || searchParams.has("until")) {
        skipUrlBoundsSyncRef.current = true;
      }
      startTransition(() => {
        setTimePreset(preset);
        setSince(nextSince);
        setUntil("");
        setReadTokenAnchor(null);
        setExportRejected(null);
        setPage(0);
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set("range", preset);
          next.delete("hours");
          next.delete("since");
          next.delete("until");
          return next;
        });
        persistFilterSnapshot("range", preset);
      });
      return;
    }
    setTimePreset(preset);
    if (preset === "today") {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
      setSince(toLocalDateTimeValue(todayStart));
      setUntil(toLocalDateTimeValue(todayEnd));
      setPage(0);
      clearUrlAbsoluteBounds();
    } else if (preset === "custom") {
      // Show the custom datetime inputs; no auto-calculation
    }
  }

  const drawerTurnId = searchParams.get("turnId") ?? "";

  // Spec 129: on calls view, seed key from turnId once when key is absent.
  useEffect(() => {
    if (tab !== "calls") return;
    if (monitorSnapshotPresent) return;
    if (!drawerTurnId || keySearch) return;
    const next = new URLSearchParams(searchParams);
    next.set("key", drawerTurnId);
    next.delete("turnIdFilter");
    setSearchParams(next, { replace: true });
    const snapshot = readFilterSnapshot();
    snapshot.key = drawerTurnId;
    writeFilterSnapshot(snapshot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, drawerTurnId, keySearch]);

  function openTurnDrawer(turnId: string) {
    setDrawerOpenedFromList(true);
    setSelectedTurnId(turnId);
    setTurnDrawerOpen(true);
    const next = new URLSearchParams(searchParams);
    next.set("turnId", turnId);
    if (tab === "calls" && !monitorSnapshotPresent && !(searchParams.get("key") ?? searchParams.get("turnIdFilter"))) {
      next.set("key", turnId);
      next.delete("turnIdFilter");
      const snapshot = readFilterSnapshot();
      snapshot.key = turnId;
      writeFilterSnapshot(snapshot);
    }
    setSearchParams(next);
  }

  /** Drawer chain navigation: keep the drawer open on the referenced inquiry. */
  function navigateTurn(turnId: string) {
    setSelectedTurnId(turnId);
    setTurnDrawerOpen(true);
    const next = new URLSearchParams(searchParams);
    next.set("turnId", turnId);
    setSearchParams(next);
  }

  function handleTurnDrawerOpenChange(open: boolean) {
    setTurnDrawerOpen(open);
    if (!open) {
      setDrawerOpenedFromList(false);
      setSelectedTurnId(null);
      const next = new URLSearchParams(searchParams);
      next.delete("turnId");
      setSearchParams(next, { replace: true });
    }
  }

  const rangeDefaultSince = sinceForRange(range);
  const hasNonDefaultFilters = Boolean(
    user
      || tool
      || rawToolMode
      || rawChannelParam
      || monitorSnapshotPresent
      || hasUrlAbsoluteBounds
      || outcome
      || tokenHashPrefix
      || tableSearch
      || keySearch
      || sessionId
      || clientIp
      || deviceNameFilter
      || platform
      || callSource
      || turnSource
      || turnSearch
      || (inquiryKind && inquiryKind !== "management")
      || (accessGrade && accessGrade !== "exclude_connect")
      || until
      || (since && since !== rangeDefaultSince)
      || slowOnly
      || (includeProtocol && callSource !== "playground")
      || hasActiveEnhancedFilters
  );

  function clearFilters() {
    if (searchParams.has("since") || searchParams.has("until")) {
      skipUrlBoundsSyncRef.current = true;
    }
    markMonitorSnapshotUnbound();
    setUntil("");
    setSince(sinceForRange(range));
    setPage(0);
    setAdvancedOpen(false);
    setExportRejected(null);
    const next = new URLSearchParams();
    if (range) next.set("range", range);
    if (tab === "calls") next.set("view", "calls");
    const keepTurnId = searchParams.get("turnId");
    const keepObject = searchParams.get("object");
    const keepEventId = searchParams.get("eventId");
    // REQ-0220: clearing filters also drops the temporary all-classes override of
    // a direct link and every enhanced filter dimension.
    if (keepTurnId) next.set("turnId", keepTurnId);
    if (keepObject) next.set("object", keepObject);
    if (keepEventId) next.set("eventId", keepEventId);
    setSearchParams(next);
    // ★ INV-3：只重建 URL 不够。若某个参数本来就是空的，urlValue 不变，反向同步
    // 的 effect 不会跑，输入框会留下旧文本。必须逐个把镜像草稿归零。
    userMirror.reset("");
    toolMirror.reset("");
    sessionIdMirror.reset("");
    clientIpMirror.reset("");
    deviceNameMirror.reset("");
    tableSearchMirror.reset("");
    unifiedSearchMirror.reset("");
    eventIdMirror.reset(keepEventId ?? "");
    const snapshot = readFilterSnapshot();
    for (const field of FILTER_PERSIST_FIELDS) {
      if (field === "view" || field === "range" || field === "turnId") continue;
      delete snapshot[field];
    }
    if (tab === "calls") snapshot.view = "calls";
    else delete snapshot.view;
    snapshot.range = range;
    writeFilterSnapshot(snapshot);
  }

  const agentsQuery = useQuery({
    ...adminAgentsIdentityQueryOptions(),
    staleTime: 60_000
  });

  const agentNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const agent of agentsQuery.data?.agents ?? []) {
      map.set(agent.id, agent.name);
    }
    return map;
  }, [agentsQuery.data]);

  const agentRoster = agentsQuery.data?.agents ?? [];
  // List requests follow the debounced text; exports and the on-screen match
  // use the live URL value so an immediate export never pairs a stale Agent
  // with other current filters.
  const resolvedUserFilter = resolveAgentFilterParam(debouncedUser, agentRoster);
  const resolvedUserFilterCurrent = resolveAgentFilterParam(user, agentRoster);

  const turnsLegacyParams = {
    user: resolvedUserFilter || undefined,
    source: turnSource === "inferred" || turnSource === "reported" ? turnSource : "all",
    hours,
    since: effectiveSinceIso,
    until: effectiveUntilIso,
    // 消费点规范化：URL 与输入框保留原文，发请求前再 trim（SC-23）。
    tableSearch: queryTableSearch.trim() || undefined,
    turnId: queryKeySearch.trim() || undefined,
    tool: debouncedTool || undefined,
    toolMode: toolModeQueryValue,
    channel: channelQueryValue,
    outcome: outcome || undefined,
    q: queryTurnSearch.trim() || undefined,
    inquiryKind: inquiryKind && inquiryKind !== "management" ? inquiryKind : undefined
  };
  const turnsBaseParams = {
    ...turnsLegacyParams,
    // REQ-0220 D2/D4 — enhanced filters.
    accessClass,
    shape: shapeParam || undefined,
    questionState: questionStateParam || undefined,
    truncated: truncatedParam || undefined,
    sqlSent: sqlSentParam || undefined,
    sqlExec: sqlExecParam || undefined,
    deliveryState: deliveryStateParam || undefined
  };
  const callsLegacyParams = {
    user: resolvedUserFilter || debouncedUser || undefined,
    tokenHashPrefix: tokenHashPrefix || undefined,
    tool: debouncedTool || undefined,
    toolMode: toolModeQueryValue,
    channel: channelQueryValue,
    outcome: outcome || undefined,
    since: effectiveSinceIso,
    until: effectiveUntilIso,
    tableSearch: queryTableSearch.trim() || undefined,
    sessionId: debouncedSessionId || undefined,
    clientIp: debouncedClientIp || undefined,
    deviceName: debouncedDeviceName || undefined,
    key: queryKeySearch.trim() || undefined,
    eventId: debouncedEventId.trim() || undefined,
    platform: platform || undefined,
    callSource: callSource || undefined,
    // SC-29：深链 inquiryKind／accessGrade／user 须进调用流水列表请求。
    inquiryKind: inquiryKind && inquiryKind !== "management" ? inquiryKind : undefined,
    accessGrade: accessGrade && accessGrade !== "exclude_connect" ? accessGrade : undefined,
    includeProtocol
  };
  const callsFilterParams = {
    ...callsLegacyParams,
    // REQ-0220 D2/A.2 — calls default to all access classes.
    accessClass,
    questionState: questionStateParam || undefined,
    truncated: truncatedParam || undefined,
    sqlSent: sqlSentParam || undefined,
    sqlExec: sqlExecParam || undefined,
    deliveryState: deliveryStateParam || undefined,
    // REQ-0397 — verified ranking snapshot reference (snapshot entries only).
    monitorSnapshot: monitorSnapshotQueryValue
  };
  const turnsFilterSignature = buildQuery({ ...turnsBaseParams, traceSchema: "1" });
  const callsFilterSignature = buildQuery({ ...callsFilterParams, traceSchema: "1" });
  const activeFilterSignature = `${tab}|${tab === "turns" ? turnsFilterSignature : callsFilterSignature}`;
  const lastFilterSignatureRef = useRef(activeFilterSignature);
  // Keep the applied page while text filters are pending, and jump to page 1
  // together with the committed signature (never before the URL transition).
  const filterJustCommitted = lastFilterSignatureRef.current !== activeFilterSignature;
  const stablePage = useStablePage(page, auditTextPending);
  const queryPage = auditTextPending ? stablePage : filterJustCommitted ? 0 : page;
  // Any filter/window/tab change resets pagination and drops the cached readToken.
  useEffect(() => {
    if (lastFilterSignatureRef.current === activeFilterSignature) return;
    lastFilterSignatureRef.current = activeFilterSignature;
    setListMode("enhanced");
    setPage(0);
    setReadTokenAnchor(null);
  }, [activeFilterSignature]);

  // DTO-4: disable the list observer as well as its timer. Focus, reconnect
  // and background invalidation must not replace the last usable result.
  const conflictPaused = !filterJustCommitted && listMode === "stale";
  // REQ-0397 — a snapshot entry never silently falls back to the legacy list.
  const useLegacyList = !filterJustCommitted && listMode === "legacy" && !monitorSnapshotPresent;
  const turnsAnchor = readTokenAnchor
    && readTokenAnchor.view === "turns"
    && readTokenAnchor.filterSignature === `turns|${turnsFilterSignature}`
    ? readTokenAnchor
    : null;
  const callsAnchor = readTokenAnchor
    && readTokenAnchor.view === "calls"
    && readTokenAnchor.filterSignature === `calls|${callsFilterSignature}`
    ? readTokenAnchor
    : null;
  const turnsRequestPage = (useLegacyList || turnsAnchor) && queryPage > 0 ? queryPage : 0;
  const callsRequestPage = (useLegacyList || callsAnchor) && queryPage > 0 ? queryPage : 0;

  const turnsLegacyQueryStr = buildQuery({
    ...turnsLegacyParams,
    limit: PAGE_SIZE,
    offset: turnsRequestPage * PAGE_SIZE
  });
  const turnsQueryStr = turnsAnchor && turnsRequestPage > 0
    ? buildRawQuery({
        ...turnsAnchor.canonicalFilters,
        readToken: turnsAnchor.readToken,
        traceSchema: "1",
        limit: PAGE_SIZE,
        offset: turnsRequestPage * PAGE_SIZE
      })
    : buildQuery({
        ...turnsBaseParams,
        traceSchema: "1",
        limit: PAGE_SIZE,
        offset: turnsRequestPage * PAGE_SIZE
      });

  // REQ-0378 S5 — validate the echo against the request that produced THIS
  // response (keyed query), never against the live URL while input is pending.
  const turnsEchoRequest: ToolEchoRequest = {
    toolMode: rawToolMode,
    tool: debouncedTool,
    channel: rawChannelParam
  };
  const callsEchoRequest: ToolEchoRequest = {
    toolMode: rawToolMode,
    tool: debouncedTool,
    channel: rawChannelParam
  };
  const turnsQuery = useQuery({
    queryKey: ["admin", "audit", "turns", turnsQueryStr, reloadNonce, useLegacyList],
    queryFn: async ({ signal }) => {
      const data = useLegacyList
        ? await apiGet<TraceTurnsData>(`/api/admin/audit/turns${turnsLegacyQueryStr}`, { signal })
        : await fetchTraceWithLegacyFallback<TraceTurnsData>(
          `/api/admin/audit/turns${turnsQueryStr}`,
          `/api/admin/audit/turns${turnsLegacyQueryStr}`,
          signal
        );
      return annotateToolEcho(data, turnsEchoRequest);
    },
    enabled: hasHydratedFromStorage
      && !auditTextPending
      && !conflictPaused
      && !toolRequestIssue
      && tab === "turns"
      && !monitorSnapshotPresent,
    retry: false,
    refetchInterval: (query) => {
      if (refreshPaused || conflictPaused) return false;
      if (isNonRetryableTraceError(query.state.error)) return false;
      return 30_000;
    }
  });

  const callsLegacyQueryStr = buildQuery({
    ...callsLegacyParams,
    limit: PAGE_SIZE,
    offset: callsRequestPage * PAGE_SIZE
  });
  const callsQueryStr = callsAnchor && callsRequestPage > 0
    ? buildRawQuery({
        ...callsAnchor.canonicalFilters,
        // REQ-0397 — every continued page stays bound to the same snapshot,
        // even when the server's canonical filters omit the reference.
        ...(monitorSnapshotQueryValue ? { monitorSnapshot: monitorSnapshotQueryValue } : {}),
        readToken: callsAnchor.readToken,
        traceSchema: "1",
        limit: PAGE_SIZE,
        offset: callsRequestPage * PAGE_SIZE
      })
    : buildQuery({
        ...callsFilterParams,
        traceSchema: "1",
        limit: PAGE_SIZE,
        offset: callsRequestPage * PAGE_SIZE
      });

  const callsQuery = useQuery({
    queryKey: ["admin", "audit", "calls", callsQueryStr, slowOnly, reloadNonce, useLegacyList],
    queryFn: async ({ signal }) => {
      // REQ-0397 — snapshot entries must never fall back to the legacy path.
      const data = monitorSnapshotPresent
        ? await apiGet<TraceCallsData>(`/api/admin/audit${callsQueryStr}`, { signal })
        : useLegacyList
          ? await apiGet<TraceCallsData>(`/api/admin/audit${callsLegacyQueryStr}`, { signal })
          : await fetchTraceWithLegacyFallback<TraceCallsData>(
            `/api/admin/audit${callsQueryStr}`,
            `/api/admin/audit${callsLegacyQueryStr}`,
            signal
          );
      return annotateToolEcho(data, callsEchoRequest);
    },
    enabled: hasHydratedFromStorage
      && !auditTextPending
      && !conflictPaused
      && !toolRequestIssue
      && tab === "calls"
      && !monitorSnapshotMissingRef
      && !monitorSnapshotTabMismatch
      && monitorSnapshotQueryFailure === null
      && monitorSnapshotExportFailure === null,
    retry: false,
    refetchInterval: (query) => {
      if (refreshPaused || conflictPaused) return false;
      if (isNonRetryableTraceError(query.state.error)) return false;
      return 30_000;
    }
  });

  // REQ-0378 S5 (R2-04) — explicit toolMode responses must echo the same mode,
  // input, channel and mapping version; otherwise they are NOT presented as
  // matched, cached, or exported.
  const toolRequestInvalid = toolRequestIssue !== null;
  const toolEchoMismatch: ToolEchoMismatch | null = tab === "turns"
    ? (turnsQuery.data?.__toolEchoMismatch ?? null)
    : (callsQuery.data?.__toolEchoMismatch ?? null);
  const toolFilterMismatch = toolRequestInvalid || toolEchoMismatch !== null;
  const toolFilterMismatchMessage = toolRequestIssue
    ? `工具筛选参数无效或冲突：${toolRequestIssue.message}`
    : toolEchoMismatch
      ? `工具检索模式能力不匹配：${toolEchoMismatch.message}`
      : "";

  useEffect(() => {
    if (!toolFilterMismatch) return;
    setReadTokenAnchor(null);
  }, [toolFilterMismatch]);

  // REQ-0397 — snapshot entry blocked states: missing reference, wrong view,
  // permission/membership rejection (401/403/409 invalidated), expired/cleaned
  // snapshot, or a rejected export. Precision display and export stop.
  const monitorSnapshotListFailure = monitorSnapshotPresent
    ? classifyMonitorSnapshotError(callsQuery.error)
    : null;
  const monitorSnapshotFailure = monitorSnapshotPresent
    ? (monitorSnapshotQueryFailure ?? monitorSnapshotListFailure ?? monitorSnapshotExportFailure)
    : null;
  const monitorSnapshotBlocked = monitorSnapshotPresent
    && (monitorSnapshotMissingRef || monitorSnapshotTabMismatch || monitorSnapshotFailure !== null);
  const monitorSnapshotBlockedReason = monitorSnapshotMissingRef
    ? "missing_ref"
    : monitorSnapshotTabMismatch
      ? "tab_mismatch"
      : monitorSnapshotFailure;
  const monitorSnapshotBlockedText = monitorSnapshotBlockedReason
    ? monitorSnapshotBlockedMessage(monitorSnapshotBlockedReason)
    : null;
  const monitorSnapshotActive = monitorSnapshotPresent && !monitorSnapshotBlocked;

  // Latch a snapshot-bound list/facet error for this snapshot entry so clearing
  // the read token or a cached query round can never re-show old rows.
  useEffect(() => {
    if (!monitorSnapshotPresent) return;
    const failure = classifyMonitorSnapshotError(callsQuery.error);
    if (!failure) return;
    setMonitorSnapshotQueryFailure((prev) => prev ?? failure);
  }, [monitorSnapshotPresent, callsQuery.error]);
  const monitorSnapshotSinceText = effectiveSinceIso && !Number.isNaN(Date.parse(effectiveSinceIso))
    ? formatConfigAuditTs(effectiveSinceIso)
    : "未固定";
  const monitorSnapshotUntilText = effectiveUntilIso && !Number.isNaN(Date.parse(effectiveUntilIso))
    ? formatConfigAuditTs(effectiveUntilIso)
    : "未固定";
  const monitorSnapshotToolModeLabel = tool
    ? (isToolSearchMode(rawToolMode)
        ? TOOL_SEARCH_MODE_LABELS[rawToolMode as ToolSearchMode]
        : rawToolMode
          ? "未识别的匹配方式"
          : TOOL_SEARCH_MODE_LABELS.record)
    : "未指定匹配方式";
  const monitorSnapshotChannelLabel = rawChannelParam === "mcp"
    ? "仅 MCP 调用"
    : rawChannelParam === "all"
      ? "全部调用通道"
      : rawChannelParam
        ? `调用通道 ${rawChannelParam}`
        : "未限定调用通道";
  const monitorSnapshotStateText = !monitorSnapshotBlocked
    ? (monitorSnapshotUpdatedRef && monitorSnapshotUpdatedRef === monitorSnapshotRef
        ? "已更新为新数据"
        : "已固定，与排行同一批数据")
    : monitorSnapshotBlockedReason === "permission"
      ? "无法查看（权限或可见范围已变化）"
      : monitorSnapshotBlockedReason === "expired"
        ? "已失效（已停止展示）"
        : monitorSnapshotBlockedReason === "missing_ref"
          ? "缺少范围信息（未展示）"
          : "当前视图不适用（未展示）";

  useEffect(() => {
    if (!monitorSnapshotBlocked) return;
    setReadTokenAnchor(null);
  }, [monitorSnapshotBlocked]);

  // Cache the page-0 readToken anchor for the current view + filter round.
  useEffect(() => {
    if (page !== 0) return;
    if (toolFilterMismatch || monitorSnapshotBlocked) return;
    const data = tab === "turns" ? turnsQuery.data : callsQuery.data;
    if (!data || data.__traceFallback) return;
    const traceRead = data.traceRead;
    if (!traceRead || !traceRead.readToken) return;
    const mappingVersion = data.mappingVersion ?? data.toolQueryMeta?.mappingVersion ?? null;
    setReadTokenAnchor((prev) => {
      if (
        prev
        && prev.view === tab
        && prev.filterSignature === activeFilterSignature
        && prev.readToken === traceRead.readToken
        && prev.mappingVersion === mappingVersion
      ) {
        return prev;
      }
      return {
        view: tab,
        filterSignature: activeFilterSignature,
        readToken: traceRead.readToken,
        canonicalFilters: { ...(traceRead.filters ?? {}) },
        mappingVersion
      };
    });
  }, [page, tab, activeFilterSignature, turnsQuery.data, callsQuery.data, toolFilterMismatch, monitorSnapshotBlocked]);

  // Summary query uses the same window as the list; direct event deep-links skip it.
  // directEventId 为纯数字字符串时是直链模式，不触发汇总查询
  const isDirectEventMode = /^\d+$/.test(directEventId);
  const callsSummaryQueryStr = buildQuery({
    ...callsFilterParams,
    limit: PAGE_SIZE,
    offset: callsRequestPage * PAGE_SIZE,
    includeSummary: "1"
  });
  const callsSummaryQuery = useQuery({
    queryKey: ["admin", "audit", "calls-summary", callsSummaryQueryStr],
    queryFn: ({ signal }) => apiGet<TraceCallsData>(`/api/admin/audit${callsSummaryQueryStr}`, { signal }),
    // 仅在列表查询成功后才触发（列表先行）且非直链模式
    // REQ-0397 — a bound ranking snapshot's Trace response already carries its
    // own summary; the legacy includeSummary=1 path has no traceSchema and the
    // backend rejects it with 409, so never call it while a snapshot is bound.
    enabled: tab === "calls"
      && !conflictPaused
      && !isDirectEventMode
      && callsQuery.isSuccess
      && !toolFilterMismatch
      && !monitorSnapshotBlocked
      && !monitorSnapshotPresent,
    staleTime: 30_000,
    retry: false,
  });
  const activeTraceRead: TraceReadBlock | undefined = toolFilterMismatch || monitorSnapshotBlocked
    ? undefined
    : tab === "turns"
      ? turnsQuery.data?.traceRead
      : callsQuery.data?.traceRead;
  const activeTraceFallback = (useLegacyList || Boolean(tab === "turns" ? turnsQuery.data?.__traceFallback : callsQuery.data?.__traceFallback))
    && !monitorSnapshotPresent;
  // REQ-0397 — a ranking snapshot fixes its filters, and the backend rejects
  // `monitorSnapshot` on facets. Do not request meaningless facet counts while
  // bound (ordinary links keep the original facet behaviour).
  const facets = useTraceFacets({
    view: monitorSnapshotPresent ? null : tab,
    traceRead: monitorSnapshotPresent ? null : activeTraceRead,
    filterSignature: `${activeFilterSignature}|${reloadNonce}`,
    // Commit the pause before focus/reconnect can see the stale notice with
    // the previous React Query observers and polling timers still enabled.
    onConflictLimit: () => flushSync(() => setListMode("stale")),
    requestListRefresh: () => {
      // A stale offset cannot be replayed with the old anchor.
      if (page > 0) {
        setReadTokenAnchor(null);
        setPage(0);
        return;
      }
      if (tab === "turns") void turnsQuery.refetch();
      else void callsQuery.refetch();
    }
  });
  const facetSelected: Partial<Record<TraceFacetName, string>> = {
    accessClass,
    outcome,
    tool,
    questionState: questionStateParam,
    truncated: truncatedParam,
    sqlSent: sqlSentParam,
    sqlExec: sqlExecParam,
    deliveryState: deliveryStateParam
  };
  function handleFacetSelect(facet: TraceFacetName, value: string) {
    if (monitorSnapshotPresent) return;
    if (facet === "accessClass") {
      updateParam("accessClass", accessClass === value ? "" : value);
    } else if (facet === "outcome") {
      updateParam("outcome", outcome === value ? "" : value);
    } else if (facet === "tool") {
      updateToolFilter(tool === value ? "" : value);
    } else if (facet === "questionState") {
      updateParam("questionState", questionStateParam === value ? "" : value);
    } else if (facet === "truncated") {
      updateParam("truncated", truncatedParam === value ? "" : value);
    } else if (facet === "sqlSent") {
      updateParam("sqlSent", sqlSentParam === value ? "" : value);
    } else if (facet === "sqlExec") {
      updateParam("sqlExec", sqlExecParam === value ? "" : value);
    } else if (facet === "deliveryState") {
      updateParam("deliveryState", deliveryStateParam === value ? "" : value);
    }
  }
  const directEventNumeric = /^\d+$/.test(directEventId) ? Number(directEventId) : null;
  const directEventQuery = useQuery({
    queryKey: ["admin", "audit", "direct-event", directEventNumeric],
    queryFn: () =>
      apiGet<TraceCallsData>(
        `/api/admin/audit?eventId=${directEventNumeric}&includeAuthFailures=0&limit=1&traceSchema=1&traceDetail=step&accessClass=all`
      ),
    enabled: hasHydratedFromStorage && !auditTextPending && tab === "calls" && directEventNumeric !== null,
    retry: false
  });

  const turnEntries = toolFilterMismatch ? [] : (turnsQuery.data?.entries ?? []);
  const turnTotal = toolFilterMismatch ? 0 : (turnsQuery.data?.total ?? 0);
  const turnSummary = toolFilterMismatch ? undefined : turnsQuery.data?.summary;
  const kindCounts = turnsQuery.data?.kindCounts ?? { real: 0, unreportedQuery: 0, sessionVisit: 0 };
  const showsSessionVisits = inquiryKind === "all" || inquiryKind === "session_visit";
  const hiddenSessionVisits = !showsSessionVisits && kindCounts.sessionVisit > 0
    ? ` · 已隐藏会话访问 ${kindCounts.sessionVisit}`
    : "";
  const turnCoverageSummary = `真实问询 ${kindCounts.real} · 未上报问询 ${kindCounts.unreportedQuery} · 会话访问 ${kindCounts.sessionVisit}${hiddenSessionVisits}`;
  const referenceLatency = turnsQuery.data?.referenceLatency;
  const p95Ms = referenceLatency?.p95Ms ?? 0;

  const filteredTurnEntries = useMemo(() => {
    let rows = turnEntries;
    const agentNeedle = user.trim().toLowerCase();
    if (agentNeedle && resolvedUserFilterCurrent === user.trim()) {
      rows = rows.filter((entry) => {
        const name = agentNameById.get(entry.userId) ?? "";
        return (
          entry.userId.toLowerCase().includes(agentNeedle) ||
          name.toLowerCase().includes(agentNeedle)
        );
      });
    }
    return rows;
  }, [turnEntries, user, resolvedUserFilterCurrent, agentNameById]);

  const callsOutputBlocked = toolFilterMismatch || monitorSnapshotBlocked;
  const callEntries = (callsOutputBlocked ? [] : (callsQuery.data?.entries ?? [])).filter((entry) => {
    if (!slowOnly || p95Ms <= 0) return true;
    return (entry.durationMs ?? 0) > p95Ms;
  });
  const callTotal = callsOutputBlocked ? 0 : (callsQuery.data?.total ?? 0);
  const isCallsSlowFiltered = tab === "calls" && slowOnly;
  const totalPages = Math.ceil((tab === "turns" ? turnTotal : (isCallsSlowFiltered ? callEntries.length : callTotal)) / PAGE_SIZE) || 1;
  const activeListData = tab === "turns"
    ? (monitorSnapshotPresent ? undefined : turnsQuery.data)
    : (callsOutputBlocked ? undefined : callsQuery.data);
  const activeQueryError = tab === "turns" ? turnsQuery.error : callsQuery.error;
  const activeListTotalExact = activeListData?.totalExact !== false;
  const activeListHasMore = activeListData?.hasMore;
  const activeListScannedRows = activeListData?.scannedRows;
  const paginationExpired = activeQueryError instanceof ApiError && (
    activeQueryError.code === "AUDIT_READ_VIEW_EXPIRED"
    || activeQueryError.code === "AUDIT_READ_VIEW_INVALIDATED"
  );
  const canGoNext = activeListTotalExact ? page < totalPages - 1 : activeListHasMore === true;

  function changeListPage(next: number) {
    // A first-read fallback also has no enhanced pagination anchor.
    if (activeTraceFallback) {
      setReadTokenAnchor(null);
      setListMode("legacy");
    }
    setPage(next);
  }

  function resetPaginationToFirstPage() {
    setListMode("enhanced");
    setReadTokenAnchor(null);
    setPage(0);
    setReloadNonce((value) => value + 1);
  }

  /**
   * REQ-0397 — explicit re-query: drop the old reference and cursor, fetch a
   * fresh ranking snapshot from CallMonitor for the same preset/tool, and
   * update the URL only when a new verifiable reference is returned.
   */
  async function requeryMonitorSnapshot() {
    if (monitorSnapshotRequeryPending || monitorSnapshotRequeryInFlightRef.current) return;
    const start = {
      present: monitorSnapshotPresent,
      ref: monitorSnapshotRef,
      search: monitorSnapshotSearchKey
    };
    if (!start.present) return;
    const seq = ++monitorSnapshotRequerySeqRef.current;
    monitorSnapshotRequeryInFlightRef.current = true;
    // A re-query may only commit while the page is still on the exact same
    // snapshot entry: switching filters, tabs/routes or clearing the snapshot
    // while awaiting must not let a late response overwrite the current page.
    const stillCurrent = () => monitorSnapshotRequerySeqRef.current === seq
      && monitorSnapshotMountedRef.current
      && monitorSnapshotGuardRef.current.present
      && monitorSnapshotGuardRef.current.ref === start.ref
      && monitorSnapshotGuardRef.current.search === start.search;
    setMonitorSnapshotRequeryPending(true);
    setMonitorSnapshotRequeryError(null);
    setMonitorSnapshotUnboundNotice(false);
    try {
      const response = await apiGet<MonitorRankingResponseLike>(
        `/api/ops/call-monitor?range=${encodeURIComponent(range)}`
      );
      if (!stillCurrent()) return;
      const toolModeValue = explicitToolMode ?? (rawToolMode || null);
      const nextRef = selectFreshRankingSnapshotRef(response, {
        tool,
        toolMode: toolModeValue
      });
      const nextSince = response?.window?.since;
      const nextUntil = response?.window?.until;
      if (!tool.trim()) {
        setMonitorSnapshotRequeryError("重新查询失败：当前链接缺少工具筛选，无法定位排行统计范围。");
        return;
      }
      if (!nextRef) {
        setMonitorSnapshotRequeryError("重新查询失败：当前时间范围内未找到该工具的最新排行，未切换。");
        return;
      }
      if (!nextSince || !nextUntil) {
        setMonitorSnapshotRequeryError("重新查询失败：排行响应缺少时间范围，未切换。");
        return;
      }
      setListMode("enhanced");
      setReadTokenAnchor(null);
      setPage(0);
      setExportRejected(null);
      setExportPrompt(null);
      setMonitorSnapshotExportFailure(null);
      setMonitorSnapshotUpdatedRef(nextRef);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("view", "calls");
        next.delete("tab");
        next.set("range", range);
        next.delete("hours");
        next.set("since", nextSince);
        next.set("until", nextUntil);
        next.set(MONITOR_SNAPSHOT_PARAM, nextRef);
        return next;
      }, { replace: true });
    } catch (error) {
      if (!stillCurrent()) return;
      const message = error instanceof Error && error.message ? error.message : "未知错误";
      setMonitorSnapshotRequeryError(`重新查询失败：${message}`);
    } finally {
      if (monitorSnapshotRequerySeqRef.current === seq) {
        monitorSnapshotRequeryInFlightRef.current = false;
        setMonitorSnapshotRequeryPending(false);
      }
    }
  }

  // 投影未追平时保留告警；暂停仍冻结筛选与序列上界（audit-trust §5 行为）。
  // 窗口/时区/统计时间/同步延迟/刷新状态不再常驻展示（2026-11-01 批准）。
  const projection = toolFilterMismatch || monitorSnapshotBlocked
    ? undefined
    : tab === "turns"
      ? turnsQuery.data?.projection
      : callsQuery.data?.projection;
  const projectionComplete = projection?.complete ?? false;

  const primaryStatusCounts = callsOutputBlocked
    ? undefined
    : monitorSnapshotPresent
      ? callsQuery.data?.summary?.primaryStatus
      : (callsSummaryQuery.data?.summary?.primaryStatus ??
        callsQuery.data?.summary?.primaryStatus);
  // REQ-0397 — never consume the legacy summary query's cache/degraded state
  // while a snapshot is bound; use only the snapshot Trace response itself.
  const summaryDegraded = callsOutputBlocked
    ? false
    : monitorSnapshotPresent
      ? (callsQuery.data?.summaryDegraded ?? false)
      : (callsSummaryQuery.data?.summaryDegraded ?? false);
  // Effective window echoed by both trace and non-trace paths after F1 fix.
  const effectiveWindow = monitorSnapshotBlocked ? undefined : callsQuery.data?.effectiveWindow;
  const activeToolQueryMeta = callsOutputBlocked
    ? null
    : tab === "turns"
      ? turnsQuery.data?.toolQueryMeta ?? null
      : callsQuery.data?.toolQueryMeta ?? null;

  /**
   * REQ-0378 S5 — filtered CSV exports reuse the list snapshot: its canonical
   * filters (including frozen absolute since/until with ms) and its readToken.
   * Never recompute a relative window at click time.
   */
  function frozenListBounds(): { since?: string; until?: string } {
    const anchor = tab === "turns" ? turnsAnchor : callsAnchor;
    const canonical = (anchor?.canonicalFilters ?? {}) as Record<string, unknown>;
    const traceFilters = (activeTraceRead?.filters ?? {}) as Record<string, unknown>;
    const pick = (key: "since" | "until"): string | undefined => {
      for (const source of [canonical, traceFilters]) {
        const value = source[key];
        if (typeof value === "string" && value.length > 0) return value;
      }
      if (tab === "calls") {
        const fromWindow = effectiveWindow?.[key];
        if (typeof fromWindow === "string" && fromWindow.length > 0) return fromWindow;
      }
      return key === "since" ? effectiveSinceIso : effectiveUntilIso;
    };
    return { since: pick("since"), until: pick("until") };
  }

  function buildFilterExportParams(
    extra?: Record<string, string | number | boolean | undefined>
  ): string {
    const anchor = tab === "turns" ? turnsAnchor : callsAnchor;
    const bounds = frozenListBounds();
    if (anchor) {
      const frozen: Record<string, unknown> = { ...anchor.canonicalFilters };
      delete frozen.limit;
      delete frozen.offset;
      delete frozen.readToken;
      if (frozen.since === undefined || frozen.since === null || frozen.since === "") {
        frozen.since = bounds.since;
      }
      if (frozen.until === undefined || frozen.until === null || frozen.until === "") {
        frozen.until = bounds.until;
      }
      // REQ-0397 — exports stay bound to the verified ranking snapshot.
      if (monitorSnapshotQueryValue) frozen[MONITOR_SNAPSHOT_PARAM] = monitorSnapshotQueryValue;
      frozen.readToken = anchor.readToken;
      if (extra) {
        for (const [key, value] of Object.entries(extra)) {
          if (value !== undefined && value !== "" && value !== null) frozen[key] = value;
        }
      }
      // REQ-0378 S5 — readToken-bound exports must declare traceSchema=1;
      // without it the server uses the legacy path and drops the watermark.
      frozen.traceSchema = "1";
      return buildRawQuery(frozen);
    }
    const base: Record<string, string | number | boolean | undefined> = tab === "turns"
      ? {
          user: resolvedUserFilterCurrent || undefined,
          source: turnSource === "inferred" || turnSource === "reported" ? turnSource : "all",
          hours,
          since: bounds.since,
          until: bounds.until,
          tableSearch: tableSearch.trim() || undefined,
          turnId: keySearch.trim() || undefined,
          tool: tool || undefined,
          toolMode: toolModeQueryValue,
          channel: channelQueryValue,
          outcome: outcome || undefined,
          q: turnSearch.trim() || undefined,
          inquiryKind: inquiryKind && inquiryKind !== "management" ? inquiryKind : undefined
        }
      : {
          user: resolvedUserFilterCurrent || user || undefined,
          tokenHashPrefix: tokenHashPrefix || undefined,
          tool: tool || undefined,
          toolMode: toolModeQueryValue,
          channel: channelQueryValue,
          outcome: outcome || undefined,
          since: bounds.since,
          until: bounds.until,
          tableSearch: tableSearch.trim() || undefined,
          sessionId: sessionId || undefined,
          clientIp: clientIp || undefined,
          deviceName: deviceNameFilter || undefined,
          key: keySearch.trim() || undefined,
          eventId: eventId.trim() || undefined,
          platform: platform || undefined,
          callSource: callSource || undefined,
          accessGrade: accessGrade && accessGrade !== "exclude_connect" ? accessGrade : undefined,
          includeProtocol,
          monitorSnapshot: monitorSnapshotQueryValue
        };
    if (extra) {
      for (const [key, value] of Object.entries(extra)) {
        if (value !== undefined && value !== "" && value !== null) base[key] = value;
      }
    }
    // REQ-0378 S5 — when the list readToken anchor is not ready yet, keep the
    // export on the trace schema instead of silently falling back to the
    // legacy export path (which would lose the frozen watermark).
    base.traceSchema = "1";
    if (activeTraceRead?.readToken) base.readToken = activeTraceRead.readToken;
    return buildQuery(base);
  }

  const currentExportFilterQuery = buildFilterExportParams();
  const packV2From = effectiveSinceIso || undefined;
  const packV2Until = effectiveUntilIso || undefined;
  const packV2UserId = resolvedUserFilterCurrent || user || undefined;
  const exportPackUrl = `/api/admin/audit/export-pack-v2${buildPackV2ExportQuery({
    mode: "diagnostic",
    from: packV2From,
    until: packV2Until,
    userId: packV2UserId
  })}`;
  const exportPackCompleteUrl = `/api/admin/audit/export-pack-v2${buildPackV2ExportQuery({
    mode: "complete",
    from: packV2From,
    until: packV2Until,
    userId: packV2UserId
  })}`;
  const packV2SupersetFiltersActive = Boolean(
    tokenHashPrefix
      || tool
      || outcome
      || tableSearch.trim()
      || sessionId
      || clientIp
      || deviceNameFilter
      || keySearch.trim()
      || eventId.trim()
      || platform
      || callSource
      || (accessGrade && accessGrade !== "exclude_connect")
      || includeProtocol
      || slowOnly
      || (tab === "turns"
        && (turnSource === "inferred"
          || turnSource === "reported"
          || turnSearch.trim()
          || (inquiryKind && inquiryKind !== "management")))
  );
  const metadataUrl = `/api/admin/audit/export-metadata?kind=${tab === "turns" ? "turns" : "calls"}`;
  const currentExportPath = tab === "turns"
    ? "/api/admin/audit/turns/export"
    : "/api/admin/audit/export";
  const currentExport = {
    href: `${currentExportPath}${currentExportFilterQuery}`,
    title: tab === "turns" ? "导出当前筛选的问询记录" : "导出当前筛选的调用流水"
  };

  const exportAnchor = tab === "turns" ? turnsAnchor : callsAnchor;

  function currentExpectedExportContract(): ExpectedToolExportContract | null {
    if (!rawToolMode || !explicitToolMode) return null;
    const canonical = (exportAnchor?.canonicalFilters ?? {}) as Record<string, unknown>;
    const canonicalMode = typeof canonical.toolMode === "string" && isToolSearchMode(canonical.toolMode)
      ? canonical.toolMode
      : explicitToolMode;
    const canonicalInput = typeof canonical.tool === "string" ? canonical.tool : "";
    const input = (canonicalInput || tool).trim();
    const canonicalChannel = typeof canonical.channel === "string" ? canonical.channel : "";
    const channel = expectedToolChannelScope(canonicalMode, canonicalChannel || rawChannelParam);
    const mappingVersion =
      exportAnchor?.mappingVersion
      ?? activeToolQueryMeta?.mappingVersion
      ?? (tab === "turns" ? turnsQuery.data?.mappingVersion : callsQuery.data?.mappingVersion)
      ?? "";
    if (!input || !channel || !mappingVersion) return null;
    return { mode: canonicalMode, input, channel, mappingVersion };
  }

  const currentExportExpectation = rawToolMode ? currentExpectedExportContract() : null;
  const exportBlockedReason = monitorSnapshotBlocked
    ? monitorSnapshotBlockedText
    : toolFilterMismatch
      ? toolFilterMismatchMessage
      : auditTextPending
        ? "筛选条件尚未提交，请稍候再导出"
        : rawToolMode && (!exportAnchor || !currentExportExpectation)
          ? "等待列表快照读取令牌就绪"
          : null;

  // ── D11 export follow-up page state ───────────────────────────────────────
  const [exportPrompt, setExportPrompt] = useState<{
    rowCount: number | null;
    maxId: string | null;
    largeFile: boolean;
    nextHref: string | null;
    baseQs: string;
  } | null>(null);
  const exportGenerationRef = useRef(0);
  const exportSnapshotRef = useRef<{ baseQs: string; generation: number } | null>(null);
  const exportExpectationRef = useRef<ExpectedToolExportContract | null>(null);
  // REQ-0397 — snapshot ref captured when a snapshot-bound export starts, so a
  // late rejection cannot tear down a different page or snapshot.
  const exportSnapshotGuardRef = useRef<string | null>(null);

  // Filter changes clear the follow-up prompt and invalidate in-flight responses.
  useEffect(() => {
    exportGenerationRef.current += 1;
    exportSnapshotRef.current = null;
    setExportPrompt(null);
  }, [tab, currentExportFilterQuery]);

  useEffect(() => {
    setExportRejected(null);
  }, [activeFilterSignature]);

  function resolveCurrentExportHref(): string {
    exportExpectationRef.current = currentExpectedExportContract();
    exportSnapshotGuardRef.current = monitorSnapshotActive ? monitorSnapshotRef : null;
    const full = buildFilterExportParams();
    const baseQs = full.startsWith("?") ? full.slice(1) : full;
    if (tab === "calls") {
      const generation = ++exportGenerationRef.current;
      exportSnapshotRef.current = { baseQs, generation };
      setExportPrompt(null);
    }
    return `${currentExportPath}${full}`;
  }

  function resolveNextPageExportHref(): string | null {
    const current = exportPrompt;
    if (!current?.nextHref) return null;
    exportExpectationRef.current = currentExpectedExportContract();
    exportSnapshotGuardRef.current = monitorSnapshotActive ? monitorSnapshotRef : null;
    const generation = ++exportGenerationRef.current;
    exportSnapshotRef.current = { baseQs: current.baseQs, generation };
    return current.nextHref;
  }

  function validateFilterExportHeaders(headers: DownloadApiFileHeaders | undefined): string | null {
    const expected = exportExpectationRef.current ?? currentExpectedExportContract();
    if (!expected) {
      return rawToolMode ? "导出快照工具契约缺失，已拒绝下载" : null;
    }
    return validateToolExportHeaders(headers, expected);
  }

  function stillSameSnapshotExport(): boolean {
    const captured = exportSnapshotGuardRef.current;
    return captured !== null
      && monitorSnapshotMountedRef.current
      && monitorSnapshotGuardRef.current.present
      && monitorSnapshotGuardRef.current.ref === captured;
  }

  function isLateSnapshotDownload(): boolean {
    return exportSnapshotGuardRef.current !== null && !stillSameSnapshotExport();
  }

  function handleExportRejected(message: string) {
    if (isLateSnapshotDownload()) return;
    setReadTokenAnchor(null);
    setExportRejected(message);
    if (exportSnapshotGuardRef.current !== null) setMonitorSnapshotExportFailure("expired");
  }

  /**
   * REQ-0397 — snapshot-bound downloads use the same ApiDownloadLink stack, so
   * an HTTP 403/409 (permission/membership change or expired snapshot) still
   * tears down the precise view and disables further export. A late failure
   * after the snapshot binding changed is ignored.
   */
  function handleExportDownloadFailed(
    result: Extract<DownloadApiFileResult, { ok: false }>,
    _usedHref: string
  ) {
    if (result.headerRejected || exportSnapshotGuardRef.current === null) return;
    if (!stillSameSnapshotExport()) return;
    if (result.status !== 403 && result.status !== 409) return;
    const failure = classifyMonitorSnapshotResponseFailure(result.status);
    if (!failure) return;
    setReadTokenAnchor(null);
    setMonitorSnapshotExportFailure(failure);
  }

  function handleCallsExportDownloaded(
    result: Extract<Parameters<NonNullable<Parameters<typeof ApiDownloadLink>[0]["onDownloaded"]>>[0], { ok: true }>,
    _usedHref: string
  ) {
    const snapshot = exportSnapshotRef.current;
    if (!snapshot || snapshot.generation !== exportGenerationRef.current) return;
    const headers = result.headers;
    const rowCount = headers?.rowCount ?? null;
    const nextCursor = headers?.nextCursor ?? null;
    const maxId = headers?.maxId ?? null;
    const largeFile = result.native === true;
    if (!nextCursor && !largeFile) {
      setExportPrompt(null);
      return;
    }
    let baseQs = snapshot.baseQs;
    if (maxId && !/[?&]maxId=/.test(baseQs)) {
      baseQs = `${baseQs ? `${baseQs}&` : ""}maxId=${encodeURIComponent(maxId)}`;
    }
    const nextHref = nextCursor
      ? `/api/admin/audit/export?${baseQs}${baseQs ? "&" : ""}cursor=${encodeURIComponent(nextCursor)}`
      : null;
    exportSnapshotRef.current = { baseQs, generation: snapshot.generation };
    setExportPrompt({ rowCount, maxId, largeFile, nextHref, baseQs });
  }

  const tabLink = (nextTab: AuditTab) => {
    const next = new URLSearchParams(searchParams);
    next.delete("tab");
    if (nextTab === "turns") {
      next.delete("view");
      // REQ-0397 — leaving for 问询记录 explicitly unbinds the calls snapshot.
      next.delete(MONITOR_SNAPSHOT_PARAM);
    } else {
      next.set("view", nextTab);
    }
    if (!next.get("range") && !next.get("hours")) next.set("range", range);
    const qs = next.toString();
    return qs ? `/admin/audit?${qs}` : "/admin/audit";
  };

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="访问日志"
        description={
          <>
            按问询和工具调用追溯 <span className="notranslate" translate="no">Agent</span> 访问行为、权限裁决与执行耗时。
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-3">
            {!projectionComplete ? (
              <span
                className="pl-status-badge pl-status-warning"
                data-testid="audit-projection-lagging"
                title={projection?.reason ?? "审计投影尚未追平账本上界"}
              >
                审计投影未追平
              </span>
            ) : null}
            <button
              type="button"
              className="pl-btn pl-btn--secondary pl-btn--sm"
              data-testid="audit-refresh-toggle"
              aria-pressed={refreshPaused || conflictPaused}
              title={conflictPaused ? "重新读取列表和筛选计数" : refreshPaused ? "恢复自动刷新" : "暂停自动刷新；筛选与序列上界已冻结"}
              onClick={() => conflictPaused ? resetPaginationToFirstPage() : setRefreshPaused((v) => !v)}
            >
              {conflictPaused ? "手动刷新列表" : refreshPaused ? "恢复刷新" : "暂停刷新"}
            </button>
            {exportBlockedReason ? (
              <button
                type="button"
                className="pl-btn pl-btn--secondary text-sm"
                disabled
                data-testid="audit-export-current-blocked"
                title={
                  toolFilterMismatch
                    ? "工具检索模式能力不匹配，结果未作为命中，不能导出"
                    : exportBlockedReason
                }
              >
                导出不可用
              </button>
            ) : (
              <ApiDownloadLink
                href={currentExport.href}
                fallbackFilename="audit-export.csv"
                failurePrefix="导出失败"
                className="pl-btn pl-btn--secondary text-sm"
                data-testid="audit-export-current"
                title={currentExport.title}
                resolveHref={resolveCurrentExportHref}
                validateDownloadHeaders={validateFilterExportHeaders}
                onDownloadRejected={handleExportRejected}
                onDownloadFailed={handleExportDownloadFailed}
                onDownloaded={tab === "calls" ? handleCallsExportDownloaded : undefined}
              >
                导出
              </ApiDownloadLink>
            )}
          </div>
        }
      />

      {monitorSnapshotPresent ? (
        <div
          className="pl-notice text-xs flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 max-w-full"
          role="status"
          data-testid="audit-monitor-snapshot-notice"
          data-snapshot-state={
            monitorSnapshotBlocked
              ? "blocked"
              : monitorSnapshotUpdatedRef === monitorSnapshotRef
                ? "updated"
                : "active"
          }
        >
          <span className="pl-status-badge pl-status-neutral shrink-0">固定统计范围</span>
          <span className="min-w-0 break-words" data-testid="audit-monitor-snapshot-time">
            固定时间：{monitorSnapshotSinceText} 至 {monitorSnapshotUntilText}
          </span>
          <span className="min-w-0 break-words" data-testid="audit-monitor-snapshot-scope">
            业务范围：工具 <span className="notranslate font-mono" translate="no">{tool || "未指定"}</span>
            （{monitorSnapshotToolModeLabel}）· {monitorSnapshotChannelLabel}
          </span>
          <span className="min-w-0 break-words" data-testid="audit-monitor-snapshot-state">
            数据状态：{monitorSnapshotStateText}
          </span>
          {monitorSnapshotUpdatedRef && monitorSnapshotUpdatedRef === monitorSnapshotRef && !monitorSnapshotBlocked ? (
            <span className="pl-status-badge pl-status-partial" data-testid="audit-monitor-snapshot-updated">
              已更新
            </span>
          ) : null}
          <button
            type="button"
            className="pl-btn pl-btn--secondary pl-btn--sm text-xs shrink-0"
            data-testid="audit-monitor-snapshot-requery"
            onClick={() => void requeryMonitorSnapshot()}
            disabled={monitorSnapshotRequeryPending}
          >
            {monitorSnapshotRequeryPending ? "正在重新查询…" : "重新查询"}
          </button>
        </div>
      ) : null}

      {monitorSnapshotBlocked && monitorSnapshotBlockedText ? (
        <div
          className="pl-notice pl-notice--error text-sm"
          role="alert"
          data-testid="audit-monitor-snapshot-error"
        >
          {monitorSnapshotBlockedText}
        </div>
      ) : null}

      {monitorSnapshotRequeryError ? (
        <div
          className="pl-notice pl-notice--error text-sm"
          role="alert"
          data-testid="audit-monitor-snapshot-requery-error"
        >
          {monitorSnapshotRequeryError}
        </div>
      ) : null}

      {monitorSnapshotUnboundNotice && !monitorSnapshotPresent ? (
        <div
          className="pl-notice text-xs"
          role="status"
          data-testid="audit-monitor-snapshot-unbound-notice"
        >
          已解除固定统计范围绑定，当前为普通查询。
        </div>
      ) : null}

      {toolFilterMismatch ? (
        <div
          className="pl-notice pl-notice--error text-sm flex flex-wrap items-center gap-3"
          role="alert"
          data-testid="audit-tool-capability-mismatch"
        >
          <span>
            {toolFilterMismatchMessage || "工具检索模式能力不匹配"}：服务端未按请求的模式回显结果，以下内容不作为命中展示，也不缓存或导出。
          </span>
          {tool.trim() ? (
            <button
              type="button"
              className="pl-btn pl-btn--secondary pl-btn--sm text-sm"
              data-testid="audit-tool-legacy-requery"
              onClick={requeryLegacyToolRecord}
            >
              按记录值重查（兼容旧接口）
            </button>
          ) : null}
        </div>
      ) : tool && !(rawToolMode && !explicitToolMode) ? (
        legacyToolLink ? (
          <div
            className="pl-notice flex flex-wrap items-center gap-2 text-xs"
            role="status"
            data-testid="audit-tool-filter-notice"
          >
            <span>按记录值（兼容旧链接）</span>
            <button
              type="button"
              className="pl-btn pl-btn--secondary pl-btn--sm text-xs"
              data-testid="audit-tool-switch-capability"
              onClick={() => setToolMode("capability")}
            >
              按能力重查
            </button>
          </div>
        ) : activeToolMode === "capability" ? (
          activeToolQueryMeta?.fallbackToRecordWithinMcp ? (
            <div
              className="pl-notice text-xs"
              role="status"
              data-testid="audit-tool-filter-notice"
            >
              未映射工具，已按 <span className="notranslate" translate="no">MCP</span> 范围内记录值精确查找
            </div>
          ) : activeToolQueryMeta?.mapped && activeToolQueryMeta.canonicalName ? (
            <div
              className="pl-notice flex flex-wrap items-center gap-2 text-xs"
              role="status"
              data-testid="audit-tool-filter-notice"
            >
              <span>
                按{" "}
                <span className="font-mono notranslate" translate="no">
                  {activeToolQueryMeta.canonicalName}
                </span>{" "}
                查询，含兼容名
              </span>
              <button
                type="button"
                className="pl-btn pl-btn--secondary pl-btn--sm text-xs"
                data-testid="audit-tool-switch-record"
                onClick={() => setToolMode("record")}
              >
                按记录值精确查找
              </button>
            </div>
          ) : null
        ) : activeToolMode === "request" ? (
          <div
            className="pl-notice text-xs"
            role="status"
            data-testid="audit-tool-filter-notice"
          >
            按实际请求名精确查找；历史记录未采集实际请求名时不在结果中。
          </div>
        ) : (
          <div
            className="pl-notice flex flex-wrap items-center gap-2 text-xs"
            role="status"
            data-testid="audit-tool-filter-notice"
          >
            <span>按记录值精确查找</span>
            <button
              type="button"
              className="pl-btn pl-btn--secondary pl-btn--sm text-xs"
              data-testid="audit-tool-switch-capability"
              onClick={() => setToolMode("capability")}
            >
              按能力重查
            </button>
          </div>
        )
      ) : null}

      {exportRejected ? (
        <div
          className="pl-notice pl-notice--error text-sm"
          role="alert"
          data-testid="audit-export-rejected"
        >
          导出已拒绝：{exportRejected}。已清除本次读取令牌，请刷新列表后重试。
        </div>
      ) : null}

      {summaryDegraded ? (
        <div
          className="pl-notice pl-notice--warning text-sm"
          role="status"
          data-testid="audit-summary-degraded-notice"
        >
          汇总统计暂缓，已先展示明细列表
        </div>
      ) : null}

      {activeListData?.partialScan === true ? (
        <div
          className="pl-notice pl-notice--warning text-sm"
          role="status"
          data-testid="audit-partial-scan-notice"
        >
          当前筛选已达单次扫描预算，仅展示已命中的有界结果，可缩小时间范围或补充筛选条件。
        </div>
      ) : null}

      {/* 400/503 error from the active list query — not silently retried, filters preserved */}
      {activeQueryError instanceof ApiError
        && TRACE_QUERY_ERROR_CODES.has(activeQueryError.code)
        && !monitorSnapshotBlocked ? (
        <div
          className="pl-notice pl-notice--error text-sm flex flex-wrap items-center gap-3"
          role="alert"
          data-testid="audit-query-error-notice"
        >
          <span>{traceQueryErrorText(activeQueryError)}</span>
          {activeQueryError.code === "AUDIT_TIME_RANGE_EXCEEDED"
            || activeQueryError.code === "AUDIT_TRACE_WINDOW_TOO_LARGE" ? (
            <button
              type="button"
              className="pl-btn pl-btn--secondary pl-btn--sm text-sm"
              data-testid="audit-error-switch-7d"
              onClick={() => applyTimePreset("7d")}
            >
              切回 7 天
            </button>
          ) : null}
        </div>
      ) : null}

      {paginationExpired && !monitorSnapshotBlocked ? (
        <div
          className="pl-notice pl-notice--warning text-sm flex flex-wrap items-center gap-3"
          role="status"
          data-testid="audit-pagination-expired-notice"
        >
          <span>访问日志已更新，请刷新以重新加载第 1 页</span>
          <button
            type="button"
            className="pl-btn pl-btn--secondary pl-btn--sm text-sm"
            data-testid="audit-pagination-reset"
            onClick={resetPaginationToFirstPage}
          >
            刷新第 1 页
          </button>
        </div>
      ) : null}

      {/* 400/503 error from summary query shown in-panel */}
      {callsSummaryQuery.error instanceof ApiError
        && !monitorSnapshotBlocked
        && !monitorSnapshotPresent ? (
        <div
          className="pl-notice pl-notice--warning text-sm"
          role="status"
          data-testid="audit-summary-error-notice"
        >
          {callsSummaryQuery.error.code === "AUDIT_QUERY_BUSY"
            ? `汇总统计任务繁忙，请 ${callsSummaryQuery.error.retryAfterSeconds ?? 3} 秒后重试。`
            : "汇总统计暂不可用，列表数据正常展示。"}
        </div>
      ) : null}

      {effectiveWindow?.defaulted && !monitorSnapshotBlocked ? (
        <div
          className="text-xs text-fg-muted flex flex-wrap items-center gap-2"
          data-testid="audit-effective-window-notice"
        >
          <span>当前展示窗口：{new Date(effectiveWindow.since).toLocaleString("zh-CN")} — {new Date(effectiveWindow.until).toLocaleString("zh-CN")}</span>
          <span className="pl-status-badge pl-status-neutral">服务端自动收窄至 24h</span>
        </div>
      ) : null}

      {exportPrompt && !monitorSnapshotBlocked ? (
        <div className="pl-notice flex flex-wrap items-center gap-3 text-xs" data-testid="audit-export-pagination-notice">
          {exportPrompt.largeFile ? (
            <span data-testid="audit-export-large-file-note">文件较大，已交由浏览器下载</span>
          ) : null}
          {exportPrompt.nextHref ? (
            <>
              <span data-testid="audit-export-pagination-count">
                已导出 {exportPrompt.rowCount ?? 0} 条（达到每页上限），还有后续记录
              </span>
              <ApiDownloadLink
                href={exportPrompt.nextHref}
                fallbackFilename="audit-export.csv"
                failurePrefix="导出失败"
                className="pl-btn pl-btn--secondary text-xs"
                data-testid="audit-export-next-page"
                resolveHref={resolveNextPageExportHref}
                validateDownloadHeaders={validateFilterExportHeaders}
                onDownloadRejected={handleExportRejected}
                onDownloadFailed={handleExportDownloadFailed}
                onDownloaded={handleCallsExportDownloaded}
              >
                下载下一页
              </ApiDownloadLink>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3" role="group" aria-label="审计证据包">
        {packV2SupersetFiltersActive ? (
          <span
            className="notranslate text-sm text-muted-foreground"
            translate="no"
            data-testid="audit-export-pack-superset-notice"
            title="证据包 v2 合同窗仅含时间范围与 Agent"
          >
            下列筛选不进入证据包
          </span>
        ) : null}
        <ApiDownloadLink
          href={exportPackUrl}
          fallbackFilename="audit-pack.zip"
          failurePrefix="导出失败"
          className="pl-inline-link"
          data-testid="audit-export-pack"
          title="下载诊断性审计证据包（会标注不足项，非默认正式完整）"
        >
          导出审计证据包
        </ApiDownloadLink>
        <ApiDownloadLink
          href={exportPackCompleteUrl}
          fallbackFilename="audit-pack.zip"
          failurePrefix="导出失败"
          className="pl-inline-link text-sm"
          data-testid="audit-export-pack-complete"
          title="下载正式完整审计证据包（投影未追平或范围不可证时可能失败）"
        >
          正式完整导出
        </ApiDownloadLink>
      </div>

      <div
        className="pl-segmented-control pl-segmented-control--cols-2 w-fit"
        role="tablist"
        aria-label="访问日志视图"
        data-testid="audit-view-tabs"
      >
        <Link
          to={tabLink("turns")}
          role="tab"
          aria-selected={tab === "turns"}
          className={
            tab === "turns"
              ? "pl-segmented-control-item pl-segmented-control-item--active text-center no-underline"
              : "pl-segmented-control-item text-center no-underline"
          }
          data-testid="audit-tab-turns"
        >
          问询记录
        </Link>
        <Link
          to={tabLink("calls")}
          role="tab"
          aria-selected={tab === "calls"}
          className={
            tab === "calls"
              ? "pl-segmented-control-item pl-segmented-control-item--active text-center no-underline"
              : "pl-segmented-control-item text-center no-underline"
          }
          data-testid="audit-tab-calls"
        >
          调用流水
        </Link>
      </div>

      <div className="pl-notice flex flex-wrap items-baseline gap-x-3 gap-y-1" data-testid="audit-granularity-help">
        <span>
          {tab === "turns" ? (
            <>问询记录按一次用户问询聚合，适合查看整体结果、涉及数据表和慢调用概况。</>
          ) : (
            <>
              调用流水按一次工具调用展开，适合排查权限裁决、生成{" "}
              <span className="notranslate" translate="no">SQL</span>、访问上下文和单次耗时。
            </>
          )}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <a
            className="pl-inline-link"
            href={metadataUrl}
            download
            data-testid="audit-export-metadata"
            title="下载当前页签 CSV 字段说明"
          >
            字段说明
          </a>
          <Link className="pl-inline-link" to="/help?section=admin-audit-turns-vs-calls" target="_blank" rel="noopener noreferrer" aria-description="在新标签页打开">
            查看审计口径
          </Link>
        </div>
      </div>

      <div
        className="pl-segmented-control pl-segmented-control--auto"
        data-testid="audit-time-presets"
        role="group"
        aria-label="时间范围"
      >
        {(["1h", "24h", "7d", "30d", "today", "custom"] as TimePreset[]).map((preset) => (
          <button
            key={preset}
            type="button"
            className={`pl-segmented-control-item${timePreset === preset ? " pl-segmented-control-item--active" : ""}`}
            data-testid={`audit-time-preset-${preset}`}
            aria-pressed={timePreset === preset}
            disabled={monitorSnapshotPresent}
            title={monitorSnapshotPresent ? "固定统计范围不可修改时间，请使用「重新查询」" : undefined}
            onClick={() => applyTimePreset(preset)}
          >
            {TIME_PRESET_LABELS[preset]}
          </button>
        ))}
      </div>

      <div className="pl-admin-filterbar" data-testid="audit-shared-filters">
        {tab === "calls" && tokenHashPrefix ? (
          <div className="pl-badge flex items-center gap-2" data-testid="audit-token-filter">
            <span><span className="notranslate" translate="no">Token</span>：</span>
            <code className="notranslate" translate="no">{tokenHashPrefix}</code>
            <button
              type="button"
              className="pl-inline-link notranslate"
              translate="no"
              disabled={monitorSnapshotPresent}
              title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
              onClick={() => updateParam("tokenHashPrefix", "")}
              aria-label="清除 Token 筛选"
            >
              清除
            </button>
          </div>
        ) : null}
        <input
          className="pl-input w-44 notranslate"
          translate="no"
          placeholder="Agent 名称或 ID"
          aria-label="按 Agent 名称或 ID 筛选"
          value={userMirror.value}
          disabled={monitorSnapshotPresent}
          title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
          onChange={(e) => applyMirroredText(userMirror, e.target.value, "user")}
        />
        <select
          className="pl-input w-28"
          aria-label="结果状态"
          value={outcome}
          disabled={monitorSnapshotPresent}
          title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
          onChange={(e) => updateParam("outcome", e.target.value)}
        >
          <option value="">全部状态</option>
          <option value="ok">成功</option>
          <option value="error">错误</option>
          <option value="denied">拒绝</option>
        </select>
        {tab === "turns" ? (
          <select
            className="pl-input w-36"
            aria-label="问询种类"
            data-testid="audit-inquiry-kind-filter"
            value={inquiryKind === "management" ? "" : inquiryKind}
            disabled={monitorSnapshotPresent}
            title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
            onChange={(e) => updateParam("inquiryKind", e.target.value)}
          >
            <option value="">管理相关</option>
            <option value="real">真实问询</option>
            <option value="unreported_query">未上报问询</option>
            <option value="session_visit">会话访问</option>
            <option value="all">全部种类</option>
          </select>
        ) : (
          <select
            className="pl-input w-36"
            aria-label="访问等级"
            data-testid="audit-access-grade-filter"
            value={accessGrade === "exclude_connect" ? "" : accessGrade}
            disabled={monitorSnapshotPresent}
            title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
            onChange={(e) => updateParam("accessGrade", e.target.value)}
          >
            <option value="all">全部</option>
            <option value="">排除连接</option>
            <option value="connect">连接</option>
            <option value="browse">浏览</option>
            <option value="prepare">准备</option>
            <option value="ask">问询动作</option>
            <option value="query">查数</option>
            <option value="control">运维操作</option>
            <option value="unclassified">未分级</option>
          </select>
        )}
        <input
          className="pl-input flex-1 min-w-[10rem] notranslate"
          translate="no"
          placeholder={tab === "turns" ? "搜索问询 ID / 摘要 / 表名" : "事件 ID / 问询 ID / 表名"}
          aria-label="统一搜索"
          data-testid="audit-key-search"
          value={unifiedSearchMirror.value}
          disabled={monitorSnapshotPresent}
          title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
          onChange={(e) => applyUnifiedSearch(e.target.value)}
        />
        {/* Hidden time inputs kept for test compatibility and custom mode */}
        <span
          className="sr-only"
          data-testid="audit-time-label"
        >
          时间
        </span>
        <input
          className={timePreset === "custom" ? "pl-input w-44" : "sr-only"}
          type="datetime-local"
          aria-label="开始时间"
          data-testid="audit-since"
          value={since}
          disabled={monitorSnapshotPresent}
          title={monitorSnapshotPresent ? "固定统计范围不可修改时间，请使用「重新查询」" : undefined}
          onChange={(e) => {
            setSince(e.target.value);
            setPage(0);
            setReadTokenAnchor(null);
            clearUrlAbsoluteBounds();
          }}
        />
        {timePreset === "custom" ? <span className="text-fg-muted self-center">—</span> : null}
        <input
          className={timePreset === "custom" ? "pl-input w-44" : "sr-only"}
          type="datetime-local"
          aria-label="结束时间"
          data-testid="audit-until"
          value={until}
          disabled={monitorSnapshotPresent}
          title={monitorSnapshotPresent ? "固定统计范围不可修改时间，请使用「重新查询」" : undefined}
          onChange={(e) => {
            setUntil(e.target.value);
            setPage(0);
            setReadTokenAnchor(null);
            clearUrlAbsoluteBounds();
          }}
        />
        <button
          type="button"
          className="pl-btn pl-btn--ghost text-sm"
          data-testid="audit-advanced-filters-toggle"
          aria-expanded={advancedOpen}
          aria-controls="audit-advanced-filters"
          onClick={() => setAdvancedOpen((v) => !v)}
        >
          {advancedOpen ? "收起高级" : "高级筛选"}
        </button>
        {hasNonDefaultFilters ? (
          <button
            type="button"
            className="pl-btn pl-btn--ghost text-sm"
            data-testid="audit-clear-filters"
            onClick={clearFilters}
          >
            清除筛选
          </button>
        ) : null}
      </div>

      {advancedOpen ? (
        <div
          id="audit-advanced-filters"
          className="pl-admin-filterbar"
          data-testid="audit-advanced-filters"
        >
          {tab === "turns" ? (
            <>
              <select
                className="pl-input w-40"
                value={turnSource}
                title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : TURN_SOURCE_FILTER_TITLE}
                aria-label="来源类型"
                disabled={monitorSnapshotPresent}
                onChange={(e) => updateParam("turnSource", e.target.value)}
              >
                <option value="">全部来源</option>
                <option value="reported">用户原始问询</option>
                <option value="inferred">系统推断问询</option>
              </select>
            </>
          ) : (
            <>
              <select
                className="pl-input w-44"
                value={callSource}
                aria-label="调用来源"
                data-testid="audit-call-source-filter"
                disabled={monitorSnapshotPresent}
                title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
                onChange={(e) => setCallSource(e.target.value)}
              >
                <option value="">全部来源</option>
                <option value="playground" className="notranslate" translate="no">
                  MCP 调试台受控试调
                </option>
                <option value="agent" className="notranslate" translate="no">
                  Agent 接入调用
                </option>
              </select>
              <input
                className="pl-input w-32 notranslate"
                translate="no"
                placeholder="事件 ID"
                aria-label="事件 ID"
                data-testid="audit-event-id-filter"
                value={eventIdMirror.value}
                disabled={monitorSnapshotPresent}
                title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
                onChange={(e) => applyMirroredText(eventIdMirror, e.target.value)}
              />
              <input
                className="pl-input w-36 notranslate"
                translate="no"
                placeholder="工具名"
                aria-label="按工具名筛选"
                value={toolMirror.value}
                disabled={monitorSnapshotPresent}
                title={monitorSnapshotPresent ? "固定统计范围已包含工具与匹配方式，请使用「重新查询」" : undefined}
                onChange={(e) => applyToolText(e.target.value)}
              />
              <select
                className="pl-input w-36"
                aria-label="工具匹配方式"
                data-testid="audit-tool-mode"
                value={toolModeSelectValue}
                disabled={!tool.trim() || monitorSnapshotPresent}
                title={monitorSnapshotPresent ? "固定统计范围已包含工具与匹配方式，请使用「重新查询」" : undefined}
                onChange={(e) => setToolMode(e.target.value as ToolSearchMode)}
              >
                {rawToolMode && !explicitToolMode ? (
                  <option value={rawToolMode} disabled>
                    不支持的匹配方式（{rawToolMode}）
                  </option>
                ) : null}
                {TOOL_SEARCH_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {TOOL_SEARCH_MODE_LABELS[mode]}
                  </option>
                ))}
              </select>
              <input
                className="pl-input w-40 notranslate"
                translate="no"
                placeholder="Session ID"
                aria-label="按 Session ID 筛选"
                value={sessionIdMirror.value}
                disabled={monitorSnapshotPresent}
                title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
                onChange={(e) => applyMirroredText(sessionIdMirror, e.target.value, "sessionId")}
              />
              <input
                className="pl-input w-36 notranslate"
                translate="no"
                placeholder="访问 IP"
                value={clientIpMirror.value}
                aria-label="访问 IP"
                disabled={monitorSnapshotPresent}
                title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
                onChange={(e) => applyMirroredText(clientIpMirror, e.target.value, "clientIp")}
              />
              <input
                className="pl-input w-36 notranslate"
                translate="no"
                placeholder="最近设备名"
                value={deviceNameMirror.value}
                aria-label="最近设备名"
                disabled={monitorSnapshotPresent}
                title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
                onChange={(e) => applyMirroredText(deviceNameMirror, e.target.value, "deviceName")}
              />
              <label className="flex items-center gap-2 text-sm text-fg-muted">
                <input
                  type="checkbox"
                  checked={includeProtocol}
                  disabled={monitorSnapshotPresent}
                  onChange={(e) => updateParam("includeProtocol", e.target.checked ? "true" : "")}
                />
                显示协议调用
              </label>
            </>
          )}
          {tab === "turns" ? (
            <input
              className="pl-input w-40 notranslate"
              translate="no"
              placeholder="表名"
              aria-label="按表名筛选"
              value={tableSearchMirror.value}
              disabled={monitorSnapshotPresent}
              title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
              onChange={(e) => applyMirroredText(tableSearchMirror, e.target.value, "tableSearch")}
            />
          ) : null}
          <label className="flex items-center gap-2 text-sm text-fg-muted">
            <input
              type="checkbox"
              checked={slowOnly}
              disabled={monitorSnapshotPresent}
              onChange={(e) => updateParam("slowOnly", e.target.checked ? "1" : "")}
            />
            仅慢于多数请求
          </label>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3" data-testid="audit-trace-filter-strip">
        <div
          className="pl-segmented-control pl-segmented-control--auto"
          role="group"
          aria-label="接入类别"
          data-testid="audit-access-class-filter"
        >
          {TRACE_ACCESS_CLASS_FILTER_VALUES.map((value) => {
            const active = accessClass === value;
            const label = value === "all" ? "全部" : TRACE_ACCESS_CLASS_LABELS[value];
            return (
              <button
                key={value}
                type="button"
                className={`pl-segmented-control-item${active ? " pl-segmented-control-item--active" : ""}`}
                data-testid={`audit-access-class-${value}`}
                aria-pressed={active}
                disabled={monitorSnapshotPresent}
                title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
                onClick={() => updateParam("accessClass", !isDirectLink && value === defaultAccessClass ? "" : value)}
              >
                {label}
              </button>
            );
          })}
        </div>

        {tab === "turns" ? (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="结果形态快捷筛选" data-testid="audit-shape-filters">
            {TRACE_SHAPE_VALUES.map((shape) => {
              const active = shapeParam === shape;
              return (
                <button
                  key={shape}
                  type="button"
                  className={`pl-btn pl-btn--sm ${active ? "pl-btn--secondary" : "pl-btn--ghost"}`}
                  data-testid={`audit-shape-${shape}`}
                  aria-pressed={active}
                  disabled={monitorSnapshotPresent}
                  title={monitorSnapshotPresent ? "固定统计范围不可修改筛选，请使用「重新查询」" : undefined}
                  onClick={() => updateParam("shape", active ? "" : shape)}
                >
                  {TRACE_SHAPE_LABELS[shape]}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {isDirectLink ? (() => {
        const directTurnMissingFromList = tab === "turns"
          && Boolean(directTurnId)
          && !turnsQuery.isLoading
          && !filteredTurnEntries.some(
            (entry) => entry.id === directTurnId || (entry.inquiryNo != null && String(entry.inquiryNo) === directTurnId)
          );
        const directEventEntry = directEventQuery.data?.entries?.[0] ?? null;
        const directEventMissingFromList = tab === "calls"
          && directEventNumeric !== null
          && !callsQuery.isLoading
          && Boolean(directEventEntry)
          && !callEntries.some((entry) => entry.id === directEventNumeric);
        const directEventNotFound = tab === "calls"
          && directEventNumeric !== null
          && !directEventQuery.isLoading
          && (directEventQuery.isError || !directEventEntry);
        return (
          <div className="pl-notice grid gap-2 text-xs" data-testid="audit-direct-link-notice">
            <div className="flex flex-wrap items-center gap-2">
              <span>已按链接直达，已临时显示全部接入类别。</span>
              {directTurnMissingFromList || directEventMissingFromList ? (
                <>
                  <span data-testid="audit-direct-link-excluded">已按链接直达，当前筛选未包含该记录</span>
                  <button
                    type="button"
                    className="pl-btn pl-btn--ghost text-xs h-6 px-1.5"
                    data-testid="audit-direct-link-clear-filters"
                    onClick={clearFilters}
                  >
                    清除筛选
                  </button>
                </>
              ) : null}
              {directEventNotFound ? (
                <span data-testid="audit-direct-link-expired">记录已过期或不存在</span>
              ) : null}
            </div>
            {tab === "calls" && directEventEntry ? (
              <div className="pl-card grid gap-2 p-2.5" data-testid="audit-direct-event-card">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-fg-default">
                    事件 <span className="notranslate font-mono" translate="no">#{directEventEntry.id}</span>
                  </span>
                  {directEventEntry.trace?.accessClass ? (
                    <TraceAccessClassBadge accessClass={directEventEntry.trace.accessClass} />
                  ) : null}
                  {directEventEntry.lucyTurnId || directEventEntry.inferredTurnId ? (
                    <button
                      type="button"
                      className="pl-btn pl-btn--secondary text-xs h-6 px-2"
                      data-testid="audit-direct-event-open-turn"
                      onClick={() => openTurnDrawer((directEventEntry.lucyTurnId || directEventEntry.inferredTurnId)!)}
                    >
                      查看所属问询
                    </button>
                  ) : (
                    <span className="text-fg-muted" data-testid="audit-direct-event-unassigned">未归属问询</span>
                  )}
                </div>
                {directEventEntry.trace?.step ? (
                  <TraceStepView step={directEventEntry.trace.step} />
                ) : (
                  <TraceStepPanel eventId={directEventEntry.id} />
                )}
              </div>
            ) : null}
          </div>
        );
      })() : null}

      {activeTraceFallback && !monitorSnapshotPresent ? (
        <div className="pl-notice text-xs flex flex-wrap items-center gap-2" data-testid="audit-trace-fallback-notice">
          原访问日志列表仅应用原有筛选，增强筛选和计数暂不可用。
          <button type="button" className="pl-btn pl-btn--secondary pl-btn--sm" data-testid="audit-trace-restore"
            onClick={resetPaginationToFirstPage}>恢复增强列表</button>
        </div>
      ) : !monitorSnapshotPresent && (conflictPaused || paginationExpired || (activeQueryError instanceof ApiError && activeQueryError.httpStatus === 503)) ? (
        <div className="pl-notice text-xs flex flex-wrap items-center gap-2">
          {conflictPaused ? "计数冲突，已暂停自动刷新。" : "增强列表暂不可用。"}
          <button type="button" className="pl-btn pl-btn--secondary pl-btn--sm" data-testid="audit-trace-use-legacy"
            onClick={() => {
              setReadTokenAnchor(null);
              setPage(0);
              setListMode("legacy");
            }}>查看原列表</button>
        </div>
      ) : null}

      {!monitorSnapshotBlocked ? (
        <TraceCompletenessNotices completeness={activeTraceRead?.completeness} />
      ) : null}

      {!monitorSnapshotPresent && !monitorSnapshotBlocked ? (
        <TraceFacetPanel
          facets={facets}
          stale={conflictPaused}
          onManualRefresh={resetPaginationToFirstPage}
          selected={facetSelected}
          onSelect={handleFacetSelect}
        />
      ) : null}

      {!monitorSnapshotBlocked && ((tab === "turns" && turnsQuery.data && turnsQuery.isFetching)
        || (tab === "calls" && callsQuery.data && callsQuery.isFetching)) ? (
        <p className="pl-notice" role="status" data-testid="audit-list-refreshing">
          正在更新访问日志，已显示的内容保持不变。
        </p>
      ) : null}

      {tab === "turns" && !toolFilterMismatch && !monitorSnapshotPresent && (
        <AsyncRegion
          status={asyncStatus(turnsQuery)}
          label="问询记录"
          error={turnsQuery.error}
          onRetry={() => void turnsQuery.refetch()}
          minHeight={280}
        >
        <>
          <div className="space-y-1">
            <div className="text-sm text-fg-muted">
              {turnTotal === 0 ? "共 0 条" : `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, turnTotal)} / 共 ${turnTotal} 条`}
            </div>
            <TraceHiddenAccessNotice
              hiddenCounts={turnsQuery.data?.traceRead?.hiddenCounts}
              selected={accessClass}
              onSelectAll={() => updateParam("accessClass", "all")}
            />
            {turnSummary ? (
              <div className="text-sm text-fg-muted" data-testid="audit-turns-coverage-summary">
                {turnCoverageSummary}
              </div>
            ) : null}
            {turnTotal === 0 || (turnSummary && turnSummary.reportedCount === 0) ? (
              <div className="text-xs text-fg-muted" data-testid="audit-turns-coverage-hint">
                未上报原文时按会话保留问询。
              </div>
            ) : null}
          </div>
          <section className="pl-data-grid-frame" data-testid="audit-turns-grid-frame">
            <div
              className="pl-data-grid-scroll pl-audit-grid-scroll"
              role="region"
              aria-label="问询记录表格，可横向和纵向滚动"
              tabIndex={0}
              data-testid="audit-turns-grid-scroll"
            >
            <table className="pl-data-grid pl-data-table pl-audit-table pl-audit-turns-table w-full" data-testid="audit-turns-table">
              <thead>
                <tr>
                  <th className="pl-audit-turns-col-index whitespace-nowrap">序号</th>
                  <th className="pl-audit-turns-col-id whitespace-nowrap">问询 ID</th>
                  <th className="pl-audit-turns-col-time whitespace-nowrap">开始时间</th>
                  <th className="pl-audit-turns-col-duration">问询时长</th>
                  <th className="pl-audit-turns-col-agent whitespace-nowrap"><span className="notranslate" translate="no">Agent</span></th>
                  <th className="pl-audit-turns-col-client">客户端</th>
                  <th className="pl-audit-turns-col-session">会话 ID</th>
                  <th className="pl-audit-turns-col-kind whitespace-nowrap">问询种类</th>
                  <th className="pl-audit-turns-col-summary whitespace-nowrap">问询摘要</th>
                  <th className="pl-audit-turns-col-calls">关联调用数</th>
                  <th className="pl-audit-turns-col-budget">预算终止次数</th>
                  <th className="pl-audit-turns-col-tables whitespace-nowrap">涉及数据表</th>
                  <th className="pl-audit-turns-col-result whitespace-nowrap">结果</th>
                  <th className="pl-audit-turns-col-source pl-audit-turn-source-cell whitespace-nowrap">来源</th>
                </tr>
              </thead>
              <tbody>
                {filteredTurnEntries.length === 0 ? (
                  <tr><td colSpan={14} className="px-3 py-6 text-center text-fg-muted">暂无问询记录</td></tr>
                ) : (
                  filteredTurnEntries.map((entry, index) => {
                    // 「未下发」提示用 legacy outcome 的 denied 计数：它回答的是
                    // 「这次问询有没有被下发过表」，与「执行结果」不是同一维度。
                    // 执行结果一律看八桶（见下方 turnStatusBuckets）。
                    const denied = entry.outcomeSummary?.denied ?? 0;
                    return (
                      <tr
                        key={entry.id}
                        className="pl-audit-row cursor-pointer"
                        data-testid={`audit-turn-row-${entry.id}`}
                        onClick={() => openTurnDrawer(entry.id)}
                      >
                        <td className="pl-audit-table-num">{page * PAGE_SIZE + index + 1}</td>
                        <td className="pl-audit-table-mono pl-audit-turn-id-cell" onClick={(e) => e.stopPropagation()}>
                          {entry.inquiryNo != null ? (
                            <CopyableId value={String(entry.inquiryNo)} testId={`audit-turn-id-${entry.id}`} label="问询 ID" />
                          ) : (
                            <span className="text-fg-muted">—</span>
                          )}
                        </td>
                        <td className="pl-audit-table-muted pl-audit-turns-col-time">
                          <AuditDateTime value={entry.startedAt} />
                        </td>
                        <td className="pl-audit-turn-duration-cell pl-audit-turns-col-duration">
                          <span className="pl-audit-duration-stack">
                            <span data-part="span">{formatDurationMs(entry.turnSpanMs ?? 0)}</span>
                            {(entry.totalCallDurationMs ?? 0) > 0 ? (
                              <span data-part="exec">执 {formatDurationMs(entry.totalCallDurationMs ?? 0)}</span>
                            ) : null}
                          </span>
                        </td>
                        <td className="notranslate" translate="no">{formatAgentLabel(entry.userId, agentNameById)}</td>
                        <td className="pl-audit-turns-col-client notranslate" translate="no" title={entry.client || undefined}>{entry.client || "—"}</td>
                        <td className="pl-audit-table-mono pl-audit-turns-col-session notranslate" translate="no" title={entry.sessionId || undefined}>{entry.sessionId || "—"}</td>
                        <td className="pl-audit-turns-col-kind" data-testid={`audit-turn-kind-${entry.id}`}>{inquiryKindLabel(entry.inquiryKind)}</td>
                        <td className="pl-audit-turn-summary-cell">
                          {entry.inquiryKind === "session_visit" ? "—" : (entry.questionPreview ?? entry.questionSummary ?? "—")}
                        </td>
                        <td className="pl-audit-table-num pl-audit-turns-col-calls">{entry.linkedCallCount}</td>
                        <td className="pl-audit-table-num pl-audit-turns-col-budget">{entry.outcomeSummary?.budgetStop ?? 0}</td>
                        <td className="pl-audit-table-muted pl-audit-turn-tables-cell notranslate" translate="no" title={entry.sources.map((s) => s.physicalTable).filter(Boolean).join(", ") || undefined}>
                          {entry.sources.length === 0 && denied > 0
                            ? <span className="text-fg-muted">未下发</span>
                            : formatTablesCell(entry.sources)}
                        </td>
                        <td className="pl-audit-turns-col-result">
                          {/* 八桶主状态（B27）。「成功」只在**全部**关联调用都落在
                              succeeded 桶时才成立；旧三桶（denied/error）不再
                              充当执行结论 —— 预算终止 / 未执行 / 未知都不是
                              「成功」，也不是「异常」。 */}
                          <span className="inline-flex flex-wrap items-center gap-1">
                            {turnStatusBuckets(entry).map(({ bucket, count }) => (
                              <span
                                key={bucket}
                                className={`pl-status-badge ${primaryStatusPalette(bucket)}`}
                                data-testid={`audit-turn-status-${entry.id}-${bucket}`}
                                data-bucket={bucket}
                              >
                                {primaryStatusLabel(bucket)} <span className="tabular-nums">{count}</span>
                              </span>
                            ))}
                            {turnStatusBuckets(entry).length === 0 ? (
                              <span className="text-fg-muted">无关联调用</span>
                            ) : null}
                            {(entry.slowCallCount ?? 0) > 0 ? (
                              <span className="pl-status-badge pl-status-partial">含 {entry.slowCallCount} 慢</span>
                            ) : null}
                          </span>
                        </td>
                        <td className="pl-audit-turn-source-cell"><TurnSourceBadge source={entry.source} /></td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            </div>
          </section>
        </>
        </AsyncRegion>
      )}

      {tab === "calls" && !toolFilterMismatch && !monitorSnapshotBlocked && (
        <AsyncRegion
          status={asyncStatus(callsQuery)}
          label="调用流水"
          error={callsQuery.error}
          onRetry={() => void callsQuery.refetch()}
          minHeight={280}
        >
        <>
          <div className="text-sm text-fg-muted" data-testid="audit-calls-summary">
            {(() => {
              const authFailureTotal = callsQuery.data?.authFailureCount ?? 0;
              const pageAuthFailureCount = callEntries.filter((entry) => entry.eventType === "auth_failure").length;
              const callCountLabel = isCallsSlowFiltered
                ? `本页慢调用 ${callEntries.length} 条（筛选前共 ${callTotal} 条）`
                : (callTotal === 0 ? "共 0 条" : `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, callTotal)} / 共 ${callTotal} 条`);
              if (authFailureTotal > 0 && !isCallsSlowFiltered) {
                return `调用记录 ${callCountLabel} · 独立鉴权失败共 ${authFailureTotal} 条（本页 ${pageAuthFailureCount} 条，不计入调用筛选总数）`;
              }
              return callCountLabel;
            })()}
          </div>
          {/* 八桶主状态汇总（B27）。旧三桶 outcome 只作 legacy 直方图单列，
              不作为执行状态 —— 两者不混在同一处。 */}
          {primaryStatusCounts ? (
            <div
              className="flex flex-wrap items-center gap-2 text-xs"
              data-testid="audit-primary-status-summary"
              data-closed={callsQuery.data?.summary?.primaryStatusClosed ? "true" : "false"}
            >
              <span className="text-fg-muted whitespace-nowrap">主状态：</span>
              {PRIMARY_STATUS_ORDER.map((bucket) => (
                <span
                  key={bucket}
                  className={`pl-status-badge ${primaryStatusPalette(bucket)}`}
                  data-testid={`audit-primary-status-count-${bucket}`}
                  data-bucket={bucket}
                >
                  {primaryStatusLabel(bucket)} {primaryStatusCounts[bucket] ?? 0}
                </span>
              ))}
              {callsQuery.data?.summary?.legacyOutcome ? (
                <span
                  className="pl-status-badge pl-status-neutral"
                  data-testid="audit-legacy-outcome-histogram"
                  title="旧 outcome 直方图（legacy），不作为执行状态"
                >
                  旧 outcome（legacy）：{Object.entries(callsQuery.data.summary.legacyOutcome)
                    .filter(([key]) => key !== "null")
                    .map(([key, count]) => `${LEGACY_OUTCOME_LABELS[key] ?? key} ${count}`)
                    .join(" · ") || "无"}
                </span>
              ) : null}
            </div>
          ) : monitorSnapshotActive && callsQuery.data ? (
            <div
              className="text-xs text-fg-muted"
              data-testid="audit-primary-status-unavailable"
            >
              当前快照未提供主状态汇总统计
            </div>
          ) : null}
          <section className="pl-data-grid-frame" data-testid="audit-calls-grid-frame">
            <div
              className="pl-data-grid-scroll pl-audit-grid-scroll"
              role="region"
              aria-label="调用流水表格，可横向和纵向滚动"
              tabIndex={0}
              data-testid="audit-calls-grid-scroll"
            >
            <table className="pl-data-grid pl-data-table pl-audit-table w-full" data-testid="audit-calls-table">
              <thead>
                <tr>
                  <th className="w-14 whitespace-nowrap">序号</th>
                  <th>时间</th>
                  <th className="whitespace-nowrap">事件 ID</th>
                  <th className="whitespace-nowrap">问询 ID</th>
                  <th className="whitespace-nowrap">访问等级</th>
                  <th className="whitespace-nowrap">动作</th>
                  <th>意图</th>
                  <th>状态</th>
                  <th>耗时</th>
                  <th>裁决原因</th>
                </tr>
              </thead>
              <tbody>
                {callEntries.length === 0 ? (
                  <tr><td colSpan={10} className="px-3 py-6 text-center text-fg-muted">暂无记录</td></tr>
                ) : (
                  callEntries.map((entry, index) => (
                    <EntryRow
                      key={`${entry.eventType ?? "call"}-${entry.id}`}
                      entry={entry}
                      index={page * PAGE_SIZE + index + 1}
                      agentNameById={agentNameById}
                      onOpenTurn={openTurnDrawer}
                    />
                  ))
                )}
              </tbody>
            </table>
            </div>
          </section>
        </>
        </AsyncRegion>
      )}

      {!toolFilterMismatch && !monitorSnapshotBlocked && !monitorSnapshotTabMismatch ? (
        <div className="flex justify-between items-center">
          <button type="button" className="pl-btn pl-btn--ghost text-sm" disabled={page === 0 || auditTextPending || conflictPaused} onClick={() => changeListPage(page - 1)}>
            ‹ 上一页
          </button>
          <span className="text-sm text-fg-muted" data-testid="audit-pagination-summary">
            {isCallsSlowFiltered
              ? "慢调用筛选：仅统计当前页"
              : activeListTotalExact
                ? `${page + 1} / ${totalPages}`
                : `${page + 1} / 有界结果${activeListScannedRows != null ? `（已扫描 ${activeListScannedRows} 行）` : ""}`}
          </span>
          <button type="button" className="pl-btn pl-btn--ghost text-sm" disabled={!canGoNext || auditTextPending || conflictPaused} onClick={() => changeListPage(page + 1)}>
            下一页 ›
          </button>
        </div>
      ) : null}

      {/* 运行时黑匣子诊断面板（可折叠，默认收起，管理员独占页面） */}
      <RuntimeDiagnosticsPanel />

      <TurnDetailDrawer
        turnId={selectedTurnId}
        hours={hours}
        open={turnDrawerOpen}
        onOpenChange={handleTurnDrawerOpenChange}
        agentNameById={agentNameById}
        onNavigateTurn={navigateTurn}
      />
    </div>
  );
}
