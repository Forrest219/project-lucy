/**
 * REQ-0306 (I4) — Read-Only Modeling Status & Sanitized Sample Preview SPI Wrappers.
 *
 * Implements two module-gated read-only MCP tool executors:
 *   - `data_modeling_status`  -> `GET /spi/products/<id>/status` or `GET /spi/handoffs/<handoff_id>`
 *   - `data_modeling_preview` -> `GET /spi/products/<id>/preview?limit=<n>`
 *
 * Guarantees:
 * - Strict REQ-0200 order: module switch -> `checkToolChannelOnly` (before param validation) -> params.
 * - Disabled module (`false`, default) performs zero network probes and returns `tool_unavailable`.
 * - Bounded timeout (`<= 2000ms`); upstream failure/timeout/5xx degrades honestly to
 *   `engine_unavailable` without throwing and without consuming `data_query_run` budget.
 * - `preview` enforces `limit <= 50`, fails closed on capabilities lacking `preview`,
 *   runs a recursive credential/secret scan, and always marks `preview_only: true`,
 *   `publish_approval_required: true` and `row_policy_protected`.
 * - Zero hardcoded external engine codenames in customer-visible text/guidance.
 */

import { checkToolChannelOnly } from "../../proxy/acl.js";
import { writeLog, type AccessLogEntry } from "../../proxy/audit.js";
import type { Identity } from "../../proxy/identity.js";
import {
  DATA_MODELING_PREVIEW_TOOL,
  DATA_MODELING_STATUS_TOOL,
  DEFAULT_PREVIEW_LIMIT,
  MAX_PREVIEW_LIMIT,
  PREVIEW_SCHEMA_VERSION,
  isDataModelingEnabled,
  probeDataModelingCapabilities,
  resolveDataModelingBearerToken,
  resolveDataModelingEndpoint,
  resolveDataModelingTimeoutMs,
  type CapabilitiesProbeResult,
  type DataModelingCapabilitiesPayload,
  type DataModelingConfigOptions
} from "./config.js";
import type { PreviewManagedBatchOutcome } from "./managed-batch-consumption.js";
import {
  executeManagedBatchPreview as executeManagedBatchPreviewForOrchestration,
  type ManagedBatchOrchestrationDependencies,
  type ManagedBatchPreviewLocator
} from "./managed-batch-wiring.js";
import {
  confirmationFields,
  getCachedProductStatus,
  localApprovalSyncState,
  setCachedProductStatus,
  type FreshnessState,
  type ProductLifecycleStage,
  type ProductLifecycleStatus,
  type ProductSyncState
} from "./freshness-cache.js";
import { scanHandoffForForbiddenSecrets } from "./handoff.js";

export const MAX_ORCHESTRATION_TIMEOUT_MS = 2_000;
export const STATUS_CACHE_TTL_MS = 60_000;
export const PUBLISH_WORKBENCH_PATH = "/publish/workbench";

const SAFE_IDENTIFIER_RE = /^[A-Za-z0-9_.-]{1,128}$/;

const VALID_LIFECYCLE_STAGES = new Set<ProductLifecycleStage>([
  "draft",
  "building",
  "in_review",
  "scheduled_paused",
  "prod_ready",
  "degraded",
  "blocked"
]);

const VALID_FRESHNESS_STATES = new Set<FreshnessState>([
  "fresh",
  "stale_warn",
  "stale_error",
  "unknown"
]);

const VALID_SYNC_STATES = new Set<ProductSyncState>([
  "not_pushed",
  "staged",
  "published",
  "push_failed"
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSafeIdentifier(value: unknown): value is string {
  return typeof value === "string" && SAFE_IDENTIFIER_RE.test(value);
}

function normalizeLifecycleStage(raw: unknown): ProductLifecycleStage {
  if (typeof raw === "string" && VALID_LIFECYCLE_STAGES.has(raw as ProductLifecycleStage)) {
    return raw as ProductLifecycleStage;
  }
  return "degraded";
}

function normalizeFreshnessState(raw: unknown): FreshnessState {
  if (typeof raw === "string" && VALID_FRESHNESS_STATES.has(raw as FreshnessState)) {
    return raw as FreshnessState;
  }
  return "unknown";
}

function normalizeSyncState(raw: unknown): ProductSyncState {
  if (typeof raw === "string" && VALID_SYNC_STATES.has(raw as ProductSyncState)) {
    return raw as ProductSyncState;
  }
  return "not_pushed";
}

function normalizeOptionalIso(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeGateSummary(raw: unknown): Record<string, unknown> | null {
  return isRecord(raw) ? { ...raw } : null;
}

function resolveBoundedTimeoutMs(options: ExecuteDataModelingOptions): number {
  const explicit =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.floor(options.timeoutMs)
      : resolveDataModelingTimeoutMs(options);
  return Math.max(1, Math.min(MAX_ORCHESTRATION_TIMEOUT_MS, explicit));
}

export interface DataModelingOrchestrationDependencies {
  checkToolChannel?: typeof checkToolChannelOnly;
  probeCapabilities?: () => Promise<CapabilitiesProbeResult>;
  capabilities?: DataModelingCapabilitiesPayload;
  writeAuditLog?: (entry: AccessLogEntry) => Promise<number | void>;
  now?: () => Date;
  /** REQ-0344 — trusted managed-batch preview/status routing; no production default. */
  managedBatch?: ManagedBatchOrchestrationDependencies;
}

export interface ExecuteDataModelingOptions extends DataModelingConfigOptions {
  deps?: DataModelingOrchestrationDependencies;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => Date;
  /** Set true when the caller (e.g. mcp-proxy) writes the consolidated access_log row itself. */
  skipAudit?: boolean;
  requestId?: string | number | null;
  lucySessionId?: string;
  lucyTurnId?: string;
}

export type DataModelingErrorCategory =
  | "authorization"
  | "input"
  | "governance"
  | "availability"
  | "unsupported";

export interface DataModelingErrorResult {
  ok: false;
  errorCode: string;
  reason: string;
  category: DataModelingErrorCategory;
  message: string;
  detail?: Record<string, unknown>;
}

export interface DataModelingStatusSuccess {
  ok: true;
  source: "cache" | "engine" | "handoff";
  product_id: string | null;
  product_name?: string;
  handoff_id: string | null;
  status: ProductLifecycleStage | null;
  sync_state: ProductSyncState | null;
  freshness_state: FreshnessState | null;
  data_as_of: string | null;
  last_prod_run_at: string | null;
  next_scheduled_at: string | null;
  sla_warning?: string;
  gate_summary: Record<string, unknown> | null;
  handoff_status?: "accepted" | "duplicate" | null;
  job_id?: string | null;
  job_status?: "queued" | "running" | "linked" | "failed" | null;
  awaiting_confirmation?: boolean;
  missing_fields?: string[];
  product_status_unavailable?: boolean;
  next_step?: string;
}

export type ExecuteDataModelingStatusResult =
  | DataModelingStatusSuccess
  | DataModelingErrorResult;

export interface DataModelingPreviewSuccess {
  ok: true;
  schema_version: string;
  product_id: string;
  generated_at: string;
  preview_only: true;
  publish_approval_required: true;
  row_policy_protected: boolean;
  limit: number;
  gate_summary: Record<string, unknown> | null;
  table: string;
  row_count: number;
  columns: Record<string, string>;
  metrics_diff: Record<string, unknown>;
  sample: Array<Record<string, unknown>>;
  guidance: string;
  [key: string]: unknown;
}

export type ExecuteDataModelingPreviewResult =
  | DataModelingPreviewSuccess
  | DataModelingErrorResult;

interface StatusArgs {
  product_id?: string;
  handoff_id?: string;
  refresh: boolean;
}

interface PreviewArgs {
  product_id: string;
  limit: number;
  locator?: ManagedBatchPreviewLocator;
}

function errorResult(
  errorCode: string,
  category: DataModelingErrorCategory,
  message: string,
  detail?: Record<string, unknown>
): DataModelingErrorResult {
  return {
    ok: false,
    errorCode,
    reason: errorCode,
    category,
    message,
    ...(detail ? { detail } : {})
  };
}

function pickStringArg(
  args: Record<string, unknown>,
  canonicalKey: string,
  aliasKey: string
): { ok: true; value: string | undefined } | { ok: false; message: string } {
  const canonical = args[canonicalKey];
  const alias = args[aliasKey];
  if (
    canonical !== undefined &&
    alias !== undefined &&
    typeof canonical === "string" &&
    typeof alias === "string" &&
    canonical !== alias
  ) {
    return {
      ok: false,
      message: `Conflicting values provided for ${canonicalKey} and ${aliasKey}.`
    };
  }
  const value = canonical !== undefined ? canonical : alias;
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  if (typeof value !== "string") {
    return { ok: false, message: `${canonicalKey} must be a non-empty string identifier.` };
  }
  const trimmed = value.trim();
  if (!trimmed || !SAFE_IDENTIFIER_RE.test(trimmed)) {
    return { ok: false, message: `${canonicalKey} must be a non-empty safe identifier.` };
  }
  return { ok: true, value: trimmed };
}

function parseStatusArgs(
  rawArgs: unknown
): { ok: true; args: StatusArgs } | { ok: false; message: string } {
  if (!isRecord(rawArgs)) {
    return {
      ok: false,
      message: "Arguments must be a JSON object containing product_id or handoff_id."
    };
  }

  const product = pickStringArg(rawArgs, "product_id", "productId");
  if (!product.ok) return product;
  const handoff = pickStringArg(rawArgs, "handoff_id", "handoffId");
  if (!handoff.ok) return handoff;

  const rawRefresh = rawArgs.refresh;
  let refresh = false;
  if (rawRefresh !== undefined && rawRefresh !== null) {
    if (typeof rawRefresh !== "boolean") {
      return { ok: false, message: "refresh must be a boolean when provided." };
    }
    refresh = rawRefresh;
  }

  if (!product.value && !handoff.value) {
    return {
      ok: false,
      message: "At least one of product_id or handoff_id must be provided."
    };
  }

  return {
    ok: true,
    args: {
      ...(product.value ? { product_id: product.value } : {}),
      ...(handoff.value ? { handoff_id: handoff.value } : {}),
      refresh
    }
  };
}

function parsePreviewArgs(
  rawArgs: unknown
): { ok: true; args: PreviewArgs } | { ok: false; message: string } {
  if (!isRecord(rawArgs)) {
    return { ok: false, message: "Arguments must be a JSON object containing product_id." };
  }

  const product = pickStringArg(rawArgs, "product_id", "productId");
  if (!product.ok) return product;
  if (!product.value) {
    return { ok: false, message: "product_id is required and must be a non-empty safe identifier." };
  }

  const rawLimit = rawArgs.limit;
  let limit = DEFAULT_PREVIEW_LIMIT;
  if (rawLimit !== undefined && rawLimit !== null) {
    if (typeof rawLimit !== "number" || !Number.isInteger(rawLimit)) {
      return { ok: false, message: "limit must be a positive integer." };
    }
    if (rawLimit < 1) {
      return { ok: false, message: "limit must be at least 1." };
    }
    limit = Math.min(rawLimit, MAX_PREVIEW_LIMIT);
  }

  const locatorKeys = ["receipt_id", "revision_id", "run_id", "logical_id"] as const;
  const present = locatorKeys.filter((key) => rawArgs[key] !== undefined);
  let locator: ManagedBatchPreviewLocator | undefined;
  if (present.length > 0) {
    if (present.length !== locatorKeys.length) {
      return {
        ok: false,
        message: "Managed batch preview requires receipt_id, revision_id, run_id and logical_id together."
      };
    }
    for (const key of locatorKeys) {
      if (typeof rawArgs[key] !== "string" || !SAFE_IDENTIFIER_RE.test(rawArgs[key] as string)) {
        return { ok: false, message: `${key} must be a non-empty safe identifier.` };
      }
    }
    const revisionId = rawArgs.revision_id as string;
    if (!/^rev_[0-9a-f]{64}$/.test(revisionId)) {
      return { ok: false, message: "revision_id must be a complete native revision." };
    }
    locator = {
      product_id: product.value,
      receipt_id: rawArgs.receipt_id as string,
      revision_id: revisionId,
      run_id: rawArgs.run_id as string,
      logical_id: rawArgs.logical_id as string
    };
  }

  return {
    ok: true,
    args: {
      product_id: product.value,
      limit: Math.min(limit, MAX_PREVIEW_LIMIT),
      ...(locator ? { locator } : {})
    }
  };
}

type FetchJsonResult =
  | { ok: true; status: number; data: Record<string, unknown> }
  | { ok: false; reason: string; httpStatus?: number };

async function fetchSpiJson(
  url: string,
  init: {
    fetchFn: typeof fetch;
    method: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    timeoutMs: number;
  }
): Promise<FetchJsonResult> {
  if (init.timeoutMs <= 0) return { ok: false, reason: "timeout" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs);
  try {
    const response = await init.fetchFn(url, {
      method: init.method,
      headers: init.headers ?? {},
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal: controller.signal
    });
    if (!response.ok) {
      return {
        ok: false,
        reason: response.status === 401 || response.status === 403 ? "auth_failed" : "http_error",
        httpStatus: response.status
      };
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return { ok: false, reason: "invalid_json", httpStatus: response.status };
    }
    if (!isRecord(data)) {
      return { ok: false, reason: "invalid_payload", httpStatus: response.status };
    }
    return { ok: true, status: response.status, data };
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" || err.message.toLowerCase().includes("abort"));
    return {
      ok: false,
      reason: isAbort ? "timeout" : "unreachable"
    };
  } finally {
    clearTimeout(timer);
  }
}

function buildAuthHeaders(token: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  return headers;
}

function buildEngineUnavailable(
  reason: string,
  detail?: Record<string, unknown>
): DataModelingErrorResult {
  const message =
    reason === "timeout"
      ? "Data modeling engine request timed out."
      : reason === "endpoint_not_configured"
        ? "Data modeling service endpoint is not configured."
        : "Data modeling engine is currently unavailable.";
  return errorResult(
    "engine_unavailable",
    "availability",
    message,
    { reason, ...(detail ?? {}) }
  );
}

const CONFIRM_STEP = "请协作人补齐验收材料，由业务负责人确认验收卡后继续原任务。";

function nextStepForSyncState(syncState: ProductSyncState | null): string | undefined {
  switch (syncState) {
    case "staged":
      return `当前产物处于待发布状态（staged）。请管理员前往发布工作台（${PUBLISH_WORKBENCH_PATH}）复核口径并完成审批后发布。`;
    case "push_failed":
      return `同步推送失败（push_failed）。请在发布工作台（${PUBLISH_WORKBENCH_PATH}）复核后重试。`;
    case "not_pushed":
      return `产物尚未进入发布队列（not_pushed）。请管理员在发布工作台（${PUBLISH_WORKBENCH_PATH}）完成审批发布。`;
    case "published":
      return "产物已完成发布，可通过在线问数查询该数据产品。";
    default:
      return undefined;
  }
}

function isCachedStatusFresh(status: ProductLifecycleStatus, nowMs: number): boolean {
  const updatedMs = Date.parse(status.updated_at);
  if (!Number.isFinite(updatedMs)) return false;
  const ageMs = nowMs - updatedMs;
  return ageMs <= STATUS_CACHE_TTL_MS && ageMs >= -5_000;
}

function statusFromEnginePayload(
  productId: string,
  body: Record<string, unknown>,
  now: Date
): ProductLifecycleStatus {
  const freshnessState = normalizeFreshnessState(body.freshness_state);
  const gateSummary = normalizeGateSummary(body.gate_summary);
  const productName = body.product_name ?? body.name;
  return {
    ...confirmationFields(body),
    product_id: productId,
    ...(typeof productName === "string" && productName.trim() ? { product_name: productName.trim() } : {}),
    status: normalizeLifecycleStage(body.status),
    handoff_id: normalizeOptionalIso(body.handoff_id),
    last_prod_run_at: normalizeOptionalIso(body.last_prod_run_at),
    next_scheduled_at: normalizeOptionalIso(body.next_scheduled_at),
    freshness_state: freshnessState,
    sync_state: localApprovalSyncState(productId, body) ?? normalizeSyncState(body.sync_state ?? body.lucy_sync_state),
    data_as_of: freshnessState === "unknown" ? null : normalizeOptionalIso(body.data_as_of),
    gate_summary: gateSummary,
    updated_at: now.toISOString()
  };
}

function statusSuccessFromRecord(
  record: ProductLifecycleStatus,
  source: "cache" | "engine"
): DataModelingStatusSuccess {
  const nextStep = record.awaiting_confirmation ? CONFIRM_STEP : nextStepForSyncState(record.sync_state);
  return {
    ok: true,
    source,
    ...(record.awaiting_confirmation ? { awaiting_confirmation: true, missing_fields: record.missing_fields } : {}),
    product_id: record.product_id,
    ...(record.product_name ? { product_name: record.product_name } : {}),
    handoff_id: record.handoff_id ?? null,
    status: record.status ?? "degraded",
    sync_state: record.sync_state ?? "not_pushed",
    freshness_state: record.freshness_state ?? "unknown",
    data_as_of: record.data_as_of ?? null,
    last_prod_run_at: record.last_prod_run_at ?? null,
    next_scheduled_at: record.next_scheduled_at ?? null,
    ...(record.sla_warning ? { sla_warning: record.sla_warning } : {}),
    gate_summary: normalizeGateSummary(record.gate_summary),
    ...(nextStep ? { next_step: nextStep } : {})
  };
}

async function emitAudit(
  writer: (entry: AccessLogEntry) => Promise<number | void>,
  identity: Identity,
  tool: string,
  startedAt: number,
  options: ExecuteDataModelingOptions,
  record: {
    outcome: "ok" | "denied" | "error";
    product_id?: string;
    handoff_id?: string;
    reason?: string;
    extra?: Record<string, unknown>;
  }
): Promise<void> {
  if (options.skipAudit) return;
  try {
    await writer({
      ts: new Date(startedAt).toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool,
      argsSummary: {
        ...(record.product_id ? { product_id: record.product_id } : {}),
        ...(record.handoff_id ? { handoff_id: record.handoff_id } : {}),
        ...(record.extra ?? {})
      },
      outcome: record.outcome,
      errorDetail: record.reason,
      durationMs: Math.max(0, Date.now() - startedAt),
      requestId: options.requestId ?? `${tool}_${startedAt}`,
      lucySessionId: options.lucySessionId,
      lucyTurnId: options.lucyTurnId
    });
  } catch {
    // Best-effort audit write must never mask the primary tool result.
  }
}

function resolveChannelError(errorCode: string, message: string): DataModelingErrorResult {
  return errorCode === "tool_unavailable"
    ? errorResult("tool_unavailable", "governance", message)
    : errorResult("tool_forbidden", "authorization", message);
}

export function dataModelingStatusToolDescriptor(): Record<string, unknown> {
  return {
    name: DATA_MODELING_STATUS_TOOL,
    description:
      "Read-only query for asynchronous modeled-table progress, sync state, optional five-gate summary, or handoff intake state. Does not consume the online query budget and never triggers execution.",
    inputSchema: {
      type: "object",
      properties: {
        product_id: {
          type: "string",
          description: "Modeled product identifier returned by a handoff intake."
        },
        handoff_id: {
          type: "string",
          description: "Handoff package identifier to inspect intake and bound product state."
        },
        refresh: {
          type: "boolean",
          description: "When true, forces one bounded live status probe instead of using cached state."
        }
      }
    }
  };
}

export function dataModelingPreviewToolDescriptor(): Record<string, unknown> {
  return {
    name: DATA_MODELING_PREVIEW_TOOL,
    description:
      "Read-only sanitized sample preview of a modeled product (columns, estimated rows, metric before/after and truncated sample rows). Hard cap 50 rows; preview only, publishing still requires administrator approval.",
    inputSchema: {
      type: "object",
      properties: {
        product_id: {
          type: "string",
          description: "Modeled product identifier to preview."
        },
        receipt_id: { type: "string", description: "Managed preview requires all four locator fields." },
        revision_id: { type: "string" },
        run_id: { type: "string" },
        logical_id: { type: "string" },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_PREVIEW_LIMIT,
          description: `Sample row limit (default ${DEFAULT_PREVIEW_LIMIT}, hard cap ${MAX_PREVIEW_LIMIT}).`
        }
      },
      required: ["product_id"]
    }
  };
}

/**
 * Executes `data_modeling_status` following strict REQ-0200 ordering.
 */
export async function executeDataModelingStatus(
  rawArgs: unknown,
  identity: Identity,
  options: ExecuteDataModelingOptions = {}
): Promise<ExecuteDataModelingStatusResult> {
  const startedAt = Date.now();
  const deadline = performance.now() + resolveBoundedTimeoutMs(options);
  const remaining = () => Math.floor(deadline - performance.now());
  const deps = options.deps ?? {};
  const auditWriter = deps.writeAuditLog ?? writeLog;
  const now = deps.now ?? options.now ?? (() => new Date());
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  if (!isDataModelingEnabled(options)) {
    return errorResult(
      "tool_unavailable",
      "governance",
      "Tool data_modeling_status is unavailable because the data modeling module is disabled."
    );
  }

  const checkChannel = deps.checkToolChannel ?? checkToolChannelOnly;
  const channelDecision = await checkChannel(identity, DATA_MODELING_STATUS_TOOL);
  if (!channelDecision.allowed) {
    const channelReason = channelDecision.reason ?? "tool_forbidden";
    const code = channelReason === "tool_unavailable" ? "tool_unavailable" : "tool_forbidden";
    await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
      outcome: "denied",
      reason: channelReason,
      extra: { channel_reason: channelReason }
    });
    return resolveChannelError(code, `Access denied: ${code}`);
  }

  const parsed = parseStatusArgs(rawArgs);
  if (!parsed.ok) {
    await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
      outcome: "error",
      reason: "invalid_argument"
    });
    return errorResult("invalid_argument", "input", parsed.message);
  }
  const args = parsed.args;
  const auditIdentity = { product_id: args.product_id, handoff_id: args.handoff_id };

  if (args.product_id && deps.managedBatch?.isManagedProduct) {
    let managedProduct = false;
    try {
      managedProduct = Boolean(await deps.managedBatch.isManagedProduct(args.product_id));
    } catch {
      const err = errorResult(
        "managed_batch_status_unavailable",
        "availability",
        "Managed batch status lookup is unavailable."
      );
      await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
        outcome: "error",
        ...auditIdentity,
        reason: err.errorCode
      });
      return err;
    }
    if (managedProduct) {
      const err = errorResult(
        "managed_batch_status_separated",
        "governance",
        "Managed batches use the dedicated service status tool and cannot be served from the generic status cache.",
        { reason: "service_status_required" }
      );
      await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
        outcome: "error",
        ...auditIdentity,
        reason: err.errorCode
      });
      return err;
    }
  }

  const mismatch = async () => {
    const err = buildEngineUnavailable("identity_mismatch");
    await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
      outcome: "error", ...auditIdentity, reason: err.errorCode, extra: { upstream_reason: "identity_mismatch" }
    });
    return err;
  };

  if (args.product_id) {
    const productId = args.product_id;
    const nowDate = now();
    const cached = getCachedProductStatus(productId);
    if (!args.refresh && cached && (!args.handoff_id || args.handoff_id === cached.handoff_id) && isCachedStatusFresh(cached, nowDate.getTime())) {
      await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
        outcome: "ok",
        ...auditIdentity,
        extra: { source: "cache" }
      });
      return statusSuccessFromRecord(cached, "cache");
    }

    const endpoint = resolveDataModelingEndpoint(options);
    if (!endpoint) {
      const err = buildEngineUnavailable("endpoint_not_configured");
      await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
        outcome: "error",
        ...auditIdentity,
        reason: err.errorCode
      });
      return err;
    }

    const url = `${endpoint}/spi/products/${encodeURIComponent(productId)}/status`;
    const fetched = await fetchSpiJson(url, {
      fetchFn,
      method: "GET",
      headers: buildAuthHeaders(resolveDataModelingBearerToken(options)),
      timeoutMs: remaining()
    });
    if (!fetched.ok) {
      const err = buildEngineUnavailable(fetched.reason, {
        ...(fetched.httpStatus !== undefined ? { http_status: fetched.httpStatus } : {})
      });
      await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
        outcome: "error",
        ...auditIdentity,
        reason: err.errorCode,
        extra: { upstream_reason: fetched.reason }
      });
      return err;
    }

    if (fetched.data.product_id !== productId ||
        (args.handoff_id && fetched.data.handoff_id !== args.handoff_id)) return mismatch();
    const statusRecord = statusFromEnginePayload(productId, fetched.data, nowDate);
    setCachedProductStatus(statusRecord);
    await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
      outcome: "ok",
      ...auditIdentity,
      extra: { source: "engine" }
    });
    return statusSuccessFromRecord(statusRecord, "engine");
  }

  // Handoff-only path: GET /spi/handoffs/<handoff_id>, then optional bound product status summary.
  const handoffId = args.handoff_id!;
  const endpoint = resolveDataModelingEndpoint(options);
  if (!endpoint) {
    const err = buildEngineUnavailable("endpoint_not_configured");
    await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
      outcome: "error",
      ...auditIdentity,
      reason: err.errorCode
    });
    return err;
  }

  const headers = buildAuthHeaders(resolveDataModelingBearerToken(options));
  const handoffFetch = await fetchSpiJson(
    `${endpoint}/spi/handoffs/${encodeURIComponent(handoffId)}`,
    { fetchFn, method: "GET", headers, timeoutMs: remaining() }
  );
  if (!handoffFetch.ok) {
    const err = buildEngineUnavailable(handoffFetch.reason, {
      ...(handoffFetch.httpStatus !== undefined ? { upstream_http_status: handoffFetch.httpStatus } : {})
    });
    await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
      outcome: "error",
      ...auditIdentity,
      reason: err.errorCode,
      extra: { upstream_reason: handoffFetch.reason }
    });
    return err;
  }

  const body = handoffFetch.data;
  const rawProductId = normalizeOptionalIso(body.product_id);
  const boundProductId = rawProductId && SAFE_IDENTIFIER_RE.test(rawProductId) ? rawProductId : null;

  if (body.handoff_id !== handoffId || (body.product_id != null && body.product_id !== boundProductId)) {
    return mismatch();
  }
  const matchesProduct = (data: Record<string, unknown>) =>
    data.product_id === boundProductId && (data.handoff_id == null || data.handoff_id === handoffId);
  let productStatus: ProductLifecycleStatus | null = null;
  let productStatusUnavailable = false;
  if (boundProductId) {
    const embedded = body.product_status ?? body.lifecycle;
    if (embedded != null) {
      if (!isRecord(embedded) || !matchesProduct(embedded)) return mismatch();
      productStatus = statusFromEnginePayload(boundProductId, { ...embedded, ...confirmationFields(body), handoff_id: handoffId }, now());
      setCachedProductStatus(productStatus);
    } else {
      const statusFetch = await fetchSpiJson(
        `${endpoint}/spi/products/${encodeURIComponent(boundProductId)}/status`,
        { fetchFn, method: "GET", headers, timeoutMs: remaining() }
      );
      if (statusFetch.ok) {
        if (!matchesProduct(statusFetch.data)) return mismatch();
        productStatus = statusFromEnginePayload(boundProductId, { ...statusFetch.data, ...confirmationFields(body), handoff_id: handoffId }, now());
        setCachedProductStatus(productStatus);
      } else {
        productStatusUnavailable = true;
      }
    }
  }

  const handoffStatus =
    body.status === "accepted" || body.status === "duplicate" ? body.status : null;
  const jobStatus =
    body.job_status === "queued" ||
    body.job_status === "running" ||
    body.job_status === "linked" ||
    body.job_status === "failed"
      ? body.job_status
      : null;
  const pending = body.awaiting_confirmation === true ? confirmationFields(body) : productStatus;
  const waiting = jobStatus === "queued" && pending?.awaiting_confirmation === true;
  const missingFields = pending?.missing_fields ?? [];
  const nextStep = waiting ? CONFIRM_STEP
    : productStatus ? nextStepForSyncState(productStatus.sync_state) : undefined;

  await emitAudit(auditWriter, identity, DATA_MODELING_STATUS_TOOL, startedAt, options, {
    outcome: "ok",
    ...auditIdentity,
    extra: { source: "handoff" }
  });

  return {
    ok: true,
    source: "handoff",
    product_id: boundProductId,
    handoff_id: handoffId,
    status: productStatus ? productStatus.status : null,
    sync_state: productStatus ? productStatus.sync_state : null,
    freshness_state: productStatus ? productStatus.freshness_state : null,
    data_as_of: productStatus ? productStatus.data_as_of : null,
    last_prod_run_at: productStatus ? productStatus.last_prod_run_at : null,
    next_scheduled_at: productStatus ? productStatus.next_scheduled_at : null,
    ...(productStatus?.sla_warning ? { sla_warning: productStatus.sla_warning } : {}),
    gate_summary: normalizeGateSummary(productStatus?.gate_summary),
    handoff_status: handoffStatus,
    job_id: typeof body.job_id === "string" && body.job_id.trim() ? body.job_id.trim() : null,
    job_status: jobStatus,
    ...(waiting ? { awaiting_confirmation: true, missing_fields: missingFields } : {}),
    ...(productStatusUnavailable ? { product_status_unavailable: true } : {}),
    ...(nextStep ? { next_step: nextStep } : {})
  };
}

function capabilitiesSupportOperation(
  capabilities: DataModelingCapabilitiesPayload,
  operationId: string
): boolean {
  return capabilities.operations.some(
    (op) => isRecord(op) && op.id === operationId && op.status === "supported"
  );
}

function boundedProbeOptions(
  options: ExecuteDataModelingOptions,
  fetchFn: typeof fetch
): Parameters<typeof probeDataModelingCapabilities>[0] {
  const timeoutMs = resolveBoundedTimeoutMs(options);
  return {
    config: {
      modules: {
        data_modeling: {
          enabled: isDataModelingEnabled(options),
          endpoint: resolveDataModelingEndpoint(options),
          bearerToken: resolveDataModelingBearerToken(options),
          timeoutMs
        }
      }
    },
    env: {},
    fetchImpl: fetchFn
  };
}

function previewGatesPass(gates: unknown, protectedRows: boolean): boolean {
  if (!isRecord(gates) || gates.check_result !== "PASS") return false;
  const rowPolicy = gates.row_policy_preservation;
  if (rowPolicy !== "PASS" && (protectedRows || rowPolicy !== "SKIPPED")) return false;

  // Old engines omitted applicability. Only a verified engine response can
  // distinguish an inapplicable zero-leak gate on a protected product.
  const required = gates.zero_leak_required;
  if (required !== undefined && typeof required !== "boolean") return false;
  if (gates.zero_leak === "PASS") return true;
  return gates.zero_leak === "SKIPPED" &&
    (required === false || (required === undefined && !protectedRows));
}

function numericRecord(raw: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return out;
}

function buildPreviewGuidance(rowPolicyProtected: boolean): string {
  const base =
    "样本预演仅供口径核对（preview_only），不代表该表已上线；请确认口径后由管理员在发布工作台（" +
    PUBLISH_WORKBENCH_PATH +
    "）完成审批发布。";
  if (rowPolicyProtected) {
    return (
      base +
      " 该产品关联行级权限保护上游表（row_policy_protected），发布后需继承行级策略，请重点核对 row_policy_preservation 门禁结果。"
    );
  }
  return base;
}

function managedPreviewSuccess(
  preview: Extract<PreviewManagedBatchOutcome, { ok: true }>["preview"]
): DataModelingPreviewSuccess {
  const rows = preview.rows.map((row) => ({ ...row }));
  return {
    ok: true,
    schema_version: "managed.preview.v1",
    product_id: preview.product_id,
    generated_at: new Date().toISOString(),
    preview_only: true,
    publish_approval_required: true,
    row_policy_protected: preview.row_policy_protected,
    limit: preview.limit,
    gate_summary: null,
    table: "",
    row_count: preview.row_count,
    columns: {},
    metrics_diff: {},
    sample: rows,
    guidance: buildPreviewGuidance(preview.row_policy_protected),
    managed_batch_v1: true,
    receipt_id: preview.receipt_id,
    revision_id: preview.revision_id,
    run_id: preview.run_id,
    logical_id: preview.logical_id,
    output_digest: preview.output_digest,
    sample_count: preview.sample_count,
    truncated: preview.truncated,
    coverage: structuredClone(preview.coverage),
    warnings: [...preview.warnings],
    rows: rows.map((row) => ({ ...row })),
    managed_batch: preview
  };
}

function managedPreviewFailure(
  outcome: Extract<PreviewManagedBatchOutcome, { ok: false }>
): DataModelingErrorResult {
  const category: DataModelingErrorCategory =
    outcome.code === "denied"
      ? "authorization"
      : outcome.code === "invalid"
        ? "input"
        : outcome.code === "unavailable"
          ? "availability"
          : "governance";
  return errorResult(
    `managed_batch_${outcome.code}`,
    category,
    `Managed batch preview rejected: ${outcome.reason}`,
    { reason: outcome.reason }
  );
}

/**
 * Executes `data_modeling_preview` following strict REQ-0200 ordering and fail-closed guards.
 */
export async function executeDataModelingPreview(
  rawArgs: unknown,
  identity: Identity,
  options: ExecuteDataModelingOptions = {}
): Promise<ExecuteDataModelingPreviewResult> {
  const startedAt = Date.now();
  const deadline = performance.now() + resolveBoundedTimeoutMs(options);
  const remaining = () => Math.floor(deadline - performance.now());
  const deps = options.deps ?? {};
  const auditWriter = deps.writeAuditLog ?? writeLog;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  if (!isDataModelingEnabled(options)) {
    return errorResult(
      "tool_unavailable",
      "governance",
      "Tool data_modeling_preview is unavailable because the data modeling module is disabled."
    );
  }

  const checkChannel = deps.checkToolChannel ?? checkToolChannelOnly;
  const channelDecision = await checkChannel(identity, DATA_MODELING_PREVIEW_TOOL);
  if (!channelDecision.allowed) {
    const channelReason = channelDecision.reason ?? "tool_forbidden";
    const code = channelReason === "tool_unavailable" ? "tool_unavailable" : "tool_forbidden";
    await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
      outcome: "denied",
      reason: channelReason,
      extra: { channel_reason: channelReason }
    });
    return resolveChannelError(code, `Access denied: ${code}`);
  }

  const parsed = parsePreviewArgs(rawArgs);
  if (!parsed.ok) {
    await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
      outcome: "error",
      reason: "invalid_argument"
    });
    return errorResult("invalid_argument", "input", parsed.message);
  }
  const { product_id: productId, limit, locator } = parsed.args;
  const auditIdentity = { product_id: productId };
  const managedDeps = deps.managedBatch;

  if (locator || managedDeps?.resolvePreview || managedDeps?.isManagedProduct) {
    if (locator && !managedDeps) {
      const err = errorResult(
        "managed_batch_wiring_required",
        "governance",
        "Managed batch preview requires trusted dependencies and cannot use the legacy product preview."
      );
      await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
        outcome: "error",
        ...auditIdentity,
        reason: err.errorCode
      });
      return err;
    }
    let resolution:
      | Awaited<ReturnType<NonNullable<ManagedBatchOrchestrationDependencies["resolvePreview"]>>>
      | { kind: "not_managed" } = { kind: "not_managed" };
    if (managedDeps?.resolvePreview) {
      try {
        resolution = await managedDeps.resolvePreview({
          identity,
          rawArgs: rawArgs as Record<string, unknown>,
          product_id: productId,
          limit,
          locator: locator ?? null
        });
      } catch {
        const err = errorResult(
          "managed_batch_preview_unavailable",
          "availability",
          "Managed batch preview routing is unavailable."
        );
        await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
          outcome: "error",
          ...auditIdentity,
          reason: err.errorCode
        });
        return err;
      }
    }
    if (resolution.kind === "deny") {
      const err = errorResult(
        "managed_batch_denied",
        "authorization",
        "Managed batch preview was denied.",
        { reason: resolution.reason }
      );
      await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
        outcome: "denied",
        ...auditIdentity,
        reason: resolution.reason
      });
      return err;
    }
    if (resolution.kind === "managed") {
      if (!locator) {
        const err = errorResult(
          "managed_batch_receipt_required",
          "governance",
          "Managed batch preview must be located by receipt, revision, run and logical view; latest-product preview is forbidden.",
          { reason: "receipt_locator_required" }
        );
        await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
          outcome: "error",
          ...auditIdentity,
          reason: err.errorCode
        });
        return err;
      }
      let outcome: PreviewManagedBatchOutcome;
      try {
        outcome = await executeManagedBatchPreviewForOrchestration(
          {
            scope: resolution.scope,
            ...(resolution.limit !== undefined ? { limit: resolution.limit } : {})
          },
          resolution.service
        );
      } catch {
        const err = errorResult(
          "managed_batch_preview_unavailable",
          "availability",
          "Managed batch preview is unavailable."
        );
        await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
          outcome: "error",
          ...auditIdentity,
          reason: err.errorCode
        });
        return err;
      }
      if (!outcome.ok) {
        const err = managedPreviewFailure(outcome);
        await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
          outcome: outcome.code === "denied" ? "denied" : "error",
          ...auditIdentity,
          reason: outcome.reason
        });
        return err;
      }
      await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
        outcome: "ok",
        ...auditIdentity,
        extra: {
          source: "managed_preview",
          receipt_id: outcome.preview.receipt_id,
          logical_id: outcome.preview.logical_id
        }
      });
      return managedPreviewSuccess(outcome.preview);
    }
    if (locator) {
      const err = errorResult(
        "managed_batch_preview_unresolved",
        "governance",
        "A receipt locator was supplied but the trusted registry did not resolve a managed batch.",
        { reason: "managed_preview_unresolved" }
      );
      await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
        outcome: "error",
        ...auditIdentity,
        reason: err.errorCode
      });
      return err;
    }
    if (managedDeps?.isManagedProduct) {
      let managedProduct = false;
      try {
        managedProduct = Boolean(await managedDeps.isManagedProduct(productId));
      } catch {
        const err = errorResult(
          "managed_batch_preview_unavailable",
          "availability",
          "Managed product lookup is unavailable."
        );
        await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
          outcome: "error",
          ...auditIdentity,
          reason: err.errorCode
        });
        return err;
      }
      if (managedProduct) {
        const err = errorResult(
          "managed_batch_receipt_required",
          "governance",
          "Managed batch preview must be located by receipt, revision, run and logical view; latest-product preview is forbidden.",
          { reason: "receipt_locator_required" }
        );
        await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
          outcome: "error",
          ...auditIdentity,
          reason: err.errorCode
        });
        return err;
      }
    }
  }

  // Capability handshake: fail closed unless the engine declares preview=supported.
  let capabilities: DataModelingCapabilitiesPayload | undefined = deps.capabilities;
  if (!capabilities) {
    let probe: CapabilitiesProbeResult;
    try {
      if (remaining() <= 0) throw new DOMException("Deadline exceeded", "AbortError");
      probe = deps.probeCapabilities
        ? await deps.probeCapabilities()
        : await probeDataModelingCapabilities(boundedProbeOptions({ ...options, timeoutMs: Math.max(1, remaining()) }, fetchFn));
    } catch (err) {
      const errResult = buildEngineUnavailable(
        err instanceof Error && err.name === "AbortError" ? "timeout" : "unreachable"
      );
      await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
        outcome: "error",
        ...auditIdentity,
        reason: errResult.errorCode
      });
      return errResult;
    }
    if (!probe.ok) {
      if (probe.status === "incompatible") {
        const err = errorResult(
          "capability_unsupported",
          "unsupported",
          "The data modeling engine does not support the preview capability.",
          { capability: "preview", probe_reason: probe.reason }
        );
        await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
          outcome: "error",
          ...auditIdentity,
          reason: err.errorCode
        });
        return err;
      }
      const err = buildEngineUnavailable(probe.reason, {
        ...(probe.httpStatus !== undefined ? { upstream_http_status: probe.httpStatus } : {})
      });
      await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
        outcome: "error",
        ...auditIdentity,
        reason: err.errorCode,
        extra: { upstream_reason: probe.reason }
      });
      return err;
    }
    capabilities = probe.capabilities;
  }

  if (!capabilitiesSupportOperation(capabilities, "preview")) {
    const err = errorResult(
      "capability_unsupported",
      "unsupported",
      "The data modeling engine does not declare the preview capability; refusing to fabricate sample rows.",
      { capability: "preview" }
    );
    await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
      outcome: "error",
      ...auditIdentity,
      reason: err.errorCode
    });
    return err;
  }

  const endpoint = resolveDataModelingEndpoint(options);
  if (!endpoint) {
    const err = buildEngineUnavailable("endpoint_not_configured");
    await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
      outcome: "error",
      ...auditIdentity,
      reason: err.errorCode
    });
    return err;
  }

  const url = `${endpoint}/spi/products/${encodeURIComponent(productId)}/preview?limit=${limit}`;
  const fetched = await fetchSpiJson(url, {
    fetchFn,
    method: "GET",
    headers: buildAuthHeaders(resolveDataModelingBearerToken(options)),
    timeoutMs: remaining()
  });
  if (!fetched.ok) {
    const err = buildEngineUnavailable(fetched.reason, {
      ...(fetched.httpStatus !== undefined ? { upstream_http_status: fetched.httpStatus } : {})
    });
    await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
      outcome: "error",
      ...auditIdentity,
      reason: err.errorCode,
      extra: { upstream_reason: fetched.reason }
    });
    return err;
  }

  const payload = fetched.data;
  const secretHits = scanHandoffForForbiddenSecrets(payload);
  if (secretHits.length > 0) {
    const err = errorResult(
      "secret_detected",
      "governance",
      "Sample preview blocked by credential and sensitive-value guardrail.",
      { hit_count: secretHits.length }
    );
    await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
      outcome: "error",
      ...auditIdentity,
      reason: err.errorCode,
      extra: { hit_count: secretHits.length }
    });
    return err;
  }

  // Never relabel rows from another product or expose a blocked preview.
  if (payload.product_id !== productId || payload.schema_version !== PREVIEW_SCHEMA_VERSION ||
      payload.preview_only !== true || payload.publish_approval_required !== true ||
      typeof payload.generated_at !== "string" || !Number.isFinite(Date.parse(payload.generated_at)) ||
      typeof payload.row_policy_protected !== "boolean" || !Array.isArray(payload.sample) ||
      !previewGatesPass(payload.gate_summary, payload.row_policy_protected)) {
    const err = errorResult("invalid_preview", "governance",
      "Cannot verify the requested product and its preview checks.");
    await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
      outcome: "error", ...auditIdentity, reason: err.errorCode
    });
    return err;
  }
  const rowPolicyProtected = payload.row_policy_protected;
  const rawSample = Array.isArray(payload.sample)
    ? payload.sample.filter(isRecord)
    : [];
  const sample = rawSample.slice(0, Math.min(limit, MAX_PREVIEW_LIMIT));

  const rawColumns = isRecord(payload.columns) ? payload.columns : {};
  const columns: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawColumns)) {
    if (typeof value === "string") {
      columns[key] = value;
    }
  }

  const rawMetrics = isRecord(payload.metrics_diff) ? payload.metrics_diff : {};
  const before = isRecord(rawMetrics.before) ? numericRecord(rawMetrics.before) : {};
  const after = isRecord(rawMetrics.after) ? numericRecord(rawMetrics.after) : {};

  const result: DataModelingPreviewSuccess = {
    ok: true,
    schema_version: PREVIEW_SCHEMA_VERSION,
    product_id: productId,
    generated_at: payload.generated_at,
    preview_only: true,
    publish_approval_required: true,
    row_policy_protected: rowPolicyProtected,
    limit: limit,
    gate_summary: normalizeGateSummary(payload.gate_summary),
    table: typeof payload.table === "string" ? payload.table : "",
    row_count:
      typeof payload.row_count === "number" && Number.isFinite(payload.row_count)
        ? payload.row_count
        : 0,
    columns,
    metrics_diff: { before, after },
    sample,
    guidance: buildPreviewGuidance(rowPolicyProtected)
  };

  await emitAudit(auditWriter, identity, DATA_MODELING_PREVIEW_TOOL, startedAt, options, {
    outcome: "ok",
    ...auditIdentity,
    extra: { limit, sample_count: sample.length, row_policy_protected: rowPolicyProtected }
  });

  return result;
}
