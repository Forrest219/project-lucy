/**
 * Shared audit privacy helpers (Spec 137).
 * Natural-language redaction + args_summary shaping for access_log.
 *
 * ─── Lucy v0.25 / L25-09 (B5 / B28 / U11) ─────────────────────────────────
 *
 * - B28：被脱敏的参数**保留存在性**（`[REDACTED]` 标记）而不保留值；
 *   单值序列化后 ≤ 512 UTF-8 字节，且**不切断字符 / JSON**。
 * - B5：`query_preview` 上限由 180 扩展到 **500 个 Unicode 码点**（U11）。
 *   历史行保持 180 原值 + `preview_version` 标记，**不改写历史行**（D7）。
 * - `digest_kind` 区分 `search_text` / `sql` / `result`。
 */

import { createHash } from "node:crypto";

const SENSITIVE_ARG_KEY_RE =
  /(?:sql|query|password|passwd|pwd|token|secret|api[-_]?key|authorization|credential)/i;

const QUESTION_SENSITIVE_PAIR_RE =
  /\b(password|passwd|pwd|token|secret|api[-_]?key|authorization|credential)\b\s*[:=]\s*([^,\s;]+)/gi;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const CN_ID_CARD_RE = /\b\d{17}[\dXx]\b/g;
const CN_MOBILE_RE = /\b1[3-9]\d{9}\b/g;

const QUERY_TABLE_RE =
  /\b(?:from|join|into|update|table)\s+[`"]?([a-zA-Z_][\w]*(?:\.[a-zA-Z_][\w]*){0,2})[`"]?/gi;

const FREE_TEXT_ARG_KEYS = new Set(["question", "questionPreview", "intentSummary"]);

/**
 * Lucy v0.25 / L25-09 U11 — `query_preview` 的新上限（Unicode 码点）。
 * 180 是历史实现的旧上限；历史行保持原值，新行按 500 写并标 `preview_version=v2p5-1`。
 */
export const QUERY_PREVIEW_MAX_CODEPOINTS = 500;
/** 历史实现的旧上限，仅用于读路径标注 legacy 版本。 */
export const LEGACY_QUERY_PREVIEW_MAX_CODEPOINTS = 180;

/** B28 — `args_summary` 单值序列化后的 UTF-8 字节上限。 */
export const ARGS_VALUE_MAX_BYTES = 512;
/** B28 — 被脱敏参数的**存在性**标记（不保留值）。 */
export const REDACTED_VALUE_MARKER = "[REDACTED]";

/** REQ-0219 D7 — 入参与上游参数单份上限。 */
export const AUDIT_EXEC_ARGS_MAX_BYTES = 64 * 1024;
/** REQ-0219 D7 — SQL 文本单份上限。 */
export const AUDIT_SQL_MAX_BYTES = 256 * 1024;
/** REQ-0219 D7 — 截断包装里预览文本的字节上限（保证包装仍是合法 JSON）。 */
export const AUDIT_TRUNCATED_PREVIEW_MAX_BYTES = 4096;
/** REQ-0219 D6/D7 — 只掩码凭据形态的键，不掩码 query／sql 等输入。 */
const CREDENTIAL_ARG_KEY_RE =
  /(?:password|passwd|pwd|token|secret|api[-_]?key|authorization|credential|private[-_]?key|client[-_]?secret|access[-_]?key|cookie|bearer|session)|(?:^|[-_])key$/i;

export function questionPreviewMaxChars(): number {
  return Number(process.env.LUCY_QUESTION_PREVIEW_MAX_CHARS ?? 500);
}

export function storeQuestionPreviewEnabled(): boolean {
  return process.env.LUCY_STORE_QUESTION_PREVIEW !== "false";
}

/** Free-text redaction for lucy_begin_question (Spec 08 §10 / Spec 137). */
export function redactQuestionText(text: string): string {
  return text
    .replace(QUESTION_SENSITIVE_PAIR_RE, "$1=[REDACTED]")
    .replace(EMAIL_RE, "[REDACTED]")
    .replace(CN_ID_CARD_RE, "[REDACTED]")
    .replace(CN_MOBILE_RE, "[REDACTED]");
}

/**
 * REQ-0218 D12 — 问询原文的专用存储上限（Unicode 码点）。
 *
 * 与 `query_preview` 的预览规则相互独立：原文不做空白规范化，也不套用
 * `redactQuestionText` 对邮箱／手机号的遮盖。
 */
export const INQUIRY_QUESTION_STORAGE_MAX_CODEPOINTS = 8000;

const INQUIRY_JSON_CREDENTIAL_RE =
  /"(password|passwd|pwd|token|secret|api[_-]?key|authorization|credential)"\s*:\s*"(?:\\.|[^"\\])*"/gi;
const INQUIRY_KEY_VALUE_CREDENTIAL_RE =
  /\b(password|passwd|pwd|token|secret|api[_-]?key|credential)\s*[=:]\s*([^\s,;}"'\[\]]+)/gi;
const INQUIRY_BEARER_TOKEN_RE = /\bBearer\s+([A-Za-z0-9._~+\/=\-]{8,})/gi;
const INQUIRY_SK_TOKEN_RE = /\bsk-[A-Za-z0-9][A-Za-z0-9._-]{3,}\b/gi;

/**
 * REQ-0218 D12 — 原文凭据清洗。
 *
 * 只清洗凭据形态：裸 `sk-`／`Bearer` 令牌、`password=`／`token=` 键值、
 * 嵌套 JSON 中的同类键。邮箱、手机号与业务内容原样保留。
 */
export function scrubInquiryQuestionCredentials(text: string): {
  text: string;
  hits: number;
} {
  let hits = 0;
  const next = text
    .replace(INQUIRY_JSON_CREDENTIAL_RE, (_match, key: string) => {
      hits += 1;
      return `"${key}":"[REDACTED]"`;
    })
    .replace(INQUIRY_BEARER_TOKEN_RE, (_match, _token: string) => {
      hits += 1;
      return "Bearer [REDACTED]";
    })
    .replace(INQUIRY_KEY_VALUE_CREDENTIAL_RE, (_match, key: string) => {
      hits += 1;
      return `${key}=[REDACTED]`;
    })
    .replace(INQUIRY_SK_TOKEN_RE, () => {
      hits += 1;
      return "[REDACTED]";
    });
  return { text: next, hits };
}

export type InquiryQuestionStorage = {
  /** 清洗并按码点截断后的存储值；空白与换行原样保留。 */
  text: string;
  /** 清洗前的原始码点长度。 */
  originalLength: number;
  /** 清洗后的存储值是否超过上限。 */
  truncated: boolean;
  /** 凭据清洗命中次数。 */
  scrubHits: number;
};

/**
 * REQ-0218 D12 — 生成问询原文的存储值。
 *
 * 顺序固定：原文 → 凭据清洗 → 按 Unicode 码点截断。不经过现有预览脱敏规则。
 */
export function buildStoredInquiryQuestion(
  text: string,
  options?: { maxCodePoints?: number }
): InquiryQuestionStorage {
  const maxCodePoints =
    options?.maxCodePoints ?? INQUIRY_QUESTION_STORAGE_MAX_CODEPOINTS;
  const originalLength = Array.from(text).length;
  const scrubbed = scrubInquiryQuestionCredentials(text);
  const points = Array.from(scrubbed.text);
  const truncated = points.length > maxCodePoints;
  return {
    text: truncated ? points.slice(0, maxCodePoints).join("") : scrubbed.text,
    originalLength,
    truncated,
    scrubHits: scrubbed.hits
  };
}

export function looksLikeSql(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/^(with|select|describe|explain)\b/i.test(t)) return true;
  // Avoid English "show me the table list" matching as SQL SHOW.
  if (/^show\s+(tables|columns|databases|create|indexes?|status|variables)\b/i.test(t)) return true;
  return false;
}

export function extractQueryTables(query: string): string[] {
  if (!looksLikeSql(query)) return [];
  const tables = new Set<string>();
  for (const match of query.matchAll(QUERY_TABLE_RE)) {
    if (match[1]) tables.add(match[1]);
  }
  return [...tables];
}

/**
 * B28 — 把一个参数值收敛到 ≤ 512 UTF-8 字节的**安全**表示。
 *
 * 规则：
 *   - 序列化后 ≤ 512 字节 → 原样保留。
 *   - 超限 → 换成**保留类型**的摘要 / 省略标记，**不切断字符**、**不截出无效 JSON**。
 *   - 字符串超限 → 省略标记（保留长度信息，便于审计判断「有值但很长」）。
 *   - 结构化值超限 → `{ kind, truncated: true, bytes }`，不切一半的数组 / 对象。
 */
export function boundAuditValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  let serialized: string;
  try {
    serialized = JSON.stringify(value) ?? "";
  } catch {
    // 循环引用等不可序列化结构：只记类型，绝不强行序列化。
    return { kind: "unserializable", truncated: true };
  }
  const bytes = Buffer.byteLength(serialized, "utf8");
  if (bytes <= ARGS_VALUE_MAX_BYTES) return value;
  if (typeof value === "string") {
    return { kind: "omitted", truncated: true, bytes };
  }
  if (Array.isArray(value)) {
    return { kind: "array", truncated: true, bytes, count: value.length };
  }
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>);
    return { kind: "object", truncated: true, bytes, keyCount: keys.length };
  }
  return { kind: typeof value, truncated: true, bytes };
}

/** UTF-8 字符边界内的前缀截断；不会切出半个码点。 */
export function truncateUtf8ByBytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const bytes = Buffer.from(text, "utf8");
  if (bytes.byteLength <= maxBytes) return text;
  let end = maxBytes;
  // `bytes[end]` 是被排除的第一个字节；若是续字节，说明边界落在字符内部。
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString("utf8");
}

function canonicalJsonValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return "[circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => canonicalJsonValue(item, seen));
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const next = canonicalJsonValue(record[key], seen);
      if (next !== undefined) out[key] = next;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** REQ-0219 D7 — 规范 JSON（键排序）。 */
export function canonicalAuditJson(value: unknown): string {
  return JSON.stringify(canonicalJsonValue(value, new WeakSet<object>())) ?? "null";
}

/**
 * REQ-0219 D6 — 只掩码凭据形态的键值；数组与过滤取值保持原样，不再按值折叠。
 */
export function maskAuditCredentials(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubInquiryQuestionCredentials(value).text;
  if (typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return "[circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => maskAuditCredentials(item, seen));
    }
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(record)) {
      out[key] = CREDENTIAL_ARG_KEY_RE.test(key)
        ? REDACTED_VALUE_MARKER
        : maskAuditCredentials(item, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export type EncodedAuditJson = {
  /** 入库字符串；始终是合法 JSON。 */
  json: string;
  /** 可直接嵌入上层 JSON 的值（截断时为包装对象）。 */
  value: unknown;
  originalBytes: number;
  sha256: string;
  truncated: boolean;
};

/**
 * REQ-0219 D7 — 规范化 → 凭据掩码 → 规范 JSON → 字节数与 SHA-256 → 上限判断。
 * 超限时返回合法 JSON 包装 `{_lucy_truncated, original_bytes, sha256, preview}`。
 */
export function encodeAuditExecutionArgs(
  value: unknown,
  options: { maxBytes?: number } = {}
): EncodedAuditJson {
  const maxBytes = options.maxBytes ?? AUDIT_EXEC_ARGS_MAX_BYTES;
  const masked = maskAuditCredentials(value);
  const canonical = canonicalAuditJson(masked);
  const originalBytes = Buffer.byteLength(canonical, "utf8");
  const sha256 = createSha256(canonical);
  if (originalBytes <= maxBytes) {
    return { json: canonical, value: masked, originalBytes, sha256, truncated: false };
  }
  const wrapper = {
    _lucy_truncated: true,
    original_bytes: originalBytes,
    sha256,
    preview: truncateUtf8ByBytes(canonical, AUDIT_TRUNCATED_PREVIEW_MAX_BYTES)
  };
  const json = canonicalAuditJson(wrapper);
  return { json, value: wrapper, originalBytes, sha256, truncated: true };
}

export type EncodedAuditSql = {
  /** UTF-8 原文；超限时按字符边界截断。 */
  text: string;
  originalBytes: number;
  sha256: string;
  truncated: boolean;
};

/**
 * REQ-0219 §2.1 — 外部错误文本（上游响应摘录、KTX 错误、数据库驱动文本）
 * 替换为受控占位，保留字节数与 SHA-256 以便追溯。
 * Lucy 自有固定文案直接传入 `writeLog` 而不经此函数。
 */
export function formatExternalAuditText(text: string): string {
  const bytes = Buffer.byteLength(text, "utf8");
  const sha256 = createHash("sha256").update(text).digest("hex");
  return `[external_text bytes=${bytes} sha256=${sha256}]`;
}

/**
 * REQ-0219 §2.1 — Lucy 自有前缀 + 外部文本组合：
 * 保留 Lucy 固定错误码前缀，外部文本替换为受控占位。
 * 例：`upstream_unavailable:[external_text bytes=N sha256=H]`
 */
export function formatAuditErrorWithExternal(lucyPrefix: string, externalText: string): string {
  return `${lucyPrefix}:${formatExternalAuditText(externalText)}`;
}

// ─── REQ-0219 §2.1 兜底 sanitizer ────────────────────────────────────────────

/**
 * 已登记的 Lucy 固定错误码前缀集合。
 *
 * 格式规则：只允许 `[A-Za-z0-9_]+`（含大写，如 AUDIT_UNAVAILABLE）。
 * 未登记的前缀被视为外部文本，整体替换为受控占位。
 * 新增 Lucy 固定码时须同步补录本集合。
 */
export const LUCY_FIXED_CODE_PREFIXES: ReadonlySet<string> = new Set([
  // 上游连接与协议
  "upstream_unavailable", "upstream_status", "upstream_session_required",
  "upstream_protocol_error",
  // Lucy meta 失败
  "lucy_result_meta_failed", "tools_list_filter_failed", "instructions_injection_failed",
  "wiki_search_filter_failed", "wiki_filtered", "wiki_query_missing",
  // 准入与鉴权
  "AUDIT_UNAVAILABLE", "ACCESS_RECOVERY_REQUIRED",
  "policy_scope_unverified", "subscription_admission_revoked",
  "subscription_client_closed", "subscription_upstream_reset", "subscription_partial_frame",
  "subscription_timeout", "subscription_invalid_frame", "subscription_frame_not_released",
  "subscription_delete_failed", "subscription_handshake_failed", "subscription_unknown_close",
  "subscription_closed_before_finish", "subscription_upstream_unavailable",
  "client_closed_before_dispatch", "delete_closed_before_dispatch", "client_closed",
  "client_closed_before_send", "client_closed_before_finish", "delete_delivery_unverified",
  "response_terminal_unverified",
  // 被拒
  "denied_before_upstream", "catalog_unreliable", "caliber_binding_unresolved",
  "conversation_turn_write_failed", "skill_audit_unavailable",
  "question_budget_exhausted", "question_budget_unavailable",
  "missing_intent_summary",
  "resource_not_found", "prompt_not_found", "skill_not_found",
  "invalid_arguments",
  "lucy_session_required",
  // Hive
  "hive_authorized_query_required", "hive_connection_invalid",
  "hive_authorization_changed", "hive_execution_context_unavailable",
  "hive_query_failed", "hive_partition_status_unknown", "partition_gate_failed",
  "hive_jdbc_not_configured", "hive_jdbc_canceled", "hive_jdbc_timeout",
  "hive_jdbc_rejected",
  // 运维证据
  "ops_evidence_governance_unready",
  "ops_evidence_governance_snapshot_unready",
  "OPS_EVIDENCE_GOVERNANCE_UNREADY",
  "ops_governance_source_unresolved",
  "ops_governance_source_conflict",
  "ops_governance_multi_source_unsupported",
  "ops_governance_snapshot_filter_forbidden",
  // 容量与调度
  "execution_capacity_exceeded", "execution_capacity_meta_exceeded",
  "meta_concurrency_limit_exceeded", "question_concurrency_exceeded",
  "idempotency_replay_send", "idempotency_replay_match",
  "workload_gate_reject",
  // 其他运行时
  "client_disconnected", "execution_interrupted",
  "AUTHORIZATION_REVOKED",
  "lucy_query_detail_grain_projection",
  "source_ambiguity_gate", "scope_intersection_empty",
  "filter_pushdown",
  "lucy_result_meta_failed",
  "answer_verifiability_assemble_failed",
  "answer_verifiability_source_unresolved",
  "answer_verifiability_caliber_evidence_missing",
  // 预算
  "budget_stop", "question_budget_exhausted",
  // 服务状态
  "SERVICE_DRAINING",
  // 请求体
  "response_too_large", "memory_pressure",
  // 修复提示（repair）
  "repair_hint",
  // body limit
  "upstream_response_too_large",
  // 通用
  "proxy_error", "allowed", "local_wiki_search", "local_initialize_fallback",
  "local_tools_list_fallback",
  "idleReload",
  // 其他 Lucy 固定码
  "envelope_batch_rejected",
  "upstream_session_recovered",
  "aggregate_join_fanout", "upstream_error",
  "timeout",
  "internal_error",
  "execution_unavailable",
  "request_body_too_large",
  "upstream_session_required",
  "upstream_protocol_error",
  "rejected",
  "batch_not_supported",
  // 入口拒绝
  "route_not_found",
  "method_not_allowed",
  "origin_not_allowed",
  // 修复提示
  "repairHint",
  // 恢复与审计库
  "recovery_state_unprovable", "recovery_verification_failed", "recovery_failed",
  "unterminated_row_policy_intents", "list_unterminated_failed", "append_recovery_failed",
  "audit_db_open_failed", "audit_db_configure_failed",
  // 行策略与目录能力
  "row_policy_catalog_unavailable", "row_policy_catalog_capability_unknown",
  "catalog_capability_not_proven",
  // 清单／覆盖层／旅程（取值走 `=`，不带路径或库错误文本）
  "manifest_unreadable", "manifest_invalid", "overlay_unreadable", "overlay_invalid",
  "journey_io", "read_failed", "role_resolution_failed",
  // SQL 缺失原因（SqlMissingReason）
  "position_not_verified", "tool_not_applicable", "buffer_overflow", "hive_sql_from_args",
  "upstream_no_sql",
  // 容量
  "query_concurrency_exceeded",
  // 决策原因与子码（已有测试登记的 Lucy 固定取值）
  "tools_list_filtered", "instructions_basic", "deadline", "capacity_full", "stale_proof",
  "build_failed", "query_shape_required", "question_budget_concurrency_exceeded",
  "catalog_capacity_full", "role_not_granted", "source_timeout", "bad_role",
  // 认证失败、热重载、Hive attempts.reason 的 Lucy 固定词
  "missing_bearer", "token_unrecognized", "token_revoked", "token_expired",
  "EXECUTION_RUNTIME_RELOADING",
  "thrift_status_error", "network", "before_target_statement", "default_database_use_failed",
  "auth", "sql", "internal", "canceled", "cancel_unconfirmed",
  "meta_concurrency_exceeded", "begin_not_available", "definition_or_generation_unavailable",
  // 工具名（作为 `invalid_arguments:<tool>:…` 的子码）
  "lucy_query", "lucy_read_source", "lucy_catalog", "lucy_explain_query", "lucy_freshness",
  "lucy_begin_question", "lucy_continue_question", "wiki_search", "wiki_read",
]);

/**
 * REQ-0219 §2.1 兜底语法（闭集）：诊断文本只能由下列「词」按 `:` 或 `;` 连接，
 * 每个词都必须属于闭集，任何自由文本（主机名、IP、路径、令牌片段、库错误句子）
 * 即使只含字母数字也不通过：
 * - `[external_text bytes=N sha256=H]` 受控占位
 * - 已登记的 Lucy 固定码（`LUCY_FIXED_CODE_PREFIXES`）
 * - `固定码=取值`，取值只能是 ≤6 位数字、已登记固定码、Node errno 白名单或 64 位十六进制
 * - ≤6 位纯数字、Node errno 白名单（如 `ECONNREFUSED`）
 * 第一个词必须是已登记固定码；总长 ≤512、词数 ≤12。
 */
const EXTERNAL_PLACEHOLDER_TOKEN_RE = /^\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]$/;
const DIAGNOSTIC_VALUE_ERRNO: ReadonlySet<string> = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EPIPE", "EHOSTUNREACH",
  "ENETUNREACH", "EAI_AGAIN", "ECONNABORTED"
]);
/** `key=value` 里的结构化键（容量等固定诊断字段）；值仍必须是闭集。 */
const DIAGNOSTIC_KEYS: ReadonlySet<string> = new Set(["active", "max", "scope", "retry_after_ms"]);
/** 仅作为 `key=value` 取值的 Lucy 枚举（如容量舱壁范围）。 */
const DIAGNOSTIC_VALUE_ENUM: ReadonlySet<string> = new Set(["token", "global", "workload", "agent", "connection"]);
const DIAGNOSTIC_MAX_LENGTH = 512;
const DIAGNOSTIC_MAX_TOKENS = 12;

const EXTERNAL_TEXT_MARKER = "[external_text bytes=";

function isClosedDiagnosticValue(value: string): boolean {
  return /^\d{1,6}$/.test(value)
    || /^[0-9a-f]{64}$/.test(value)
    || LUCY_FIXED_CODE_PREFIXES.has(value)
    || DIAGNOSTIC_VALUE_ENUM.has(value)
    || DIAGNOSTIC_VALUE_ERRNO.has(value);
}

function isClosedDiagnosticToken(token: string): boolean {
  if (EXTERNAL_PLACEHOLDER_TOKEN_RE.test(token)) return true;
  if (LUCY_FIXED_CODE_PREFIXES.has(token) || DIAGNOSTIC_VALUE_ERRNO.has(token)) return true;
  if (/^\d{1,6}$/.test(token)) return true;
  const eq = token.indexOf("=");
  if (eq <= 0) return false;
  const key = token.slice(0, eq);
  return (LUCY_FIXED_CODE_PREFIXES.has(key) || DIAGNOSTIC_KEYS.has(key))
    && isClosedDiagnosticValue(token.slice(eq + 1));
}

/** 占位里含 `=` 与空格，先摘出占位再按分隔符切词。 */
function tokenizeDiagnosticText(text: string): string[] {
  const placeholders: string[] = [];
  const masked = text.replace(/\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]/g, (match) => {
    placeholders.push(match);
    return `\u0000${placeholders.length - 1}\u0000`;
  });
  return masked
    .split(/[;:]/)
    .map((token) => token.replace(/\u0000(\d+)\u0000/g, (_m, index: string) => placeholders[Number(index)] ?? ""));
}

function isAllowedDiagnosticText(text: string): boolean {
  if (!text) return true;
  if (text.length > DIAGNOSTIC_MAX_LENGTH) return false;
  const tokens = tokenizeDiagnosticText(text.replace(/;\s+/g, ";"));
  if (tokens.length === 0 || tokens.length > DIAGNOSTIC_MAX_TOKENS) return false;
  const first = tokens[0] ?? "";
  const firstCode = first.includes("=") ? first.slice(0, first.indexOf("=")) : first;
  // 首词也可以是受控占位（来源处已替换过的文本），避免被二次包裹丢失原始字节数与哈希。
  if (!EXTERNAL_PLACEHOLDER_TOKEN_RE.test(first) && !LUCY_FIXED_CODE_PREFIXES.has(firstCode)) return false;
  return tokens.every(isClosedDiagnosticToken);
}

/** True when the text already contains a `[external_text ...]` placeholder from a prior replacement. */
function hasExternalTextPlaceholder(text: string): boolean {
  return text.includes(EXTERNAL_TEXT_MARKER);
}

export type SanitizedDiagnosticResult = {
  text: string | null | undefined;
  replaced: boolean;
};

/**
 * REQ-0219 §2.1 兜底 — 审计诊断文本最后一道关。
 *
 * 只放行「Lucy 固定码」形态，其余一律替换为 `[external_text bytes=N sha256=H]`。
 * 由 `writeLog` 在写入 `error_detail`、`decision_reason`、attempts `reason` 之前调用。
 * `replaced=true` 时调用方须置 `error_detail_replaced=1`。
 */
export function sanitizeAuditDiagnosticText(
  text: string | null | undefined
): SanitizedDiagnosticResult {
  if (text == null || text === "") return { text, replaced: false };
  if (isAllowedDiagnosticText(text)) return { text, replaced: false };
  return { text: formatExternalAuditText(text), replaced: true };
}

/**
 * True when text already has an `[external_text ...]` placeholder from a prior
 * source-level call to `formatExternalAuditText` / `formatAuditErrorWithExternal`.
 * Used by the write path to ensure `error_detail_replaced=1` is faithfully set
 * even when the gatekeeper doesn't do a new replacement.
 */
export function containsExternalTextPlaceholder(text: string | null | undefined): boolean {
  return typeof text === "string" && text.includes(EXTERNAL_TEXT_MARKER);
}

/**
 * Sanitize the `reason` field inside each `AuditAttemptRecord`.
 * Returns `{ attempts, replaced }` where `replaced` = true when any reason was sanitized.
 */
export function sanitizeAttemptReasons(
  attempts: Array<Record<string, unknown>>
): { attempts: Array<Record<string, unknown>>; replaced: boolean } {
  let replaced = false;
  const sanitized = attempts.map((attempt) => {
    if (typeof attempt.reason !== "string") return attempt;
    const { text, replaced: r } = sanitizeAuditDiagnosticText(attempt.reason);
    if (!r) return attempt;
    replaced = true;
    return { ...attempt, reason: text };
  });
  return { attempts: sanitized, replaced };
}

/**
 * REQ-0219 D7 — SQL 独立编码，不与入参 JSON 混存。
 * 原文按 UTF-8 保留；超过 256 KiB 时截断并另记原始字节数与 SHA-256。
 */
export function encodeAuditSqlText(
  sql: string,
  options: { maxBytes?: number } = {}
): EncodedAuditSql {
  const maxBytes = options.maxBytes ?? AUDIT_SQL_MAX_BYTES;
  const originalBytes = Buffer.byteLength(sql, "utf8");
  const sha256 = createSha256(sql);
  if (originalBytes <= maxBytes) {
    return { text: sql, originalBytes, sha256, truncated: false };
  }
  return {
    text: truncateUtf8ByBytes(sql, maxBytes),
    originalBytes,
    sha256,
    truncated: true
  };
}

function createSha256(value: string): string {
  // Lazy import keeps the preview/summary helpers usable without pulling crypto
  // into browser-adjacent callers that only type-check these functions.
  return createHash("sha256").update(value).digest("hex");
}

/**
 * B28 — 工具感知的参数 presence。
 *
 * 被脱敏的 key **不再被丢弃**：保留参数名 + `[REDACTED]` 标记（存在性），
 * 但**不保留值**。`filterSensitiveKeys` 此前直接丢弃敏感 key，导致
 * 「参数缺失」与「参数存在但已脱敏」不可区分（Spec §4.3(c)）。
 *
 * 注意：本函数**不做**长度收敛 —— 收敛必须在 `filters` 结构化摘要**之后**，
 * 否则会把已摘要的结构二次降级。
 */
function filterSensitiveKeys(args: Record<string, unknown>, maxKeys = 8): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let kept = 0;
  for (const [key, value] of Object.entries(args)) {
    if (kept >= maxKeys) break;
    if (SENSITIVE_ARG_KEY_RE.test(key)) {
      // 保留存在性，不保留值。
      out[key] = REDACTED_VALUE_MARKER;
      kept += 1;
      continue;
    }
    out[key] = value;
    kept += 1;
  }
  return out;
}

function auditSafeField(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 160) return undefined;
  return /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(value)
    ? value
    : undefined;
}

function auditSafeOperator(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 24) return undefined;
  return /^[A-Za-z_]+$/.test(value) ? value : undefined;
}

export function summarizeFilterItem(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    return { kind: "expression", length: value.length };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { kind: typeof value };
  }
  const record = value as Record<string, unknown>;
  const valueCount = Array.isArray(record.values)
    ? record.values.length
    : Object.prototype.hasOwnProperty.call(record, "value")
      ? 1
      : 0;
  const field = auditSafeField(record.field);
  const op = auditSafeOperator(record.op);
  return {
    kind: "structured",
    ...(field ? { field } : {}),
    ...(op ? { op } : {}),
    valueCount
  };
}

export function summarizeFilters(value: unknown): Record<string, unknown> {
  const items = Array.isArray(value) ? value : [value];
  return {
    kind: Array.isArray(value) ? "list" : "single",
    count: items.length,
    items: items.slice(0, 8).map(summarizeFilterItem)
  };
}

/**
 * Shape tool args for access_log.args_summary.
 * Never persists natural-language question text in access_log. Reported
 * question text belongs only in conversation_turns, where retention applies.
 *
 * B28 顺序：`filters` 先做结构化摘要（去值），其余单值再做 512 字节收敛。
 */
function forcedFilterLeafValueCount(leaf: Record<string, unknown>): number {
  if (Array.isArray(leaf.values)) return leaf.values.length;
  if (Object.prototype.hasOwnProperty.call(leaf, "value")) return 1;
  return typeof leaf.valueCount === "number" && Number.isFinite(leaf.valueCount) ? leaf.valueCount : 0;
}

/** REQ-0273 SC-15 — keep forced-filter skeleton, drop policy literals. */
export function redactForcedFiltersForAudit(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { redacted: true, or: [] };
  }
  const record = value as Record<string, unknown>;
  const arms = Array.isArray(record.or) ? record.or : [];
  return {
    redacted: true,
    or: arms.map((arm) => {
      const and = arm && typeof arm === "object" && Array.isArray((arm as { and?: unknown }).and)
        ? (arm as { and: unknown[] }).and
        : [];
      return {
        and: and.map((leaf) => {
          const rec = leaf && typeof leaf === "object" && !Array.isArray(leaf)
            ? leaf as Record<string, unknown>
            : {};
          const field = auditSafeField(rec.field);
          const op = auditSafeOperator(rec.op);
          return {
            ...(field ? { field } : {}),
            ...(op ? { op } : {}),
            valueCount: forcedFilterLeafValueCount(rec),
            redacted: true
          };
        })
      };
    })
  };
}

export function redactRowPolicyAuditSummary(summary: Record<string, unknown>): Record<string, unknown> {
  const next = { ...summary };
  if (Object.prototype.hasOwnProperty.call(next, "forced_filters")) {
    next.forced_filters = redactForcedFiltersForAudit(next.forced_filters);
  }
  if (Object.prototype.hasOwnProperty.call(next, "forcedFilters")) {
    next.forcedFilters = redactForcedFiltersForAudit(next.forcedFilters);
  }
  return next;
}

export function auditSummaryHasForcedFilters(summary: unknown): boolean {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return false;
  const record = summary as Record<string, unknown>;
  return record.forced_filters != null || record.forcedFilters != null;
}

export function redactGeneratedSqlForAudit(
  sql: string | null | undefined,
  summary: unknown
): string | undefined {
  if (sql == null || sql === "") return sql ?? undefined;
  if (!auditSummaryHasForcedFilters(summary)) return sql;
  return sql.replace(/'(?:''|[^'])*'/g, "'[redacted]'");
}

export function summarizeArgsForAudit(
  tool: string | undefined,
  args: Record<string, unknown>
): Record<string, unknown> {
  const base = filterSensitiveKeys(args);
  if (Object.prototype.hasOwnProperty.call(base, "filters")) {
    base.filters = summarizeFilters(base.filters);
  }
  if (Object.prototype.hasOwnProperty.call(base, "forced_filters")) {
    base.forced_filters = redactForcedFiltersForAudit(base.forced_filters);
  }
  if (Object.prototype.hasOwnProperty.call(base, "forcedFilters")) {
    base.forcedFilters = redactForcedFiltersForAudit(base.forcedFilters);
  }
  const hasFreeText =
    tool === "lucy_begin_question" ||
    Object.keys(base).some((k) => FREE_TEXT_ARG_KEYS.has(k)) ||
    typeof args.question === "string" ||
    typeof args.intentSummary === "string";

  const summary: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base)) {
    if (hasFreeText && FREE_TEXT_ARG_KEYS.has(k)) continue;
    // 已脱敏的 presence 标记是固定短串，不再收敛。
    summary[k] = v === REDACTED_VALUE_MARKER ? v : boundAuditValue(v);
  }
  return summary;
}

export type ScrubArgsSummaryResult = {
  changed: boolean;
  nextJson: string | null;
};

/**
 * B5 / U11 — 按 **Unicode 码点**截断，**不切断字符**。
 *
 * `String.prototype.slice` 按 UTF-16 码元切，会把代理对（emoji 等）切成两半；
 * 这里按码点（`Array.from`）切，边界永远落在完整字符上。
 */
export function truncateByCodePoints(text: string, maxCodePoints: number): string {
  if (maxCodePoints <= 0) return "";
  const points = Array.from(text);
  if (points.length <= maxCodePoints) return text;
  return points.slice(0, maxCodePoints).join("");
}

export type QueryPreviewResult = {
  /** 有界预览（≤ 500 码点）。 */
  preview: string;
  /** 是否被截断。 */
  truncated: boolean;
  /** 原始输入的 UTF-8 字节长度。 */
  originalBytes: number;
  /** 预览版本标记。 */
  previewVersion: string;
};

/**
 * B5 / U11 — 生成 `query_preview`。
 *
 * 先执行既有脱敏，再生成有界预览；记录截断与原始 UTF-8 字节长度。
 * 摘要**不以截断预览冒充完整输入**（摘要另走 `digest_kind`）。
 */
export function buildQueryPreview(
  redactedText: string,
  options?: { maxCodePoints?: number; previewVersion?: string }
): QueryPreviewResult {
  const maxCodePoints = options?.maxCodePoints ?? QUERY_PREVIEW_MAX_CODEPOINTS;
  const preview = truncateByCodePoints(redactedText, maxCodePoints);
  return {
    preview,
    truncated: preview.length < redactedText.length,
    originalBytes: Buffer.byteLength(redactedText, "utf8"),
    previewVersion: options?.previewVersion ?? "v2p5-1"
  };
}

/** Rewrite stored args_summary JSON; remove every natural-language copy. */
export function scrubArgsSummaryJson(jsonText: string | null | undefined): ScrubArgsSummaryResult {
  if (!jsonText) return { changed: false, nextJson: jsonText ?? null };
  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { changed: false, nextJson: jsonText };
    }
    obj = { ...(parsed as Record<string, unknown>) };
  } catch {
    return { changed: false, nextJson: jsonText };
  }

  let changed = false;
  for (const key of FREE_TEXT_ARG_KEYS) {
    if (key in obj) {
      delete obj[key];
      changed = true;
    }
  }

  return { changed, nextJson: changed ? JSON.stringify(obj) : jsonText };
}
