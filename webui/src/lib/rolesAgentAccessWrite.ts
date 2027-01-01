import { ApiError, GATEWAY_TIMEOUT, GATEWAY_UNAVAILABLE } from "./apiClient";
import { apiGet } from "./apiClient";
import type { AccessWriteAck } from "./types";

/** Object-version dryRun / write binding (P1-59 RACS). */
export type RacsPreviewBinding = {
  baseObjectVersion: string;
  previewToken: string;
  compileInputsDigest?: string;
};

export type AccessWriteStatusOutcome = "committed" | "not_committed" | "unknown";

export type AccessWriteStatusResult = {
  operationId: string;
  outcome: AccessWriteStatusOutcome;
  objectKind?: "role" | "agent";
  objectId?: string;
  committedObjectVersion?: string;
  committedConfigDigest?: string;
  disclosure?: string;
  persisted?: boolean;
  runtimeAck?: boolean;
  policyRev?: number;
};

export type RolesAgentWriteErrorKind =
  | "conflict_object_version"
  | "conflict_target_changed"
  | "preview_input_changed"
  | "publish_busy"
  | "preparation_timeout"
  | "agent_reenable_row_policy_blocked"
  | "auth"
  | "rate_limited"
  | "transport_uncertain"
  | "write_terminal_failure"
  | "other";

export type ClassifiedRolesAgentWriteError = {
  kind: RolesAgentWriteErrorKind;
  userMessage: string;
  code?: string;
  detail?: unknown;
  /** HTTP-layer meta for diagnostics (not primary user copy). */
  requestId?: string;
  operationId?: string;
};

export const RACS_STATUS_POLL_MAX_ATTEMPTS = 3;
export const RACS_STATUS_POLL_MAX_MS = 6000;

export const MSG_PUBLISH_BUSY = "有变更正在保存，请稍后重试";
export const MSG_ACCESS_WRITE_BUSY = "当前有配置正在保存，你的修改已保留。";
export const MSG_ACCESS_WRITE_PREP_TIMEOUT =
  "角色权限编译与校验耗时过长，本次未保存。你的修改已保留，可直接重试。";
export const MSG_OBJECT_CHANGED = "配置已变化：请比较原始值、您的修改与当前值，并重新预览后保存。";
export const MSG_SAVE_PENDING = "保存结果待确认：提交终态尚未核实，草稿已保留。";
export const MSG_ACCESS_ACTIVATING = "配置已保存，正在确认 MCP 已应用新权限。";
export const MSG_ACCESS_ACTIVATION_RECOVERY = "配置已保存，MCP 权限生效仍待确认。请核对操作状态。";
export const MSG_DRAFT_MATCHES_CURRENT =
  "当前配置与您的草稿一致，不能据此认定本次保存已成功，请继续核对或重新预览。";

export function formatAccessWriteBusyMessage(detail?: Record<string, unknown>): string {
  const reason = typeof detail?.reason === "string" ? detail.reason : undefined;
  switch (reason) {
    case "lock_held":
      return "当前有其他配置正在保存，你的修改已保留。请稍后重试。";
    case "connection_fence_busy":
      return "当前有数据源连接能力正在变更，你的修改已保留。请稍后重试。";
    case "admission_capacity_exhausted":
      return "当前并发保存请求较多，你的修改已保留。请稍后重试。";
    case "candidate_rebuild_exhausted":
      return "保存期间权限基线多次变化，本次未保存。你的修改已保留，请重新预览后重试。";
    default:
      return MSG_ACCESS_WRITE_BUSY;
  }
}

/**
 * RACS operationId for Role／Agent formal writes.
 * Must work on intranet-HTTP (non-secure context) where `crypto.randomUUID` is
 * often missing — same constraint as clipboard / Wiki batch idempotency keys.
 */
export function newRolesAgentOperationId(): string {
  const globalCrypto = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (globalCrypto && typeof globalCrypto.randomUUID === "function") {
    return globalCrypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (globalCrypto && typeof globalCrypto.getRandomValues === "function") {
    globalCrypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  // RFC 4122 version 4 / variant 10xx
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Fetch／gateway transport uncertainty — not programming TypeErrors. */
const NETWORK_TYPE_ERROR =
  /failed to fetch|networkerror|load failed|network request failed|fetch failed/i;

export function isTransportUncertainError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.code === GATEWAY_UNAVAILABLE || error.code === GATEWAY_TIMEOUT;
  }
  if (error instanceof TypeError) {
    return NETWORK_TYPE_ERROR.test(error.message || "");
  }
  if (error instanceof DOMException && error.name === "AbortError") return true;
  return false;
}

export function classifyRolesAgentWriteError(error: unknown): ClassifiedRolesAgentWriteError {
  if (isTransportUncertainError(error)) {
    return {
      kind: "transport_uncertain",
      userMessage: MSG_SAVE_PENDING,
      code: error instanceof ApiError ? error.code : "TRANSPORT_UNCERTAIN"
    };
  }
  if (error instanceof ApiError) {
    const detail = error.detail as Record<string, unknown> | undefined;
    const conflictKind = detail?.conflictKind;
    if (error.code === "RACS_OPERATION_IN_PROGRESS") {
      return { kind: "transport_uncertain", userMessage: MSG_SAVE_PENDING, code: error.code, requestId: error.requestId };
    }
    if (error.code === "ACCESS_WRITE_PREPARATION_TIMEOUT") {
      return {
        kind: "preparation_timeout",
        userMessage: error.message?.trim() || MSG_ACCESS_WRITE_PREP_TIMEOUT,
        code: error.code,
        detail: error.detail,
        requestId: error.requestId
      };
    }
    if (error.code === "AGENT_REENABLE_ROW_POLICY_BLOCKED") {
      return {
        kind: "agent_reenable_row_policy_blocked",
        userMessage: error.message?.trim() || "该 Agent 关联的角色行级策略存在冲突，无法重新启用。",
        code: error.code,
        detail: error.detail,
        requestId: error.requestId
      };
    }
    if (error.code === "PUBLISH_COORDINATOR_BUSY") {
      return {
        kind: "publish_busy",
        userMessage: MSG_PUBLISH_BUSY,
        code: error.code,
        detail: error.detail,
        requestId: error.requestId
      };
    }
    if (
      error.code === "ACCESS_WRITE_BUSY" ||
      error.code === "ACCESS_WRITE_PREPARATION_LIMIT"
    ) {
      return {
        kind: "publish_busy",
        userMessage: error.code === "ACCESS_WRITE_PREPARATION_LIMIT"
          ? "本次变更未能受理。请缩小单次变更或检查运行环境。"
          : formatAccessWriteBusyMessage(detail),
        code: error.code,
        detail: error.detail,
        requestId: error.requestId
      };
    }
    if (
      error.code === "PREVIEW_INPUT_CHANGED" ||
      error.code === "COMPILE_PREVIEW_CONFLICT" ||
      error.code === "COMPILE_DIGEST_MISMATCH" ||
      error.code === "COMPILE_PREVIEW_CONSUMED" ||
      error.code === "COMPILE_REFRESH_REQUIRED" ||
      error.code === "COMPILE_PREVIEW_EXPIRED" ||
      error.code === "COMPILE_PREVIEW_TOKEN_INVALID"
    ) {
      return {
        kind: "preview_input_changed",
        userMessage: MSG_OBJECT_CHANGED,
        code: error.code,
        detail: error.detail,
        requestId: error.requestId
      };
    }
    if (error.code === "VERSION_CONFLICT" && conflictKind === "object_version") {
      return {
        kind: "conflict_object_version",
        userMessage: MSG_OBJECT_CHANGED,
        code: error.code,
        detail: error.detail,
        requestId: error.requestId
      };
    }
    if (error.code === "OBJECT_TARGET_CHANGED" || (error.code === "VERSION_CONFLICT" && conflictKind === "target_changed")) {
      return {
        kind: "conflict_target_changed",
        userMessage: MSG_OBJECT_CHANGED,
        code: error.code,
        detail: error.detail,
        requestId: error.requestId
      };
    }
    if (error.httpStatus === 401 || error.httpStatus === 403 || error.code === "AUTH_REQUIRED" || error.code === "FORBIDDEN") {
      return {
        kind: "auth",
        userMessage: error.message || "需要登录或权限不足。",
        code: error.code,
        requestId: error.requestId
      };
    }
    if (error.httpStatus === 429) {
      return {
        kind: "rate_limited",
        userMessage: error.message || "请求过于频繁，请稍后重试。",
        code: error.code,
        requestId: error.requestId
      };
    }
    const data = error.data;
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const status = (data as { status?: unknown }).status;
      if (status === "rolled_back" || status === "recovery_required" || status === "committed") {
        return {
          kind: "write_terminal_failure",
          userMessage: error.message,
          code: error.code,
          detail: data,
          requestId: error.requestId
        };
      }
    }
    return {
      kind: "other",
      userMessage: error.message,
      code: error.code,
      detail: error.detail ?? error.data,
      requestId: error.requestId
    };
  }
  return {
    kind: "other",
    userMessage: error instanceof Error ? error.message : String(error)
  };
}

export async function fetchAccessWriteStatus(operationId: string, signal?: AbortSignal): Promise<AccessWriteStatusResult> {
  return apiGet<AccessWriteStatusResult>(`/api/admin/access-write-status/${encodeURIComponent(operationId)}`, { signal });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isConfirmedAccessWriteStatus(status: AccessWriteStatusResult): boolean {
  return status.outcome === "committed" && status.runtimeAck !== false &&
    (status.persisted === undefined || (status.persisted && status.runtimeAck === true));
}

export function pendingAccessActivation(result: AccessWriteAck): AccessWriteStatusResult | null {
  if (result.persisted !== true || result.runtimeAck !== false || !result.operationId ||
      !Number.isSafeInteger(result.policyRev) || (result.policyRev ?? 0) < 1) return null;
  return { operationId: result.operationId, outcome: "committed", persisted: true, runtimeAck: false, policyRev: result.policyRev };
}

/** Use the authenticated receipt as proof of the exact persisted policy revision. */
export async function pollAccessRuntimeActivation(pending: AccessWriteStatusResult): Promise<AccessWriteStatusResult> {
  const start = performance.now();
  const deadline = start + 15_000;
  let next = start + 1_000;
  while (next < deadline) {
    await sleep(Math.max(0, next - performance.now()));
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(1_000, remaining));
    try {
      const status = await fetchAccessWriteStatus(pending.operationId, controller.signal);
      if (performance.now() < deadline && status.operationId === pending.operationId &&
          status.policyRev === pending.policyRev && status.persisted === true && isConfirmedAccessWriteStatus(status)) return status;
    } catch {
      // A missing status does not change the confirmed durable outcome.
    } finally {
      clearTimeout(timer);
    }
    next += 1_000;
  }
  await sleep(Math.max(0, deadline - performance.now()));
  return pending;
}

/** Bounded read-only status poll — no write replay (P1-59 §4). */
export async function pollAccessWriteStatusBounded(operationId: string): Promise<AccessWriteStatusResult> {
  const started = Date.now();
  let attempts = 0;
  let last: AccessWriteStatusResult = { operationId, outcome: "unknown" };
  while (attempts < RACS_STATUS_POLL_MAX_ATTEMPTS && Date.now() - started < RACS_STATUS_POLL_MAX_MS) {
    attempts += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, Math.min(1900, RACS_STATUS_POLL_MAX_MS - (Date.now() - started))));
    try { last = await fetchAccessWriteStatus(operationId, controller.signal); }
    catch { last = { operationId, outcome: "unknown" }; }
    finally { clearTimeout(timer); }
    if (isConfirmedAccessWriteStatus(last) || last.outcome === "not_committed") return last;
    if (attempts < RACS_STATUS_POLL_MAX_ATTEMPTS && Date.now() - started < RACS_STATUS_POLL_MAX_MS) {
      await sleep(Math.min(250, Math.max(50, RACS_STATUS_POLL_MAX_MS / RACS_STATUS_POLL_MAX_ATTEMPTS)));
    }
  }
  return last;
}

export type DryRunRacsFields = {
  baseObjectVersion?: string;
  previewToken?: string;
  compileInputsDigest?: string;
  version?: string;
};

export function extractRacsPreviewBinding(data: DryRunRacsFields): RacsPreviewBinding | undefined {
  if (typeof data.previewToken !== "string" || !data.previewToken.trim()) return undefined;
  if (typeof data.baseObjectVersion !== "string" || !data.baseObjectVersion.trim()) return undefined;
  return {
    baseObjectVersion: data.baseObjectVersion.trim(),
    previewToken: data.previewToken.trim(),
    compileInputsDigest:
      typeof data.compileInputsDigest === "string" && data.compileInputsDigest.trim()
        ? data.compileInputsDigest.trim()
        : undefined
  };
}

export function buildRacsWriteBody(
  binding: RacsPreviewBinding,
  operationId: string,
  body: Record<string, unknown>
): Record<string, unknown> {
  const { version: _legacy, baseObjectVersion: _old, previewToken: _pt, operationId: _op, compileInputsDigest: _cid, ...rest } =
    body;
  return {
    ...rest,
    dryRun: false,
    baseObjectVersion: binding.baseObjectVersion,
    previewToken: binding.previewToken,
    operationId,
    ...(binding.compileInputsDigest ? { compileInputsDigest: binding.compileInputsDigest } : {})
  };
}

export function accessWriteAckFromCommittedStatus(status: AccessWriteStatusResult): AccessWriteAck | null {
  if (!isConfirmedAccessWriteStatus(status)) return null;
  return {
    written: true,
    status: "committed",
    runtimeAck: true,
    ...(status.persisted === undefined ? {} : { persisted: status.persisted, policyRev: status.policyRev })
  };
}

export function shouldOfferThreeWayCompare(kind: RolesAgentWriteErrorKind): boolean {
  return kind === "conflict_object_version" || kind === "conflict_target_changed" || kind === "preview_input_changed";
}
