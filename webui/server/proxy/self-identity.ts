/**
 * REQ-0376 — MCP `self_identity_get` whitelist projection.
 *
 * Pure helpers shared by the proxy handler and unit tests:
 * - `isSelfIdentityEmptyArgs` — raw argument shape gate (no value retention).
 * - Branding-derived `instance_label` (explicit override only; default never leaks).
 * - Credential metadata parsing (created / expiry) aligned with `token-expiry.ts`.
 * - Whitelist logical card + human-readable text from the same sanitized projection.
 */
import { sanitizeIdentityText, type CurrentIdentityRole } from "./current-identity.js";
import type { BrandingReadResult } from "../branding.js";
import type {
  SelfIdentityQueryAccess,
  SelfIdentityRowScope,
  SelfIdentityScopeSource,
  SelfIdentityScopeState
} from "./acl.js";

export const SELF_IDENTITY_CARD_MAX_SOURCES = 10;

export interface SelfIdentityCredentialMetaInput {
  createdRaw: string | null;
  expiresAtRaw: string | null;
  recordKey: string;
}

export interface SelfIdentityCard {
  as_of: string;
  instance_label: string | null;
  agent: {
    id: string;
    display_name: string;
    created_at: null;
  };
  roles: Array<{ id: string; description: string | null }>;
  credential: {
    label: string | null;
    token_hint: null;
    created_at: string | null;
    created_date: string | null;
    expiry_state: "dated" | "no_expiry" | "unknown";
    expires_at: string | null;
    remaining_seconds: number | null;
  };
  access: {
    actions: string[];
    scope_state: SelfIdentityScopeState;
    sources: SelfIdentityScopeSource[];
  };
  limits: {
    row_limit: number | null;
    timeout_ms: null;
  };
  next_steps: string[];
  support_ref: string | null;
  support_summary: {
    instance_label: string | null;
    agent_id: string;
    as_of: string;
    support_ref: string | null;
  };
}

export interface SelfIdentityProjectionInput {
  asOfMs: number;
  instanceLabel: string | null;
  identity: {
    userId: string;
    tokenLabel: string;
    credentialMeta?: SelfIdentityCredentialMetaInput | null;
    displayName: string;
  };
  roles: readonly CurrentIdentityRole[];
  actions: readonly string[];
  scope: {
    scopeState: SelfIdentityScopeState;
    sources: readonly SelfIdentityScopeSource[];
  } | null | undefined;
  supportRef: string | null;
  rowLimit: number | null;
}

export type SelfIdentityProjectionResult =
  | { ok: true; card: SelfIdentityCard; text: string }
  | { ok: false; reason: "invalid_identity" | "invalid_credential" | "expired" | "invalid_time" };

const SUSPECTED_SECRET_PATTERNS: readonly RegExp[] = [
  /sha256:[0-9a-f]{6,}/i,
  /\bbearer\s+[A-Za-z0-9._~+/=-]{4,}/i,
  /\b(?:sk|pk|ghp|gho|github_pat|AKIA)[-_A-Za-z0-9]{8,}\b/,
  /\b[a-f0-9]{32,}\b/i,
  /\b[A-Za-z0-9+/_-]{32,}={0,2}\b/,
  /(?:^|[^A-Za-z0-9])(?:token|secret|password|passwd|api[_-]?key|credential|private[_-]?key)[^A-Za-z0-9]?[A-Za-z0-9_-]{3,}/i,
  /(?:密钥|口令|密码|令牌)/,
  /token[_-]?(?:hint|value|hash)/i
];

/** Heuristic secret detector for optional display text (labels / instance name). */
export function containsSuspectedSecret(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return SUSPECTED_SECRET_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/** Only `undefined` or an empty plain object `{}` is accepted. Never inspects values. */
export function isSelfIdentityEmptyArgs(raw: unknown): boolean {
  if (raw === undefined) return true;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return false;
  return Object.keys(raw as Record<string, unknown>).length === 0;
}

function compareUnicodeCodePoints(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftPoint = left[index].codePointAt(0) ?? 0;
    const rightPoint = right[index].codePointAt(0) ?? 0;
    if (leftPoint !== rightPoint) return leftPoint - rightPoint;
  }
  return left.length - right.length;
}

export function formatUtcRfc3339(ms: number): string {
  return new Date(ms).toISOString().replace(/\.000Z$/, "Z");
}

/**
 * `instance_label` — explicit `branding.yaml` override only.
 * Missing / valid_empty / corrupted / unreadable all yield null; the built-in
 * default ("Lucy WebUI") is never emitted.
 */
export function resolveSelfIdentityInstanceLabel(
  state: Pick<BrandingReadResult, "status" | "config"> | null | undefined
): string | null {
  if (!state || state.status !== "valid_override") return null;
  const rawTitle = typeof state.config?.productTitle === "string" ? state.config.productTitle : "";
  const rawName = typeof state.config?.productName === "string" ? state.config.productName : "";
  const raw = rawTitle.trim() || rawName.trim();
  if (!raw) return null;
  if (containsSuspectedSecret(raw)) return null;
  const sanitized = sanitizeIdentityText(raw);
  if (!sanitized || containsSuspectedSecret(sanitized)) return null;
  return sanitized;
}

function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

const TIMESTAMP_WITH_TIMEZONE_RE =
  /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:[Zz]|[+-]\d{2}:?\d{2})$/;

export function parseSelfIdentityCreated(raw: string | null | undefined): {
  created_at: string | null;
  created_date: string | null;
} {
  if (typeof raw !== "string") return { created_at: null, created_date: null };
  const trimmed = raw.trim();
  if (!trimmed) return { created_at: null, created_date: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return isValidDateOnly(trimmed)
      ? { created_at: null, created_date: trimmed }
      : { created_at: null, created_date: null };
  }
  if (!TIMESTAMP_WITH_TIMEZONE_RE.test(trimmed)) {
    return { created_at: null, created_date: null };
  }
  if (!isValidDateOnly(trimmed.slice(0, 10))) {
    return { created_at: null, created_date: null };
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return { created_at: null, created_date: null };
  return { created_at: formatUtcRfc3339(ms), created_date: null };
}

export type SelfIdentityExpiryParse =
  | { state: "dated"; deadlineMs: number }
  | { state: "no_expiry" }
  | { state: "unknown" }
  | { state: "invalid" };

/**
 * Expiry parsing aligned with `token-expiry.ts`:
 * - null / empty / never / none / permanent → no_expiry;
 * - `YYYY-MM-DD` → UTC end-of-day `T23:59:59.999Z`;
 * - anything unparseable / invalid calendar date → invalid (fail closed).
 */
export function parseSelfIdentityExpiry(
  credentialMetaPresent: boolean,
  raw: string | null | undefined
): SelfIdentityExpiryParse {
  if (!credentialMetaPresent) return { state: "unknown" };
  if (raw === undefined || raw === null) return { state: "no_expiry" };
  if (typeof raw !== "string") return { state: "invalid" };
  const trimmed = raw.trim();
  if (!trimmed) return { state: "no_expiry" };
  if (/^(never|none|null|permanent)$/i.test(trimmed)) return { state: "no_expiry" };
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    if (!isValidDateOnly(trimmed)) return { state: "invalid" };
    const deadlineMs = Date.parse(`${trimmed}T23:59:59.999Z`);
    return Number.isNaN(deadlineMs) ? { state: "invalid" } : { state: "dated", deadlineMs };
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return { state: "invalid" };
  return { state: "dated", deadlineMs: ms };
}

function sanitizeOptionalText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (containsSuspectedSecret(raw)) return null;
  const sanitized = sanitizeIdentityText(raw);
  if (!sanitized || containsSuspectedSecret(sanitized)) return null;
  return sanitized;
}

function buildNextSteps(actions: readonly string[], supportRef: string | null): string[] {
  const steps: string[] = [];
  if (actions.includes("data_catalog_list")) {
    steps.push("可用 data_catalog_list 查看目录。");
  } else if (actions.includes("lucy_catalog")) {
    steps.push("可用 lucy_catalog 查看目录。");
  } else if (actions.includes("kx_catalog")) {
    steps.push("可用 kx_catalog 查看目录。");
  }
  if (actions.includes("data_schema_get")) {
    steps.push("可用 data_schema_get 查看已授权来源的定义。");
  } else if (actions.includes("lucy_read_source")) {
    steps.push("可用 lucy_read_source 查看已授权来源的定义。");
  }
  if (actions.includes("data_query_run") || actions.includes("lucy_query")) {
    steps.push("使用可见的查询工具按授权来源继续问数。");
  }
  steps.push("续期请联系签发方，无需发送密钥。");
  steps.push("如需最新权限，请重新连接后再核对。");
  if (supportRef) {
    steps.push("如需运维协助，可提供 support_ref 核对，无需发送密钥。");
  }
  return steps;
}

export function buildSelfIdentityProjection(
  input: SelfIdentityProjectionInput
): SelfIdentityProjectionResult {
  if (!Number.isFinite(input.asOfMs)) return { ok: false, reason: "invalid_time" };
  const asOfMs = Math.floor(input.asOfMs);
  const asOf = formatUtcRfc3339(asOfMs);

  const agentId = sanitizeIdentityText(input.identity.userId);
  if (!agentId || containsSuspectedSecret(input.identity.userId) || containsSuspectedSecret(agentId)) {
    return { ok: false, reason: "invalid_identity" };
  }
  const displayCandidate = sanitizeIdentityText(input.identity.displayName);
  const displayName = displayCandidate
    && !containsSuspectedSecret(input.identity.displayName)
    && !containsSuspectedSecret(displayCandidate)
    ? displayCandidate
    : agentId;

  const roles: Array<{ id: string; description: string | null }> = [];
  const seenRoleIds = new Set<string>();
  for (const role of input.roles) {
    if (containsSuspectedSecret(role.id)) return { ok: false, reason: "invalid_identity" };
    const id = sanitizeIdentityText(role.id);
    if (!id) return { ok: false, reason: "invalid_identity" };
    if (seenRoleIds.has(id)) continue;
    seenRoleIds.add(id);
    const description = sanitizeOptionalText(role.description);
    roles.push({ id, description });
  }
  roles.sort((a, b) => compareUnicodeCodePoints(a.id, b.id));

  const credentialMeta = input.identity.credentialMeta ?? null;
  const credentialMetaPresent = credentialMeta !== null;
  const created = parseSelfIdentityCreated(credentialMeta?.createdRaw ?? null);
  const expiry = parseSelfIdentityExpiry(credentialMetaPresent, credentialMeta?.expiresAtRaw ?? null);
  let expiryState: "dated" | "no_expiry" | "unknown";
  let expiresAt: string | null = null;
  let remainingSeconds: number | null = null;
  if (expiry.state === "invalid") return { ok: false, reason: "invalid_credential" };
  if (expiry.state === "dated") {
    if (expiry.deadlineMs <= asOfMs) return { ok: false, reason: "expired" };
    const remaining = Math.ceil((expiry.deadlineMs - asOfMs) / 1000);
    if (!(remaining > 0)) return { ok: false, reason: "expired" };
    expiryState = "dated";
    expiresAt = formatUtcRfc3339(expiry.deadlineMs);
    remainingSeconds = remaining;
  } else if (expiry.state === "no_expiry") {
    expiryState = "no_expiry";
  } else {
    expiryState = "unknown";
  }

  const actions = [...new Set(
    input.actions
      .filter((action): action is string => typeof action === "string")
      .map((action) => action.trim())
      .filter(Boolean)
  )].sort(compareUnicodeCodePoints);

  const rawScope = input.scope;
  const scopeStates: readonly SelfIdentityScopeState[] = ["complete", "partial", "unavailable", "not_granted"];
  const scopeState: SelfIdentityScopeState = rawScope && scopeStates.includes(rawScope.scopeState)
    ? rawScope.scopeState
    : "unavailable";
  const allowedQueryAccess: readonly SelfIdentityQueryAccess[] = ["allowed", "denied", "unknown"];
  const allowedRowScope: readonly SelfIdentityRowScope[] = ["restricted", "unrestricted", "unknown"];
  const sources: SelfIdentityScopeSource[] = (scopeState === "not_granted" || scopeState === "unavailable")
    ? []
    : (Array.isArray(rawScope?.sources) ? rawScope.sources : [])
      .slice(0, SELF_IDENTITY_CARD_MAX_SOURCES)
      .map((source) => ({
        connection: String(source.connection),
        source: String(source.source),
        query_access: allowedQueryAccess.includes(source.query_access) ? source.query_access : "unknown",
        row_scope: allowedRowScope.includes(source.row_scope) ? source.row_scope : "unknown"
      }));

  const supportRef = typeof input.supportRef === "string" && input.supportRef.trim()
    ? sanitizeIdentityText(input.supportRef)
    : null;
  const instanceLabel = input.instanceLabel ?? null;
  const label = sanitizeOptionalText(input.identity.tokenLabel);
  const rowLimit = typeof input.rowLimit === "number" && Number.isFinite(input.rowLimit)
    ? Math.floor(input.rowLimit)
    : null;

  const card: SelfIdentityCard = {
    as_of: asOf,
    instance_label: instanceLabel,
    agent: {
      id: agentId,
      display_name: displayName,
      created_at: null
    },
    roles,
    credential: {
      label,
      token_hint: null,
      created_at: created.created_at,
      created_date: created.created_date,
      expiry_state: expiryState,
      expires_at: expiresAt,
      remaining_seconds: remainingSeconds
    },
    access: {
      actions,
      scope_state: scopeState,
      sources
    },
    limits: {
      row_limit: rowLimit,
      timeout_ms: null
    },
    next_steps: buildNextSteps(actions, supportRef),
    support_ref: supportRef,
    support_summary: {
      instance_label: instanceLabel,
      agent_id: agentId,
      as_of: asOf,
      support_ref: supportRef
    }
  };
  return { ok: true, card, text: formatSelfIdentityText(card) };
}

/** Human-readable text derived solely from the sanitized logical card. */
export function formatSelfIdentityText(card: SelfIdentityCard): string {
  const lines: string[] = [];
  const instance = card.instance_label ?? "当前实例";
  lines.push(`你当前以 ${card.agent.display_name}（${card.agent.id}）连接${instance}。`);
  const rolesText = card.roles.length > 0
    ? card.roles
        .map((role) => role.description ? `${role.description}（${role.id}）` : role.id)
        .join("、")
    : "无绑定授权角色";
  lines.push(`授权角色：${rolesText}。`);
  lines.push(`核对时点：${card.as_of}（UTC）。`);
  lines.push("Agent 创建时间：未记录。");

  const labelText = card.credential.label ?? "未命名凭据";
  lines.push(`当前凭据：${labelText}；核对片段不披露。`);
  const createdText = card.credential.created_at
    ? `签发时刻 ${card.credential.created_at}（UTC）`
    : card.credential.created_date
      ? `签发日期 ${card.credential.created_date}`
      : "签发时间未记录";
  if (card.credential.expiry_state === "dated" && card.credential.expires_at) {
    lines.push(
      `凭据有效期：${createdText}；到期时间 ${card.credential.expires_at}（UTC），剩余 ${card.credential.remaining_seconds ?? 0} 秒。`
    );
  } else if (card.credential.expiry_state === "no_expiry") {
    lines.push(`凭据有效期：${createdText}；无到期时间。`);
  } else {
    lines.push(`凭据有效期：${createdText}；有效期状态待确认。`);
  }

  lines.push(`可见动作：${card.access.actions.length > 0 ? card.access.actions.join(", ") : "无"}。`);
  if (card.access.scope_state === "not_granted") {
    lines.push("来源范围：未获来源发现授权。");
  } else if (card.access.scope_state === "unavailable") {
    lines.push("来源范围：暂不可用。");
  } else if (card.access.sources.length === 0) {
    lines.push(`来源范围（${card.access.scope_state}）：无可见来源。`);
  } else {
    lines.push(`来源范围（${card.access.scope_state}）：`);
    for (const source of card.access.sources) {
      lines.push(
        `- ${source.connection} / ${source.source}：query_access=${source.query_access}，row_scope=${source.row_scope}`
      );
    }
  }
  lines.push(
    `查询上限：单次最多 ${card.limits.row_limit ?? "未知"} 行；统一查询超时上限未承诺。`
  );
  lines.push(`下一步：${card.next_steps.join(" ")}`);
  if (card.support_ref) {
    lines.push(`关联号：${card.support_ref}`);
  }
  return lines.join("\n");
}
