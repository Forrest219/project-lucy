/**
 * REQ-0220 / Spec v1.3.1 Appendix A — shared audit inquiry trace contract.
 *
 * This module is the single source for the frozen read DTO, enums, error codes
 * and pure presentation helpers shared by the server reader and the WebUI.
 * It mirrors the existing `AuditResponse` / `AuditTurnsResponse` /
 * `AuditTurnDetailResponse` envelopes and is additive: the legacy fields keep
 * their names and meaning.
 */

export const TRACE_READ_SCHEMA_VERSION = 1 as const;

// ─── Enumerations §A.2 ──────────────────────────────────────────────────────

export const TRACE_ACCESS_CLASS_VALUES = ["interactive", "integration", "probe", "unclassified"] as const;
export type TraceAccessClass = (typeof TRACE_ACCESS_CLASS_VALUES)[number];
export const TRACE_ACCESS_CLASS_FILTER_VALUES = ["all", ...TRACE_ACCESS_CLASS_VALUES] as const;
export type TraceAccessClassFilter = (typeof TRACE_ACCESS_CLASS_FILTER_VALUES)[number];

export const TRACE_SHAPE_VALUES = ["fail_then_ok", "all_failed", "budget_stop", "truncated_delivery"] as const;
export type TraceResultShape = (typeof TRACE_SHAPE_VALUES)[number];

export const TRACE_QUESTION_STATE_VALUES = ["reported", "unreported", "suppressed", "legacy"] as const;
export type TraceQuestionState = (typeof TRACE_QUESTION_STATE_VALUES)[number];

export const TRACE_TRUNCATED_VALUES = ["true", "false", "unknown"] as const;
export type TraceTruncatedValue = (typeof TRACE_TRUNCATED_VALUES)[number];

export const TRACE_SQL_SENT_VALUES = ["yes", "no", "unknown", "not_applicable"] as const;
export type TraceSqlSentValue = (typeof TRACE_SQL_SENT_VALUES)[number];

export const TRACE_SQL_EXEC_VALUES = ["ok", "failed", "not_executed", "unknown", "not_applicable"] as const;
export type TraceSqlExecValue = (typeof TRACE_SQL_EXEC_VALUES)[number];

export const TRACE_DELIVERY_STATE_VALUES = ["delivered", "failed", "interrupted", "pending", "unknown"] as const;
export type TraceDeliveryState = (typeof TRACE_DELIVERY_STATE_VALUES)[number];

export const TRACE_OUTCOME_VALUES = ["ok", "error", "denied", "budget_stop", "unknown"] as const;
export type TraceOutcomeValue = (typeof TRACE_OUTCOME_VALUES)[number];

export const TRACE_FACET_NAMES = [
  "accessClass",
  "outcome",
  "tool",
  "questionState",
  "truncated",
  "sqlSent",
  "sqlExec",
  "deliveryState"
] as const;
export type TraceFacetName = (typeof TRACE_FACET_NAMES)[number];

export const TRACE_READ_TOKEN_MAX_BYTES = 2_048;
export const TRACE_READ_TOKEN_TTL_MS = 120_000;
export const TRACE_FACET_VALUE_LIMIT = 256;
export const TRACE_FACET_VALUE_MAX_CODE_POINTS = 128;
export const TRACE_FACET_BUDGET_MS = 2_000;
export const TRACE_HISTORY_LIMIT = 32_768;
export const TRACE_HISTORY_TTL_MS = 120_000;

export const TRACE_QUERY_TOOLS = ["lucy_query", "lucy_certified_route", "lucy_report_template"] as const;
export const TRACE_QUERY_TOOL_SET: ReadonlySet<string> = new Set(TRACE_QUERY_TOOLS);

export const TRACE_READ_VIEWS = ["turns", "calls"] as const;
export type TraceReadView = (typeof TRACE_READ_VIEWS)[number];

// ─── Error codes §A.5 ───────────────────────────────────────────────────────

export const TRACE_ERROR_CODES = {
  QUERY_INVALID: "AUDIT_TRACE_QUERY_INVALID",
  SCHEMA_UNSUPPORTED: "AUDIT_TRACE_SCHEMA_UNSUPPORTED",
  TOKEN_INVALID: "AUDIT_READ_TOKEN_INVALID",
  TOKEN_SUBJECT_MISMATCH: "AUDIT_READ_TOKEN_SUBJECT_MISMATCH",
  VIEW_EXPIRED: "AUDIT_READ_VIEW_EXPIRED",
  VIEW_INVALIDATED: "AUDIT_READ_VIEW_INVALIDATED",
  RECORD_NOT_FOUND: "AUDIT_RECORD_NOT_FOUND",
  READ_UNAVAILABLE: "AUDIT_TRACE_READ_UNAVAILABLE",
  WINDOW_TOO_LARGE: "AUDIT_TRACE_WINDOW_TOO_LARGE"
} as const;
export type TraceErrorCode = (typeof TRACE_ERROR_CODES)[keyof typeof TRACE_ERROR_CODES];
export const TRACE_READ_UNAVAILABLE_CODE = TRACE_ERROR_CODES.READ_UNAVAILABLE;
export const TRACE_SCHEMA_UNSUPPORTED_CODE = TRACE_ERROR_CODES.SCHEMA_UNSUPPORTED;

export const TRACE_ERROR_MESSAGES: Record<string, string> = {
  [TRACE_ERROR_CODES.QUERY_INVALID]: "请求参数无效，请检查筛选条件后重试",
  [TRACE_ERROR_CODES.SCHEMA_UNSUPPORTED]: "增强记录暂不可用，请使用原访问日志列表",
  [TRACE_ERROR_CODES.TOKEN_INVALID]: "读取凭证无效或与筛选不符，请刷新后重试",
  [TRACE_ERROR_CODES.TOKEN_SUBJECT_MISMATCH]: "读取凭证与当前登录主体不符",
  [TRACE_ERROR_CODES.VIEW_EXPIRED]: "访问日志已更新，请刷新后继续",
  [TRACE_ERROR_CODES.VIEW_INVALIDATED]: "访问日志已更新，请刷新后继续",
  [TRACE_ERROR_CODES.RECORD_NOT_FOUND]: "记录已过期或不存在",
  [TRACE_ERROR_CODES.READ_UNAVAILABLE]: "增强记录暂不可用，请使用原访问日志列表",
  [TRACE_ERROR_CODES.WINDOW_TOO_LARGE]: "所选时间窗内调用过多，请缩小时间范围或增加筛选条件后重试"
};

export type TraceErrorResponse = {
  ok: false;
  error: {
    code: string;
    message: string;
    retryable: boolean;
  };
};

export function traceErrorBody(code: string, overrides?: { message?: string; retryable?: boolean }): TraceErrorResponse {
  return {
    ok: false,
    error: {
      code,
      message: overrides?.message ?? TRACE_ERROR_MESSAGES[code] ?? "请求未完成",
      retryable:
        overrides?.retryable ??
        (code === TRACE_ERROR_CODES.VIEW_EXPIRED ||
          code === TRACE_ERROR_CODES.VIEW_INVALIDATED ||
          code === TRACE_ERROR_CODES.READ_UNAVAILABLE ||
          code === TRACE_ERROR_CODES.TOKEN_INVALID)
    }
  };
}

// ─── Read watermark / completeness §A.3 ─────────────────────────────────────

export type TraceReadWatermark = {
  maxCallId: number;
  maxInquiryNo: number;
  maxAuthFailureId: number;
  maxLedgerSeq: number;
  sopCursor: number;
  asOfNow: string;
  liveReadSeq: number;
  membershipGeneration: number;
  bootId: string;
  issuedAt: string;
  expiresAt: string;
};

export type TraceReadHiddenCounts = {
  interactive: number;
  integration: number;
  probe: number;
  unclassified: number;
};

export type TraceReadCurrentWriteHealth = {
  observedAt: string;
  windowMinutes: number;
  failures: number | null;
  unavailableReason?: string;
};

export type TraceReadPendingWindow = {
  since: string;
  until: string;
  reason: "in_flight" | "cursor_lag";
  earliestIngressAt: string | null;
};

export type TraceReadHistoricalCompleteness = {
  observedAt: string;
  since: string;
  until: string;
  missing: number | null;
  duplicate: number | null;
  noTerminal: number | null;
  metadataOnly: number | null;
  pendingWindows: TraceReadPendingWindow[];
  unavailableReason?: string;
};

export type TraceReadEvictionRange = {
  from: string | null;
  to: string | null;
  count: number;
  maintenanceId: number;
  observedAt: string;
};

export type TraceReadEvictionsCompleteness = {
  observedAt: string;
  ranges: TraceReadEvictionRange[];
  unavailableReason?: string;
};

export type TraceReadCompleteness = {
  currentWriteHealth: TraceReadCurrentWriteHealth;
  historical: TraceReadHistoricalCompleteness;
  evictions: TraceReadEvictionsCompleteness;
};

export type TraceReadBlock = {
  schema_version: 1;
  readToken: string;
  filters: Record<string, unknown>;
  watermark: TraceReadWatermark;
  hiddenCounts: TraceReadHiddenCounts | null;
  completeness: TraceReadCompleteness;
};

/**
 * REQ-0314 — optional bounded-scan paging metadata on trace list responses.
 * Older servers omit these fields; consumers must treat them as optional.
 */
export type TraceReadListPagingMeta = {
  totalExact?: boolean;
  partialScan?: boolean;
  hasMore?: boolean;
  scannedRows?: number;
};

export type TraceReadFacetValue = { value: string; count: number };

export type TraceReadFacetResponse = {
  schema_version: 1;
  view: TraceReadView;
  facet: TraceFacetName;
  readToken: string;
  status: "ready" | "unavailable";
  values: TraceReadFacetValue[] | null;
  reason: string | null;
  observedAt: string;
};

// ─── DTO §A.4 ───────────────────────────────────────────────────────────────

export type TraceDeliveryOutcome = {
  state: TraceDeliveryState;
  reason: string | null;
  observedAt: string;
};

export type TraceEntryListBlock = {
  schema_version: 1;
  accessClass: TraceAccessClass;
  questionState: TraceQuestionState;
  resultShapes: TraceResultShape[];
};

export type TraceQuestionBlock = {
  state: TraceQuestionState;
  text: string | null;
  capturePath: "begin" | "param" | null;
  truncated: boolean | null;
  originalCodePointLength: number | null;
};

export type TraceInquiryRelation = "new" | "follow_up" | "unspecified";

export type TraceInquiryReference = {
  correlationKey: string | null;
  inquiryNo: number | null;
  relation: TraceInquiryRelation;
  expired: boolean;
};

export type TracePageInfo = {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
};

export type TraceStepEncodedValue = {
  json: unknown;
  valueBytes: number;
  sha256: string;
  truncated: boolean;
  originalBytes?: number;
};

export type TraceStepAttempt = {
  attemptId?: string;
  target: "KTX" | "Hive" | "none";
  via: "direct" | "internal_route" | "local";
  sentAt: string | null;
  args: TraceStepEncodedValue | null;
  result: string;
  reason?: string;
  upstreamNotCalled?: boolean;
};

export type TraceStepSql = {
  text: string | null;
  missingReason: string | null;
  sent: TraceSqlSentValue | null;
  execution: TraceSqlExecValue | null;
};

export type TraceOutputColumn = {
  name: string;
  type: string | null;
  missingReason: string | null;
};

export type TraceOutputSummary = {
  columns: TraceOutputColumn[] | null;
  columnCount: number | null;
  columnsTruncated: boolean | null;
  rowCount: number | null;
  truncated: boolean | null;
  limit: number | null;
  bytes: number | null;
  errorCode: string | null;
  errorText: string | null;
  nextStepKind: string | null;
};

export type TraceStepMissingReason =
  | "legacy"
  | "not_exposed"
  | "not_observed"
  | "interrupted"
  | "oversize"
  | "write_failed"
  | "response_mismatch"
  | "conflicting_evidence";

export type TraceStepDTO = {
  schema_version: 1;
  accessLogId: number;
  ts: string;
  tool: string;
  outcome: string;
  accessClass: TraceAccessClass;
  questionState: TraceQuestionState;
  argsExec: TraceStepEncodedValue | null;
  argsExecMissingReason?: TraceStepMissingReason;
  upstreamStatus: "recorded" | "not_called" | "not_observed" | "legacy";
  attempts: TraceStepAttempt[] | null;
  sql: TraceStepSql | null;
  outputSummary: TraceOutputSummary | null;
  timeout_diagnostics: unknown | null;
  deliveryOutcome: TraceDeliveryOutcome;
  missingReasons: Record<string, TraceStepMissingReason>;
  observedAt: string;
};

export type TraceCallSummaryBlock = {
  schema_version: 1;
  accessClass: TraceAccessClass;
  questionState: TraceQuestionState;
  sqlSent: TraceSqlSentValue | null;
  sqlExec: TraceSqlExecValue | null;
  deliveryOutcome: TraceDeliveryOutcome;
  observedAt: string;
  missingReasons?: Record<string, TraceStepMissingReason>;
  step?: TraceStepDTO;
};

export type TraceTurnDetailBlock = {
  schema_version: 1;
  accessClass: TraceAccessClass;
  resultShapes: TraceResultShape[];
  question: TraceQuestionBlock;
  previous: TraceInquiryReference | null;
  next: TraceInquiryReference[];
  stepsPage: TracePageInfo;
  nextPage: TracePageInfo;
  observedAt: string;
};

export type TraceTurnEntryTrace = TraceEntryListBlock;

export type TraceTurnEntry = {
  id: string;
  source: "inferred" | "reported";
  inquiryNo?: number;
  trace?: TraceTurnEntryTrace;
  [key: string]: unknown;
};

export type TraceCallEntry = {
  id: number;
  eventType?: "call" | "auth_failure";
  trace?: TraceCallSummaryBlock;
  [key: string]: unknown;
};

// ─── Labels (Chinese product terms) ─────────────────────────────────────────

export const TRACE_ACCESS_CLASS_LABELS: Record<TraceAccessClassFilter, string> = {
  all: "全部",
  interactive: "交互式",
  integration: "集成",
  probe: "探针",
  unclassified: "未分类"
};

export const TRACE_SHAPE_LABELS: Record<TraceResultShape, string> = {
  fail_then_ok: "先失败后成功",
  all_failed: "全部失败",
  budget_stop: "预算终止",
  truncated_delivery: "截断交付"
};

export const TRACE_QUESTION_STATE_LABELS: Record<TraceQuestionState, string> = {
  reported: "已上报",
  unreported: "未上报",
  suppressed: "未存储",
  legacy: "改造前记录"
};

export const TRACE_TRUNCATED_LABELS: Record<TraceTruncatedValue, string> = {
  true: "已截断",
  false: "未截断",
  unknown: "未知"
};

export const TRACE_SQL_SENT_LABELS: Record<TraceSqlSentValue, string> = {
  yes: "已发往数据库",
  no: "未发往数据库",
  unknown: "未知",
  not_applicable: "不适用"
};

export const TRACE_SQL_EXEC_LABELS: Record<TraceSqlExecValue, string> = {
  ok: "成功",
  failed: "失败",
  not_executed: "未执行",
  unknown: "未知",
  not_applicable: "不适用"
};

export const TRACE_DELIVERY_STATE_LABELS: Record<TraceDeliveryState, string> = {
  delivered: "已交付",
  failed: "交付失败",
  interrupted: "已中断",
  pending: "交付终态待定",
  unknown: "未知"
};

export const TRACE_OUTCOME_LABELS: Record<TraceOutcomeValue, string> = {
  ok: "成功",
  error: "错误",
  denied: "拒绝",
  budget_stop: "预算终止",
  unknown: "未知"
};

export const TRACE_FACET_LABELS: Record<TraceFacetName, string> = {
  accessClass: "接入类别",
  outcome: "结果类别",
  tool: "工具",
  questionState: "原文状态",
  truncated: "是否截断",
  sqlSent: "SQL 是否发往数据库",
  sqlExec: "执行结果",
  deliveryState: "交付终态"
};

/** D12 — legacy rows missing REQ-0218/REQ-0219 fields. */
export const TRACE_STEP_LEGACY_LABEL = "改造前记录，未采集";

export const TRACE_MISSING_REASON_LABELS: Record<TraceStepMissingReason, string> = {
  legacy: "改造前记录，未采集",
  not_exposed: "未对外暴露",
  not_observed: "未观测到",
  interrupted: "读取被中断",
  oversize: "内容过大",
  write_failed: "写入失败",
  response_mismatch: "响应不一致",
  conflicting_evidence: "证据冲突"
};

// ─── Delivery prompt classification (D7) ────────────────────────────────────

export const TRACE_CLIENT_NOT_RECEIVED_REASONS: ReadonlySet<string> = new Set([
  "response_too_large",
  "response_timeout",
  "audit_prepare_failed",
  "authorization_revoked",
  "authorization_revoked_after_prepare",
  "response_ended_externally",
  "client_closed",
  "client_closed_before_send",
  "subscription_admission_revoked",
  "subscription_upstream_unavailable",
  "handshake_blocked_at_send",
  "handshake_send_failed"
]);

export const TRACE_UNCONFIRMED_DELIVERY_REASONS: ReadonlySet<string> = new Set([
  "client_closed_before_finish",
  "subscription_closed_before_finish"
]);

export type TraceDeliveryPromptKind = "client_not_received" | "unconfirmed" | "pending" | "none";

export function deliveryPromptKind(
  outcome: { state?: string | null; reason?: string | null } | null | undefined
): TraceDeliveryPromptKind {
  if (!outcome || !outcome.state) return "none";
  if (outcome.state === "delivered") return "none";
  if (outcome.state === "unknown" && (outcome.reason === "legacy" || outcome.reason === "admission_direct_write")) {
    return "none";
  }
  if (outcome.state === "pending") return "pending";
  if (outcome.state === "failed" && outcome.reason && TRACE_CLIENT_NOT_RECEIVED_REASONS.has(outcome.reason)) {
    return "client_not_received";
  }
  return "unconfirmed";
}

export const TRACE_DELIVERY_PROMPT_TEXT: Record<Exclude<TraceDeliveryPromptKind, "none">, string> = {
  client_not_received: "客户端未收到以下内容（处理方准备的响应）",
  unconfirmed: "交付未确认完成，以下为处理方准备的响应",
  pending: "交付终态待定（在途或投影未追平）"
};

export function isLegacyTraceRecord(trace: { questionState?: string | null } | null | undefined): boolean {
  return trace?.questionState === "legacy";
}

export const TRACE_ACCESS_CLASS_HIDDEN_TEMPLATE = (
  counts: TraceReadHiddenCounts,
  selected: TraceAccessClassFilter
): string | null => {
  const hidden: string[] = [];
  const order: TraceAccessClass[] = ["interactive", "integration", "probe", "unclassified"];
  for (const cls of order) {
    if (selected !== "all" && selected === cls) continue;
    const count = counts[cls] ?? 0;
    if (count > 0) hidden.push(`${TRACE_ACCESS_CLASS_LABELS[cls]} ${count} 条`);
  }
  if (hidden.length === 0) return null;
  return `另有${hidden.join("、")}未显示`;
};
