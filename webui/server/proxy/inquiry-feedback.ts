/**
 * REQ-0259 数据问询失败解释与恢复指引 —— 纯函数反馈模块。
 *
 * 职责：
 * 1. 把**生产者自产的可信理由码**映射为固定类别 + 固定中文文案（原因／影响／下一步）。
 * 2. 投影既有的 `recovery` / `next_step` / `retryable` / `executionStatus`，不覆盖、不改写它们的语义。
 * 3. 把反馈注入既有 JSON / JSON-RPC 承载结构（成功路径不注入），并**重写人类可见的错误文本**。
 * 4. 按来源（本地 / 上游）对**整个公开失败信封**做白名单清洗，绝不回显不可信诊断原文。
 *
 * 约束（Spec §3）：
 * - 纯本地计算：**无 DB／磁盘／网络／权限重算／目录调用**；成功路径零额外 IO。
 * - 只用**固定模板**；动态字段仅白名单（traceId、owner、retryAfterMs、max_inflight），并做安全字符清洗。
 * - 绝不回落：原始输入、任意异常文本、内部工具名、SQL、路径、主机、策略正文、身份列表、凭证。
 * - 上游（untrusted）来源**不得**据其 `data.reason` 或原始文本声称「授权失败」或某个具体本地失败原因。
 * - 分类只走**精确表查找**；不得用正则／子串去猜任意异常的根因。
 * - 动作只走**精确表查找**；不得用子串匹配猜测动作语义。
 * - 任何内部异常都退回**最小固定中文**反馈，绝不抛出。
 */
import { fieldDiscoveryAction } from "./field-discovery-action.js";
import { aggregateHints } from "./aggregate-recovery.js";
import type { ToolProfile } from "../mcp/tool-registry.js";


function filterValuesIssue(reason: string): "missing" | "overflow" | undefined {
  if (reason === "invalid_arguments:lucy_query:filters_values_required" ||
      reason === "invalid_arguments:lucy_explain_query:filters_values_required") return "missing";
  if (reason === "invalid_arguments:lucy_query:filters_values_too_many" ||
      reason === "invalid_arguments:lucy_explain_query:filters_values_too_many") return "overflow";
}

export const UNQUALIFIED_SEGMENT = "invalid_arguments:lucy_query:unqualified_segment";
export const SEGMENT_REPAIR = "核对已授权定义，在 segments 的每个短名前加上所属来源和点号，改为 source.segment 后再查询。保留原有筛选和关联。分析指标时请核实分段与基础指标的来源一致。无法确认时请联系数据治理方。";

/** Fixed public wording only. A catalog listing alone does not expose definitions. */
export function databaseDefinitionGuide(schemaListed: boolean): string {
  const discovery = schemaListed
    ? "先用 data_schema_get 核对相关来源的授权定义。"
    : "请核对已授权定义，可用工具以 tools/list 为准。";
  return discovery + "measures 使用基础表声明的 source.measure，dimensions[].field 和筛选字段写成 source.field。"
    + "保留原有筛选和分段，segments 写成 source.segment，所属来源须提供本次查询的基础指标。"
    + "需要跨表且授权定义支持时，在同一条查询中提交基础指标和各表维度，按声明路径关联。"
    + "不要手工拼接结果。没有可用关联路径时请联系数据治理方。";
}

/** 失败类别（Spec §2.2）。 */
export type InquiryFailureCategory =
  | "authentication"
  | "authorization"
  | "input"
  | "governance"
  | "budget"
  | "capacity"
  | "availability"
  | "unsupported"
  | "unknown";

export const INQUIRY_FEEDBACK_CATEGORIES: readonly InquiryFailureCategory[] = [
  "authentication",
  "authorization",
  "input",
  "governance",
  "budget",
  "capacity",
  "availability",
  "unsupported",
  "unknown"
];

/**
 * 载荷来源。
 * - `local`：本地生产者构造的可信信封（可保留已授权的安全修复/续查字段）。
 * - `upstream`：上游返回的不可信内容（除协议数字与已知公开码外一律不保留原文）。
 */
export type FeedbackOrigin = "local" | "upstream";

/** 反馈载荷契约（Spec §2.1）。 */
export interface InquiryFeedback {
  version: 1;
  category: InquiryFailureCategory;
  userMessage: string;
  impact: string;
  userAction: string;
  traceId?: string;
}

/** 既有恢复契约的结构化视图（与 `detail-recovery.ts` 结构兼容，不反向依赖）。 */
export interface InquiryRecoveryLike {
  owner?: unknown;
  action?: unknown;
  phase?: unknown;
  executionStatus?: unknown;
  traceId?: unknown;
  hint?: unknown;
}

/** 既有 `next_step` 结构化视图。 */
export interface InquiryNextStepLike {
  action?: unknown;
  max_inflight?: unknown;
  mode?: unknown;
  [key: string]: unknown;
}

/** 可信上下文：全部字段都只能由**本地生产者**填写。 */
export interface InquiryFeedbackContext {
  /** Local canonical database query only. Never infer tool visibility from a payload. */
  canonicalQuerySchema?: "listed" | "unconfirmed";
  /** Session wire profile for rendering tool names in fixed feedback copy. */
  toolProfile?: ToolProfile;
  /** 生产者自产的理由码（本地可信）。仅做精确表查找，不做任意文本猜测。 */
  reason?: unknown;
  /** 生产者已判定的类别（可信显式覆盖；用于可信身份／撤权裁决优先）。 */
  category?: unknown;
  /** 来源：本地生产者 or 上游返回。上游来源只允许粗粒度类别。 */
  origin?: unknown;
  /** 既有恢复投影。 */
  recovery?: InquiryRecoveryLike | null;
  /** 既有下一步指引。 */
  nextStep?: InquiryNextStepLike | null;
  /** 既有可重试标记。 */
  retryable?: unknown;
  /** 建议重试等待毫秒数（白名单动态字段）。 */
  retryAfterMs?: unknown;
  /** 追踪编号（白名单动态字段）。 */
  traceId?: unknown;
}

export const INQUIRY_FEEDBACK_VERSION = 1;

/** 最小固定兜底反馈：投影或映射失败时使用，绝不携带任何原始诊断。 */
export const FALLBACK_INQUIRY_FEEDBACK: InquiryFeedback = Object.freeze({
  version: INQUIRY_FEEDBACK_VERSION,
  category: "unknown",
  userMessage: "本次问询未能完成。",
  impact: "本次问询受影响的部分未返回数据结果。",
  userAction: "本次问询的失败原因尚未确认：请将追踪编号交给运维负责人查看已有追踪记录后再决定是否重试。"
});

/**
 * 类别模板。**影响文案只描述「本次问询／受影响部分」**，绝不声称整个业务问题完全没有数据，
 * 也不泄露内部策略理由（如授权类不解释为何不返回）。
 */
const CATEGORY_TEMPLATES: Record<InquiryFailureCategory, {
  userMessage: string;
  impact: string;
  userAction: string;
}> = {
  authentication: {
    userMessage: "身份校验未通过，本次问询未被受理。",
    impact: "本次问询受影响的部分未返回数据结果。",
    userAction:
      "请通过既有的访问入口确认本人凭证配置有效后，再重新发起问询；若仍失败，请将追踪编号交给负责人员。"
  },
  authorization: {
    userMessage: "当前身份不具备完成本次问询所需的访问权限。",
    impact: "本次问询受影响的部分未返回数据结果。",
    userAction:
      "请向负责人员说明本次问询所需的访问权限范围，由其确认后再重新发起问询；若认为判定有误，请将追踪编号交给负责人员核对。"
  },
  input: {
    userMessage: "本次问询的请求条件不完整，或无法唯一确定目标。",
    impact: "本次问询受影响的部分未返回数据结果。",
    userAction:
      "请补全或修正请求条件（过滤条件、时间范围、数据来源）后重新发起问询；若目标仍不唯一，请指明要查询的数据来源。"
  },
  governance: {
    userMessage: "本次问询涉及的口径或数据目录配置需要确认。",
    impact: "本次问询受影响的部分未返回数据结果，口径结果待确认。",
    userAction: "请将追踪编号交给治理负责人确认口径与目录绑定后，再重新发起问询。"
  },
  budget: {
    userMessage: "本次问询触发了问询预算限制。",
    impact: "本次问询受问询预算限制，受影响部分未返回完整结果；已返回的部分结果仍然可用。",
    userAction:
      "本次问询不会自动继续或自动重开预算；本次问询已返回的部分结果仍然可用，未完成部分见缺口说明。若返回了续跑指引，请按其指引继续本次问询，否则请将追踪编号交给负责人员确认后续安排。"
  },
  capacity: {
    userMessage: "当前并发数或系统资源已达上限，本次问询未能完成。",
    impact: "本次问询受影响的部分未返回数据结果。",
    userAction: "请降低并发后重试同一请求；若持续失败，请将追踪编号交给负责人员。"
  },
  availability: {
    userMessage: "本次问询依赖的服务暂时不可用。",
    impact: "本次问询受影响的部分未返回数据结果。",
    userAction: "请等待依赖服务恢复后重试同一请求；若持续失败，请将追踪编号交给负责人员。"
  },
  unsupported: {
    userMessage: "本次问询请求的内容规模或形式暂不被支持。",
    impact: "本次问询受影响的部分未返回数据结果。",
    userAction:
      "请调整查询的粒度或结果规模后重新发起问询；若仍需当前形式，请将追踪编号交给负责人员确认。"
  },
  unknown: {
    userMessage: "本次问询未能完成，失败原因尚未确认。",
    impact: "本次问询受影响的部分未返回数据结果。",
    userAction: "本次问询的失败原因尚未确认：请将追踪编号交给运维负责人查看已有追踪记录后再决定是否重试。"
  }
};

/**
 * 本地可信理由码 → 类别。**只做精确匹配**；表外一律 `unknown`。
 * 生产者必须给出自己产出的固定码，不允许把任意异常文本塞进来。
 */
const LOCAL_REASON_CATEGORY: Record<string, InquiryFailureCategory> = {
  // 认证
  bearer_missing: "authentication",
  bearer_invalid: "authentication",
  bearer_expired: "authentication",
  invalid_token: "authentication",
  token_expired: "authentication",
  token_revoked: "authentication",
  unauthorized: "authentication",
  // 授权
  origin_not_allowed: "authorization",
  access_denied: "authorization",
  acl_denied: "authorization",
  permission_denied: "authorization",
  forbidden: "authorization",
  authorization_revoked: "authorization",
  private_object_denied: "authorization",
  row_policy_requires_wrapped_tool: "authorization",
  // 输入
  invalid_request: "input",
  invalid_params: "input",
  invalid_arguments: "input",
  ops_governance_source_unresolved: "input",
  ops_governance_source_conflict: "input",
  ops_governance_multi_source_unsupported: "input",
  ops_governance_snapshot_filter_forbidden: "input",
  ops_evidence_governance_unready: "governance",
  row_policy_query_shape_forbidden: "input",
  row_policy_source_ambiguous: "input",
  method_not_found: "input",
  method_not_allowed: "input",
  route_not_found: "input",
  unknown_tool: "input",
  missing_required_filter: "input",
  source_ambiguous: "input",
  ambiguous_source: "input",
  // REQ-0284 §2.5.3 — order_by alias & upstream error envelope vocabulary.
  ambiguous_order_by_alias: "input",
  unsupported_order_by_alias_granularity: "input",
  invalid_order_by_field: "input",
  invalid_filter_field: "input",
  filter_field_is_segment: "input",
  // REQ-0307 — deterministic local query guard input reasons.
  granularity_type_mismatch: "input",
  invalid_measure_field: "input",
  invalid_dimension_field: "input",
  measures_expr_subquery_forbidden: "input",
  // 上游不可信正文无法给出可信根因时的保守兜底；不得用于本地已知输入/权限码。
  upstream_query_error: "unknown",
  // REQ-0282 §3.5 — frozen public vocabulary for `lucy_read_source`.
  source_not_found: "input",
  semantic_catalog_unavailable: "availability",
  authorization_snapshot_unavailable: "availability",
  // 本地可信的输入/形态/写操作非法拒绝：不是权限不足，也不是未知根因。
  count_without_source: "input",
  ambiguous_field: "input",
  aggregate_of_aggregate: "input",
  completeness_denominator_required: "input",
  raw_query_forbidden: "input",
  sqlite_readonly_violation: "input",
  sqlserver_readonly_violation: "input",
  clickhouse_readonly_violation: "input",
  duckdb_readonly_violation: "input",
  // Hive 本地编译/解析/边界拒绝（同样不是权限不足）。
  hive_sql_not_readonly: "input",
  hive_sql_parse_failed: "input",
  hive_sql_limit_missing: "input",
  hive_sql_limit_exceeded: "input",
  hive_sql_dependency_not_allowed: "input",
  hive_source_dependency_not_allowed: "input",
  hive_source_unknown_reference: "input",
  hive_source_missing_join_target: "input",
  hive_filter_invalid: "input",
  hive_filter_op_forbidden: "input",
  hive_filter_string_forbidden: "input",
  hive_filter_values_invalid: "input",
  hive_partition_keys_invalid: "input",
  // 本地 ACL 真实权限拒绝（仅本地可信生产者可断言）。
  table_forbidden: "authorization",
  capability_forbidden: "authorization",
  unknown_or_forbidden_connection: "authorization",
  tool_forbidden: "authorization",
  tool_forbidden_global: "authorization",
  tool_absolute_deny: "authorization",
  agent_disabled: "authorization",
  unscoped_metadata_requires_full_inventory: "authorization",
  wiki_forbidden: "authorization",
  policy_degraded_deny: "authorization",
  ops_not_granted: "authorization",
  ops_grant_unmatched: "authorization",
  explicit_table_required: "authorization",
  field_not_exposed: "authorization",
  // 治理
  role_resolution_failed: "governance",
  catalog_unreliable: "governance",
  caliber_binding_unresolved: "governance",
  caliber_unresolved: "governance",
  row_policy_forced_filters_empty: "governance",
  scoped_metadata_projection_failed: "governance",
  // 治理闸门：默认按「输入不明确」处理；只有调用方显式给出可信类别时才按治理/授权解释。
  source_ambiguity_gate: "input",
  // 预算
  question_budget_exhausted: "budget",
  question_budget_unavailable: "availability",
  use_begin_question: "budget",
  no_credit: "budget",
  pending_exists: "capacity",
  not_exhausted: "input",
  not_hard_stopped: "input",
  mismatch: "input",
  begin_not_available: "unsupported",
  question_budget_rejected: "budget",
  budget_exhausted: "budget",
  budget_stopped: "budget",
  // 容量
  query_concurrency_exceeded: "capacity",
  question_budget_concurrency_exceeded: "capacity",
  meta_concurrency_exceeded: "capacity",
  concurrency_exceeded: "capacity",
  // 可用性
  audit_unavailable: "availability",
  source_circuit_open: "availability",
  service_draining: "availability",
  upstream_unavailable: "availability",
  upstream_session_required: "availability",
  upstream_protocol_error: "availability",
  response_timeout: "availability",
  catalog_busy: "availability",
  // 不支持 / 资源压力
  response_too_large: "unsupported",
  unsupported_operation: "unsupported",
  // 取全能力边界：KTX / detail-fetch 以 `unsupported` 或
  // `detail_take_all_unsupported` 明确声明当前来源不能按该形式取全。
  unsupported: "unsupported",
  detail_take_all_unsupported: "unsupported",
  // 内存压力属于**容量**问题，不是「不支持」。
  memory_pressure: "capacity",
  // 策略范围未确认：可能是配置故障而非权限不足，**不一律按权限解释**，归为 unknown。
  policy_scope_unverified: "unknown",
  // Current native producer codes (exact matches only).
  context_not_available: "authorization",
  context_role_required: "governance",
  field_exposure_unavailable: "governance",
  detail_true_rows_unavailable: "governance",
  // REQ-0212: four publish-sync detail_reason subcodes under governance
  index_not_synced: "governance",
  recovery_pending: "governance",
  execution_unconfirmed: "governance",
  generation_mismatch: "governance",
  semantic_recovery_required: "availability",
  semantic_recovery_unreadable: "availability",
  persist_failed: "availability",
  // 指标不存在与无权限按既有合同统一返回同一错误（无侧信道），因此不能据此声称权限不足。
  metric_not_found: "input",
  [UNQUALIFIED_SEGMENT]: "input",
  // REQ-0137: 受限行权限源受控分析查询形态新拒绝码（均属 input 类，不建议原样重试）
  "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped": "input",
  "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect": "input",
  "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped": "input",
  "invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped": "input",
  "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped": "input",
  // 明确未知
  unknown_reason: "unknown"
};

/**
 * 固定大写生产者码 → 精确小写别名。
 * 只做**已知别名**映射；原始公开码在公开载荷里保持原样，不被改写。
 */
const UPPERCASE_CODE_ALIASES: Record<string, string> = {
  AUDIT_UNAVAILABLE: "audit_unavailable",
  RESPONSE_TIMEOUT: "response_timeout",
  RESPONSE_TOO_LARGE: "response_too_large",
  POLICY_SCOPE_UNVERIFIED: "policy_scope_unverified",
  AUTHORIZATION_REVOKED: "authorization_revoked",
  ACCESS_DENIED: "access_denied",
  INVALID_ARGUMENTS: "invalid_arguments",
  INVALID_REQUEST: "invalid_request",
  ORIGIN_NOT_ALLOWED: "origin_not_allowed",
  SOURCE_CIRCUIT_OPEN: "source_circuit_open",
  QUESTION_BUDGET_EXHAUSTED: "question_budget_exhausted",
  QUERY_CONCURRENCY_EXCEEDED: "query_concurrency_exceeded",
  UPSTREAM_UNAVAILABLE: "upstream_unavailable",
  MISSING_REQUIRED_FILTER: "missing_required_filter",
  CATALOG_UNRELIABLE: "catalog_unreliable",
  UNKNOWN_REASON: "unknown_reason",
  SQLITE_READONLY_VIOLATION: "sqlite_readonly_violation",
  SQLSERVER_READONLY_VIOLATION: "sqlserver_readonly_violation",
  CLICKHOUSE_READONLY_VIOLATION: "clickhouse_readonly_violation",
  DUCKDB_READONLY_VIOLATION: "duckdb_readonly_violation",
  OPS_EVIDENCE_GOVERNANCE_UNREADY: "ops_evidence_governance_unready"
};

/** 只读守卫拒绝码（精确集合）：写操作/非只读语句属于输入/形态问题，不是权限不足。 */
const READONLY_VIOLATION_REASONS: ReadonlySet<string> = new Set([
  "sqlite_readonly_violation",
  "sqlserver_readonly_violation",
  "clickhouse_readonly_violation",
  "duckdb_readonly_violation"
]);

/** 已知公开码集合（小写规范码 + 已知大写别名）。只用于**精确**的公开码提取与保留。 */
const KNOWN_PUBLIC_CODES: ReadonlySet<string> = new Set<string>([
  ...Object.keys(LOCAL_REASON_CATEGORY),
  ...Object.values(UPPERCASE_CODE_ALIASES),
  ...Object.keys(UPPERCASE_CODE_ALIASES)
]);

/** 上游（不可信）来源允许保留的粗粒度类别；其余一律降级为 `unknown`。 */
const UPSTREAM_ALLOWED_CATEGORIES: readonly InquiryFailureCategory[] = ["availability", "unsupported"];
/**
 * 上游正文不可信，但少数**协议级能力边界**是精确允许列表：它们不声称
 * 权限/输入/治理根因，只说明「当前形式不被支持」或「依赖暂不可用」。
 * 其余上游 reason 一律降级 unknown，避免据外部字符串猜授权或治理。
 */
const UPSTREAM_TRUSTED_REASONS = new Set([
  "unsupported",
  "detail_take_all_unsupported",
  "response_too_large",
  "upstream_unavailable",
  "response_timeout",
  "source_circuit_open",
  "service_draining"
]);

/** 动作语义分类（精确表；表外一律 `none`，不猜测、不做子串匹配）。 */
type ActionKind =
  | "fix_input"
  | "retry"
  | "retry_concurrency"
  | "handoff"
  | "diagnose"
  | "continue"
  | "begin"
  | "budget_stop"
  | "none";

const ACTION_KIND: Record<string, ActionKind> = {
  // 既有恢复动作
  fix_input: "fix_input",
  handoff: "handoff",
  retry_same_request: "retry",
  // 已知本地动作
  reduce_concurrency_and_retry: "retry_concurrency",
  diagnose_source: "diagnose",
  contact_governance: "handoff",
  // 预算下一步
  lucy_continue_question: "continue",
  lucy_begin_question: "begin",
  hard_budget_stop: "budget_stop"
};

/** 可公开的动作枚举（用于载荷清洗；表外动作名不进入公开信封）。 */
const PUBLIC_ACTION_ENUM: ReadonlySet<string> = new Set(Object.keys(ACTION_KIND));

/** 可公开的责任方枚举。 */
const PUBLIC_OWNER_ENUM: ReadonlySet<string> = new Set(["asker", "governance", "operations"]);

/** 既有合同里的执行状态枚举（只有 not_executed / failed / unknown）。 */
const PUBLIC_EXECUTION_STATUS_ENUM: ReadonlySet<string> = new Set([
  "not_executed",
  "failed",
  "unknown"
]);

const OWNER_LABELS: Record<string, string> = {
  asker: "问询方",
  governance: "治理负责人",
  operations: "运维负责人"
};

const GOVERNANCE_OWNER = "治理负责人";

const CONSERVATIVE_ACTION =
  "当前恢复建议存在不一致，本次问询暂不作重试安排；请将追踪编号交给负责人员核对后再决定后续操作。";

const UNKNOWN_EXECUTION_IMPACT = "本次问询的执行结果尚未确认，受影响部分是否返回数据结果暂无法判定。";
const UNKNOWN_EXECUTION_PREFIX = "本次问询的执行结果尚未确认，";

const BUDGET_STOP_ACTION =
  "本次问询已按问询预算限制停止：仅返回本次问询已完成部分的结果，未完成部分以缺口说明列出；本次问询不会自动继续、不会自动重试、也不会自动重开预算，请将追踪编号交给负责人员确认后续安排。";

/** 安全动态字段：追踪编号只接受短安全串。 */
const SAFE_TRACE_ID = /^[A-Za-z0-9._:-]{1,64}$/;

/** 可公开的普通文本：禁止控制字符、引号、尖括号、等号、星号等诊断/注入常见字符。 */
const SAFE_PUBLIC_TEXT = /^[A-Za-z0-9一-鿿　-〿＀-￯ _.:;()（）,，.。/、\-]{0,256}$/;

/** 可公开的码 / token 形态（本地生产者已过滤的公开码）。 */
const SAFE_PUBLIC_CODE = /^[A-Za-z0-9._:-]{1,64}$/;

/** 失败信封中允许保留的机器/修复字段键名。 */
const SAFE_DATA_KEYS: ReadonlySet<string> = new Set([
  "reason",
  "code",
  "detail_reason",
  "retryable",
  "retryAfterMs",
  "next_step",
  "recovery",
  "continueToken",
  "resumeToken",
  "continuable",
  "partial",
  "budget",
  "traceId",
  "owner",
  "action",
  "phase",
  "executionStatus",
  "hint",
  "max_inflight",
  "mode",
  "hints",
  "calls",
  "source",
  "requiredFilterColumns",
  "usableTargets"
]);

/**
 * 本地可信机器字段：**整棵子树原样保留**。
 *
 * 这些值由既有领域合同产出（不透明凭据、结构化恢复/下一步指引、已授权修复参数），
 * 通用字符/长度/深度/键数策略**不得**对其生效：不截断、不改写、不丢弃。
 */
const LOCAL_EXACT_SUBTREE_KEYS: ReadonlySet<string> = new Set([
  "continueToken",
  "resumeToken",
  "recovery",
  "next_step",
  "budget",
  "partial",
  "calls",
  "queryGuard"
]);

/** 本地可信机器字段全集（顶层 `data` 与 `_meta.lucy` 共用；REQ-0284 §2.5.2 新增键仅限本地可信生产者）。 */
const LOCAL_MACHINE_KEYS: ReadonlySet<string> = new Set([
  ...SAFE_DATA_KEYS,
  "capacityScope",
  "max",
  "queryGuard",
  "message",
  "repair",
  "failureDimension",
  "trace_id",
  "originLayer"
]);

/** 承载节点（result / error）允许保留的键名。 */
const SAFE_NODE_KEYS: ReadonlySet<string> = new Set([
  ...SAFE_DATA_KEYS,
  "isError",
  "content",
  "data",
  "_meta",
  "structuredContent",
  "resources",
  "message"
]);

/** 工具内容文本被识别为「既有机器载荷」的判定键。 */
const MACHINE_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
  "continueToken",
  "resumeToken",
  "continuable",
  "next_step",
  "recovery",
  "retryable",
  "retryAfterMs",
  "budget",
  "partial",
  "mode",
  "owner",
  "action",
  "phase",
  "executionStatus",
  "traceId",
  "hint",
  "max_inflight",
  "reason",
  "code",
  "calls",
  "source",
  "requiredFilterColumns",
  "usableTargets",
  "hints"
]);

/** 上游不可信标量数据的固定安全占位。 */
const UPSTREAM_SCALAR_PLACEHOLDER = "上游未提供可安全展示的诊断信息。";

/** 投影失败时的固定最小中文失败体。 */
const FIXED_FAILURE_MESSAGE = "本次问询未能完成。";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 只读取**自有属性**，避免 `__proto__` / `constructor` 变成标签、动作或类别。 */
function ownProperty(source: unknown, key: string): unknown {
  if (!isPlainObject(source)) return undefined;
  if (!Object.prototype.hasOwnProperty.call(source, key)) return undefined;
  return (source as Record<string, unknown>)[key];
}

/**
 * **容错**的自有属性读取：getter / Proxy 故障时返回 undefined 而不是抛出。
 * 用于兜底路径（固定失败体）与不受信任载荷的探测。
 */
function safeOwn(source: unknown, key: string): unknown {
  if (!isPlainObject(source)) return undefined;
  try {
    if (!Object.prototype.hasOwnProperty.call(source, key)) return undefined;
    return (source as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/**
 * 原样深拷贝（**不做**字符/长度/深度/键数裁剪）。
 * 仅用于本地可信机器字段；真循环引用被跳过（避免无限递归），其余取值逐字保留。
 */
function deepCopyExact(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null) return null;
  const kind = typeof value;
  if (kind === "string" || kind === "boolean") return value;
  if (kind === "number") return Number.isFinite(value as number) ? value : undefined;
  if (kind !== "object") return undefined;
  const target = value as object;
  if (seen.has(target)) return undefined;
  seen.add(target);
  try {
    if (Array.isArray(target)) {
      const out: unknown[] = [];
      for (const item of target) {
        const copied = deepCopyExact(item, seen);
        if (copied !== undefined) out.push(copied);
      }
      return out;
    }
    if (!isPlainObject(target)) return undefined;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(target)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      const copied = deepCopyExact((target as Record<string, unknown>)[key], seen);
      if (copied === undefined) continue;
      out[key] = copied;
    }
    return out;
  } finally {
    seen.delete(target);
  }
}

function safeTraceId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!SAFE_TRACE_ID.test(trimmed)) return undefined;
  return trimmed;
}

function safeNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (value < min || value > max) return undefined;
  return value;
}

/**
 * 理由码规范化：只接受「小写安全 token」形态；`invalid_arguments: xxx` 这类带说明后缀的
 * 生产者码取其前缀段。**不做**任意异常文本的子串／正则分类。
 */
function normalizeReason(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return undefined;
  const head = trimmed.split(":")[0] ?? "";
  if (/^[A-Z][A-Z0-9_]{0,63}$/.test(head)) {
    const alias = ownProperty(UPPERCASE_CODE_ALIASES, head);
    if (typeof alias === "string") return alias;
  }
  if (/^[a-z][a-z0-9_]{0,63}$/.test(head)) return head;
  return undefined;
}

/** 是否为已知公开码（大小写不敏感，但必须是已知集合内的精确码）。 */
function isKnownPublicCode(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (KNOWN_PUBLIC_CODES.has(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  return KNOWN_PUBLIC_CODES.has(lower);
}

/** 已知公开码 → 规范小写码（未知码返回 undefined，绝不猜测）。 */
function canonicalPublicCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const alias = ownProperty(UPPERCASE_CODE_ALIASES, trimmed);
  if (typeof alias === "string") return alias;
  if (KNOWN_PUBLIC_CODES.has(trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  if (KNOWN_PUBLIC_CODES.has(lower)) return lower;
  return undefined;
}

function isTrustedCategory(value: unknown): value is InquiryFailureCategory {
  return (
    typeof value === "string" &&
    (INQUIRY_FEEDBACK_CATEGORIES as readonly string[]).includes(value) &&
    Object.prototype.hasOwnProperty.call(CATEGORY_TEMPLATES, value)
  );
}

/** 精确动作查表；未知动作 → `none`（不推荐任何自动重试）。 */
function actionKind(action: unknown): ActionKind {
  if (typeof action !== "string") return "none";
  const head = action.trim();
  if (!head) return "none";
  const kind = ownProperty(ACTION_KIND, head);
  return typeof kind === "string" ? (kind as ActionKind) : "none";
}

function isRetryKind(kind: ActionKind): boolean {
  return kind === "retry" || kind === "retry_concurrency";
}

/**
 * 动作冲突判定：只有「一个建议重试、另一个不建议」或「修正输入 vs 其它动作」才算真正矛盾。
 * 预算停止（`budget_stop`）自带「停止重试」语义，不与其它动作构成冲突（停止优先）。
 */
function kindsDisagree(a: ActionKind, b: ActionKind): boolean {
  if (a === "none" || b === "none") return false;
  if (a === "budget_stop" || b === "budget_stop") return false;
  const aRetry = isRetryKind(a);
  const bRetry = isRetryKind(b);
  if (aRetry !== bRetry) return true;
  if (aRetry && bRetry) return false;
  const aFix = a === "fix_input";
  const bFix = b === "fix_input";
  if (aFix !== bFix) return true;
  // 「继续本次问询」与「交给别人处理」是两条不同的处置路径。
  const aContinue = a === "continue" || a === "begin";
  const bContinue = b === "continue" || b === "begin";
  if (aContinue !== bContinue) return true;
  return false;
}

/**
 * 冲突判定：`recovery` 与 `next_step` 指向不同动作，或与 `retryable` 自相矛盾。
 * 冲突时一律取保守文案（Spec §2.3）。
 */
function guidanceConflict(input: {
  recovery: ActionKind;
  nextStep: ActionKind;
  retryable: boolean | undefined;
}): boolean {
  const { recovery, nextStep, retryable } = input;
  if (kindsDisagree(recovery, nextStep)) return true;
  // retryable=false 与「建议重试」矛盾。
  if (retryable === false && isRetryKind(recovery)) return true;
  if (retryable === false && isRetryKind(nextStep)) return true;
  // retryable=true 与「明确不建议重试」（诊断中）矛盾。
  if (retryable === true && recovery === "diagnose") return true;
  // retryable=false + fix_input 是合法组合（先修正再重新发起），不算冲突。
  return false;
}

/** 既有恢复／下一步结构里都可能带 `owner`，取白名单标签。 */
interface OwnerLike {
  owner?: unknown;
}

function ownerLabel(source: OwnerLike | null | undefined): string | undefined {
  const owner = source?.owner;
  if (typeof owner !== "string") return undefined;
  const label = ownProperty(OWNER_LABELS, owner);
  return typeof label === "string" ? label : undefined;
}

function withTrace(text: string, traceId: string | undefined): string {
  return traceId ? `${text}（追踪编号：${traceId}）` : text;
}

function delaySeconds(retryAfterMs: number | undefined): number | undefined {
  if (retryAfterMs === undefined) return undefined;
  return Math.max(1, Math.ceil(retryAfterMs / 1000));
}

function buildRetryAction(input: {
  retryAfterMs: number | undefined;
  maxInflight: number | undefined;
  executionUnknown: boolean;
}): string {
  const seconds = delaySeconds(input.retryAfterMs);
  const wait = seconds === undefined ? "" : `请等待约 ${seconds} 秒后，`;
  const conc =
    input.maxInflight === undefined ? "" : `请把并发降到 ${input.maxInflight} 以内，`;
  if (input.executionUnknown) {
    return `${UNKNOWN_EXECUTION_PREFIX}${wait}${conc}可重试同一请求（保持相同请求条件）；若重试后仍无法确认执行结果，可将追踪编号交给负责人员查看已有追踪记录。`;
  }
  return `${wait}${conc}请重试同一请求（保持相同请求条件）；若再次失败，请将追踪编号交给负责人员。`;
}

function buildHandoffAction(input: {
  owner: string | undefined;
  retryable: boolean | undefined;
  executionUnknown: boolean;
}): string {
  const target = input.owner ?? "负责人员";
  const prefix = input.executionUnknown ? UNKNOWN_EXECUTION_PREFIX : "";
  const tail =
    input.retryable === true
      ? "修复后可重试同一请求"
      : "处理确认后再重新发起本次问询";
  return `${prefix}请将追踪编号交给${target}，${tail}。`;
}

function buildUserAction(input: {
  category: InquiryFailureCategory;
  recovery: InquiryRecoveryLike | null | undefined;
  nextStep: InquiryNextStepLike | null | undefined;
  retryable: boolean | undefined;
  retryAfterMs: number | undefined;
  traceId: string | undefined;
  conflict: boolean;
  executionStatus: string | undefined;
}): string {
  const { category, recovery, nextStep, retryable, retryAfterMs, traceId, conflict, executionStatus } = input;

  const recKind = actionKind(recovery?.action);
  const stepKind = actionKind(nextStep?.action);
  const executionUnknown = executionStatus === "unknown";
  const maxInflight = safeNumber(nextStep?.max_inflight, 1, 1024);
  const recActionRaw = recovery?.action;
  const recAction = typeof recActionRaw === "string" ? recActionRaw : "";
  const stepActionRaw = nextStep?.action;
  const stepAction = typeof stepActionRaw === "string" ? stepActionRaw : "";
  // 治理交接可以出现在 recovery.action，也可以出现在 next_step.action。
  const isGovernanceHandoff = recAction === "contact_governance" || stepAction === "contact_governance";

  const effective = recKind !== "none" ? recKind : stepKind;
  const effectiveSource = (recKind !== "none" ? recovery : nextStep) as unknown as OwnerLike | null;

  // 预算类单独处理：只交付已完成部分与缺口说明，绝不自动重开预算、绝不建议缩小业务范围。
  if (category === "budget") {
    if (stepKind === "budget_stop") {
      const note = conflict
        ? "当前恢复建议与停止指令不一致，请将追踪编号交给负责人员核对后再决定后续操作。"
        : "";
      return withTrace(`${BUDGET_STOP_ACTION}${note}`, traceId);
    }
    const partial = "本次问询已返回的部分结果仍然可用，未完成部分见缺口说明。";
    if (effective === "continue") {
      return withTrace(
        `${partial}请按返回的续跑指引继续本次问询，补齐未完成的部分。`,
        traceId
      );
    }
    if (effective === "begin") {
      return withTrace(
        `${partial}请按返回的续跑指引重新发起一次问询以补齐未完成的部分。`,
        traceId
      );
    }
    if (effective === "handoff") {
      const owner = ownerLabel(effectiveSource) ?? (isGovernanceHandoff ? GOVERNANCE_OWNER : undefined);
      return withTrace(
        `${partial}本次问询不会自动继续或自动重开预算，请将追踪编号交给${owner ?? "负责人员"}确认后续安排。`,
        traceId
      );
    }
    if (conflict) {
      return withTrace(`${partial}${CONSERVATIVE_ACTION}`, traceId);
    }
    return withTrace(
      `${partial}本次问询不会自动继续或自动重开预算，请将追踪编号交给负责人员确认后续安排。`,
      traceId
    );
  }

  if (conflict) {
    return withTrace(CONSERVATIVE_ACTION, traceId);
  }

  switch (effective) {
    case "fix_input": {
      const prefix = executionUnknown ? UNKNOWN_EXECUTION_PREFIX : "";
      return withTrace(`${prefix}请按恢复建议修正本次问询的请求条件后重新发起问询。`, traceId);
    }
    case "retry":
    case "retry_concurrency": {
      return withTrace(
        buildRetryAction({ retryAfterMs, maxInflight, executionUnknown }),
        traceId
      );
    }
    case "handoff": {
      const owner = ownerLabel(effectiveSource) ?? (isGovernanceHandoff ? GOVERNANCE_OWNER : undefined);
      return withTrace(
        buildHandoffAction({ owner, retryable, executionUnknown }),
        traceId
      );
    }
    case "diagnose": {
      // diagnose_source 是既有的来源诊断路径：投影其诊断动作，不额外发明「必须找某个人」的要求。
      const prefix = executionUnknown ? UNKNOWN_EXECUTION_PREFIX : "";
      return withTrace(
        `${prefix}请按本次问询返回的来源诊断指引查看已有诊断信息以定位失败原因；本次问询暂不建议自动重试。`,
        traceId
      );
    }
    case "continue": {
      return withTrace(
        "请按返回的续跑指引继续本次问询，补齐未完成的部分；本次问询已返回的部分结果仍然可用。",
        traceId
      );
    }
    case "begin": {
      return withTrace(
        "请按返回的续跑指引重新发起一次问询以补齐未完成的部分；本次问询已返回的部分结果仍然可用。",
        traceId
      );
    }
    default:
      break;
  }

  // 无可用动作：按 retryable 与类别给出保守指引。
  if (retryable === false) {
    if (category === "availability") {
      return withTrace(
        "本次问询暂不作重试安排；请将追踪编号交给负责人员确认后再决定后续操作。",
        traceId
      );
    }
    if (category === "capacity") {
      return withTrace(
        "本次问询暂不作重试安排；请等待并发释放或由负责人员协调后再决定后续操作。",
        traceId
      );
    }
    if (category === "unknown") {
      return withTrace(
        "本次问询暂不作重试安排；本次问询的失败原因尚未确认，请将追踪编号交给运维负责人查看已有追踪记录后再决定后续操作。",
        traceId
      );
    }
  }

  // Availability describes the dependency, not whether replaying a request is safe.
  if (category === "availability" && retryable !== true) {
    return withTrace("请将追踪编号交给运维负责人，确认服务状态和本次问询的执行结果。", traceId);
  }

  const base = CATEGORY_TEMPLATES[category].userAction;
  const seconds = delaySeconds(retryAfterMs);
  if (seconds !== undefined && (category === "availability" || category === "capacity")) {
    return withTrace(`${base}建议约 ${seconds} 秒后再试。`, traceId);
  }
  return withTrace(base, traceId);
}

function buildImpact(input: {
  category: InquiryFailureCategory;
  executionStatus: string | undefined;
}): string {
  const { category, executionStatus } = input;
  if (executionStatus === "unknown") return UNKNOWN_EXECUTION_IMPACT;
  if (executionStatus === "not_executed") {
    return "本次问询在执行前被拦截，受影响部分未产生数据结果。";
  }
  if (executionStatus === "failed") {
    return "本次问询已执行，但受影响部分未返回数据结果。";
  }
  // 既有执行状态合同只有 not_executed / failed / unknown；其它状态不得声称成功。
  return CATEGORY_TEMPLATES[category].impact;
}

/**
 * 显式来源判定：只有 `local` / `upstream` 才是**已知来源**。
 * 缺省或非法 origin **不**视为可信本地来源（按不可信处理）。
 */
function explicitOrigin(value: unknown): FeedbackOrigin | undefined {
  return value === "local" || value === "upstream" ? (value as FeedbackOrigin) : undefined;
}

function resolveCategory(context: InquiryFeedbackContext): InquiryFailureCategory {
  if (explicitOrigin(context.origin) !== "local") {
    // 上游（或来源不明）类别不可信：只保留显式的粗粒度 availability/unsupported，
    // 授权/认证/输入/治理一律降级为 unknown，绝不据其声称本地失败原因。
    if (
      typeof context.category === "string" &&
      (UPSTREAM_ALLOWED_CATEGORIES as readonly string[]).includes(context.category)
    ) {
      return context.category as InquiryFailureCategory;
    }
    const reason = normalizeReason(context.reason);
    if (reason && UPSTREAM_TRUSTED_REASONS.has(reason)) {
      const mapped = ownProperty(LOCAL_REASON_CATEGORY, reason);
      if (mapped === "unsupported" || mapped === "availability") return mapped;
    }
    return "unknown";
  }
  if (isTrustedCategory(context.category)) {
    return context.category;
  }
  const rawReason = typeof context.reason === "string" ? context.reason.trim() : "";
  if (rawReason === "explicit_table_required:<empty>") return "input";
  const reason = normalizeReason(context.reason);
  if (!reason) return "unknown";
  const mapped = ownProperty(LOCAL_REASON_CATEGORY, reason);
  return typeof mapped === "string" ? (mapped as InquiryFailureCategory) : "unknown";
}

/**
 * 本地可信理由码 → 类别（精确查表）。供拒绝响应调用方保持与反馈模板同一分类口径；
 * 表外一律 `unknown`，绝不做任意文本/子串猜测。
 */
export function classifyLocalReasonCategory(reason: unknown): InquiryFailureCategory {
  try {
    if (typeof reason !== "string") return "unknown";
    const rawReason = reason.trim();
    if (rawReason === "explicit_table_required:<empty>") return "input";
    const normalized = normalizeReason(reason);
    if (!normalized) return "unknown";
    const mapped = ownProperty(LOCAL_REASON_CATEGORY, normalized);
    return typeof mapped === "string" ? (mapped as InquiryFailureCategory) : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * 已生成反馈的**私有出处登记**。
 *
 * 只有**本模块自己生成且已冻结**的反馈对象才允许其文案原样进入公开信封；
 * 外部传入的 `userMessage` / `impact` / `userAction` 一律不采信（防注入）。
 *
 * 用 `WeakSet`（对象身份）而不是全局字符串集合：
 * - 不会为每个错误累计一条**永久保留**的字符串（无无界全局状态）；
 * - 冻结对象无法被改写，因此「生成后再注入文本」不成立。
 */
const GENERATED_FEEDBACKS: WeakSet<object> = new WeakSet<object>();

/** 冻结并登记生成态反馈。 */
function freezeGeneratedFeedback(feedback: InquiryFeedback): InquiryFeedback {
  const frozen = Object.freeze({ ...feedback });
  GENERATED_FEEDBACKS.add(frozen);
  return frozen;
}

GENERATED_FEEDBACKS.add(FALLBACK_INQUIRY_FEEDBACK);

function buildFeedbackUnsafe(context: InquiryFeedbackContext): InquiryFeedback {
  const category = resolveCategory(context);
  const template = CATEGORY_TEMPLATES[category];
  // 只有**显式已知来源**的上下文才是可信的本地事实；来源不明时不采信其恢复/下一步。
  const trustedContext = explicitOrigin(context.origin) !== undefined;
  const recovery = trustedContext && isPlainObject(context.recovery) ? (context.recovery as InquiryRecoveryLike) : null;
  const nextStep = trustedContext && isPlainObject(context.nextStep) ? (context.nextStep as InquiryNextStepLike) : null;
  const retryable = trustedContext && typeof context.retryable === "boolean" ? context.retryable : undefined;
  const executionStatus =
    typeof recovery?.executionStatus === "string" ? recovery.executionStatus : undefined;
  const explicitTraceId = safeTraceId(context.traceId);
  // 上游来源：追踪编号**只**取本地调用方显式提供的 context.traceId；
  // 绝不采信上游正文（或上游回传的恢复结构）里的追踪编号。
  const traceId =
    explicitOrigin(context.origin) === "upstream"
      ? explicitTraceId
      : (explicitTraceId ?? safeTraceId(recovery?.traceId));
  const retryAfterMs = safeNumber(context.retryAfterMs, 0, 3_600_000);

  const conflict = guidanceConflict({
    recovery: actionKind(recovery?.action),
    nextStep: actionKind(nextStep?.action),
    retryable
  });

  const feedback: InquiryFeedback = {
    version: INQUIRY_FEEDBACK_VERSION,
    category,
    userMessage: template.userMessage,
    impact: buildImpact({ category, executionStatus }),
    userAction: buildUserAction({
      category,
      recovery,
      nextStep,
      retryable,
      retryAfterMs,
      traceId,
      conflict,
      executionStatus
    })
  };
  // Keep this message local. The shared public-code set is also used to
  // filter upstream envelopes, which must not impersonate the detail reader.
  if (explicitOrigin(context.origin) === "local" && context.reason === "raw_detail_execution_unavailable") {
    if (category === "availability") feedback.userMessage = "本次明细未完成。";
    if (category === "unknown") {
      feedback.userMessage = "本次明细未完成，发送前校验未通过。";
      feedback.userAction = withTrace("请交由运维人员核对本次请求的追踪记录。", traceId);
    }
  }
  if (explicitOrigin(context.origin) === "local") {
    const rawReason = typeof context.reason === "string" ? context.reason.trim() : "";
    const normReason = normalizeReason(context.reason);
    if ((rawReason === "aggregate_join_fanout" || rawReason === "aggregate_self_reference" || rawReason === "aggregate_missing_source"
      || rawReason === "aggregate_missing_column" || rawReason === "aggregate_measure_in_expr")
      && !conflict && category === "input"
      && recovery?.action === "fix_input" && executionStatus === "failed") {
      const hint = aggregateHints[rawReason];
      feedback.userMessage = hint.message;
      feedback.userAction = withTrace(hint.action, traceId);
    } else if (normReason === "begin_not_available" && !conflict && actionKind(recovery?.action) === "none" && actionKind(nextStep?.action) === "none") {
      feedback.userMessage = "当前未启用问询上报。";
      feedback.impact = "本次上报未提交，已有授权查询仍可使用。";
      feedback.userAction = withTrace("可直接使用当前身份已获授权的数据工具继续原问询，无需先启用问询上报。", traceId);
    } else if (rawReason === UNQUALIFIED_SEGMENT) {
      feedback.category = "input";
      feedback.userMessage = "查询分段缺少来源名称。";
      feedback.impact = "本次查询未执行，未返回数据。";
      feedback.userAction = withTrace(SEGMENT_REPAIR, traceId);
    } else if (rawReason === "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped") {
      feedback.category = "input";
      feedback.userMessage = "当前数据源受行权限保护，查询不允许在 measures 中使用自定义表达式（expr）。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请先调用 lucy_read_source 查看该数据源已声明的指标名（measures），改用已声明指标名称重新发起 lucy_query，不要在 measures 中传入 expr。", traceId);
    } else if (rawReason === "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped") {
      feedback.category = "input";
      feedback.userMessage = "当前数据源受行权限保护，measures 中的自定义表达式（expr）未通过受控语法或可见字段安全校验。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请先调用 lucy_read_source 确认可见字段，使用白名单顶层聚合表达式（不含子查询、窗口函数、注释或不可见字段）重新构造 lucy_query，或改用已声明指标名。", traceId);
    } else if (rawReason === "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect") {
      feedback.category = "input";
      feedback.userMessage = "measures 表达式中使用了目标数据库方言不支持或尚未验证的函数或类型转换。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请改用跨方言通用的聚合与标量函数（如 SUM / COUNT / AVG / COALESCE / NULLIF / CASE WHEN / CAST AS DECIMAL）后重新发起 lucy_query。", traceId);
    } else if (rawReason === "invalid_arguments:lucy_query:filters_string_forbidden_on_scoped") {
      feedback.category = "input";
      feedback.userMessage = "当前数据源受行权限保护，查询不允许使用字符串形态的 filters 条件。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请将 filters 改为结构化条件数组（field / op / value）后重新发起 lucy_query，可先调用 lucy_read_source 确认可用字段名。", traceId);
    } else if (rawReason === "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped") {
      feedback.category = "input";
      feedback.userMessage = "当前数据源受行权限保护，字符串形态的 filters 条件未通过受控语法或可见字段安全校验。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请改用受控结构化 filters 条件（field / op / value 或受控 and/or 组合），避免子查询、函数调用、列间比较或不可见字段，再重新发起 lucy_query。", traceId);
    } else if (rawReason === "invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped") {
      feedback.category = "input";
      feedback.userMessage = "filters 条件中的字面量值包含受限字符、非法通配符、空值或超限数值，已被安全拦截。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请检查并修正过滤字面量（移除反斜杠、控制字符、未验证方言中的单引号或非法通配符；判空请使用 is_null / is_not_null），然后重新发起 lucy_query。", traceId);
    } else if (rawReason === "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped") {
      feedback.category = "input";
      feedback.userMessage = "当前数据源受行权限保护，filters 过滤树结构超出受控深度、叶子数量限制或包含无效/不可见字段。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请简化 filters 过滤树（嵌套深度不超过 3、叶子总数不超过 20、in 和 not_in 每个条件限 1 至 32 项、仅引用 lucy_read_source 返回的可见字段与合法运算符）后重新发起 lucy_query。", traceId);
    } else if (filterValuesIssue(rawReason)) {
      const overflow = filterValuesIssue(rawReason) === "overflow";
      feedback.category = "input";
      feedback.userMessage = overflow ? "in 或 not_in 条件的值超过 32 项上限。" : "in 或 not_in 条件缺少非空值数组。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果。";
      feedback.userAction = withTrace(overflow
        ? "请保留完整筛选范围。若值来自同一连接内已声明的关联，请在同一查询中直接用关联表字段过滤。否则请确认可否缩小范围，不要截断或分批拼接。"
        : "请用 values 数组提供 1 至 32 项，再发起查询。", traceId);
    } else if (rawReason === "invalid_arguments:lucy_query:filters_op_unsupported") {
      feedback.category = "input";
      feedback.userMessage = "filters 条件使用了不支持的过滤运算符。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请在 filters 的 op 中使用受支持的运算符（eq、ne、gt、gte、lt、lte、in、not_in、contains、like、starts_with、ends_with、is_null、is_not_null）；区间条件请改用 gte 与 lt 组合，不要使用 between，然后重新发起查询。", traceId);
    } else if (rawReason === "invalid_arguments:lucy_query:dimensions_items_must_be_objects") {
      feedback.category = "input";
      feedback.userMessage = "dimensions 数组中的每一项必须是对象。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请将 dimensions 改为对象数组，例如 {\"field\":\"source.field\"}（可选 name/granularity）；不要使用裸字符串，然后重新发起查询。", traceId);
    } else if (normReason === "row_policy_query_shape_forbidden") {
      feedback.category = "input";
      feedback.userMessage = "当前数据源受行权限保护，单次 lucy_query 不支持子查询、未声明跨连接/JOIN、自定义 FROM 或跨多源等查询形态。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规单源查询。";
      feedback.userAction = withTrace("请将查询改写为单源结构化 lucy_query（可先用 lucy_read_source 确认目标源字段与指标），移除子查询/JOIN/自定义 FROM 等不受支持形态或使用裸 SQL。", traceId);
    } else if (
      rawReason === "invalid_arguments:lucy_query:query_shape_unsupported" ||
      rawReason === "invalid_arguments:lucy_explain_query:query_shape_unsupported"
    ) {
      feedback.category = "input";
      feedback.userMessage = "本次查询使用了子查询、未声明 JOIN 或自定义 FROM 等不受支持的查询形态，查询在执行前被拦截。";
      feedback.impact = "本次查询未下发至下游引擎，不影响已授权数据的正常查询。";
      feedback.userAction = withTrace("请改写为单来源结构化查询（使用 measures、dimensions、filters 等受支持参数），移除子查询、JOIN 或自定义 FROM 后重试。", traceId);
    } else if (normReason === "raw_query_forbidden") {
      feedback.category = "input";
      feedback.userMessage = "本次查询携带了原始 SQL 参数，当前接口不支持直接执行原始 SQL。";
      feedback.impact = "本次查询在执行前被拦截，未下发至数据库，数据未发生变化。";
      feedback.userAction = withTrace("请移除 query/sql 参数，改用 lucy_query 的结构化参数（measures、dimensions、filters 等），或先调用 lucy_read_source 查看可用字段与指标后重新发起。", traceId);
    } else if (typeof normReason === "string" && READONLY_VIOLATION_REASONS.has(normReason)) {
      feedback.category = "input";
      feedback.userMessage = "本次查询包含写操作或非只读语句，已被只读安全守卫拒绝。";
      feedback.impact = "本次语句未执行，未下发至数据库，数据未发生变化。";
      feedback.userAction = withTrace("请仅提交只读查询（SELECT），移除 INSERT/UPDATE/DELETE/DDL 等写操作或非只读语句后重新发起 lucy_query。", traceId);
    } else if (normReason === "hive_sql_not_readonly") {
      feedback.category = "input";
      feedback.userMessage = "本次查询包含写操作或非只读 SQL，已被 Hive 只读安全守卫拒绝。";
      feedback.impact = "本次语句未执行，数据未发生变化。";
      feedback.userAction = withTrace("请移除写操作或非只读语句，仅使用受支持的只读查询形态后重新发起。", traceId);
    } else if (normReason === "metric_not_found") {
      feedback.category = "input";
      feedback.userMessage = "未找到可见的已认证指标（指标不存在或当前不可见）。";
      feedback.impact = "本次指标查询未返回结果。";
      feedback.userAction = withTrace("请先调用 metric_search 查看当前可见的已认证指标名称，确认指标 ID 后再调用 metric_get；不要重复使用同一指标 ID。", traceId);
    } else if (normReason === "field_not_exposed") {
      feedback.category = "authorization";
      feedback.userMessage = "请求引用的字段当前不可见或不在当前来源的可用列中，查询在执行前被拦截。";
      feedback.impact = "本次查询未下发至下游引擎，不影响已授权数据的正常查询。";
      feedback.userAction = withTrace("请先调用 lucy_read_source 查看当前可见字段，修正字段引用后重新发起 lucy_query；若确需该字段，请向负责人员确认字段访问范围。", traceId);
    } else if (rawReason === "explicit_table_required:<empty>") {
      feedback.category = "input";
      feedback.userMessage = "本次查询未指明要查询的数据来源或字段。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果。";
      feedback.userAction = withTrace("请指明 connectionId 与 sourceName，或使用 source.field / source.measure 形式的限定引用后重新发起问询。", traceId);
    } else if (normReason === "source_ambiguity_gate" && feedback.category === "input") {
      feedback.userMessage = "本次查询的来源无法唯一确定，或引用了跨连接或无法解析的来源，查询在执行前被拦截。";
      feedback.impact = "本次查询未下发至下游引擎，不影响已授权数据的正常查询。";
      feedback.userAction = withTrace("请按返回的 usableTargets 将查询改写为单来源（单连接）结构化查询，或补全 source.field 形式的限定引用后重试。", traceId);
    } else if (normReason === "row_policy_requires_wrapped_tool") {
      feedback.category = "authorization";
      feedback.userMessage = "当前数据源受行权限保护，不允许直接调用未包装的上游元数据工具。";
      feedback.impact = "本次调用在执行前被拦截，不影响已授权数据源的合规查询与受控元数据读取。";
      feedback.userAction = withTrace(
        context.toolProfile === "canonical"
          ? "请改用受控元数据工具（data_catalog_list / data_schema_get）或受控查询工具 data_query_run，不要继续重试未包装上游工具。"
          : "请改用受控元数据工具（lucy_catalog / lucy_read_source / lucy_freshness）或受控查询工具 lucy_query，不要继续重试未包装上游工具。",
        traceId);
    } else if (normReason === "scoped_metadata_projection_failed") {
      feedback.category = "governance";
      feedback.userMessage = "受限数据源的只读元数据安全投影校验未通过，系统已按安全策略阻断本次响应。";
      feedback.impact = "本次元数据读取未返回结果，以防止未授权数据或异常载荷暴露。";
      feedback.userAction = withTrace("请勿直接重试同一请求，将追踪编号交给治理负责人检查语义源配置与元数据投影告警。", traceId);
    } else if (normReason === "ambiguous_order_by_alias") {
      feedback.category = "input";
      feedback.userMessage = "排序字段命中了存在歧义或含点号碰撞的别名声明，查询在执行前被拦截。";
      feedback.impact = "本次查询未下发至下游引擎，不影响已授权数据的正常查询。";
      feedback.userAction = withTrace("请为维度或度量声明唯一且不含点号的别名，或在 order_by 中直接改用完整的规范字段（source.column）后重试。", traceId);
    } else if (normReason === "unsupported_order_by_alias_granularity") {
      feedback.category = "input";
      feedback.userMessage = "当前排序引用了带时间粒度（granularity）的维度别名，暂不支持直接按该别名排序。";
      feedback.impact = "本次查询未下发至下游引擎，不影响已授权数据的正常查询。";
      feedback.userAction = withTrace("请改用未带时间粒度的维度字段、度量别名排序，或移除该排序项后重试。", traceId);
    } else if (normReason === "invalid_order_by_field") {
      feedback.category = "input";
      feedback.userMessage = "排序字段在当前查询中未被识别为有效的维度或度量。";
      feedback.impact = "本次查询未返回结果，请修正排序字段后重新发起。";
      feedback.userAction = withTrace("请确认 order_by 中的字段为当前查询已声明的维度/度量别名或完整规范字段（source.column）后重试。", traceId);
    } else if (normReason === "invalid_filter_field") {
      feedback.category = "input";
      feedback.userMessage = "filters 中引用了当前来源不存在的字段名，查询在执行前被拦截。";
      feedback.impact = "本次查询未下发至下游引擎，不影响已授权数据的正常查询。";
      feedback.userAction = withTrace(fieldDiscoveryAction("filters[].field"), traceId);
    } else if (normReason === "filter_field_is_segment") {
      feedback.category = "input";
      feedback.userMessage = "filters 中引用了语义 segment 名称；segment 不能作为过滤字段使用。";
      feedback.impact = "本次查询未下发至下游引擎，不影响已授权数据的正常查询。";
      feedback.userAction = withTrace("请改用 segments 参数（例如 segments: [\"<source>.valid_rows\"]）表达该过滤条件，不要把 segment 名称写进 filters[].field。", traceId);
    } else if (normReason === "granularity_type_mismatch") {
      feedback.category = "input";
      feedback.userMessage = "维度字段不是 time 类型列（例如整型年份提取），不能叠加时间粒度（granularity）。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请移除该维度的 granularity 直接分组，或改用 time 类型时间列并设置 granularity 后重新发起 lucy_query。", traceId);
    } else if (normReason === "invalid_measure_field") {
      feedback.category = "input";
      feedback.userMessage = "measures 中引用了目标来源未声明的指标名，查询在执行前被拦截。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace(fieldDiscoveryAction("measures"), traceId);
    } else if (normReason === "invalid_dimension_field") {
      feedback.category = "input";
      feedback.userMessage = "dimensions 中引用了目标来源不存在的维度列，查询在执行前被拦截。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace(fieldDiscoveryAction("dimensions[].field"), traceId);
    } else if (normReason === "measures_expr_subquery_forbidden") {
      feedback.category = "input";
      feedback.userMessage = "measures 中的自定义表达式（expr）包含子查询（SELECT），查询在执行前被拦截。";
      feedback.impact = "本次查询在执行前被拦截，未返回数据结果，不影响已授权数据源的合规查询。";
      feedback.userAction = withTrace("请改用 lucy_read_source 返回的已声明指标名，或改写为不含子查询的聚合表达式后再发起 lucy_query。", traceId);
    }

  }
  if (explicitOrigin(context.origin) === "local" && context.canonicalQuerySchema && category === "input" &&
    (context.reason === "explicit_table_required" || context.reason === "invalid_dimension_field" ||
      context.reason === "invalid_measure_field" || context.reason === "invalid_arguments:lucy_query:measures_required")) {
    feedback.userAction = withTrace(databaseDefinitionGuide(context.canonicalQuerySchema === "listed"), traceId);
  }
  if (traceId) feedback.traceId = traceId;
  return freezeGeneratedFeedback(feedback);
}

/**
 * 生成失败反馈。**永不抛出**：任何异常退回最小固定中文反馈。
 *
 * `origin` 必须是**显式**的 `local` / `upstream`：缺省或非法来源**不**视为可信本地，
 * 也不采信上下文里的恢复/下一步指引。
 */
export function buildInquiryFeedback(context?: InquiryFeedbackContext | null): InquiryFeedback {
  try {
    if (!isPlainObject(context)) return FALLBACK_INQUIRY_FEEDBACK;
    return buildFeedbackUnsafe(context as InquiryFeedbackContext);
  } catch {
    try {
      const traceId = safeTraceId((context as InquiryFeedbackContext | null | undefined)?.traceId);
      return traceId
        ? freezeGeneratedFeedback({ ...FALLBACK_INQUIRY_FEEDBACK, traceId })
        : FALLBACK_INQUIRY_FEEDBACK;
    } catch {
      return FALLBACK_INQUIRY_FEEDBACK;
    }
  }
}

/**
 * 上游来源的失败反馈：**不信任**上游的 `data.reason` 或原始文本，
 * 只给粗粒度或未知的说明，绝不声称「授权失败」或某个具体本地失败原因。
 */
export function buildUpstreamInquiryFeedback(context?: InquiryFeedbackContext | null): InquiryFeedback {
  try {
    const base = isPlainObject(context) ? (context as InquiryFeedbackContext) : {};
    return buildFeedbackUnsafe({
      ...base,
      origin: "upstream",
      category: base.category
    });
  } catch {
    return FALLBACK_INQUIRY_FEEDBACK;
  }
}

/**
 * 反馈载荷清洗：只保留契约字段，动态字段走白名单。
 * **外部传入的文案不被采信**：只有本模块生成过（冻结且登记在册）的反馈才原样保留，
 * 否则一律回落到该类别的固定模板。
 */
export function sanitizeInquiryFeedback(feedback: InquiryFeedback | null | undefined): InquiryFeedback {
  try {
    const category = isTrustedCategory(feedback?.category) ? feedback.category : "unknown";
    const template = CATEGORY_TEMPLATES[category];
    const generated = isPlainObject(feedback) && GENERATED_FEEDBACKS.has(feedback);
    const out: InquiryFeedback = {
      version: INQUIRY_FEEDBACK_VERSION,
      category,
      userMessage: generated ? feedback!.userMessage : template.userMessage,
      impact: generated ? feedback!.impact : template.impact,
      userAction: generated ? feedback!.userAction : template.userAction
    };
    const traceId = safeTraceId(feedback?.traceId);
    if (traceId) out.traceId = traceId;
    return out;
  } catch {
    return { ...FALLBACK_INQUIRY_FEEDBACK };
  }
}

/** 判定载荷是否为失败形状（用于成功路径 no-op）。 */
export function isFailurePayload(payload: unknown): boolean {
  if (!isPlainObject(payload)) return false;
  const error = payload.error;
  if (isPlainObject(error)) return true;
  if (typeof error === "string" && error.length > 0) return true;
  if (payload.ok === false) return true;
  const result = payload.result;
  if (isPlainObject(result) && result.isError === true) return true;
  return false;
}

export interface FeedbackProjectionOptions {
  /** 调用方已判定为失败，但载荷形状无法自动识别时置 true（如预算停止：result 无 isError）。 */
  assumeFailure?: boolean;
  /**
   * 载荷来源。
   * **只有显式 `local` 才视为可信本地信封**；缺省或非法值按不可信（上游）处理，
   * 不保留本地机器字段。
   */
  origin?: FeedbackOrigin;
}

/* ------------------------------------------------------------------ *
 * 公开信封清洗（CR-01）
 * ------------------------------------------------------------------ */

/** 安全公开文本（非诊断、无注入字符）。 */
function safePublicText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (!SAFE_PUBLIC_TEXT.test(value)) return undefined;
  return value;
}

/**
 * 安全公开值：递归校验字符串/数字/布尔/数组/普通对象。
 * 超过深度或键数上限视为不可安全公开（防循环与超大结构）。
 */
function safePublicValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return undefined;
  if (value === null) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return safePublicText(value);
  if (Array.isArray(value)) {
    if (value.length > 200) return undefined;
    const out: unknown[] = [];
    for (const item of value) {
      const safe = safePublicValue(item, depth + 1);
      if (safe === undefined) continue;
      out.push(safe);
    }
    return out;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).slice(0, 100);
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      if (!SAFE_PUBLIC_TEXT.test(key)) continue;
      const safe = safePublicValue(value[key], depth + 1);
      if (safe === undefined) continue;
      out[key] = safe;
    }
    return out;
  }
  return undefined;
}

/** 按类型给出固定安全占位（上游不可信标量）。 */
function upstreamPlaceholder(value: unknown): unknown {
  if (value === null) return null;
  if (Array.isArray(value)) return [];
  if (typeof value === "number") return 0;
  if (typeof value === "boolean") return false;
  if (typeof value === "string") return UPSTREAM_SCALAR_PLACEHOLDER;
  return undefined;
}

/**
 * 单个数据字段的安全化 —— **上游（不可信）**：按字段名走白名单 + 取值校验。
 * 除已知公开码与公开枚举外，自由文本与自由结构一律不保留。
 */
function scrubUpstreamValue(key: string, value: unknown): unknown {
  switch (key) {
    case "reason":
    case "detail_reason": {
      // 上游：只保留**已知公开码**，其它一律丢弃（绝不回显异常正文）。
      return isKnownPublicCode(value) ? value : undefined;
    }
    case "code": {
      if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
      return isKnownPublicCode(value) ? value : undefined;
    }
    case "retryable": {
      return typeof value === "boolean" ? value : undefined;
    }
    case "retryAfterMs": {
      return safeNumber(value, 0, 3_600_000);
    }
    case "max_inflight": {
      return safeNumber(value, 1, 1024);
    }
    case "traceId": {
      // 上游（不可信）：**绝不**回显上游原始追踪编号。
      // 上游给出的任意「安全形态」字符串也可能是上游内部诊断／私有标识，
      // 不能仅因为匹配 SAFE_TRACE_ID 就当成可信 Lucy 追踪编号。
      // 反馈里的追踪编号只来自本地调用方显式提供的上下文（见 buildFeedbackUnsafe）。
      return undefined;
    }
    case "owner": {
      return typeof value === "string" && PUBLIC_OWNER_ENUM.has(value) ? value : undefined;
    }
    case "action": {
      return typeof value === "string" && PUBLIC_ACTION_ENUM.has(value) ? value : undefined;
    }
    case "executionStatus": {
      return typeof value === "string" && PUBLIC_EXECUTION_STATUS_ENUM.has(value) ? value : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * 单个数据字段的安全化 —— **本地可信**：字段/来源感知。
 *
 * - 本地可信机器字段（不透明凭据、`recovery`、`next_step`、已授权修复参数、`_meta.lucy`）
 *   **整棵子树原样保留**：不截断、不改写、不丢弃，也不受通用字符/长度策略约束。
 * - 其余本地公开标量按既有白名单取值。
 * - 不在公开合同内的本地原始诊断容器（`rawError` / `stack` / 自由文本等）仍然丢弃。
 */
function scrubLocalValue(key: string, value: unknown): unknown {
  if (LOCAL_EXACT_SUBTREE_KEYS.has(key)) return deepCopyExact(value, new WeakSet<object>());
  switch (key) {
    case "reason":
    case "detail_reason": {
      // 本地生产者已过滤的公开码：保留原样（不改写公开码），但必须是安全码形态。
      return typeof value === "string" && SAFE_PUBLIC_CODE.test(value.trim()) ? value : undefined;
    }
    case "code": {
      if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
      return typeof value === "string" && SAFE_PUBLIC_CODE.test(value.trim()) ? value : undefined;
    }
    case "retryable":
    case "continuable": {
      return typeof value === "boolean" ? value : undefined;
    }
    case "retryAfterMs": {
      return safeNumber(value, 0, 3_600_000);
    }
    case "max_inflight": {
      return safeNumber(value, 1, 1024);
    }
    case "max": {
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    }
    case "traceId": {
      return safeTraceId(value);
    }
    case "owner": {
      return typeof value === "string" && PUBLIC_OWNER_ENUM.has(value) ? value : undefined;
    }
    case "action": {
      return typeof value === "string" && PUBLIC_ACTION_ENUM.has(value) ? value : undefined;
    }
    case "executionStatus": {
      return typeof value === "string" && PUBLIC_EXECUTION_STATUS_ENUM.has(value) ? value : undefined;
    }
    case "phase":
    case "mode":
    case "hint":
    case "capacityScope": {
      return typeof value === "string" && SAFE_PUBLIC_TEXT.test(value) ? value : undefined;
    }
    case "source": {
      // 已授权的可修复来源标识：原样保留。
      return typeof value === "string" ? value : undefined;
    }
    case "requiredFilterColumns":
    case "usableTargets":
    case "hints": {
      // 已授权的修复参数：逐项原样保留（非字符串项丢弃）。
      if (!Array.isArray(value)) return undefined;
      const out: string[] = [];
      for (const item of value) {
        if (typeof item === "string") out.push(item);
      }
      return out;
    }
    default:
      return undefined;
  }
}

/**
 * 清洗 `data` / `structuredContent` / `_meta.lucy` 等对象型载荷。
 * - 旧反馈字段被丢弃（由调用方写入新的固定反馈）。
 * - 上游：非对象诊断替换为固定安全占位；对象只保留已知公开码与枚举。
 * - 本地：保留已授权的修复/续查字段与安全值（可信机器字段原样保留）。
 */
function scrubDataObject(
  data: Record<string, unknown>,
  origin: FeedbackOrigin,
  allowedKeys: ReadonlySet<string> = SAFE_DATA_KEYS
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(data)) {
    if (key === "feedback") continue;
    if (!allowedKeys.has(key)) continue;
    const value = data[key];
    const safe = origin === "local" ? scrubLocalValue(key, value) : scrubUpstreamValue(key, value);
    if (safe === undefined) continue;
    out[key] = safe;
  }
  return out;
}

/**
 * `_meta` 清洗：
 * - 本地：保留既有可信公开元数据层级 `_meta.lucy`（字段与取值按本地机器字段规则），
 *   **不**整体搬运不可信 `_meta`，也不产出「来自其它白名单的空对象」。
 * - 上游：只保留已知公开码与枚举（`lucy` 子树不在公开合同内，整体丢弃）。
 */
function scrubMetaObject(value: unknown, origin: FeedbackOrigin): Record<string, unknown> | undefined {
  if (!isPlainObject(value)) return undefined;
  if (origin !== "local") {
    const scrubbed = scrubDataObject(value, "upstream");
    return Object.keys(scrubbed).length > 0 ? scrubbed : undefined;
  }
  const out: Record<string, unknown> = {};
  const lucy = safeOwn(value, "lucy");
  if (isPlainObject(lucy)) {
    const lucyOut = scrubDataObject(lucy, "local", LOCAL_MACHINE_KEYS);
    if (Object.keys(lucyOut).length > 0) out.lucy = lucyOut;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 清洗任意形态的 data 载体（对象 / 标量 / 数组 / 缺失）。 */
function scrubDataCarrier(data: unknown, origin: FeedbackOrigin): unknown {
  if (isPlainObject(data)) {
    return scrubDataObject(data, origin, origin === "local" ? LOCAL_MACHINE_KEYS : SAFE_DATA_KEYS);
  }
  if (origin === "local") {
    // 本地安全标量保持原样（CR-01：本地安全数据不变）。
    return data;
  }
  return upstreamPlaceholder(data);
}

/** 人类可见的中文文本：原因 + 影响 + 下一步。 */
function renderVisibleText(feedback: InquiryFeedback): string {
  return `${feedback.userMessage}${feedback.impact}下一步：${feedback.userAction}`;
}

/** 判断一段文本是否为「既有机器载荷」（可解析的 JSON 对象且含已知机器键）。 */
function parseMachinePayload(text: unknown): Record<string, unknown> | undefined {
  if (typeof text !== "string") return undefined;
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (!isPlainObject(parsed)) return undefined;
  const keys = Object.keys(parsed);
  if (keys.length === 0) return parsed;
  return keys.some((key) => MACHINE_PAYLOAD_KEYS.has(key)) ? parsed : undefined;
}

/**
 * 渲染工具内容文本：
 * - 本地既有机器载荷：保持可解析，保留安全键与 token，并追加三段中文文本。
 * - 其它情况（纯英文／原始诊断）：**替换**为同一份中文反馈，不追加原文。
 */
function renderContentText(text: unknown, feedback: InquiryFeedback, origin: FeedbackOrigin): string {
  if (origin === "local") {
    const machine = parseMachinePayload(text);
    if (machine) {
      const scrubbed = scrubDataObject(machine, origin, LOCAL_MACHINE_KEYS);
      scrubbed.userMessage = feedback.userMessage;
      scrubbed.impact = feedback.impact;
      scrubbed.userAction = feedback.userAction;
      try {
        return JSON.stringify(scrubbed);
      } catch {
        return renderVisibleText(feedback);
      }
    }
  }
  return renderVisibleText(feedback);
}

/** 清洗工具内容数组：文本换中文；非文本内容仅本地保留。 */
function scrubContent(content: unknown, feedback: InquiryFeedback, origin: FeedbackOrigin): unknown {
  if (!Array.isArray(content)) return undefined;
  const out: unknown[] = [];
  for (const item of content) {
    if (!isPlainObject(item)) continue;
    const type = item.type;
    if (type === "text") {
      const text = renderContentText(item.text, feedback, origin);
      out.push({ type: "text", text });
      continue;
    }
    if (origin !== "local") {
      // 上游的非文本内容不视为已确认安全的本地公开内容。
      continue;
    }
    const safeItem = safePublicValue(item);
    if (safeItem === undefined) continue;
    out.push(safeItem);
  }
  return out;
}

/**
 * 清洗承载节点（result / error）：
 * - `message` 替换为中文可见文本（保留数字 `code`）。
 * - `content` 文本换中文。
 * - `data` / `structuredContent` / `_meta` 走白名单。
 * - 其它诊断字段（SQL/堆栈/路径/主机等）一律丢弃。
 */
function scrubCarrierNode(
  node: Record<string, unknown>,
  feedback: InquiryFeedback,
  origin: FeedbackOrigin
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(node)) {
    if (!SAFE_NODE_KEYS.has(key)) continue;
    const value = node[key];
    switch (key) {
      case "message": {
        out.message = renderVisibleText(feedback);
        break;
      }
      case "code": {
        if (typeof value === "number" && Number.isFinite(value)) out.code = value;
        else if (isKnownPublicCode(value)) out.code = value;
        break;
      }
      case "isError": {
        if (typeof value === "boolean") out.isError = value;
        break;
      }
      case "content": {
        const content = scrubContent(value, feedback, origin);
        if (content !== undefined) out.content = content;
        break;
      }
      case "data": {
        out.data = scrubDataCarrier(value, origin);
        break;
      }
      case "structuredContent": {
        out.structuredContent = scrubDataCarrier(value, origin);
        break;
      }
      case "_meta": {
        const meta = scrubMetaObject(value, origin);
        if (meta !== undefined) out._meta = meta;
        break;
      }
      case "resources": {
        // 只有已确认安全的本地公开内容才保留；上游失败资源一律丢弃。
        if (origin !== "local") break;
        const safe = safePublicValue(value);
        if (safe !== undefined) out.resources = safe;
        break;
      }
      default: {
        const safe = origin === "local" ? scrubLocalValue(key, value) : scrubUpstreamValue(key, value);
        if (safe === undefined) break;
        out[key] = safe;
        break;
      }
    }
  }
  return out;
}

/** 是否是 JSON-RPC 信封。 */
function isJsonRpcEnvelope(payload: Record<string, unknown>): boolean {
  return payload.jsonrpc === "2.0";
}

/**
 * 把反馈注入既有承载结构，并把人类可见文本改写为同一份中文反馈：
 * - JSON-RPC 承载节点 = `result` / `error` 对象；反馈进入承载节点的 `data`。
 * - 承载节点 `data` 已被**非对象**占用（null／标量／数组）时，**原样保留** `data`，反馈落在承载节点平级。
 * - 承载节点没有 `data` 时，新建 `data: { feedback }`。
 * - 非 JSON-RPC 形状（准入失败等）→ 顶层 `feedback`，保留 `error` / `detail` / `ok` 形状。
 * - 成功形状 → **原样返回**（no-op）。
 * - 不修改入参。
 */
export function projectInquiryFeedback(
  payload: unknown,
  feedback: InquiryFeedback,
  options?: FeedbackProjectionOptions
): unknown {
  try {
    if (!isPlainObject(payload)) return payload;
    const assumeFailure = options?.assumeFailure === true;
    if (!assumeFailure && !isFailurePayload(payload)) return payload;

    const safeFeedback = sanitizeInquiryFeedback(feedback);
    // 只有显式 `local` 才是可信本地信封；缺省按不可信来源处理。
    const origin: FeedbackOrigin = options?.origin === "local" ? "local" : "upstream";
    const jsonRpc = isJsonRpcEnvelope(payload);

    const out: Record<string, unknown> = {};
    for (const key of Object.keys(payload)) {
      if (key === "feedback") continue;
      const value = payload[key];
      if (key === "result" && isPlainObject(value)) {
        out.result = scrubCarrierNode(value, safeFeedback, origin);
        continue;
      }
      if (key === "error" && isPlainObject(value)) {
        out.error = scrubCarrierNode(value, safeFeedback, origin);
        continue;
      }
      if (key === "error" && typeof value === "string") {
        // 非 RPC 的错误文本：字段类型不变，文本换成中文。
        out.error = renderVisibleText(safeFeedback);
        continue;
      }
      if (key === "detail" && typeof value === "string") {
        out.detail = renderVisibleText(safeFeedback);
        continue;
      }
      if (key === "ok" && typeof value === "boolean") {
        out.ok = value;
        continue;
      }
      if (key === "jsonrpc" || key === "id") {
        out[key] = value;
        continue;
      }
      if ((key === "status" || key === "code") && typeof value === "number" && Number.isFinite(value)) {
        out[key] = value;
        continue;
      }
      // 其它顶层字段不进入公开失败信封。
    }

    if (!jsonRpc) {
      // 非 RPC 形状：反馈在**顶层**，不塞进 error.data。
      out.feedback = safeFeedback;
      return out;
    }

    const carrierKey = isPlainObject(out.result) ? "result" : isPlainObject(out.error) ? "error" : undefined;
    if (!carrierKey) {
      out.feedback = safeFeedback;
      return out;
    }
    const carrier = out[carrierKey] as Record<string, unknown>;
    if (isPlainObject(carrier.data)) {
      (carrier.data as Record<string, unknown>).feedback = safeFeedback;
    } else if (carrier.data === undefined) {
      carrier.data = { feedback: safeFeedback };
    } else {
      carrier.feedback = safeFeedback;
    }
    return out;
  } catch {
    // 投影失败：退回固定最小中文失败体，绝不回显原始诊断原文。
    return buildFixedFailureObject(payload);
  }
}

/* ------------------------------------------------------------------ *
 * 序列化入口
 * ------------------------------------------------------------------ */

/** 已知本地生产者固定错误前缀；只在其后是**已知公开码**时才提取。 */
const KNOWN_CODE_PREFIXES: readonly string[] = ["Access denied:", "Invalid arguments:"];

/**
 * 从本地可信载荷里提取**精确已知公开码**：
 * - `data.reason` / `data.code` / `data.detail_reason`（已知码）。
 * - `Access denied: <已知码>` / `Invalid arguments: <已知码>`（精确前缀 + 已知码）。
 * 绝不对任意异常文本做子串猜测。
 */
function extractKnownPublicCode(payload: unknown): string | undefined {
  if (!isPlainObject(payload)) return undefined;
  const candidates: unknown[] = [];
  const result = payload.result;
  if (isPlainObject(result)) {
    candidates.push(result.data);
    candidates.push(result.reason);
    candidates.push(result.code);
    candidates.push(result.detail_reason);
  }
  const error = payload.error;
  if (isPlainObject(error)) {
    candidates.push(error.data);
    candidates.push(error.code);
    candidates.push(error.detail_reason);
  }
  candidates.push(payload.data);
  candidates.push(payload.reason);
  candidates.push(payload.code);
  candidates.push(payload.detail_reason);

  for (const candidate of candidates) {
    if (!isPlainObject(candidate)) {
      const canonical = canonicalPublicCode(candidate);
      if (canonical) return canonical;
      continue;
    }
    for (const key of ["reason", "code", "detail_reason"]) {
      const value = candidate[key];
      const canonical = canonicalPublicCode(value);
      if (canonical) return canonical;
    }
  }

  // 已知固定前缀 + 精确已知码（仅本地生产者路径调用）。
  const texts: string[] = [];
  if (isPlainObject(error) && typeof error.message === "string") texts.push(error.message);
  if (isPlainObject(result) && Array.isArray(result.content)) {
    for (const item of result.content) {
      if (isPlainObject(item) && typeof item.text === "string") texts.push(item.text);
    }
  }
  for (const text of texts) {
    const exact = canonicalPublicCode(text);
    if (exact) return exact;
    const machine = parseMachinePayload(text);
    if (machine) {
      for (const key of ["reason", "code", "detail_reason"]) {
        const canonical = canonicalPublicCode(machine[key]);
        if (canonical) return canonical;
      }
    }
    for (const prefix of KNOWN_CODE_PREFIXES) {
      if (!text.startsWith(prefix)) continue;
      const rest = text.slice(prefix.length).trim();
      const canonical = canonicalPublicCode(rest);
      if (canonical) return canonical;
    }
  }
  return undefined;
}

/** 从**可信本地**载荷里读到的既有恢复/下一步事实。 */
interface LocalGuidance {
  recovery?: InquiryRecoveryLike;
  nextStep?: InquiryNextStepLike;
  retryable?: boolean;
  retryAfterMs?: number;
}

/** 从一个（本地可信的）机器载荷对象里读取既有恢复事实；先到先得。 */
function readGuidanceFrom(source: unknown, out: LocalGuidance): void {
  if (!isPlainObject(source)) return;
  if (!out.recovery) {
    const recovery = safeOwn(source, "recovery");
    if (isPlainObject(recovery)) out.recovery = recovery as InquiryRecoveryLike;
  }
  if (!out.nextStep) {
    const nextStep = safeOwn(source, "next_step");
    if (isPlainObject(nextStep)) out.nextStep = nextStep as InquiryNextStepLike;
  }
  if (out.retryable === undefined) {
    const retryable = safeOwn(source, "retryable");
    if (typeof retryable === "boolean") out.retryable = retryable;
  }
  if (out.retryAfterMs === undefined) {
    const retryAfterMs = safeOwn(source, "retryAfterMs");
    if (typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs)) {
      out.retryAfterMs = retryAfterMs;
    }
  }
}

/**
 * 收集**可信本地最终载荷**里的既有恢复事实。
 *
 * 来源（按权威性排序）：
 * 1. `result.data`（最终载荷数据）；
 * 2. `result.content[].text` 里的既有机器 JSON（遗留预算载荷）；
 * 3. `result._meta.lucy`；
 * 4. `error.data` / 顶层 `data`。
 *
 * **只用于本地来源**：上游载荷体不可信，绝不据其推断恢复事实。
 */
function collectLocalGuidance(payload: unknown): LocalGuidance {
  const out: LocalGuidance = {};
  if (!isPlainObject(payload)) return out;
  const result = safeOwn(payload, "result");
  if (isPlainObject(result)) {
    readGuidanceFrom(safeOwn(result, "data"), out);
    const content = safeOwn(result, "content");
    if (Array.isArray(content)) {
      for (const item of content) {
        if (!isPlainObject(item)) continue;
        const machine = parseMachinePayload(safeOwn(item, "text"));
        if (machine) readGuidanceFrom(machine, out);
      }
    }
    const meta = safeOwn(result, "_meta");
    if (isPlainObject(meta)) readGuidanceFrom(safeOwn(meta, "lucy"), out);
  }
  const error = safeOwn(payload, "error");
  if (isPlainObject(error)) readGuidanceFrom(safeOwn(error, "data"), out);
  readGuidanceFrom(safeOwn(payload, "data"), out);
  return out;
}

/** 按上下文与载荷推导反馈（本地可信优先；上游不据内容归因）。 */
function buildFeedbackForEnvelope(
  payload: unknown,
  context: InquiryFeedbackContext | null | undefined,
  origin: FeedbackOrigin
): InquiryFeedback {
  try {
    const base: InquiryFeedbackContext = isPlainObject(context) ? (context as InquiryFeedbackContext) : {};
    if (origin === "upstream") {
      // 上游载荷体不可信：只信调用点**单独提供**的本地上下文，不从上游正文推断恢复事实。
      return buildUpstreamInquiryFeedback(base);
    }
    // 本地：最终载荷里的既有恢复事实是权威的；显式上下文优先，缺失时用载荷事实补齐。
    const derived = collectLocalGuidance(payload);
    const merged: InquiryFeedbackContext = {
      ...base,
      origin: "local",
      recovery: isPlainObject(base.recovery) ? base.recovery : (derived.recovery ?? null),
      nextStep: isPlainObject(base.nextStep) ? base.nextStep : (derived.nextStep ?? null),
      retryable: base.retryable ?? derived.retryable,
      retryAfterMs: base.retryAfterMs ?? derived.retryAfterMs
    };
    // context.reason 权威（给出但不可识别时按 unknown，不改从载荷里另找码）。
    // REQ-0278 §4.3：保留精确的带后缀受限源参数形态拒绝码，避免被 normalizeReason 截断后丢失专用中文反馈。
    const hasReason = base.reason !== undefined && base.reason !== null;
    if (hasReason) {
      const rawReason = typeof base.reason === "string" ? base.reason.trim() : "";
      const preservedReason =
        filterValuesIssue(rawReason) !== undefined ||
        rawReason === UNQUALIFIED_SEGMENT ||
        rawReason === "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped" ||
        rawReason === "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped" ||
        rawReason === "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect" ||
        rawReason === "invalid_arguments:lucy_query:filters_string_forbidden_on_scoped" ||
        rawReason === "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped" ||
        rawReason === "invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped" ||
        rawReason === "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped" ||
        rawReason === "invalid_arguments:lucy_query:filters_op_unsupported" ||
        rawReason === "invalid_arguments:lucy_query:dimensions_items_must_be_objects" ||
        rawReason === "invalid_arguments:lucy_query:query_shape_unsupported" ||
        rawReason === "invalid_arguments:lucy_explain_query:query_shape_unsupported"
          ? rawReason
          : normalizeReason(base.reason);
      return buildInquiryFeedback({ ...merged, reason: preservedReason });
    }
    // context.reason 缺失时：只接受**精确已知公开码**。
    const derivedCode = extractKnownPublicCode(payload);
    if (derivedCode) {
      return buildInquiryFeedback({ ...merged, reason: derivedCode });
    }
    return buildInquiryFeedback(merged);
  } catch {
    return FALLBACK_INQUIRY_FEEDBACK;
  }
}

/**
 * 投影/序列化失败时的固定最小中文失败体。
 *
 * 保留**可安全取得**的包形状、请求 id（字符串 / 数字 / null）与既有数字码；
 * getter / Proxy 故障不得让兜底路径再次抛出。
 */
function buildFixedFailureObject(payload: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {
    ok: false,
    error: {
      code: -32603,
      message: FIXED_FAILURE_MESSAGE,
      data: { feedback: { ...FALLBACK_INQUIRY_FEEDBACK } }
    }
  };
  if (!isPlainObject(payload)) return out;
  const jsonrpc = safeOwn(payload, "jsonrpc");
  if (jsonrpc === "2.0") out.jsonrpc = "2.0";
  const id = safeOwn(payload, "id");
  if (typeof id === "number" && Number.isFinite(id)) out.id = id;
  else if (id === null) out.id = null;
  else if (typeof id === "string") out.id = id;
  const error = safeOwn(payload, "error");
  if (isPlainObject(error)) {
    const code = safeOwn(error, "code");
    if (typeof code === "number" && Number.isFinite(code)) {
      (out.error as Record<string, unknown>).code = code;
    }
  }
  return out;
}

/** 固定最小中文失败体的序列化结果。 */
function buildFixedFailureString(payload: unknown): string {
  try {
    return JSON.stringify(buildFixedFailureObject(payload));
  } catch {
    return JSON.stringify({
      ok: false,
      error: { code: -32603, message: FIXED_FAILURE_MESSAGE }
    });
  }
}

/**
 * 失败信封的序列化入口（纯函数，无 IO）。
 *
 * - 成功/空结果/正常预览：**原样** `JSON.stringify` 原始载荷，不改结构与取值。
 * - 失败形状或 `assumeFailure`：按来源清洗整个公开信封并渲染中文文本后序列化。
 * - 投影或序列化出错：返回固定最小中文失败体，绝不回显原始诊断、绝不放出成功结果。
 */
export function stringifyInquiryResponse(
  payload: unknown,
  context: InquiryFeedbackContext,
  options?: { assumeFailure?: boolean; space?: number }
): string {
  try {
    // 只有显式 `local` 才是可信本地信封；缺省或非法来源按不可信（上游）处理。
    const origin: FeedbackOrigin =
      isPlainObject(context) && (context as InquiryFeedbackContext).origin === "local"
        ? "local"
        : "upstream";
    const assumeFailure = options?.assumeFailure === true;
    const space = typeof options?.space === "number" ? options.space : undefined;

    if (!assumeFailure && !isFailurePayload(payload)) {
      const original = JSON.stringify(payload, null, space);
      return typeof original === "string" ? original : buildFixedFailureString(payload);
    }

    const feedback = buildFeedbackForEnvelope(payload, context, origin);
    const projected = projectInquiryFeedback(payload, feedback, { assumeFailure, origin });
    const text = JSON.stringify(projected, null, space);
    if (typeof text !== "string") return buildFixedFailureString(payload);
    return text;
  } catch {
    return buildFixedFailureString(payload);
  }
}

/** UTF-8 字节长度（中文反馈写入响应时用于重算 Content-Length）。 */
export function inquiryFeedbackByteLength(text: string): number {
  if (typeof text !== "string") return 0;
  return Buffer.byteLength(text, "utf8");
}
